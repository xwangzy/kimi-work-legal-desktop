/**
 * 日常说法里的姓名（V56 界面评审后自查）：“罗文涛被单位辞退”“孟庆瑶去年入职”“贺振邦借给朋友二十万”。
 *
 * 其他各支都要求姓名旁边有特定的词（角色、称谓、签字、协商……），问答和随手交代的一句话里没有这些词，姓名就以明文发出：
 * 自查时按 20 种日常句式、260 个常见名字试，两字名只认出 3.5%，单字名 0.2%。
 * 这里反过来看名字本身：分词词典不认识人名，“罗文涛”会拆成“罗 / 文 / 涛”；普通话里极少有“姓氏字 + 两个常见名字用字”三段都拼不成词的情形
 * （37 部法律法规 70 万字、方法正文 44 万字里没有一处误认，见 unworded-names.test.ts）。
 * 单字名、名字用字少见的证据弱，另外要求在分句开头或接在人称、介词之后，且后面是人才做的事。
 * 分词用运行时自带的 Intl.Segmenter；没有中文词典时这一支不起作用。
 */
import { chineseSegmenter } from "./segmenter.ts";
import { GIVEN_CHARS, NAME_RULES, stillLooksLikeName } from "./names.ts";
import { ALSO_GIVEN } from "./names/words.ts";
import { COMPOUND_SURNAMES, surnameAt } from "./surnames.ts";

/** 不会出现在名字里的字。 */
const NEVER = new Set([..."的了着吗呢吧啊么社写就这那每各某们很更最再都也只且或及与等其此该哪谁几多第务据议话录链册府两六七八九十亿号条款项页份次件台被把向对从由让给叫请找将是在不没未说问要想能会应须把"]);
/** 作姓氏极少、作普通字极多：任何时候都不当姓。 */
const NOT_SURNAME = new Set([..."和与及同跟由应将从以为把被让给在经据按对后但全都还均计区管干单双那能权因并而则项连符公原国海师元文包来闭位边位旧每谈有曲相时"]);
/** 也常作普通字的姓氏（“方、常、安、成”）：后两字都是常见名字用字才当姓。 */
const WEAK_SURNAME = new Set([..."何于尚段方常安任成查冷强帅商明水平游花向温车河路党柴米满皮盘盛古"]);
/** 也是词尾的姓氏（“违约金、受理费、受让方、货款”）：前面紧挨着一个词时不是姓（“违约金必然会被调减”“受让方兴建的厂房”）。 */
const TAIL_SURNAME = new Set([..."金费方单车房款"]);
/** 介词兼姓氏：只在分句开头，或前面点明了是一个人时才当姓（“不能向铭德主张”的“向”是介词）。 */
const PREP_SURNAME = new Set([..."向于"]);
/** 姓名后面常紧跟、自己又单独成段的字：和前面的单字名连起来不是两字名（“顾昀约 16 万”“黄敏催要”“唐悦答”）。 */
const NOT_LAST = new Set([..."代谈垫而回约答看凭仅有待仍均催属限卡发刚定达另若既虽才应须需"]);
/** 恰好由名字用字组成的普通词。 */
const NOT_GIVEN_WORDS = new Set(["彩礼", "聘礼", "聘金", "礼金", "礼钱", "嫁妆", "三金", "首饰", "婚庆", "婚宴", "喜糖", "喜酒", "喜宴", "奶粉", "月嫂", "保姆", "可达", "可信", "可行", "立场", "如何", "新建", "新增", "美元", "元诚", "诚信", "正义", "福利", "智力", "健康", "安全", "任意", "明确", "明显", "正常", "永久", "长期", "安康", "必然", "明明", "兴建", "开发", "平等", "诚信", "信守"]);
/** 分词单独成一段、可以接在姓名后面的字（介词、动词、助词）；其余单字说明还在一个没拼成的词里（“云帆智联”“衡川新材”）。 */
const AFTER_ONE = new Set([..."在于与和及跟同向给对被把让将已未没不也都又还就则但而或是系为因从经由以想要能会可应该须说问称诉告起欠借骗打撞买卖租住签付收交退领拿做写提找请叫带陪死病走去来到入离拒的这那当曾才只先再有用开搬等发案本亲至手过答回催听换送接从每刚就、一二两三四五六七八九十今前后上下年月日"]);
/** 右边直接是机构：中间没有任何介词、动词（“苏南锦源银行”“华宇元典法规”之类的字号）。 */
const ORG_NEXT = /^(?:控股|集团|科技|实业|贸易|商贸|汽车|电器|电子|电气|投资|置业|地产|物流|网络|信息|技术|体育|服饰|食品|医药|化工|机械|建设|工程|国际|股份|有限|公司|事务所|银行|医院|学校|大学|学院|中心|基金|合伙|商行|酒店|商务部|材料|能源|药业|生物|智能|软件|传媒|装饰|包装|纺织|家居|环保|工贸|制造|百货|超市|典[，。；、法]|[一-龥]{0,2}(?:有限|股份|集团|公司|银行|事务所))/;
const ORG_NEXT_SAFE = /^(?:[一-龥]{0,2}(?:被|把|向|与|和|在|找|让|让|的|从|对|去|到|告|诉|欠|离|入|是|任)[一-龥]{0,2}(?:公司|银行|集团))/;
/** 左边可以是：分句开头，介词、动词、人称之后，或一个至少两个字的词。 */
const BEFORE_ONE = new Set([..."与和及跟同向给对被把让将由经请找叫是系为从替帮告诉问说称查约陪带派的了即而但如若当因有或判令劝催欠比像以按据写里填找见过打查先想问约是妈爸哥姐弟妹叔姨对用到"]);
/** 数字、量词之后不是姓名（“一百万元诚意金”）。 */
const COUNT_BEFORE = /[0-9０-９一二三四五六七八九十百千万亿第号]$/;
/** 只有人才这样：受了什么、做了什么、处境怎样。 */
const PERSON_DOES =
  /^(?:独任|来(?:跟|和|与|同|对接|接手|负责|保管|处理|签|办|我们|公司)|(?:的)?(?:抽屉|手里|手上|手中|那里|那边|办公室|工位|微信|个人账户)|被(?:单位|公司|用人单位|老板|辞退|开除|解雇|解聘|裁|打|撞|抓|拘|骗|判|起诉|告|人|拖欠|调岗|降薪|强制|公安|警|法院|对方|刑|停职|扣|误)|去年|今年|前年|[0-9０-９]{2,4}年|于[0-9０-９]|每月|每天|月薪|月工资|年薪|日薪|工作|上班|任职|担任|入职|离职|辞职|退休|旷工|请假|工伤|受伤|怀孕|离婚|结婚|再婚|出轨|家暴|酒驾|酒后|醉驾|去世|死亡|病故|病逝|失踪|住院|跳槽|私刻|私自|擅自|在(?:工地|单位|公司|上班|家|医院|外地|现场|车间|厂)|是(?:公司|我|他|她|股东|员工|法人|法定|被告|原告|债务人|保证人|担保人|房东|业主|司机|包工头|老板|经理)|欠|借[给了走我他她钱款]|骗[了我他她走]|打[了伤我他她]|撞[了伤]|买[了的]|卖[了给]|租[了下]|把[我他她房车钱货公合]|将[房车其]|向(?:我|他|她|法院|公司|单位|银行|朋友|[一-龥]{2,3}借)|找[我他她]|想|要(?:求|离|起|退|辞|告|钱)|能(?:不能|否|要|拿|主张)|可(?:以|不可以|否)|应该|会(?:不会|被|判)|不(?:想|肯|愿|同意|还|给|签|服|出庭|到庭|承认|认|来|付|交|退|搬|配合|履行)|没(?:有|签|还|交|给|付|来|到|出)|未(?:签|出资|还|付|到|出庭|按|履行|归还|支付)|已经|拒绝|拒不|提出|申请|起诉|上诉|反诉|诉[^求讼]|告(?:我|他|她|公司|了)|主张|要求|承认|否认|辩称|诉称|述称|声称|称|说(?!明)|表示|陈述|证实|回忆|违约|败诉|胜诉|出资|退股|入股|持股|签(?:了|的|过|收|字)|付了|收(?:了|到|钱)|这(?:种|个)情况|(?:上个?月|这个?月|上周|昨[天晚]|前天|今[天早晚]|刚刚?|一直|从来|至今|当时|后来|本人|手[里上]有|同意|答应|亲[笔手自]|代签|先动手|要不要|有没有|发微信|发消息|打电话|说过|来过)|那[件份笔个辆套]|的(?:社保|银行|流水|陈述|证言|签名|章|身份证|笔迹|情况|劳动合同|工资|钱|主张|账户|房|车|父|母|妻|丈夫|配偶|儿子|女儿|老公|老婆|案|股|微信|电话|身份|诉讼请求|行为|遗产|债|责任|签字|签名)|一案|名下|和(?:他|她|我|前|妻|丈夫|老婆|老公|公司|单位)|跟(?:他|她|我|公司|单位))/;
/** 左边是说到某个人：介词、使令、称呼。 */
const SAYS_WHO = /(?:(?:锁|放|存|留|押)在|换成|换了|改由|审判[长员]|陪审员|书记员|承办人|驳回|支持|如果|假如|要是|假设|请问|关于|针对|帮|替|代理|代表|客户|当事人|委托人|对方|被告|原告|申请人|员工|同事|朋友|亲戚|邻居|老板|股东|房东|租客|司机|老公|老婆|丈夫|妻子|前夫|前妻|父亲|母亲|儿子|女儿|哥哥|弟弟|姐姐|妹妹|叫|名叫|判了|判决|和|与|跟|同|向|给|被|找|告|诉|起诉|欠|借给|卖给|租给|转给|付给|要求|通知|联系|抬头写|落款写|原告写|被告写|(?<![受转出])让|联系|找过|问[下过]|写给|发给|打给|交给|整理|经办人|法务|会计|前台|经理|介绍人是|签的是|写的是|昨天|今天|上周|下午|上午|材料里|这次开庭|我[妈爸哥姐弟妹]|请帮|[看查]一?下|列)$/;
/** 左边点明了后面是一个人。 */
const NAMES_WHO = /(?:叫|名叫|名为|抬头写|落款写|签的是|写的是|介绍人是|经办人|帮|替|代理|代表|客户|当事人|委托人|请问|关于|针对|判了|如果|假如)$/;
/** 只会说人的事；用于和普通词同形的姓名。 */
const FATE = /^(?:被(?:单位|公司|用人单位|老板|辞退|开除|解雇|裁|拘|抓|判|打伤|骗)|去年入职|入职|离职|辞职|去世|怀孕|出轨|欠[我他她了]|借给|骗了|打伤|月薪|酒驾|旷工|起诉|和前[妻夫])/;
const CALLED = /(?:叫|名叫|名为)$/;
/** 分词常把它和前面的名字末字拼成词。 */
const GLUED = new Set([..."和在是把被向已未没不说有去来"]);
/** 分句末尾后面跟着“（有限合伙）”：是机构字号。 */
const ORG_PAREN = /^[（(](?:有限合伙|普通合伙|特殊普通合伙|集团|中国|个体)/;
const BREAK = /[^一-龥0-9０-９A-Za-z]/;

/** 纯函数：text 是已遮盖代号与标识符的原文。 */
export function unwordedNames(text: string, out: Set<string>): void {
  const seg = chineseSegmenter();
  if (!seg) return;
  let from = 0;
  while (from < text.length) {
    while (from < text.length && BREAK.test(text[from]!)) from++;
    let to = from;
    while (to < text.length && !BREAK.test(text[to]!)) to++;
    // 很长没有标点的一段（乱码、编号串）不处理
    if (to - from >= 2 && to - from <= 160) clause(text.slice(from, to), seg, out, ORG_PAREN.test(text.slice(to, to + 8)));
    from = to;
  }
}

/** 先不分词看一眼：有没有“姓 + 名字用字”，没有就不分词。 */
function worthLooking(body: string): boolean {
  for (let i = 0; i < body.length - 1; i++) {
    const n = surnameAt(body, i);
    if (n === 0) continue;
    const a = body[i + n] ?? "";
    const b = body[i + n + 1] ?? "";
    if (GIVEN_CHARS.has(a) || GIVEN_CHARS.has(b) || ALSO_GIVEN.has(a)) return true;
  }
  return false;
}

function clause(body: string, seg: Intl.Segmenter, out: Set<string>, orgName: boolean): void {
  if (!worthLooking(body)) return;
  const w = [...seg.segment(body)].map((x) => ({ at: x.index, s: x.segment }));
  for (let k = 0; k < w.length; k++) {
    const hit = nameAt(body, w, k);
    if (!hit) continue;
    if (orgName && w[k]!.at + hit.length === body.length) continue;
    out.add(hit);
    const end = w[k]!.at + hit.length;
    while (k + 1 < w.length && w[k + 1]!.at < end) k++;
  }
}

type Word = { at: number; s: string };
function nameAt(body: string, w: readonly Word[], k: number): string | null {
  const at = w[k]!.at;
  const n = surnameAt(body, at);
  if (n === 0 || w[k]!.s.length > n + 1) return null;
  const surname = body.slice(at, at + n);
  if (n === 1 && NOT_SURNAME.has(surname)) return null;
  const prev = k > 0 ? w[k - 1]!.s : "";
  const left = body.slice(0, at);
  if (COUNT_BEFORE.test(left)) return null;
  // 前面是没拼成词的单字（“鼎衡川新材”）：不在一个词的开头
  if (prev.length === 1 && !BEFORE_ONE.has(prev)) return null;
  if (PREP_SURNAME.has(surname) && left !== "" && !NAMES_WHO.test(left)) return null;
  const says = left === "" || SAYS_WHO.test(left);
  if (n === 1 && TAIL_SURNAME.has(surname) && !says) return null;
  for (const g of [2, 1]) {
    const end = at + n + g;
    if (end > body.length) continue;
    const right = body.slice(end);
    const does = PERSON_DOES.test(right);
    const j = w.findIndex((x) => x.at === end);
    // 末字和下文拼成了一个词：“丁天宇和前妻”切成“宇和”，“任健在工地”切成“健在”——下文明确是人的事才当是切错了
    if (end < body.length && j < 0 && !(does && GLUED.has(right[0]!))) continue;
    const given = body.slice(at + n, end);
    const name = surname + given;
    if (NOT_GIVEN_WORDS.has(given) || (g === 2 && given !== "有才" && NOT_LAST.has(given[1]!) && !GIVEN_CHARS.has(given[1]!))) continue;
    if ([...given].some((c) => !NAME_RULES.CJK.test(c) || NEVER.has(c)) || NAME_RULES.COMMON_WORDS.has(name) || NAME_RULES.COMMON_WORDS.has(name.slice(0, n + 1)) || NAME_RULES.COMMON_WORDS.has(given) || !stillLooksLikeName(name)) continue;
    const next = j < 0 ? "" : w[j]!.s;
    if (next.length === 1 && !AFTER_ONE.has(next) && !does) continue;
    if (ORG_NEXT.test(right) && !ORG_NEXT_SAFE.test(right)) continue;
    const common = [...given].filter((c) => GIVEN_CHARS.has(c)).length;
    const known = [...given].filter((c) => GIVEN_CHARS.has(c) || ALSO_GIVEN.has(c)).length;
    const apart = w[k]!.s.length === n; // 姓氏单独成一段
    const word = apart && w[k + 1]?.s.length === 2; // 名字正好是一个两字词（建国、志远）
    const weak = WEAK_SURNAME.has(surname);
    const named = left !== "" && NAMES_WHO.test(left) && (right === "" || AFTER_ONE.has(next) || does);
    if (g === 2) {
      // “帮苏刚写一份”：末字是下文的动词
      if (AFTER_ONE.has(given[1]!) && !GIVEN_CHARS.has(given[1]!) && !ALSO_GIVEN.has(given[1]!)) continue;
      if (common === 2 && apart && (!weak || says)) return name;
      if (common === 1 && apart && !word && !weak && ![...given].some((c) => NAME_RULES.STOP.has(c) && !ALSO_GIVEN.has(c))) return name;
      // 用字少见的，或姓和名的头一个字恰好也是个词（“唐国 / 栋”“史学 / 文”）：要有上下文
      if (known === 2 && (does || named) && (apart || common >= 1)) return name;
      // “尚文琳和汪英波在餐厅见面”：和它并列的那个是姓名
      if (common === 2 && says && /^[和与及同跟]/.test(right) && beside(body, w, end + 1)) return name;
      if (common >= 1 && apart && does && says) return name;
    } else if (!apart && common === 1 && (CALLED.test(left) || ((left === "" || NAMES_WHO.test(left)) && FATE.test(right)))) {
      return name; // 姓和单字名恰好拼成一个词（高峰、史浩、朱明）：只在说得很明白时认
      // 单字名，姓又常作普通字的（“受让方可要求”“何明确”）：点明了是人名才认
    } else if (apart && (common === 1 || n === 2 || known === 1) && says && (does || named) && (!weak || CALLED.test(left) || FATE.test(right) || (common === 1 && (left === "" || NAMES_WHO.test(left))))) return name;
  }
  return null;
}

/** 人名后面能接的：分句到头，或者一个虚词、动词。 */
const HINT_NEXT = /^(?:$|[的那这在和与及跟同是有没不还要会能可想被把向对给说称问答先又也都已未就去来从到让找发打签付收借欠买卖租写案等名本亲手])/;
/** 提示用：这些姓氏字当动词、量词、词尾更常见，要名字用字更像才提示。 */
const HINT_WEAK = new Set([..."付满解印段封高方金范云张劳"]);
/** 提示用：姓和单字名各不成词，但这些字作姓太少、作普通字太多，光凭用字不提示。 */
const LOOSE_NOT = new Set([..."付满解印封段成方安水平党商明皮盘路车向米于查"]);
/** 音译姓名常用的字。 */
const TRANSLIT = new Set([..."阿巴艾迪丽娜尔古力江买提吐逊木合卡热依布拉亚库尼扎西多吉才让旦增次仁旺洛桑卓玛央金姆格达瓦平措苏哈萨克斯塔汗孜别叶努沙来凯伊马穆罕默德麦麦米尔居尼亚孜玉散江约翰史密安东尼伯特莱恩罗伦大卫彼得杰维托里奥"]);
const HINT_BEFORE = new Set([..."着时有中后前上下那这就还又才也都等得在于成员回人者犯客长"]);
/** 提示用：人名前面还常有这些（替换那一支不看，单靠它们说明不了是人）。 */
const POINTS_AT = /(?:(?<!但|可|于|就|还|都|也|这|那|不|要|若|如|只|先|正|却|才)是|(?<!能|可|以|当|作)把|登记在|见过|查了?|(?<![违合预签])约了?|开庭|陪|派|让|由|[换改变]成了?|当时在场的有|问下|不是|就是|还是|打给|发给|转给|寄给|借给|答应|拜托|委托|约见|见到|碰到|找到|联系上)$/;
/** 只会让前面那个词显得是“东西”而不是人。 */
const THING_NEXT = /^(?:的(?:规定|约定|问题|方式|标准|条款|内容|范围|效力|金额|比例|程序|期限|依据|计算)|费|款|权|书|法|条|元|率|期|类|型|性|化|式|案由)/;
/**
 * 律师自己写的一句话里“像人名、又没换成代号”的词：只提示、不替换（V56 架构复评：另写的句子与名字里，漏认的一处都没提示）。
 * 比替换的那一支宽：姓氏字后面跟一到两个不成词的字，前后像是在说人就算。材料全文不用这一支——长文里误报太多，会把真正该看的埋掉。
 */
export function namesInSaying(text: string): { value: string; index: number }[] {
  const seg = chineseSegmenter();
  if (!seg) return [];
  const out: { value: string; index: number }[] = [];
  // 带间隔号的姓名（“阿依古丽·买买提”）：两边都得是音译常用的字，“条号·名称”之类不算
  const foreign = (x: string): boolean => [...x].filter((c) => TRANSLIT.has(c)).length * 2 >= [...x].length;
  for (const m of text.matchAll(/([一-龥]{2,8})[·•]([一-龥]{2,8})/g)) {
    const a = [2, 3, 4, 5, 6, 7, 8].map((k) => m[1]!.slice(-k)).filter((x) => foreign(x) && TRANSLIT.has(x[0]!)).at(-1);
    const b = /^./.test(m[2]!) ? [...m[2]!].findIndex((c) => !TRANSLIT.has(c)) : -1;
    const tail = b === -1 ? m[2]! : m[2]!.slice(0, b);
    if (a && tail.length >= 2) out.push({ value: `${a}${m[0][m[1]!.length]}${tail}`, index: m.index! + m[1]!.length - a.length });
  }
  for (const m of text.matchAll(/[一-龥0-9０-９A-Za-z]{2,160}/g)) {
    const body = m[0];
    const w = [...seg.segment(body)].map((x) => ({ at: x.index, s: x.segment }));
    for (let k = 0; k < w.length; k++) {
      const v = maybeAt(body, w, k);
      if (!v) continue;
      const index = m.index! + w[k]!.at;
      if (!out.some((x) => x.index < index + v.length && index < x.index + x.value.length)) out.push({ value: v, index });
      const past = w[k]!.at + v.length;
      while (k + 1 < w.length && w[k + 1]!.at < past) k++;
    }
  }
  return out;
}
function maybeAt(body: string, w: readonly Word[], k: number): string | null {
  const at = w[k]!.at;
  const n = surnameAt(body, at);
  const left = body.slice(0, at);
  if (n === 0 || w[k]!.s.length > n + 2 || COUNT_BEFORE.test(left)) return null;
  const surname = body.slice(at, at + n);
  if (n === 1 && PREP_SURNAME.has(surname) && left !== "") return null;
  const rare = n === 1 && NOT_SURNAME.has(surname); // “管桂芝、连大海”：名字两个字都得像名字
  const prev = k > 0 ? w[k - 1]!.s : "";
  if (prev.length === 1 && !BEFORE_ONE.has(prev) && !HINT_BEFORE.has(prev)) return null;
  const says = left === "" || SAYS_WHO.test(left) || POINTS_AT.test(left);
  if (n === 1 && TAIL_SURNAME.has(surname) && !says) return null;
  const weak = rare || WEAK_SURNAME.has(surname) || HINT_WEAK.has(surname);
  for (const g of rare ? [2] : [2, 1]) {
    const end = at + n + g;
    if (end > body.length) continue;
    const right = body.slice(end);
    const given = body.slice(at + n, end);
    const name = surname + given;
    const does = PERSON_DOES.test(right);
    const j = w.findIndex((x) => x.at === end);
    if (right !== "" && j < 0 && right[0] !== "的" && !(does && GLUED.has(right[0]!))) continue;
    if ([...given].some((c) => !NAME_RULES.CJK.test(c) || NEVER.has(c)) || NOT_GIVEN_WORDS.has(given)) continue;
    if (NAME_RULES.COMMON_WORDS.has(name) || NAME_RULES.COMMON_WORDS.has(name.slice(0, n + 1)) || NAME_RULES.COMMON_WORDS.has(given) || !stillLooksLikeName(name)) continue;
    if (g === 2 && NOT_LAST.has(given[1]!) && !GIVEN_CHARS.has(given[1]!)) continue;
    if (THING_NEXT.test(right) || (ORG_NEXT.test(right) && !ORG_NEXT_SAFE.test(right))) continue;
    // 前面点明了在说人（“联系、写给、跟”），后面接什么都算；分句开头的，后面得像是接在人名后面
    const whole = w[k]!.s.length > n; // 姓和名（或头一个字）拼成了一个词
    const nameish = [...given].filter((c) => GIVEN_CHARS.has(c) || ALSO_GIVEN.has(c)).length;
    // 姓和名的每个字都没拼成词，用的又都是名字用字：这本身就够提示了，不看前后
    // “章一直锁在抽屉里”：后面两个字自己是个词，用字又不像名字
    if (!whole && g === 2 && w[k + 1]?.s === given && nameish < 2) continue;
    const loose = !whole && nameish === g && !rare && !LOOSE_NOT.has(surname) && !(g === 1 && AFTER_ONE.has(given));
    if (loose) return name;
    if (!does && !HINT_NEXT.test(right) && !(left !== "" && says)) continue;
    if (rare && (whole || nameish < 2 || !(says || does))) continue;
    if (g === 2) {
      // 点明了在说人，后面三个字又各不成词（“写给段晓北的函”“法务岑伯年让我们……”）
      if (!whole && says && (nameish > 0 || (left !== "" && !weak)) && w[k + 1]!.s.length === 1 && !AFTER_ONE.has(given[1]!)) return name;
      // 三个字各不成词，或者名字正好是个词：前后要有一边像是在说人
      if (whole ? nameish === 2 && says && (does || left !== "") : (nameish === 2 && (!weak || says)) || (nameish === 1 && (says || does) && !weak) || (says && does)) return name;
    } else if (whole ? nameish === 1 && !weak && says && (does || right === "") && left !== "" : nameish === 1 ? (weak ? says && does : says || does) : says && (does || left !== "") && !weak) return name;
  }
  return null;
}

/** 从 at 起是不是一个认得出的姓名（连词后面那一个）。 */
function beside(body: string, w: readonly Word[], at: number): boolean {
  const k = w.findIndex((x) => x.at === at);
  return k >= 0 && nameAt(body, w, k) !== null;
}
