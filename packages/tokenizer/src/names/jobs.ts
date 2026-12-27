/** 职务、岗位、部门称谓之后的姓名，以及“全名（以下简称……）”。 */
import { surnameAt } from "../surnames.ts";
import { wordAt } from "../word-bound.ts";
import { FUNCTION_SURNAMES, COMMON_WORDS, ROLE_FOLLOW_WORDS, ROLE_FOLLOW_PHRASES, CJK, BOUNDARY, givenOk, strongGivenOk, GIVEN_CHARS, NAME_DELIM, ORG_TAIL, ORG_AFTER } from "./words.ts";
import { AFTER_NAME_WORDS, RIGHT_ANCHORS } from "./read.ts";
import { PURE_SURNAMES, stillLooksLikeName } from "./evidence.ts";
import { NOT_NAME_TAIL } from "./headers.ts";
import { nicknameSurname } from "./nicknames.ts";

// ── 职务、岗位、部门之后的姓名；“全名（以下简称“赵姐”）”（第 74 批 FX6）──────────────

/**
 * 职务、岗位与部门称谓（之后跟姓名）。第 74 批真实端到端验收 A P1-1：材料“甲方仓库管理员赵丽娟（以下简称“赵姐”）负责现场签收”
 * “乙方业务员孙浩然电话核实”“甲方采购部 王晓雯 整理”里的三人（连同“赵姐”）以真名发给了模型，二次检测也是空的——
 * 角色词表只有诉讼、合同与公司治理角色（ROLE_CUES 自第一版起未收岗位与部门，不是回退），称谓表只收“先生、律师……”。
 * 这些词也常接普通词（“业务员提成”“会计核算”“司机师傅”“采购部门”“管理员权限”），比角色词收得严（见 jobNameAt）；
 * “经理、总经理、员工、职工、联系人、负责人”已在角色词里，不重复。
 */
const JOB_CUES = [
  // 岗位（X员、X工、X师）
  "管理员", "业务员", "销售员", "营业员", "收银员", "采购员", "仓管员", "保管员", "库管员", "质检员", "检验员", "调度员", "统计员", "核算员",
  "出纳员", "记账员", "资料员", "跟单员", "理货员", "收货员", "送货员", "快递员", "配送员", "押运员", "驾驶员", "保洁员", "保安员", "服务员",
  "操作员", "技术员", "施工员", "安全员", "文员", "职员", "店员", "操作工", "维修工", "搬运工", "装卸工",
  "工程师", "设计师", "会计师", "厨师",
  // 职务
  "司机", "保安", "门卫", "会计", "出纳", "主管", "店长", "厂长", "部长", "组长", "班长", "领班", "秘书长", "秘书", "助理", "专员", "法务", "财务", "监理",
  "护士长", "护士", "主任",
  // V57 真实判决书量化：“安排项目总监邹砚汀、项目经理陈岳”——总监一类没列（“王总监”的称呼读法另有一支，不受影响）
  "项目总监", "技术总监", "销售总监", "财务总监", "运营总监", "市场总监", "产品总监", "设计总监", "商务总监", "客户总监", "法务总监", "人事总监", "行政总监", "人力资源总监",
  // 顾问、副总（“技术顾问江晓彤及公司副总贺望舒”）
  "财务顾问", "技术顾问", "业务顾问", "实施顾问", "法律顾问", "项目顾问", "高级顾问", "资深顾问", "首席顾问", "咨询顾问", "副总",
  // 部门
  "采购部", "销售部", "财务部", "人事部", "人力资源部", "法务部", "行政部", "技术部", "工程部", "市场部", "质检部", "质量部", "品质部", "物流部",
  "仓储部", "生产部", "客服部", "运营部", "综合部", "业务部", "研发部", "审计部", "营销部", "风控部", "合规部",
  "采购科", "财务科", "保卫科", "人事科", "财务处", "人事处", "保卫处",
];
const JOB_RE = new RegExp(`(?:${JOB_CUES.slice().sort((a, b) => b.length - a.length).join("|")})`, "g");
/** 只用来称呼人的职务；“财务、法务、会计、监理、采购部”也指部门或工作，后面常接普通词。 */
const PERSON_JOB = /(?:长|员|工|师|秘书|司机|保安|门卫|领班|助理|总监|顾问|副总)$/;
/** 称谓前一个字与它组成别的词时不算（“公司机构”“确保安全”“司法务必”“上司机关”）。 */
const JOB_LEFT_NOT: Readonly<Record<string, string>> = { 副总: "正", 司机: "公上", 保安: "确担治", 法务: "司执" };
/** 称谓延长成另一个词（“部门”“会计师”“司机师傅”）：其后的字不作姓氏读。 */
const JOB_EXTEND = new Set([..."门师"]);
/** 职务之后直接接时不作姓氏读的字：连词、介词、情态字与时间副词（“业务员向客户”“会计应当”“司机曾表示”“主管全面负责”）。 */
const JOB_SKIP_SURNAMES = new Set([...FUNCTION_SURNAMES, ..."曾都还尚常时全原另正即亦再均共"]);
/** 常紧跟在人名后、首字不在 NAME_DELIM 里的词（“孙浩然电话核实”“赵丽娟负责签收”“王晓雯 整理”）。 */
const JOB_NAME_FOLLOW = [
  "负责", "电话", "核实", "核对", "联系", "经手", "经办", "办理", "整理", "送货", "发货", "驾驶", "驾车", "开车", "当场", "当日", "当天", "当时", "当面", "当即",
  "通过", "填写", "制作", "记录", "审核", "审批", "登记", "盘点", "验收", "清点", "答复", "发送", "询问", "通知", "处理", "微信", "短信", "邮件", "手机",
  "本人", "一人", "二人", "两人", "带领", "前往", "到场", "到达", "赶到", "接收", "接待", "接到", "拿走", "发现", "看到", "听到", "指示", "安排", "解释",
  "透露", "声明", "书面", "口头", "先后", "多次", "均", "核算", "电联", "致电", "来电",
  // 姓名后接职务（“法务部赵启明总监”）
  "总监", "经理", "主任", "主管", "部长", "科长", "处长", "组长", "助理", "专员", "师傅",
];
/** 常紧跟在人名后的单字动词（“给财务陶敏看，”“管理员张明登录”“陶敏随后”）：作右边界；也不作两字名的末字（宁可取短）。 */
const JOB_AFTER_CHARS = new Set([..."看讲问听找见到来去回登随带拿发打叫让陪催派"]);
/**
 * 常作词头的姓氏（成功、修正、任意、查明、公文、权威、简明、单独、文明、于是……）：职务后只有“姓氏 + 一个字”时不直接认，交二次检测；
 * 三字名（“业务员方承泽，”）照常认。表外的常见姓氏（王、李、张、孙、赵……）两字名照常认（“会计王磊签字”）。
 * 依据：仓库里的研究文档、方法正文与法规库全文中“姓氏字 + 常见名字用字”的高频二字组（≥15 次）逐个看过，词头型的姓氏收在这里。
 */
export const JOB_AMBIGUOUS_SURNAMES = new Set([..."成修任来查权游利明易付范管单项束衡云国区元但段文金师华公计于景浦宁冷施商司费安位信简盖索盘关解南丰闭乐智容相凌雷万全原向应和平高方"]);
/** 职务之后形似姓名的常用词（“发给管理员明文”“管理员成功登录”“会计查明，”）。 */
const JOB_NOT_NAMES = new Set([
  "明文", "明码", "明示", "明细", "明明", "全称", "原文", "原件", "乐意", "成功", "成文", "修正", "任意", "权威", "查明", "公文", "公正", "简洁", "简明",
  "冷静", "丰富", "相信", "智力", "凌晨", "国庆", "文明", "高亮", "高新", "安卓", "宁夏", "浦东", "南海", "雷达",
]);
/** 二次检测的宽读法不收地名开头（“保安黄山景区”“司机江阴市”）。 */
const PLACE_TAIL = /^[一-龥]{0,2}?(?:省|市|县|区|镇|乡|村|景区|机场|车站|广场|小区|花园|大道|大街)/;
/** 名字末字与其后的字组成常用词（“主任卫新明确表示”的“明确”）：末字不归名字。 */
const splitsWord = (c: string, next: string): boolean => {
  const w = c + next;
  return COMMON_WORDS.has(w) || ROLE_FOLLOW_WORDS.has(w) || AFTER_NAME_WORDS.has(w) || JOB_NAME_FOLLOW.includes(w) || RIGHT_ANCHORS.some((a) => a.startsWith(w));
};

/**
 * 职务、岗位、部门称谓之后从 j 起的姓名（姓氏 + 1–2 字）；不是返回 null。比角色词那一支（readName）严：
 * - 名字须含常见名字用字（GIVEN_CHARS），整段与名字部分都不是常用词、退役值、合同用语开头；
 * - 姓氏位置不是连词、介词、情态与时间副词（JOB_SKIP_SURNAMES；写明冒号的除外）；词头型姓氏（JOB_AMBIGUOUS_SURNAMES）只认三字名；
 * - `rule`（规则识别，直接替换）：姓名右边须是标点、空白、文末、代号或遮盖，或 NAME_DELIM 里的字、言语动词、称谓、JOB_NAME_FOLLOW 里的词；
 *   `suspect`（二次检测，只提示）：另收词头型姓氏的两字名（右边界清楚时）与其余姓氏不论右边界的读法。
 * - `follow`（第 75 批 S-7，并列与“与某某签约”两支用）：另算作右边界的词（“协商”“签约”……）；两字名的末字与其后的字是这些词的开头时取短的读法。
 * 纯函数；candidates.ts 复用。
 */
export function jobNameAt(text: string, j: number, colon: boolean, mode: "rule" | "suspect", follow: readonly string[] = [], person = false): string | null {
  const s = surnameAt(text, j);
  if (s === 0) return null;
  if (s === 1 && JOB_SKIP_SURNAMES.has(text[j]!) && !colon) return null;
  const head = text.slice(j, j + 2);
  if (COMMON_WORDS.has(head) || ROLE_FOLLOW_WORDS.has(head) || ROLE_FOLLOW_PHRASES.test(text.slice(j, j + 8))) return null;
  // 职务后接的是动词，不是姓名（“工作人员陈述”“会计确认”）
  if (RIGHT_ANCHORS.some((w) => text.startsWith(w, j))) return null;
  const ambiguous = s === 1 && JOB_AMBIGUOUS_SURNAMES.has(text[j]!);
  // 词头型姓氏的两字名，另有一处佐证就直接认（V56 真实访谈纪要：“老施（厂长施锐）”“厂长施锐（2018 年入职”以真名发给了模型）：
  // 只称呼人的职务后面、右边就是括号；或同一份文字里有同姓的称呼（老施、施总）
  const nick = ambiguous && person && new RegExp(`(?:^|[^一-龥]|[是叫跟和找请给问由让把])(?:[老小]${text[j]}|${text[j]}[总工姐哥])`).test(text);
  // 先找规则能认的读法；二次检测再退一步：词头型姓氏的两字名（右边界清楚时）、其余姓氏不论右边界
  for (const pass of mode === "rule" ? (["rule"] as const) : (["rule", "loose"] as const)) {
    for (const g of [2, 1]) {
      const given = text.slice(j + s, j + s + g);
      if (given.length !== g || ![...given].every((c) => CJK.test(c))) continue;
      const at = j + s + g;
      const after = text[at] ?? "";
      if (/[0-9A-Za-z]/.test(after)) continue;
      const hard = after === "" || BOUNDARY.test(after) || after === "〔" || !CJK.test(after);
      // 右边是标点、空白或文末时，名字里可以有一个常作名字用字的功能字（“业务员方承泽，”的“承”），同角色词写明冒号的口径
      if (!(givenOk(given, hard) || (hard && strongGivenOk(given)))) continue;
      // 名字用字不常见的：只称呼人的职务后面、右边断得开、姓几乎只作姓用、名字又不是一个词，也认（“项目总监邹砚汀、”，V57）
      if (![...given].some((c) => GIVEN_CHARS.has(c)) && !(person && hard && g === 2 && PURE_SURNAMES.has(text[j]!) && wordAt(given, 0) === "")) continue;
      if (COMMON_WORDS.has(text.slice(j + s, j + s + 2)) || NOT_NAME_TAIL.has(given.at(-1)!)) continue;
      // 两字名的末字是常接在人名后的单字动词，或与其后的字组成常用词：取短的读法
      if (g === 2 && (JOB_AFTER_CHARS.has(given[1]!) || (!hard && (splitsWord(given[1]!, after) || follow.some((w) => w.startsWith(given[1]! + after)))))) continue;
      const name = text.slice(j, at);
      if (JOB_NOT_NAMES.has(name) || !stillLooksLikeName(name)) continue;
      const bounded =
        hard || NAME_DELIM.has(after) || JOB_AFTER_CHARS.has(after) || RIGHT_ANCHORS.some((w) => text.startsWith(w, at)) || JOB_NAME_FOLLOW.some((w) => text.startsWith(w, at)) || follow.some((w) => text.startsWith(w, at));
      const backed = person && hard && (nick || /[（(）)]/.test(after)) && [...given].some((c) => GIVEN_CHARS.has(c));
      if (pass === "rule" && (!bounded || (g === 1 && ambiguous && !colon && !backed))) continue;
      if (pass === "loose" && ((ambiguous && !bounded) || PLACE_TAIL.test(text.slice(j + s, j + s + 6)))) continue;
      // 机构名的开头（“业务员张家港市……有限公司”）
      if (!hard && !NAME_DELIM.has(after) && ORG_TAIL.test(text.slice(j))) continue;
      if (ORG_AFTER.test(text.slice(at))) continue;
      return name;
    }
  }
  return null;
}

/** 文本中每处职务、岗位、部门称谓之后姓名的起点与“写明冒号”标记（规则识别与二次检测共用）。纯函数。 */
export function jobCueStarts(text: string): { at: number; colon: boolean; person: boolean }[] {
  const out: { at: number; colon: boolean; person: boolean }[] = [];
  JOB_RE.lastIndex = 0;
  for (const m of text.matchAll(JOB_RE)) {
    const end = m.index! + m[0].length;
    const left = JOB_LEFT_NOT[m[0]];
    if (left && m.index! > 0 && left.includes(text[m.index! - 1]!)) continue;
    if (JOB_EXTEND.has(text[end] ?? "")) continue;
    // 只跳过半角空白、制表与冒号（遮盖用全角空格，不能跨过已遮盖的代号去读后面的字）
    let j = end;
    while (j < end + 3 && /[ \t：:]/.test(text[j] ?? "")) j++;
    out.push({ at: j, colon: /[：:]/.test(text.slice(end, j)), person: PERSON_JOB.test(m[0]) });
  }
  return out;
}

export function jobTitleNames(text: string, out: Set<string>): void {
  for (const { at, colon, person } of jobCueStarts(text)) {
    const name = jobNameAt(text, at, colon, "rule", [], person);
    if (name) out.add(name);
  }
}

/**
 * “全名（以下简称“赵姐”）”“周卫东（甲方原物流主管，以下简称“老周”）”：简称是昵称形态（老X、小X、X姐、X哥、X总、X工……），
 * 括号前紧挨着的 2～4 字与它同姓、像姓名时，前面的是自然人全名——即使全名前没有角色、职务词（第 74 批 FX6）。
 * 简称本身随后由第 7 步（findNicknames）按已知姓氏识别，同一份材料里此后单独出现的“赵姐”也换。
 */
export const NICK_DEFINED_RE = /[（(](?:[^（）()\n]{0,30}?[，,；;、]\s*)?(?:以下简称为?|以下称为?|下称|下文简称|简称)\s*[：:]?\s*[“"‘'「『]([^”"’'」』\s]{2,6})[”"’'」』]/g;
export function definedNicknameNames(text: string, out: Set<string>): void {
  NICK_DEFINED_RE.lastIndex = 0;
  for (const m of text.matchAll(NICK_DEFINED_RE)) {
    const surname = nicknameSurname(m[1]!);
    if (!surname) continue;
    let k = m.index!;
    while (k > 0 && /[ \t]/.test(text[k - 1]!)) k--;
    for (const g of [2, 1]) {
      const j = k - surname.length - g;
      if (j < 0 || text.slice(j, j + surname.length) !== surname || surnameAt(text, j) !== surname.length) continue;
      const given = text.slice(j + surname.length, k);
      if (!(givenOk(given, true) || strongGivenOk(given)) || NOT_NAME_TAIL.has(given.at(-1)!)) continue;
      const name = text.slice(j, k);
      if (COMMON_WORDS.has(name.slice(0, 2)) || !stillLooksLikeName(name)) continue;
      out.add(name);
      break;
    }
  }
}
