/**
 * 写法变体（阶段 4 审查 S4-02、复核 S4-18）：当事人词典匹配要容忍同一名称的常见写法变化——
 * 全角/半角（NFKC）、大小写、插入的空白与不可见字符、名字中的间隔号、繁体与简体。
 *
 * 做法：把文本折叠成“比较视图”（去掉插入字符、逐字 NFKC → 繁转简 → 小写），同时保留每个视图字符在原文中的位置；
 * 在比较视图里按词典的折叠写法做长者优先的不重叠匹配，再映射回原文区间。同一行内插入字符的个数不设上限。
 *
 * - 插入字符：空格类（含全角空格、不换行空格）、控制字符、格式字符（零宽、方向控制与隔离符、标签字符等）、组合与变体选择符、
 *   Unicode “默认可忽略”字符（韩文填充符等）与各种间隔号；**换行、段落分隔与制表不是插入字符**——它们是硬边界，
 *   跨行、跨段落、跨表格单元的文字不会被拼成名称（终核 S4-23：“主张\n三、”不得命中“张三”）；
 * - 繁转简：ICU “Hant-Hans” 单字表（t2s-data.ts，约 3,050 对，Unihan 数据，生成脚本见 scripts/）+ 两条人工覆盖；
 *   **本身就是现行规范字的字不折叠**（乾、於、著、藉、俱、姊、跤、瞭……；终核 S4-25：否则“主张干预”会命中“张乾”）；
 * - 两种规范化各司其职：**比较折叠**（foldText，含繁转简）只用于判定“文本里有没有这个当事人”（检索、URL、令牌化的命中）；
 *   **保形规范化**（shapeFold，只做插入字符、宽度与大小写折叠，不做繁转简）用于分配代号——繁体写法的命中得到它自己的代号，
 *   还原逐字等于原文的字形（只可能丢失名称内部的插入字符），不会把一个人的名字还原成另一个写法或另一个人（终核 S4-25）。
 */
import { chineseSegmenter } from "./segmenter.ts";
import { T2S_PAIRS } from "./t2s-data.ts";

/** 折叠规则版本：规则（插入字符集、繁简表、规范化）变化会改变规范值，进而改变代号；持久化的令牌表按此版本区分（复核 S4-22）。 */
export const FOLD_VERSION = 3;

const T2S = new Map<string, string>();
const S2T = new Map<string, Set<string>>();

function addPair(t: string, s: string): void {
  if (t === s) return;
  T2S.set(t, s);
  let set = S2T.get(s);
  if (!set) {
    set = new Set();
    S2T.set(s, set);
  }
  set.add(t);
}

{
  const cps = Array.from(T2S_PAIRS);
  for (let i = 0; i + 1 < cps.length; i += 2) addPair(cps[i]!, cps[i + 1]!);
  // 人工覆盖：现行规范用字（諮詢 → 咨询；滙 为 匯 的异体）
  addPair("諮", "咨");
  addPair("滙", "汇");
}

/** 名称中可被忽略的插入字符（单个码点）；换行、段落分隔与制表除外（见 HARD_BREAK）。 */
export const SEPARATOR_SRC =
  "[\\p{Zs}\\p{Cc}\\p{Cf}\\p{Mn}\\p{Me}\\p{Default_Ignorable_Code_Point}\\u00B7\\u0387\\u2022\\u2027\\u2219\\u22C5\\u2E31\\u30FB\\uFF65\\u16EB\\u2800]";
const SEPARATOR_ONE = new RegExp(`^${SEPARATOR_SRC}$`, "u");
/** 硬边界：换行、段落与行分隔、制表、信息分隔符——不可跨越（终核 S4-23）。 */
const HARD_BREAK = /^[\t\n\v\f\r\u001c-\u001f\u0085\u2028\u2029]$/u;

function isSeparator(ch: string): boolean {
  return !HARD_BREAK.test(ch) && SEPARATOR_ONE.test(ch);
}

/** 编号开头（“三、”“（三）”“3.”“①”）：其前的换行是列表结构，不是折行。 */
const NUMBERING_RE = /^[ \u3000]*(?:[一二三四五六七八九十百千]+[、．.]|[（(][一二三四五六七八九十百0-9]+[）)]|[0-9]+[.、．)）]|[\u2460-\u2473\u2474-\u2487])/u;
const BREAKISH = /[\n\r\u2028\u2029\u0085\f\v\t\u001c-\u001f]/;

/**
 * 令牌化用（终核 S4-27）：把**单个折行**换成等长空格（位置不变），使被版面折行断开的名称（“张⏎三”、“张\r\n三”）照常命中；
 * 空行、制表、换页、文本首尾的换行，以及其后紧跟编号（“三、”“（三）”“3.”）的换行仍是硬边界（终核 S4-23：不吞列表结构）。
 * 命中的原文片段含换行时按原文片段分配代号（字形不同），还原逐字保留换行。
 */
export function softenSingleBreaks(text: string): string {
  if (!/[\n\r\u2028\u0085]/.test(text)) return text;
  return text.replace(/\r\n|[\n\r\u2028\u0085]/g, (m: string, offset: number) => {
    let i = offset - 1;
    while (i >= 0 && (text[i] === " " || text[i] === "\u3000")) i--;
    let j = offset + m.length;
    while (j < text.length && (text[j] === " " || text[j] === "\u3000")) j++;
    if (i < 0 || j >= text.length) return m;
    if (BREAKISH.test(text[i]!) || BREAKISH.test(text[j]!)) return m;
    if (NUMBERING_RE.test(text.slice(offset + m.length, offset + m.length + 12))) return m;
    return " ".repeat(m.length);
  });
}

/**
 * 筛查用（检索式、URL 的当事人检查）：硬边界逐字换成空格（位置不变）。对抗场景下“张⏎三”“%0A”插在名称中间同样要命中；
 * 令牌化材料时不用它（跨行拼接会吞掉换行与列表序号，终核 S4-23）。
 */
export function softenBreaks(text: string): string {
  return text.replace(/[\t\n\v\f\r\u001c-\u001f\u0085\u2028\u2029]/g, " ");
}

/** 单字规范化：NFKC → 繁体转简体 → 小写。 */
export function foldChar(ch: string): string {
  const n = ch.normalize("NFKC");
  let out = "";
  for (const c of n) out += (T2S.get(c) ?? c).toLowerCase();
  return out;
}

/** 逐字繁转简，长度不变、位置一一对应（认姓名、认住址时用；存下来与发出去的仍是原文字形）。 */
export function toSimplified(text: string): string {
  let out = "";
  let changed = false;
  for (const ch of text) {
    const s = T2S.get(ch);
    if (s !== undefined && s.length === ch.length) (out += s), (changed = true);
    else out += ch;
  }
  return changed ? out : text;
}

/** 文本规范化（比较用）：去掉插入字符后逐字规范化（含繁转简）。只用于判定命中，不用于分配代号。 */
export function foldText(s: string): string {
  return foldWithMap(s).folded;
}

/**
 * 保形规范化（分配代号用）：去掉插入字符、NFKC（全角/半角）与小写——**不做繁转简**。
 * 同一字形的不同排版（插空格、零宽、全角）得到同一代号；繁体与简体写法各自有代号，还原逐字等于原文字形（终核 S4-25）。
 */
export function shapeFold(s: string): string {
  let out = "";
  for (const ch of s) {
    if (isSeparator(ch)) continue;
    for (const c of ch.normalize("NFKC")) if (!isSeparator(c)) out += c.toLowerCase();
  }
  return out;
}

/** 比较视图：折叠后的文本，以及视图中每个 UTF-16 单元对应的原文区间 [starts[i], ends[i])。 */
export interface FoldedView {
  folded: string;
  starts: number[];
  ends: number[];
}

export function foldWithMap(text: string): FoldedView {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  for (const ch of text) {
    const len = ch.length;
    if (!isSeparator(ch)) {
      for (const c of foldChar(ch)) {
        if (isSeparator(c)) continue;
        folded += c;
        for (let k = 0; k < c.length; k++) {
          starts.push(i);
          ends.push(i + len);
        }
      }
    }
    i += len;
  }
  return { folded, starts, ends };
}

export interface VariantMatch {
  start: number;
  end: number;
  /** 规范写法（词典里的写法）。 */
  value: string;
}

/** 多个规范写法一次扫描（长者优先、不重叠）；命中按折叠后相等判定。 */
/** 同一段文字常要对着许多事项的名单各找一遍（V56）：折叠与名单无关，记住最近一段就不必每次重做。 */
let lastFold: { text: string; map: ReturnType<typeof foldWithMap> } | null = null;
const foldOnce = (text: string): ReturnType<typeof foldWithMap> => (lastFold?.text === text ? lastFold : (lastFold = { text, map: foldWithMap(text) })).map;

export class VariantMatcher {
  /** 折叠写法的首个 UTF-16 单元 → 以它开头的折叠写法（长者在前）。 */
  private readonly byFirst = new Map<string, string[]>();
  private readonly byFold = new Map<string, string>();

  constructor(values: readonly string[]) {
    const uniq = [...new Set(values.map((v) => v.trim()).filter((v) => v.length > 0))];
    // 词典里先出现、更长的写法优先作为规范写法
    uniq.sort((a, b) => b.length - a.length);
    for (const v of uniq) {
      const f = foldText(v);
      if ([...f].length < 2 || this.byFold.has(f)) continue;
      this.byFold.set(f, v);
      const first = f[0]!;
      const list = this.byFirst.get(first) ?? [];
      list.push(f);
      this.byFirst.set(first, list);
    }
    for (const list of this.byFirst.values()) list.sort((a, b) => b.length - a.length);
  }

  find(text: string): VariantMatch[] {
    if (!text || this.byFold.size === 0) return [];
    const { folded, starts, ends } = foldOnce(text);
    const out: VariantMatch[] = [];
    for (let i = 0; i < folded.length; ) {
      const cands = this.byFirst.get(folded[i]!);
      let hit: string | undefined;
      if (cands) for (const f of cands) if (folded.startsWith(f, i)) { hit = f; break; }
      if (!hit) {
        i += 1;
        continue;
      }
      out.push({ start: starts[i]!, end: ends[i + hit.length - 1]!, value: this.byFold.get(hit)! });
      i += hit.length;
    }
    return out;
  }
}

// ── 常用词：不作派生或学得的别名（复核 S4-20：“明天”“本人”“张某”被学成别名，造成误替换与误拒） ──

const COMMON_WORDS = new Set([
  // 时间
  "今天", "明天", "昨天", "后天", "前天", "今年", "明年", "去年", "今日", "明日", "昨日", "未来", "现在", "当前", "目前", "近期", "将来", "以后", "以前", "当时", "同期",
  // 人称与指代
  "本人", "我方", "对方", "他方", "本方", "其他", "他人", "我们", "你们", "他们", "她们", "自己", "大家", "双方", "各方", "该方", "该公司", "本公司", "贵方", "贵司", "我司", "本司",
  // 泛称
  "中国", "国际", "中华", "华夏", "东方", "西方", "世纪", "环球", "全球", "世界", "天下", "宇宙", "时代", "天地", "大众", "人民", "公共", "国家", "社会", "城市", "地方",
  "发展", "合作", "联合", "先锋", "新星", "阳光", "光明", "希望", "和平", "美好", "幸福", "快乐", "健康", "生活", "安全", "长城", "长江", "黄河", "中心", "总部",
]);

/** 不可作别名的写法：“X某/X某某”、“X氏”、含“某”的泛称、人称与时间等常用词、角色词（令牌化器与词典接口共用）。 */
export function isGenericAlias(alias: string): boolean {
  const a = foldText(alias);
  if ([...a].length < 2) return true;
  if (/某/.test(a) || /^.氏$/.test(a)) return true;
  return COMMON_WORDS.has(a) || ROLE_WORDS.has(a);
}

// ── 机构字号别名（S4-02：Agent 与律师按惯例用简称写检索式与 URL） ──

const ORG_FORMS = /(股份有限公司|有限责任公司|有限公司|股份公司|集团公司|分公司|公司|集团|律师事务所|会计师事务所|事务所|合伙企业|普通合伙|有限合伙|合作社)$/;
const INDUSTRY_WORDS = new RegExp(
  "(" +
    [
      // V55 工作包 T：通用办公样本查出“某某新材料”“某某医疗器械”派生不出字号（材料里用简称时认不出来）
      "新材料", "智能装备", "智能制造", "智能科技", "医疗器械", "人力资源", "建筑装饰", "装备", "器械", "设备", "电器", "电气", "仪器", "重工", "纺织", "服饰", "家居", "家具",
      "建材", "五金", "包装", "印刷", "运输", "仓储", "石化", "矿业", "钢铁", "水务", "环境", "园林", "装饰", "旅游", "酒店", "影视", "检测", "养老",
      "计算机系统", "计算机", "信息技术", "信息科技", "网络科技", "网络技术", "电子商务", "国际贸易", "融资租赁", "资产管理", "文化传媒", "新能源", "供应链",
      "科技", "技术", "信息", "网络", "系统", "数码", "电子", "软件", "通信", "投资", "控股", "实业", "发展", "贸易", "商贸", "国际", "咨询", "管理", "服务", "传媒",
      "文化", "教育", "医疗", "医药", "生物", "能源", "环保", "建设", "建筑", "工程", "房地产", "置业", "物业", "物流", "金融", "保理", "基金", "商务", "餐饮",
      "食品", "农业", "设计", "制造", "机械", "汽车", "材料", "化工", "保险", "银行", "证券", "信托", "期货", "租赁", "人寿", "财产", "健康", "传播", "广告",
    ].join("|") +
    ")$",
);
const REGIONS = [
  "北京", "上海", "天津", "重庆", "河北", "山西", "辽宁", "吉林", "黑龙江", "江苏", "浙江", "安徽", "福建", "江西", "山东", "河南", "湖北", "湖南",
  "广东", "海南", "四川", "贵州", "云南", "陕西", "甘肃", "青海", "台湾", "内蒙古", "广西", "西藏", "宁夏", "新疆", "香港", "澳门",
  "深圳", "广州", "杭州", "南京", "苏州", "武汉", "成都", "西安", "厦门", "宁波", "青岛", "大连", "无锡", "长沙", "郑州", "济南", "合肥",
  "福州", "昆明", "沈阳", "哈尔滨", "长春", "石家庄", "太原", "南昌", "南宁", "贵阳", "兰州", "海口", "东莞", "佛山", "珠海", "中国",
  // 公司名里常见的地级市（V55 工作包 T 补）
  "温州", "常州", "绍兴", "嘉兴", "湖州", "金华", "台州", "南通", "徐州", "扬州", "镇江", "泰州", "盐城", "淮安", "连云港", "芜湖", "蚌埠", "马鞍山", "泉州", "漳州", "莆田", "龙岩",
  "赣州", "九江", "宜昌", "襄阳", "荆州", "株洲", "湘潭", "衡阳", "岳阳", "中山", "惠州", "江门", "汕头", "湛江", "肇庆", "揭阳", "清远", "烟台", "潍坊", "济宁", "临沂", "淄博", "威海",
  "洛阳", "南阳", "新乡", "唐山", "保定", "廊坊", "沧州", "邯郸", "秦皇岛", "绵阳", "德阳", "宜宾", "泸州", "遵义", "桂林", "柳州", "三亚", "银川", "西宁", "乌鲁木齐", "呼和浩特", "包头", "鄂尔多斯",
];
/** 其余地级行政区与常见县级市（V56：漏了“丽水”“滁州”“昆山”，字号就推不出来）。其中不少也拿来做字号（安宁、黄山），后面只剩行业用语的不剥。 */
const CITIES = [
  "邢台", "张家口", "承德", "衡水", "大同", "阳泉", "长治", "晋城", "朔州", "晋中", "运城", "忻州", "临汾", "吕梁", "乌海", "赤峰", "通辽", "呼伦贝尔", "巴彦淖尔", "乌兰察布", "兴安盟", "锡林郭勒", "阿拉善", "鞍山",
  "抚顺", "本溪", "丹东", "锦州", "营口", "阜新", "辽阳", "盘锦", "铁岭", "朝阳", "葫芦岛", "四平", "辽源", "通化", "白山", "松原", "白城", "延边", "齐齐哈尔", "鸡西", "鹤岗", "双鸭山", "大庆", "伊春",
  "佳木斯", "七台河", "牡丹江", "黑河", "绥化", "大兴安岭", "宿迁", "衢州", "舟山", "丽水", "淮南", "淮北", "铜陵", "安庆", "黄山", "滁州", "阜阳", "宿州", "六安", "亳州", "池州", "宣城", "三明", "南平",
  "宁德", "景德镇", "萍乡", "新余", "鹰潭", "吉安", "宜春", "抚州", "上饶", "枣庄", "东营", "泰安", "日照", "德州", "聊城", "滨州", "菏泽", "开封", "平顶山", "安阳", "鹤壁", "焦作", "濮阳", "许昌",
  "漯河", "三门峡", "商丘", "信阳", "周口", "驻马店", "济源", "黄石", "十堰", "鄂州", "荆门", "孝感", "黄冈", "咸宁", "随州", "恩施", "仙桃", "潜江", "天门", "邵阳", "常德", "张家界", "益阳", "郴州",
  "永州", "怀化", "娄底", "湘西", "韶关", "茂名", "梅州", "汕尾", "河源", "阳江", "潮州", "云浮", "梧州", "北海", "防城港", "钦州", "贵港", "玉林", "百色", "贺州", "河池", "来宾", "崇左", "儋州",
  "自贡", "攀枝花", "广元", "遂宁", "内江", "乐山", "南充", "眉山", "广安", "达州", "雅安", "巴中", "资阳", "六盘水", "安顺", "毕节", "铜仁", "曲靖", "玉溪", "保山", "昭通", "丽江", "普洱", "临沧",
  "楚雄", "红河", "文山", "西双版纳", "大理", "德宏", "拉萨", "日喀则", "昌都", "林芝", "铜川", "宝鸡", "咸阳", "渭南", "延安", "汉中", "榆林", "安康", "商洛", "嘉峪关", "金昌", "白银", "天水", "武威",
  "张掖", "平凉", "酒泉", "庆阳", "定西", "陇南", "海东", "石嘴山", "吴忠", "固原", "中卫", "克拉玛依", "吐鲁番", "哈密", "昌吉", "阿克苏", "喀什", "和田", "伊犁", "塔城", "石河子", "昆山", "常熟", "张家港",
  "太仓", "江阴", "宜兴", "溧阳", "丹阳", "扬中", "句容", "靖江", "泰兴", "如皋", "海安", "启东", "邳州", "新沂", "东台", "仪征", "高邮", "义乌", "东阳", "永康", "兰溪", "慈溪", "余姚", "诸暨",
  "嵊州", "海宁", "桐乡", "平湖", "乐清", "瑞安", "龙港", "温岭", "临海", "玉环", "江山", "龙泉", "巢湖", "桐城", "天长", "晋江", "石狮", "南安", "福清", "长乐", "龙海", "邵武", "武夷山", "胶州",
  "平度", "莱西", "龙口", "莱州", "招远", "荣成", "乳山", "寿光", "诸城", "青州", "高密", "昌邑", "滕州", "曲阜", "邹城", "新泰", "肥城", "巩义", "荥阳", "新密", "新郑", "登封", "禹州", "长葛",
  "宜都", "枝江", "当阳", "大冶", "浏阳", "宁乡", "醴陵", "湘乡", "增城", "从化", "四会", "开平", "台山", "鹤山", "恩平", "普宁", "都江堰", "彭州", "邛崃", "崇州", "简阳", "江油", "绵竹", "仁怀",
  "安宁", "迁安", "任丘", "三河", "霸州", "涿州", "辛集", "瓦房店", "海城", "公主岭", "绥芬河",
];
const PLACES = new Set([...REGIONS, ...CITIES]);
/** 省、市、自治区与常见县级市的名字（“北京”“滁州”）。 */
export const isPlaceName = (v: string): boolean => PLACES.has(v);
const GENERIC = new Set([
  "中国", "国际", "科技", "技术", "信息", "网络", "投资", "控股", "实业", "发展", "贸易", "咨询", "管理", "服务", "集团", "公司", "有限", "股份",
  "华夏", "中华", "东方", "华东", "华南", "华北", "银行", "证券", "保险", "信托", "基金", "期货", "租赁", "医院", "学校", "大学", "学院", "研究院",
  "酒店", "超市", "商场", "中心", "律师", "事务所", "合作社", "工厂", "商店", "门店", "分行", "支行", "分公司", "人寿", "财产",
]);

/**
 * 机构全称 → 字号别名：去括注（“（集团）”等，任意位置）、组织形式、行业用语与行政区划前缀；
 * 只返回 ≥ 2 字、非通用词与常用词的写法（复核 S4-20：“明天”不派生；“平安”“腾讯”可派生）。
 */
export function deriveOrgAliases(name: string): string[] {
  const out = new Set<string>();
  const full = name.trim();
  let core = full.replace(/[（(][^）)]*[）)]/g, "");
  core = core.replace(ORG_FORMS, "");
  const keep = (v: string) => {
    if (v.length >= 2 && v !== full && !GENERIC.has(v) && !isGenericAlias(v)) out.add(v);
  };
  keep(core);
  let prev = "";
  while (prev !== core) {
    prev = core;
    core = core.replace(/(?:集团|控股)$/, ""); // “某某集团有限公司”去掉“有限公司”之后还剩“集团”
    for (const r of REGIONS) {
      if (core.startsWith(r) && core.length - r.length >= 2) core = core.slice(r.length).replace(/^(省|市|自治区|特别行政区)/, "");
    }
    for (const r of CITIES) {
      if (!core.startsWith(r)) continue;
      const rest = core.slice(r.length).replace(/^市/, "");
      if (rest.length >= 2 && bare(rest).length >= 2) (keep(core), (core = rest));
    }
    core = core.replace(INDUSTRY_WORDS, "");
  }
  keep(core);
  const lead = leadOf(core);
  if (lead) keep(lead);
  return [...out];
}

/**
 * 字号在前、行业用语在后，行业用语列不完（V56：烘焙、口腔器材、产业园运营、动物医院……表里没有的，推不出字号——
 * 要求全部化名的客户按简称写就明文发出，联网检索也拦不住）。剥完还剩四个字以上的，前两个字就是字号；
 * 分词把它当平常词、或当成一个更长的词的开头（“老百姓”“东方红”）、第二个字属于后一个词（“小|商品城”）的不取。没有中文分词时照取：宁可多遮。
 */
function leadOf(core: string): string | null {
  if (!/^\p{Script=Han}{4,}$/u.test(core)) return null;
  const words = [...(chineseSegmenter()?.segment(core) ?? [])].map((x) => x.segment);
  return (words[0]?.length ?? 1) >= 2 || (words[1]?.length ?? 1) >= 2 ? null : core.slice(0, 2);
}

/**
 * 两家公司的简称相同（“粲禾食品”与“粲禾餐饮”都简称粲禾）时，能分清说的是另一家的写法：简称连同全称里它前面或后面的两个字，
 * 本案自己的名称里没有的。两边登记的其实是同一家（一个写全称、一个写简称）的，没有可分的。
 */
export function tellingForms(short: string, full: string, own: readonly string[]): string[] {
  const at = full.indexOf(short);
  if (at < 0 || own.some((o) => full.includes(o) && o.length > short.length)) return [];
  return [full.slice(at, at + short.length + 2), full.slice(Math.max(0, at - 2), at + short.length)].filter((x) => x.length > short.length && !own.some((o) => o.includes(x)));
}

/** 从尾部剥掉全部行业用语。 */
function bare(v: string): string {
  for (let prev = ""; prev !== v; ) (prev = v), (v = v.replace(INDUSTRY_WORDS, ""));
  return v;
}

// ── 合同中的简称定义（“（以下简称“华为”）”） ──

const ROLE_WORDS = new Set([
  "甲方", "乙方", "丙方", "丁方", "戊方", "本公司", "公司", "出借人", "借款人", "原告", "被告", "申请人", "被申请人", "上诉人", "被上诉人", "第三人",
  "买方", "卖方", "出卖人", "买受人", "出租人", "承租人", "委托人", "受托人", "发包人", "承包人", "转让方", "受让方", "目标公司", "标的公司", "合营公司",
  "担保人", "保证人", "债权人", "债务人", "抵押人", "抵押权人", "质押人", "质权人", "许可方", "被许可方", "投资方", "被投资方", "各方", "双方", "一方",
  "本人", "我方", "对方", "当事人", "乙方一", "乙方二", "甲方一", "甲方二",
]);
const DEFINED_RE = /([^\s，。；、：（(“”"]{2,40}?)\s*[（(]\s*(?:以下|下文)?\s*(?:简称|简称为|称)\s*[：:]?\s*[“"「『]([^”"」』]{2,20})[”"」』]\s*[）)]/gu;

function sharesHan(a: string, b: string): boolean {
  const fb = new Set(foldText(b));
  for (const c of foldText(a)) if (/\p{Script=Han}/u.test(c) && fb.has(c)) return true;
  return false;
}

/**
 * 在文本中找“全称（以下简称“简称”）”，全称须是已知当事人（容忍写法变体）。
 * 不作别名：角色词、人称代词、“X某/X氏”、时间等常用词；中文简称须与全称至少共用一个汉字（拉丁字母简称除外）——复核 S4-20。
 * 学得的别名由调用方标“待确认”，界面提示律师确认或删除。
 */
export function extractDefinedAliases(text: string, partyNames: readonly string[]): { name: string; alias: string }[] {
  if (!text || partyNames.length === 0) return [];
  const known = new Map(partyNames.map((n) => [foldText(n), n]));
  const out: { name: string; alias: string }[] = [];
  DEFINED_RE.lastIndex = 0;
  for (const m of text.matchAll(DEFINED_RE)) {
    const full = m[1]!;
    const alias = m[2]!.trim();
    if (isGenericAlias(alias)) continue;
    // 全称可能连着前文（“出借人孙悦”）：取以已知当事人结尾的那一段
    const ff = foldText(full);
    for (const [fold, name] of known) {
      if (!ff.endsWith(fold) || foldText(alias) === fold) continue;
      const latin = /^[A-Za-z][A-Za-z0-9&.\- ]{1,19}$/.test(alias.normalize("NFKC"));
      if (!latin && !sharesHan(alias, name)) break;
      out.push({ name, alias });
      break;
    }
  }
  return out;
}
