/** 词典与令牌表里的姓名在全文再匹配一遍。 */
import { softenSingleBreaks, shapeFold, VariantMatcher } from "../variants.ts";
import type { Hit } from "../patterns.ts";
import { NAME_DELIM, FUNCTION_BEFORE, CJK, FUNCTION_SURNAMES, GIVEN_NOT } from "./words.ts";
import { insideOtherWords } from "./evidence.ts";

/**
 * 同一段文字里它直接接着机构组织形式（“国禾汽车集团有限公司”“东岳律师事务所”“国禾公司”）：是机构字号，不是姓名
 * （第 78 批盲评 T3：判决主文“由被告国禾负担”一类写法在 OCR 断行处把字号认成姓名，诉讼全景写成“自然人汽车集团”）。
 * 中间只允许不含介词、助词的至多 6 个汉字（“张三的有限公司”“张三在北京设立有限公司”不算）。纯函数。
 */
// 字号后面括注地名的（“某某云（外地）科技有限公司”）、合伙企业（“某某企业管理咨询合伙企业”）一样（V57）
const ORG_NAME_AFTER = /^(?:公司|企业管理|合伙企业|(?:[（(][一-龥]{2,4}[）)])?([一-龥]{0,6}?)(?:(?:律师|会计师)事务所|有限责任公司|股份有限公司|有限公司|集团|合伙企业))/;
/**
 * 字号里带“和、同”的公司（“云溪和济门诊管理有限公司”“安泰和盛贸易有限公司”）：把“和”当连接词，前两个字就成了一个人（V57 采购合同真实任务：
 * 我方客户的名称在修订稿里被改成了“和济门诊管理有限公司”）。“和”后面只剩一个字就是行业词的，那个字撑不起一家公司的字号，“和”是字号里的字；
 * 后面自成一家公司的（“王建国和云州澄屿信息技术有限公司”）照旧当成一个人和一家公司。
 */
/** “刘芳与原餐饮管理公司”“刘芳和该贸易公司”：指代、区划、序号、称呼的字不是字号，前面的是人（架构第六轮 C1：这种写法把整份材料里的人名都放过了）。 */
const POINTING = "该其原本某新各两我你您他她它另此这那每何贵敝前现后老旧多几数同一二三四五六七八九十省市县区镇村乡州大小甲乙丙丁戊外";
const TRADE =
  "控股|集团|科技|实业|贸易|商贸|工贸|汽车|电器|电子|电气|电力|投资|置业|地产|房地产|物业|物流|运输|供应链|网络|信息|软件|智能|数码|通信|技术|体育|服饰|服装|纺织|食品|餐饮|酒店|旅游|农业|医药|药业|制药|生物|医疗|门诊|诊所|健康|化工|化学|材料|金属|钢铁|五金|精密|机械|机电|设备|仪器|建设|建筑|装饰|工程|家居|家具|印刷|包装|塑料|橡胶|玻璃|陶瓷|环保|能源|新能源|教育|文化|传媒|广告|咨询|管理|服务|资产|基金|保险|商业|百货|超市|国际|进出口|发展|企业";
const FIRM_WITH_AND = new RegExp(`^[和同与及合](?![${POINTING}])[一-龥](?:${TRADE})[一-龥（）()]{0,14}?(?:公司|集团|合伙企业|事务所|医院|厂|店)`);
/** 从“和”字起的这一段，是同一个公司字号里接着的字（“和济门诊管理有限公司”），不是另起一家。 */
export const firmGoesOn = (tail: string): boolean => FIRM_WITH_AND.test(tail.slice(0, 24));
export function orgNameElsewhere(text: string, name: string): boolean {
  const tails: string[] = [];
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
    const m = ORG_NAME_AFTER.exec(text.slice(i + name.length, i + name.length + 16));
    if (m && ![...(m[1] ?? "")].some((c) => NAME_DELIM.has(c) || FUNCTION_BEFORE.has(c))) return true;
    tails.push(text.slice(i + name.length, i + name.length + 24));
  }
  // “云溪和济”每一处都是公司字号（简称“云溪和济”、地名“云溪市”也算）才不当人名：有一处像在说人，就按人换
  const firm = new Set(tails.filter(firmGoesOn).map((t) => t.slice(0, 2)));
  return firm.size > 0 && tails.every((t) => firm.has(t.slice(0, 2)) || PLACE_AFTER.test(t));
}
const PLACE_AFTER = /^[省市县区镇乡州]/;

/**
 * 这个“姓名”是不是折行拆出来的（V57）：它的每一处都挨着折行，接回之后要么后面紧跟机构的组织形式，要么头一个字和上一行末字是一个词（双方、各方）。
 * 有一处不挨着折行就不算。纯函数；joined 是 joinWrappedLines 的结果。
 */
export function splitByWrap(text: string, joined: string, name: string): boolean {
  let hits = 0;
  let head = 0; // 顶在折行后的行首、右边还连着字
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
    if (text[i - 1] !== "\n" && !/^\r?\n/.test(text.slice(i + name.length, i + name.length + 2))) return false;
    hits += 1;
    if (text[i - 1] === "\n" && CJK.test(text[i + name.length] ?? "")) head += 1;
  }
  if (hits === 0) return false;
  // “乙方⏎应补足赔偿”“董事⏎应回避表决”：行首是唯一的依据，接回之后不认，就不是姓名
  if (head === hits && FUNCTION_SURNAMES.has(name[0]!)) return true;
  const all = [...joined.matchAll(new RegExp(`([一-龥]?)${name}`, "g"))];
  return all.length > 0 && all.every((m) => GIVEN_NOT.has(m[1]! + name[0]!) || ORG_NAME_AFTER.test(joined.slice(m.index! + m[0].length, m.index! + m[0].length + 16)));
}

/** 词典匹配（长者优先，不重叠）。 */
export function matchDictionary(
  text: string,
  entries: readonly { value: string; category: "person" | "org" }[],
  taken: { start: number; end: number }[],
  source: Hit["source"],
  /** 规则认出来的（不是律师登记的）：跨在两个词之间的不换。 */
  weak?: ReadonlySet<string>,
): Hit[] {
  // 容忍写法变体（审查 S4-02：全角、繁体、插入空白与零宽字符）；命中记规范写法，替换原文中实际出现的一段
  const byValue = new Map<string, "person" | "org">();
  for (const e of entries) if (!byValue.has(e.value)) byValue.set(e.value, e.category);
  const hits: Hit[] = [];
  // 单个折行视同插入字符（终核 S4-27）；空行、制表与编号前的换行仍是硬边界
  for (const m of matcherFor([...byValue.keys()]).find(softenSingleBreaks(text))) {
    if (taken.some((t) => m.start < t.end && m.end > t.start)) continue;
    // 代号按原文片段的字形分配（终核 S4-25）：与词典写法只差插入字符、宽度或大小写时用词典写法；
    // 繁体等不同字形的写法用原文片段本身——各有代号，还原逐字等于原文字形，不会还原成另一个写法或另一个人
    const surface = text.slice(m.start, m.end);
    // 拉丁字母姓名按词边界匹配（“Li Na”不命中“Carolina”）
    if (byValue.get(m.value) === "person" && (latinJoin(text[m.start - 1], surface[0]) || latinJoin(surface[surface.length - 1], text[m.end]))) continue;
    // 折在两行的写法（“邰\n听松”）按原文片段单独记代号：还原须逐字保留换行（终核 S4-27），一个代号只能还原成一种写法。
    // 第 79 批曾把它并入词典写法以求同一人一个代号，独立复核后的全量回归发现还原丢换行，已撤回；这类写法照常替换、不外泄
    const value = shapeFold(surface) === shapeFold(m.value) ? m.value : surface;
    // 别的事项登记过的当事人是发出前最后一道：不凭“像公司字号”放过
    if (weak?.has(m.value) && ((source !== "other_matter" && firmGoesOn(text.slice(m.end))) || insideOtherWords(text, m.start, m.end, m.value, source === "other_matter"))) continue;
    hits.push({ category: byValue.get(m.value)!, start: m.start, end: m.end, value, source });
    taken.push({ start: m.start, end: m.end });
  }
  return hits;
}

function latinJoin(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && /[A-Za-z0-9]/.test(a) && /[A-Za-z0-9]/.test(b);
}

/** 编译后的匹配器按词典内容缓存（同一事项的词典在多次令牌化之间不变）。 */
const matcherCache = new Map<string, VariantMatcher>();
export function matcherFor(values: readonly string[]): VariantMatcher {
  const key = [...values].sort().join("\u0000");
  let m = matcherCache.get(key);
  if (!m) {
    m = new VariantMatcher(values);
    if (matcherCache.size > 512) matcherCache.delete(matcherCache.keys().next().value!);
    matcherCache.set(key, m);
  }
  return m;
}
