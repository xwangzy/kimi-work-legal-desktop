/** “数据库”页：律师写的几行字 → 检索请求；检索结果 → 按要办的事分组。纯函数。 */
import { COMPANY_CHECK_IDS, COMPANY_CHECKS, isCreditCode, isOrgName, normalizeArticle, normalizeCaseNumber, RESEARCH_LIMITS, type CompanyCheck, type ResearchPurpose } from "@zr-legal/research-contract";

export type AskKind = "company" | "law" | "caseno" | "case";
export const ASK_KINDS: readonly { id: AskKind; label: string }[] = [
  { id: "company", label: "查企业" },
  { id: "law", label: "查法条" },
  { id: "case", label: "找类案" },
  { id: "caseno", label: "核案号" },
];

export interface CheckSet {
  id: string;
  label: string;
  /** 这一组替律师回答什么问题 */
  why: string;
  purpose: ResearchPurpose;
  checks: readonly CompanyCheck[];
}
/** 按律师要办的事配好的检查项；都可以再增减。 */
export const CHECK_SETS: readonly CheckSet[] = [
  {
    id: "sign",
    label: "签约前核对",
    why: "对方是不是真实存续、有没有履约能力、会不会签了就执行不了",
    purpose: "contract_review",
    checks: ["profile", "shareholders", "abnormal", "serious_violation", "enforcement", "dishonest", "consumption_restriction", "bankruptcy"],
  },
  {
    id: "sue",
    label: "起诉前核对",
    why: "被告的准确名称与住所、有没有注销或破产、能不能追股东、现在还有哪些案子",
    purpose: "litigation",
    checks: ["profile", "shareholders", "change_records", "actual_controller", "litigation", "enforcement", "final_cases", "bankruptcy"],
  },
  {
    id: "assets",
    label: "财产线索",
    why: "名下有什么可以保全或执行：对外股权、知识产权、已经押给别人或被冻结的",
    purpose: "litigation",
    checks: ["profile", "investments", "branches", "equity_pledge", "chattel_mortgage", "land_mortgage", "equity_freeze", "trademarks", "patents", "software", "final_cases"],
  },
  {
    id: "dd",
    label: "尽职调查",
    why: "目标公司的沿革、股权、诉讼、处罚、税务、资质与权利负担",
    purpose: "due_diligence",
    checks: ["profile", "shareholders", "past_shareholders", "change_records", "actual_controller", "beneficial_owner", "key_personnel", "investments", "branches", "litigation", "enforcement", "past_enforcement", "dishonest", "final_cases", "equity_freeze", "bankruptcy", "abnormal", "past_abnormal", "serious_violation", "penalty", "tax_arrears", "tax_violation", "equity_pledge", "chattel_mortgage", "land_mortgage", "trademarks", "patents", "software", "licenses"],
  },
];
/** 检查项在界面上的分组。 */
export const CHECK_GROUPS: readonly { label: string; checks: readonly CompanyCheck[] }[] = [
  { label: "主体与股权", checks: ["profile", "shareholders", "past_shareholders", "actual_controller", "beneficial_owner", "key_personnel", "change_records", "investments", "branches"] },
  { label: "诉讼与执行", checks: ["litigation", "case_filings", "court_announcements", "enforcement", "past_enforcement", "dishonest", "consumption_restriction", "final_cases", "bankruptcy", "equity_freeze"] },
  { label: "经营与处罚", checks: ["abnormal", "past_abnormal", "serious_violation", "penalty", "tax_arrears", "tax_violation", "licenses"] },
  { label: "财产与负担", checks: ["equity_pledge", "chattel_mortgage", "land_mortgage", "trademarks", "patents", "software"] },
];
export const checkLabel = (c: CompanyCheck): string => COMPANY_CHECKS[c].label.replace(/（.*）$/, "");

const lines = (t: string): string[] => t.split(/[\n；;]/).map((x) => x.trim()).filter(Boolean);
const uniq = <T,>(xs: readonly T[], key: (x: T) => string): T[] => [...new Map(xs.map((x) => [key(x), x])).values()];

export interface LawRef {
  law: string;
  article: string;
}
/** “民法典第585条、第586条；《公司法》第十六条第二款”→ 逐条；写了条号没写法名的沿用前一个。 */
export function parseLawRefs(text: string): { refs: LawRef[]; bad: string[] } {
  const refs: LawRef[] = [];
  const bad: string[] = [];
  for (const line of lines(text)) {
    let law = "";
    const before = refs.length;
    const re = /(?:《([^》]{2,60})》|([^《》、，,\s第]{2,40}))?\s*(?:（[^）]*）|\([^)]*\))?\s*(第?\s*(?:[0-9]{1,4}|[零〇一二三四五六七八九十百千]{1,9})\s*条(?:之[一二三四五六七八九十])?|(?<=[\s》])[0-9]{1,4}(?=$|[\s、，,]))/g;
    for (const m of line.matchAll(re)) {
      const name = (m[1] ?? m[2] ?? "").replace(/^(以及|及其|及|和|与|或|依据|根据|依照)/, "").trim();
      if (name) law = name;
      const article = normalizeArticle(m[3]!);
      if (law && article) refs.push({ law, article });
    }
    if (refs.length === before) bad.push(line);
  }
  return { refs: uniq(refs, (r) => `${r.law}|${r.article}`), bad };
}

export interface AskInput {
  kind: AskKind;
  text: string;
  /** 查企业：勾了哪些项、按哪一组 */
  checks: readonly CompanyCheck[];
  purpose: ResearchPurpose;
}
export interface Built {
  /** 发给内核的请求；还不能查时为 null */
  request: Record<string, unknown> | null;
  /** 还差什么、哪一行认不出（一句话） */
  need: string | null;
}
const over = (n: number, max: number, unit: string): string | null => (n > max ? `一次最多 ${max} ${unit}，现在写了 ${n} ${unit}，请分几次查` : null);

export function buildAsk(a: AskInput): Built {
  const no = (need: string | null): Built => ({ request: null, need });
  const xs = uniq(lines(a.text), (x) => x);
  if (xs.length === 0) return no(null);
  if (a.kind === "company") {
    const bad = xs.find((x) => !isOrgName(x) && !isCreditCode(x.toUpperCase()));
    if (bad) return no(`“${bad.slice(0, 20)}”不像企业或机构的全称，也不是统一社会信用代码。个人不能查。`);
    const m = over(xs.length, RESEARCH_LIMITS.subjects, "家");
    if (m) return no(m);
    if (a.checks.length === 0) return no("还没有选要查哪几项");
    const subjects = xs.map((x) => (isCreditCode(x.toUpperCase()) ? { credit_code: x.toUpperCase() } : { name: x }));
    return { request: { purpose: a.purpose, subjects, checks: [...a.checks] }, need: null };
  }
  if (a.kind === "law") {
    const { refs, bad } = parseLawRefs(a.text);
    if (bad.length > 0) return no(`“${bad[0]!.slice(0, 20)}”里没有看出是哪部法的第几条，写成“民法典第585条”这样`);
    const m = over(refs.length, RESEARCH_LIMITS.articles, "条");
    return m ? no(m) : { request: { purpose: "legal_research", articles: refs }, need: null };
  }
  if (a.kind === "caseno") {
    const bad = xs.find((x) => !normalizeCaseNumber(x));
    if (bad) return no(`“${bad.slice(0, 24)}”不像案号，写成“（2023）最高法民终1号”这样`);
    const m = over(xs.length, RESEARCH_LIMITS.caseNumbers, "个");
    return m ? no(m) : { request: { purpose: "legal_research", case_numbers: xs.map((x) => normalizeCaseNumber(x)!) }, need: null };
  }
  const long = xs.find((x) => x.length > RESEARCH_LIMITS.queryChars);
  if (long) return no(`一个问题最多 ${RESEARCH_LIMITS.queryChars} 个字，写争议的法律问题就行，不用写案情`);
  const m = over(xs.length, RESEARCH_LIMITS.caseQueries, "个问题");
  return m ? no(m) : { request: { purpose: "legal_research", case_queries: xs }, need: null };
}

/** 打开以前的查询时，页签跟着它走。 */
export function kindOf(request: Record<string, unknown>): AskKind {
  const has = (k: string): boolean => Array.isArray(request[k]) && (request[k] as unknown[]).length > 0;
  return has("subjects") ? "company" : has("articles") || has("law_queries") ? "law" : has("case_numbers") ? "caseno" : "case";
}

export interface AskRecord {
  id: string;
  source: string;
  api: string;
  kind: string;
  status: "ok" | "empty" | "error";
  params: Record<string, unknown>;
  items: Record<string, unknown>[];
  more: boolean;
  url: string | null;
  retrieved_at: string;
  cite: string;
}
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

export interface AskSection {
  /** 企业名称、“法条”、“案例”…… */
  title: string;
  records: AskRecord[];
  /** 没有查到记录的项目（只说明库里没有，不等于没有） */
  empty: string[];
  /** 没有名称或代码完全一致的企业：数据库给的相近的几家（可能一家也没有） */
  near?: Record<string, unknown>[];
}
const LABEL_OF_API = new Map<string, string>(COMPANY_CHECK_IDS.map((c) => [COMPANY_CHECKS[c].api, checkLabel(c)]));
const what = (r: AskRecord): string => {
  const p = r.params;
  if (p.条号) return `《${str(p.法规)}》${str(p.条号)}`;
  if (p.案号) return str(p.案号);
  if (p.检索词) return `“${str(p.检索词)}”`;
  return LABEL_OF_API.get(r.api) ?? r.api.replace(/^[^-]*-/, "");
};
/** 企业的按企业分，其余按法条、案例分；同一个案号在两个案例库各查一次，有一个查到就算查到。 */
export function groupRecords(rows: readonly AskRecord[]): AskSection[] {
  const by = new Map<string, AskSection>();
  const hitCases = new Set(rows.filter((r) => r.status === "ok" && r.params.案号).map((r) => str(r.params.案号)));
  const plain = (v: unknown): string => str(v).replace(/\s/g, "").replace(/（/g, "(").replace(/）/g, ")");
  const checked = new Set(rows.filter((r) => r.params.企业).flatMap((r) => [plain(r.params.企业), plain(r.params.统一社会信用代码)]));
  for (const r of rows) {
    if (/企业搜索/.test(r.api)) {
      // 搜到同名的，后面就有它的各项记录；没有，说明数据库里没有这一家
      const asked = str(r.params.search_keyword);
      if (r.status === "error" || checked.has(plain(asked))) continue;
      const byName = r.items.filter((it) => /名称/.test(str(it.匹配方式)));
      by.set(asked, { title: asked, records: [], empty: [], near: (byName.length > 0 ? byName : r.items).slice(0, 5) });
      continue;
    }
    const title = r.kind === "law" ? "法条" : r.kind === "case" ? "案例" : str(r.params.企业 ?? r.params.search_keyword) || "企业";
    const s = by.get(title) ?? { title, records: [], empty: [] };
    by.set(title, s);
    if (r.status === "ok") {
      // 同一项的第 2、3 页接在一起；同一个问题在两个案例库各查一次，也接在一起
      const prev = s.records.find((x) => x.api === r.api && (r.params.企业 || r.params.检索词) && what(x) === what(r));
      if (prev) Object.assign(prev, { items: [...prev.items, ...r.items], more: r.more });
      else s.records.push({ ...r });
    }
    else if (r.status === "empty") {
      const w = what(r);
      if (!hitCases.has(w) && !s.empty.includes(w)) s.empty.push(w);
    }
  }
  return [...by.values()].filter((s) => s.near || s.records.length + s.empty.length > 0);
}
export const recordTitle = (r: AskRecord): string => what(r);

/** 显示用的值：去掉数据源末尾多出来的分号与“^”，以元计的金额加千分位。原始返回另存，不受影响。 */
export function cellText(k: string, v: unknown): string {
  const t = str(v).replace(/[;；^\s]+$/, "");
  return /（元）/.test(k) && /^\d+(\.\d+)?$/.test(t) ? Number(t).toLocaleString("zh-CN", { maximumFractionDigits: 2 }) : t;
}
/** 表里要显示的列：整列都空的、整列都是被查企业自己名字的不占位置。 */
export function columnsOf(rows: readonly Record<string, unknown>[], subject: string): string[] {
  return [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== "链接" && rows.some((r) => str(r[k]) !== "") && !(rows.length > 0 && rows.every((r) => str(r[k]) === subject)));
}
/** 一眼看完：登记状态 + 每一项有几条。 */
export function overview(s: AskSection): { label: string; value: string; bad: boolean; id: string }[] {
  return s.records.map((r) => {
    const status = r.items.length === 1 ? str(r.items[0]!.登记状态) : "";
    if (status) return { id: r.id, label: "登记状态", value: status, bad: riskyValue("登记状态", status) };
    return { id: r.id, label: what(r), value: `${r.items.length}${r.more ? "+" : ""}`, bad: /执行|失信|破产|违法|处罚|欠税|异常|冻结|限制消费|终本/.test(what(r)) };
  });
}

/** 法条复制出去的写法：名称、条号、原文。 */
export function lawCopy(it: Record<string, unknown>): string {
  const name = str(it.法规名称).replace(/^中华人民共和国/, "").replace(/[（(]\d{4}(?:年)?[^）)]*[）)]$/, "");
  return `《${name}》${str(it.条号)}：${str(it.条文).replace(/\s*\n\s*/g, "\n")}`;
}
/** 案例复制出去的写法：法院、案号、标题；没有案号的写明出处。 */
export function caseCopy(it: Record<string, unknown>): string {
  const head = [str(it.法院), str(it.案号)].filter(Boolean).join("");
  return `${head ? `${head}，` : ""}${str(it.标题)}${str(it.裁判日期) ? `（${str(it.裁判日期)}）` : ""}`;
}

/** 状态类的词哪些要标红：律师扫一眼就能看到。 */
export function riskyValue(k: string, v: string): boolean {
  if (/状态|时效性/.test(k)) return /注销|吊销|撤销|迁出|停业|清算|失效|废止|已被修改/.test(v);
  return /履行情况/.test(k) && /未履行/.test(v);
}
