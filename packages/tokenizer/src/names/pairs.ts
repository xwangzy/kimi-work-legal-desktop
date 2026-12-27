/** “与某某签约”这类共同行为，以及并列在已知姓名后面的姓名。 */
import { ORG_AFTER } from "./words.ts";
import { NICK_DEFINED_RE, jobNameAt } from "./jobs.ts";
import { nicknameSurname } from "./nicknames.ts";
import { stillLooksLikeName } from "./evidence.ts";
import { ROLE_START } from "./headers.ts";

// ── 并列姓名；“与 / 和 / 同 / 跟 + 姓名 + 共同行为”（第 75 批 S-7）──────────────

/**
 * 与他人一起做的事（第 75 批 S-7）。第 74 批安全审查第三轮（SR3-P3，既有漏抓）：没有当事人词典时，“保安张伟、李娜在场”里顿号后的“李娜”、
 * “上海云启科技有限公司（以下简称“云启”）与刘建国签约”里的“刘建国”以真名发给了模型——角色词、称谓、言语动词、职务几支都不覆盖
 * “姓名、姓名”与“与某某签约”（言语动词表只有“签署、签字、签名”，没有“签约、签订、协商”）。
 * 只收以对方为共同行为人的动作（“与 X 签约 / 协商 / 见面 / 结婚”），不收单方动作（支付、承担……）与“之间、存在”这类关系词
 * （“郑州与许昌之间”“与江南存在差异”的另一方常是地名、事物）。
 * 不收“生育”：“与王建生育有一子”分不清“王建 + 生育”还是“王建生 + 育有”，只收“育有”。
 */
const PAIR_ACTIONS = [
  "签约", "签订", "签署", "签了", "订立", "订了", "约定", "协商", "商定", "商议", "商谈", "洽谈", "谈判", "磋商", "见面", "会面", "会谈", "面谈",
  "通话", "通电话", "联系", "联络", "沟通", "交涉", "达成", "发生", "建立", "解除", "终止", "合作", "合伙", "共同", "一起", "对账", "结算", "和解",
  "结婚", "登记结婚", "离婚", "同居", "订婚", "恋爱", "育有",
];
/** 姓名与共同行为之间允许的副词、方式词（“与王芳口头约定”“与刘建国多次协商”“与王芳同时签署”）。 */
const PAIR_ADVERBS = ["曾经", "曾", "已经", "已", "又", "还", "也", "另行", "再次", "多次", "同时", "分别", "口头", "书面", "当面", "私下", "电话", "微信", "短信"];
/** 读名时另算作右边界的词。 */
const PAIR_FOLLOW = [...PAIR_ACTIONS, ...PAIR_ADVERBS];
const PAIR_ACTION_ALT = PAIR_ACTIONS.slice().sort((a, b) => b.length - a.length).join("|");
const PAIR_CLAUSE = "[^，,。；;！!？?：:\\n]";
/**
 * 姓名右边：共同行为（可带一个副词）；或“于 + 日期 …… 共同行为”（“与刘建国于 2025 年 3 月签订”）；或“就 …… 共同行为”（“与王芳就还款事宜达成一致”）。
 * 后两种中间不跨分句标点。
 */
const PAIR_RIGHT = new RegExp(
  `^(?:(?:${PAIR_ADVERBS.slice().sort((a, b) => b.length - a.length).join("|")})?(?:${PAIR_ACTION_ALT})` +
    `|于\\s*(?:\\d{2,4}\\s*年|\\d{1,2}\\s*月|[〇零○一二三四五六七八九十]{2,4}\\s*年|同日|当日|次日|当天|同年|次年|当年)${PAIR_CLAUSE}{0,24}?(?:${PAIR_ACTION_ALT})` +
    `|就${PAIR_CLAUSE}{1,24}?(?:${PAIR_ACTION_ALT}))`,
);
/** 这些字之后的“同 / 和 / 与 / 跟”是词的一部分（合同、共同、温和、参与、鞋跟……），不是介词、连词。 */
const PAIR_LEFT_NOT: Readonly<Record<string, string>> = { 同: "合共相不认赞等混如胡雷大一", 和: "温总缓柔附暖调饱共讲随平祥谦违", 与: "参给授赋", 跟: "高鞋脚后" };
/** 并列：已识别的姓名之后（可隔一个括注）接这些，再接一个姓名。 */
const ENUM_SEP = /^(?:、|以及|和|及|与)[ \t]*/;

/** 姓名紧跟着行业词或组织形式（“吉利控股集团”“苏宁易购”“康佳集团”）。 */
const ORG_INDUSTRY_AFTER = /^(?:控股|集团|科技|实业|贸易|商贸|汽车|电器|电子|电气|投资|置业|地产|物流|网络|信息|技术|易购|体育|服饰|食品|医药|化工|机械|建设|工程|国际|股份|有限)/;
/** 简称定义前面是机构全称。 */
const ORG_FORM_END = /(?:公司|集团|企业|事务所|银行|分行|支行|合作社|中心|医院|学校|大学|学院|研究院|研究所|委员会|厂|店|合伙[）)])\s*$/;

/** 姓名紧跟着“省、市、县”（“许昌市”“岳阳县”；“市场、市民、县城”之类除外）。 */
const PLACE_AFTER = /^[省市县](?![场民面值价城])/;

/**
 * 同一段文字里它是机构或地名的写法（后接行业词、组织形式、“市 / 县”，或是机构全称的简称）：这两支不认（宁可交给当事人词典与二次检测）。纯函数。
 */
let evidence: { text: string; seen: Map<string, boolean> } = { text: "", seen: new Map() };
function notPersonEvidence(text: string, name: string, orgAliases: ReadonlySet<string>): boolean {
  if (orgAliases.has(name)) return true;
  // 同一段里同一个名字只查一遍（一份名单里反复出现的名字，原来每次都从头扫全文）
  if (evidence.text !== text) evidence = { text, seen: new Map() };
  let hit = evidence.seen.get(name);
  if (hit === undefined) evidence.seen.set(name, (hit = lookForOrg(text, name)));
  return hit;
}
function lookForOrg(text: string, name: string): boolean {
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
    const tail = text.slice(i + name.length, i + name.length + 8);
    if (ORG_AFTER.test(tail) || ORG_INDUSTRY_AFTER.test(tail) || PLACE_AFTER.test(tail)) return true;
  }
  return false;
}

/** 文中机构全称的简称（“上海云启科技有限公司（以下简称“云启”）”的“云启”）。纯函数。 */
export function orgDefinedAliases(text: string): Set<string> {
  const out = new Set<string>();
  NICK_DEFINED_RE.lastIndex = 0;
  for (const m of text.matchAll(NICK_DEFINED_RE)) if (ORG_FORM_END.test(text.slice(Math.max(0, m.index! - 40), m.index!))) out.add(m[1]!);
  return out;
}

/** 并列与共同行为两支的读名：同职务那一支的规则读法（jobNameAt），另以共同行为作右边界；同一段里是机构、地名的不认。 */
function pairNameAt(text: string, j: number, orgAliases: ReadonlySet<string>): string | null {
  const name = jobNameAt(text, j, false, "rule", PAIR_FOLLOW);
  return name && !notPersonEvidence(text, name, orgAliases) ? name : null;
}

/**
 * “与 / 和 / 同 / 跟 + 姓名 + 共同行为”：“（以下简称“云启”）与刘建国签约”“甲方与王芳于 2025 年 3 月签订”“与李娜见面”。
 * 左边是介词、连词（不是“合同、共同、参与、温和”的末字），右边是 PAIR_RIGHT；姓名读法同职务那一支（JOB_SKIP_SURNAMES、词头型姓氏只认三字名、
 * 须含常见名字用字、常用词与退役值不认），所以“与公司签约”“与原告协商”“与银行签订”“与高新区管委会联系”“与王府井签约”不认。
 */
export function pairedActionNames(text: string, out: Set<string>, orgAliases: ReadonlySet<string>): void {
  for (const m of text.matchAll(/[与和同跟]/g)) {
    const p = m.index!;
    if (p > 0 && PAIR_LEFT_NOT[m[0]]!.includes(text[p - 1]!)) continue;
    let j = p + 1;
    while (j < p + 3 && /[ \t]/.test(text[j] ?? "")) j++;
    const name = pairNameAt(text, j, orgAliases);
    if (name && PAIR_RIGHT.test(text.slice(j + name.length, j + name.length + 48))) out.add(name);
  }
}

/**
 * 并列：已识别的姓名（本段规则识别的，或当事人词典、令牌表在本段的命中位置 `anchors`）之后，可隔一个括注，接“、 / 以及 / 和 / 及 / 与”，
 * 再接一个像姓名的词——“保安张伟、李娜在场”“司机刘建国和王芳当场表示”“张伟（保安）、李娜（保洁）”。新认出的姓名同样作为后面并列项的锚点。
 * 下一项以角色词开头的交给角色词那一支；读法同 pairNameAt，所以“合同、协议”“原告、被告”“甲方、乙方”（前项不是已识别姓名）与“张伟、王总”“张伟、公司”不认。
 */
export function enumeratedNames(text: string, out: Set<string>, anchors: readonly { start: number; end: number }[], orgAliases: ReadonlySet<string>): void {
  const ends: number[] = anchors.map((a) => a.end);
  const pushAll = (n: string) => {
    for (let i = text.indexOf(n); i >= 0; i = text.indexOf(n, i + 1)) ends.push(i + n.length);
  };
  for (const n of out) if (nicknameSurname(n) === null && stillLooksLikeName(n)) pushAll(n);
  const seen = new Set<number>();
  // 每个位置只看一次；新认出的姓名才追加它的出现位置，所以必然结束
  while (ends.length > 0) {
    let k = ends.pop()!;
    if (seen.has(k)) continue;
    seen.add(k);
    if (text[k] === "（" || text[k] === "(") {
      const close = text.slice(k, k + 22).search(/[）)]/);
      if (close < 0) continue;
      k += close + 1;
    }
    const sep = ENUM_SEP.exec(text.slice(k, k + 6));
    if (!sep) continue;
    const j = k + sep[0].length;
    if (ROLE_START.test(text.slice(j))) continue;
    const name = pairNameAt(text, j, orgAliases);
    if (!name) continue;
    if (!out.has(name)) {
      out.add(name);
      pushAll(name);
    } else ends.push(j + name.length);
  }
}
