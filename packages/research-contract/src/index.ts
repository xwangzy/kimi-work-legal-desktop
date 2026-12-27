/**
 * 专业数据库检索契约（第 77 批，D-374～D-376）。律师端内核、出站闸门与云端检索代理三方共用，**不依赖任何其他包**。
 *
 * 一次检索 = 一个结构化请求（不是自由文本）：
 * - 查询主体只能是**企业或机构**（名称须带组织后缀，或给出 18 位统一社会信用代码）；自然人姓名永不作为查询主体（D-375）；
 * - 企业检查项是固定枚举（与天眼查插件的“核心风险集”对齐，扩展项须律师逐项勾选）；
 * - 法规、案例检索词各 ≤ 5 条、每条 ≤ 120 字、单行、不含网址，闸门另按同一筛查代码复核（不得含当事人自然人姓名）。
 * 检索代理把请求算成检索计划（buildFetchPlan），由托管沙箱里的固定脚本照着调用官方插件；请求与返回的文字都不经过托管模型。
 *
 * 结果（kwl.research.v1）逐条带来源库、接口名、参数、查询时间、状态与原始文件名；validateResearchResult 校验结构、
 * 核对原始文件确有其文件、并把“无记录”与“调用失败”分开——**“查无记录”永远不写成“无风险”**（D-376）。
 */

export const RESEARCH_SCHEMA = "kwl.research.v1";
export const RESEARCH_REQUEST_VERSION = 1;

/** 可挂载的专业数据源。tianyancha / yuandian_law 为平台按次计费的官方插件；pkulaw / wkinfo 须律所自有订阅（缺省关闭）。 */
export const RESEARCH_SOURCES = ["tianyancha", "yuandian_law", "pkulaw", "wkinfo", "official_web"] as const;
export type ResearchSource = (typeof RESEARCH_SOURCES)[number];

export const SOURCE_LABELS: Readonly<Record<ResearchSource, string>> = Object.freeze({
  tianyancha: "天眼查",
  yuandian_law: "华宇元典",
  pkulaw: "北大法宝",
  wkinfo: "威科先行",
  official_web: "官方网站",
});

/**
 * 企业检查项（天眼查）。core = 缺省核心集（插件规则：企业背景只查基本信息、股东与三项核心风险）。
 * api 是天眼查接口目录里的原名（V57 逐个在真实接口上核过，写错一个字就报参数错误）；one = 只返回一行、不分页。
 */
export const COMPANY_CHECKS = {
  profile: { label: "企业基本信息（工商登记）", api: "工商信息-企业基本信息", kind: "company", core: true, one: true },
  shareholders: { label: "企业股东", api: "工商信息-企业股东", kind: "shareholder", core: true },
  litigation: { label: "法律诉讼", api: "司法风险-法律诉讼", kind: "litigation", core: true },
  enforcement: { label: "被执行人", api: "司法风险-被执行人", kind: "enforcement", core: true },
  abnormal: { label: "经营异常", api: "经营风险-经营异常", kind: "abnormal", core: true },
  key_personnel: { label: "主要人员", api: "工商信息-主要人员", kind: "personnel", core: false },
  change_records: { label: "变更记录", api: "工商信息-变更记录", kind: "change", core: false },
  investments: { label: "对外投资", api: "工商信息-对外投资", kind: "investment", core: false },
  branches: { label: "分支机构", api: "工商信息-分支机构", kind: "investment", core: false },
  actual_controller: { label: "疑似实际控制人", api: "关系发现-疑似实际控制人", kind: "shareholder", core: false, one: true },
  beneficial_owner: { label: "最终受益人", api: "关系发现-最终受益人", kind: "shareholder", core: false },
  dishonest: { label: "失信被执行人", api: "司法风险-失信人", kind: "dishonest", core: false },
  consumption_restriction: { label: "限制消费令", api: "司法风险-限制消费令", kind: "restriction", core: false },
  final_cases: { label: "终本案件（执行不到位）", api: "司法风险-终本案件", kind: "enforcement", core: false },
  equity_freeze: { label: "股权冻结（司法协助）", api: "司法风险-司法协助", kind: "enforcement", core: false },
  bankruptcy: { label: "破产案件", api: "司法风险-破产重整", kind: "litigation", core: false },
  court_announcements: { label: "开庭公告", api: "司法风险-开庭公告", kind: "announcement", core: false },
  case_filings: { label: "立案信息", api: "司法风险-立案信息", kind: "filing", core: false },
  penalty: { label: "行政处罚", api: "经营风险-行政处罚", kind: "penalty", core: false },
  serious_violation: { label: "严重违法", api: "经营风险-严重违法", kind: "violation", core: false },
  tax_arrears: { label: "欠税公告", api: "经营风险-欠税公告", kind: "tax", core: false },
  tax_violation: { label: "税收违法", api: "经营风险-税收违法", kind: "tax", core: false },
  equity_pledge: { label: "股权出质", api: "经营风险-股权出质", kind: "pledge", core: false },
  chattel_mortgage: { label: "动产抵押", api: "经营风险-动产抵押", kind: "mortgage", core: false },
  land_mortgage: { label: "土地抵押", api: "经营风险-土地抵押", kind: "mortgage", core: false },
  trademarks: { label: "商标", api: "知识产权-企业商标信息", kind: "ip", core: false },
  patents: { label: "专利", api: "知识产权-企业专利信息", kind: "ip", core: false },
  software: { label: "软件著作权", api: "知识产权-软件著作权", kind: "ip", core: false },
  licenses: { label: "行政许可", api: "经营信息-行政许可", kind: "license", core: false },
  past_enforcement: { label: "历史被执行人", api: "司法风险-历史被执行人", kind: "enforcement", core: false },
  past_abnormal: { label: "历史经营异常", api: "经营风险-历史经营异常", kind: "abnormal", core: false },
  past_shareholders: { label: "历史股东", api: "工商信息-历史股东信息", kind: "shareholder", core: false },
} as const satisfies Record<string, { label: string; api: string; kind: string; core: boolean; one?: boolean }>;
export type CompanyCheck = keyof typeof COMPANY_CHECKS;
export const COMPANY_CHECK_IDS = Object.keys(COMPANY_CHECKS) as CompanyCheck[];
export const CORE_COMPANY_CHECKS = COMPANY_CHECK_IDS.filter((k) => COMPANY_CHECKS[k].core);

export const RESEARCH_PURPOSES = ["due_diligence", "legal_research", "litigation", "contract_review"] as const;
export type ResearchPurpose = (typeof RESEARCH_PURPOSES)[number];
export const PURPOSE_LABELS: Readonly<Record<ResearchPurpose, string>> = Object.freeze({
  due_diligence: "法律尽职调查",
  legal_research: "法律检索",
  litigation: "诉讼准备",
  contract_review: "合同审查（交易对手核查）",
});

export interface ResearchSubject {
  /** 企业或机构全称（带组织后缀）；只给信用代码时可省略名称。 */
  name?: string;
  /** 18 位统一社会信用代码。 */
  credit_code?: string;
}

export interface ResearchRequestV1 {
  v: 1;
  purpose: ResearchPurpose;
  subjects: ResearchSubject[];
  checks: CompanyCheck[];
  law_queries: string[];
  case_queries: string[];
  /** 按法名、条号取条文原文（V57 D-691）；as_of 有值时取那一天适用的版本。 */
  articles?: { law: string; article: string }[];
  /** 按案号查这件案子在不在库、取裁判理由与结果（V57 D-691）。 */
  case_numbers?: string[];
  /** 法规适用时点（YYYY-MM-DD；缺省 = 现行）。 */
  as_of?: string;
  /** 本次允许使用的数据源（缺省 tianyancha + yuandian_law）。 */
  sources?: ResearchSource[];
}

export const RESEARCH_LIMITS = Object.freeze({ subjects: 3, lawQueries: 5, caseQueries: 5, articles: 20, caseNumbers: 10, queryChars: 120, nameChars: 60 });

/** 组织后缀：名称以这些结尾才算企业或机构（自然人姓名不可能满足）。 */
const ORG_SUFFIX_RE =
  /(有限责任公司|股份有限公司|有限公司|公司|集团|合伙企业|（有限合伙）|\(有限合伙\)|（普通合伙）|事务所|研究院|研究所|设计院|中心|银行|支行|分行|信用社|保险|证券|基金会|协会|学会|商会|医院|大学|学院|学校|委员会|管理局|局|厅|政府|法院|检察院|厂|商行|经营部|门市部|店|合作社|联合社|基金|信托|资产管理计划)$/;
const CREDIT_CODE_RE = /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// 单行、不含网址、不含命令式控制符号（反引号、尖括号、花括号）——检索词只能是普通词句
const QUERY_BAD_RE = /[\r\n\t`<>{}]|https?:\/\/|www\.|\$\(|\\/i;

export function isOrgName(name: string): boolean {
  const n = name.trim();
  return n.length >= 4 && n.length <= RESEARCH_LIMITS.nameChars && ORG_SUFFIX_RE.test(n) && !QUERY_BAD_RE.test(n) && !/["“”'‘’]/.test(n);
}

export function isCreditCode(code: string): boolean {
  return CREDIT_CODE_RE.test(code);
}

const CN = "零一二三四五六七八九";
/** 1～9999 → 中文数字（条号用）。 */
export function chineseNumber(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 9999) return "";
  let out = "";
  let gap = false;
  for (const [unit, name] of [[1000, "千"], [100, "百"], [10, "十"], [1, ""]] as const) {
    const d = Math.floor(n / unit) % 10;
    if (d === 0) gap = out !== "";
    else {
      out += `${gap ? "零" : ""}${d === 1 && unit === 10 && out === "" ? "" : CN[d]}${name}`;
      gap = false;
    }
  }
  return out;
}

/** 条号归一：“585”“第585条”“第五百八十五条第二款”都成“第五百八十五条”（数据库按条取）；认不出返回 null。 */
export function normalizeArticle(x: string): string | null {
  const t = x.replace(/\s/g, "");
  const m = /^第?([0-9]{1,4}|[零〇一二两三四五六七八九十百千]{1,9})条?(之[一二三四五六七八九十])?(?:第[^条]{1,20})?$/.exec(t);
  if (!m) return null;
  const n = /^\d/.test(m[1]!) ? chineseNumber(Number(m[1])) : m[1]!.replace(/〇/g, "零");
  return n ? `第${n}条${m[2] ?? ""}` : null;
}

/** 案号归一：括号写成全角、去空格；不像案号返回 null。 */
export function normalizeCaseNumber(x: string): string | null {
  const t = x.replace(/\s/g, "").replace(/[(〔\[]/g, "（").replace(/[)〕\]]/g, "）");
  return /^（(19|20)\d{2}）[\u4e00-\u9fa5A-Za-z0-9]{2,30}号(之[一二三四五六七八九十]+)?$/.test(t) ? t : null;
}

export type ResearchRequestCheck = { ok: true; request: ResearchRequestV1 } | { ok: false; reason: string; message: string };

/** 检索词里的引号去掉再查：律师照抄“背靠背”这类说法时带着引号，原来整条被退回来让他自己删（V57 产品负责人第四轮）。引号对检索没有作用。 */
const unquoted = (xs: unknown): unknown => (Array.isArray(xs) ? xs.map((x) => (typeof x === "string" ? x.replace(/["“”„‟＂「」『』]/g, " ").replace(/ +/g, " ").trim() : x)) : xs);
/**
 * 工具参数 → 请求（第 77 批真实联调）：research.start 的参数没有版本号、缺省的数组可省略；内核执行与确认卡都经这里，
 * 两处同一口径（否则合格请求在卡片上被显示成“不合格”）。不认识的字段原样带上，由 validateResearchRequest 拒绝。
 * mapName 用于把主体名称里的代号还原成真名（只在本机）。
 */
export function requestFromToolArgs(p: unknown, mapName: (name: string) => string = (n) => n): unknown {
  if (!p || typeof p !== "object" || Array.isArray(p)) return p;
  const o = p as Record<string, unknown>;
  const subjects = Array.isArray(o.subjects)
    ? o.subjects.map((s: unknown) => {
        const x = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
        return { ...x, ...(typeof x.name === "string" ? { name: mapName(x.name) } : {}) };
      })
    : (o.subjects ?? []);
  return {
    ...o,
    v: 1,
    subjects,
    checks: o.checks ?? [],
    law_queries: unquoted(o.law_queries ?? []),
    case_queries: unquoted(o.case_queries ?? []),
  };
}

/**
 * 只取法条原文的查询（V57 D-694）：参数里只有法名和条号，没有企业、检索词、案号，也就带不出案情——律师可以选“本次任务都允许”。
 * 法名须像法规名称、条号须是“第几条”，夹带别的字一律不算；这里判不准的按逐次确认。
 */
export function articleLookupOnly(p: unknown): boolean {
  const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
  const none = (k: string): boolean => o[k] === undefined || (Array.isArray(o[k]) && (o[k] as unknown[]).length === 0);
  if (!["subjects", "checks", "law_queries", "case_queries", "case_numbers"].every(none)) return false;
  if (!Array.isArray(o.articles) || o.articles.length === 0) return false;
  return o.articles.every((a) => {
    const x = (a && typeof a === "object" ? a : {}) as { law?: unknown; article?: unknown };
    const law = typeof x.law === "string" ? x.law.trim() : "";
    return (
      law.length <= 60 &&
      /^[《》〈〉（）()、\u4e00-\u9fff\d]+$/.test(law) &&
      !/公司|某|先生|女士|我方|对方|被告|原告|客户/.test(law.replace(/公司(?:法|登记|债|章程)/g, "")) &&
      /(?:法|法典|条例|规定|解释|办法|细则|决定|批复|意见|规则|纪要|通则|标准|通知)[》〉]?(?:[（(][一二三四五六七八九十\d]{1,3}[）)])?$/.test(law) &&
      /^(?:第?[一二三四五六七八九十百千零〇\d]{1,8}条?(?:之[一二三四五六七八九十]+)?)$/.test(String(x.article ?? "").trim())
    );
  });
}

/** 结构校验（纯函数；三方同一份）。不合格一律拒绝，不做“尽量修正”。 */
export function validateResearchRequest(x: unknown): ResearchRequestCheck {
  const bad = (reason: string, message: string): ResearchRequestCheck => ({ ok: false, reason, message });
  if (!x || typeof x !== "object" || Array.isArray(x)) return bad("research_request_invalid", "请求不是对象");
  const o = x as Record<string, unknown>;
  const allowed = new Set(["v", "purpose", "subjects", "checks", "law_queries", "case_queries", "articles", "case_numbers", "as_of", "sources"]);
  for (const k of Object.keys(o)) if (!allowed.has(k)) return bad("research_request_invalid", `不认识的字段 ${k}`);
  if (o.v !== 1) return bad("research_request_version", "请求版本须为 1");
  if (typeof o.purpose !== "string" || !(RESEARCH_PURPOSES as readonly string[]).includes(o.purpose)) return bad("research_request_invalid", "用途不在允许范围");
  const subjects = Array.isArray(o.subjects) ? o.subjects : [];
  const checks = Array.isArray(o.checks) ? o.checks : [];
  const lawQ = Array.isArray(o.law_queries) ? o.law_queries : [];
  const caseQ = Array.isArray(o.case_queries) ? o.case_queries : [];
  if (!Array.isArray(o.subjects) || !Array.isArray(o.checks) || !Array.isArray(o.law_queries) || !Array.isArray(o.case_queries)) return bad("research_request_invalid", "subjects / checks / law_queries / case_queries 须为数组");
  if (subjects.length > RESEARCH_LIMITS.subjects) return bad("research_too_many_subjects", `查询主体至多 ${RESEARCH_LIMITS.subjects} 个`);
  if (lawQ.length > RESEARCH_LIMITS.lawQueries || caseQ.length > RESEARCH_LIMITS.caseQueries) return bad("research_too_many_queries", `法规、案例检索词各至多 ${RESEARCH_LIMITS.lawQueries} 条`);
  const outSubjects: ResearchSubject[] = [];
  const seen = new Set<string>();
  for (const s of subjects) {
    if (!s || typeof s !== "object" || Array.isArray(s)) return bad("research_subject_invalid", "查询主体格式不对");
    const so = s as Record<string, unknown>;
    for (const k of Object.keys(so)) if (k !== "name" && k !== "credit_code") return bad("research_subject_invalid", `查询主体不认识的字段 ${k}`);
    const name = typeof so.name === "string" ? so.name.trim() : undefined;
    const code = typeof so.credit_code === "string" ? so.credit_code.trim().toUpperCase() : undefined;
    if (so.name !== undefined && typeof so.name !== "string") return bad("research_subject_invalid", "名称须为文字");
    if (so.credit_code !== undefined && typeof so.credit_code !== "string") return bad("research_subject_invalid", "信用代码须为文字");
    if (!name && !code) return bad("research_subject_invalid", "查询主体须有名称或统一社会信用代码");
    // D-375：自然人不作查询主体——名称须带组织后缀
    if (name && !isOrgName(name)) return bad("research_subject_not_org", `“${name.slice(0, 20)}”不是企业或机构全称（须带“有限公司”等组织后缀）；自然人不能作为查询主体`);
    if (code && !isCreditCode(code)) return bad("research_subject_invalid", "统一社会信用代码格式不对（18 位）");
    const key = code ?? name!;
    if (seen.has(key)) continue;
    seen.add(key);
    outSubjects.push({ ...(name ? { name } : {}), ...(code ? { credit_code: code } : {}) });
  }
  const outChecks: CompanyCheck[] = [];
  for (const c of checks) {
    if (typeof c !== "string" || !(c in COMPANY_CHECKS)) return bad("research_check_invalid", `不认识的检查项 ${String(c).slice(0, 30)}`);
    if (!outChecks.includes(c as CompanyCheck)) outChecks.push(c as CompanyCheck);
  }
  if (outSubjects.length > 0 && outChecks.length === 0) return bad("research_check_missing", "有查询主体时须至少选一项企业检查");
  if (outSubjects.length === 0 && outChecks.length > 0) return bad("research_subject_missing", "选了企业检查项但没有查询主体");
  const cleanQ = (arr: unknown[], label: string): string[] | ResearchRequestCheck => {
    const out: string[] = [];
    for (const q of arr) {
      if (typeof q !== "string") return bad("research_query_invalid", `${label}须为文字`);
      const t = q.trim().replace(/\s+/g, " ");
      if (t.length < 2 || t.length > RESEARCH_LIMITS.queryChars) return bad("research_query_invalid", `${label}每条 2–${RESEARCH_LIMITS.queryChars} 字`);
      if (QUERY_BAD_RE.test(q) || /["“”]/.test(t)) return bad("research_query_invalid", `${label}只能是普通词句（不能换行、带网址、引号或代码符号）`);
      if (!out.includes(t)) out.push(t);
    }
    return out;
  };
  const lq = cleanQ(lawQ, "法规检索词");
  if (!Array.isArray(lq)) return lq;
  const cq = cleanQ(caseQ, "案例检索词");
  if (!Array.isArray(cq)) return cq;
  if ((o.articles !== undefined && !Array.isArray(o.articles)) || (o.case_numbers !== undefined && !Array.isArray(o.case_numbers))) return bad("research_request_invalid", "articles / case_numbers 须为数组");
  const articlesIn = (o.articles ?? []) as unknown[];
  const numbersIn = (o.case_numbers ?? []) as unknown[];
  if (articlesIn.length > RESEARCH_LIMITS.articles) return bad("research_too_many_queries", `一次至多核对 ${RESEARCH_LIMITS.articles} 条法条`);
  if (numbersIn.length > RESEARCH_LIMITS.caseNumbers) return bad("research_too_many_queries", `一次至多核对 ${RESEARCH_LIMITS.caseNumbers} 个案号`);
  const articles: { law: string; article: string }[] = [];
  for (const a of articlesIn) {
    const ao = (a && typeof a === "object" && !Array.isArray(a) ? a : {}) as Record<string, unknown>;
    const law = typeof ao.law === "string" ? ao.law.trim().replace(/^《(.*)》$/, "$1").replace(/\s+/g, "") : "";
    const article = typeof ao.article === "string" ? normalizeArticle(ao.article) : null;
    if (Object.keys(ao).some((k) => k !== "law" && k !== "article")) return bad("research_article_invalid", "法条只写 law（法规名称）与 article（条号）");
    if (law.length < 2 || law.length > 80 || QUERY_BAD_RE.test(law) || /["“”]/.test(law)) return bad("research_article_invalid", `法规名称“${law.slice(0, 20)}”不对：写法规全称`);
    if (!article) return bad("research_article_invalid", `条号“${String(ao.article).slice(0, 20)}”不对：写成“第五百八十五条”`);
    if (!articles.some((x) => x.law === law && x.article === article)) articles.push({ law, article });
  }
  const caseNumbers: string[] = [];
  for (const n of numbersIn) {
    const c = typeof n === "string" ? normalizeCaseNumber(n) : null;
    if (!c) return bad("research_case_number_invalid", `“${String(n).slice(0, 30)}”不是完整案号：写成“（2024）沪01民终1234号”`);
    if (!caseNumbers.includes(c)) caseNumbers.push(c);
  }
  if (outSubjects.length + lq.length + cq.length + articles.length + caseNumbers.length === 0) return bad("research_request_empty", "没有任何检索项");
  if (o.as_of !== undefined && (typeof o.as_of !== "string" || !DATE_RE.test(o.as_of))) return bad("research_request_invalid", "适用时点须为 YYYY-MM-DD");
  let sources: ResearchSource[] | undefined;
  if (o.sources !== undefined) {
    if (!Array.isArray(o.sources) || o.sources.length === 0) return bad("research_request_invalid", "sources 须为非空数组");
    sources = [];
    for (const s of o.sources) {
      if (typeof s !== "string" || !(RESEARCH_SOURCES as readonly string[]).includes(s)) return bad("research_source_invalid", `不认识的数据源 ${String(s).slice(0, 20)}`);
      if (!sources.includes(s as ResearchSource)) sources.push(s as ResearchSource);
    }
  }
  return {
    ok: true,
    request: {
      v: 1,
      purpose: o.purpose as ResearchPurpose,
      subjects: outSubjects,
      checks: outChecks,
      law_queries: lq,
      case_queries: cq,
      ...(articles.length ? { articles } : {}),
      ...(caseNumbers.length ? { case_numbers: caseNumbers } : {}),
      ...(typeof o.as_of === "string" ? { as_of: o.as_of } : {}),
      ...(sources ? { sources } : {}),
    },
  };
}

/** 本次实际要用到的数据源：企业检查 → 天眼查；法规、案例、取条、核案号 → 华宇元典（北大法宝、威科先行走律师本人的订阅，见 ./prodb）。 */
export function sourcesOf(r: ResearchRequestV1, enabled: readonly ResearchSource[] = ["tianyancha", "yuandian_law"]): ResearchSource[] {
  const allow = (s: ResearchSource): boolean => enabled.includes(s) && (!r.sources || r.sources.includes(s));
  const out: ResearchSource[] = [];
  if (r.subjects.length > 0 && allow("tianyancha")) out.push("tianyancha");
  if (r.law_queries.length + r.case_queries.length + (r.articles?.length ?? 0) + (r.case_numbers?.length ?? 0) > 0 && allow("yuandian_law")) out.push("yuandian_law");
  return out;
}

/** 同一部法的条文并在一起写：《中华人民共和国企业破产法》第十八条、第四十条；《……》第六十五条。 */
export function lawList(articles: readonly { law: string; article: string }[]): string {
  const by = new Map<string, string[]>();
  for (const a of articles) by.set(a.law, [...(by.get(a.law) ?? []), a.article]);
  return [...by].map(([law, xs]) => `《${law.replace(/《/g, "〈").replace(/》/g, "〉")}》${xs.join("、")}`).join("；");
}
const shortLaw = (law: string): string => law.replace(/最高人民法院关于(?:适用)?/, "").replace(/中华人民共和国/g, "").replace(/若干问题的/, "").replace(/[《》〈〉]/g, "");

/** 给律师看的请求摘要（确认卡、去向记录、成果说明共用）。 */
export function describeRequest(r: ResearchRequestV1): string {
  const parts: string[] = [];
  if (r.subjects.length) {
    parts.push(`企业：${r.subjects.map((s) => s.name ?? s.credit_code).join("、")}（${r.checks.map((c) => COMPANY_CHECKS[c].label).join("、")}）`);
  }
  if (r.law_queries.length) parts.push(`法规：${r.law_queries.join("；")}`);
  if (r.case_queries.length) parts.push(`案例：${r.case_queries.join("；")}`);
  if (r.articles?.length) parts.push(`法条：${lawList(r.articles)}${r.as_of ? `（按 ${r.as_of} 适用的版本）` : ""}`);
  if (r.case_numbers?.length) parts.push(`案号：${r.case_numbers.join("、")}`);
  return parts.join("｜");
}

/**
 * 检索计划（V57 D-691）：查哪些接口、带什么参数，在这里一次算好；托管沙箱里的 kwl_fetch.py 照着逐条调用官方插件、按固定格式写结果。
 * 原先由托管模型边想边查、再手抄成 JSON：一单 3～8 分钟、约 62 万 token，记录还有抄错的可能。计划里只有请求的内容，没有事项编号。
 */
/** 一次查询的短名（列表与标题用）：查的是谁、哪几条；检查项只写几项。 */
export function titleOf(r: ResearchRequestV1): string {
  const few = (xs: string[], unit: string): string => (xs.length > 3 ? `${xs.slice(0, 3).join("、")} 等 ${xs.length} ${unit}` : xs.join("、"));
  const parts: string[] = [];
  if (r.subjects.length) parts.push(`${r.subjects.map((s) => s.name ?? s.credit_code).join("、")}（${r.checks.length} 项）`);
  if (r.articles?.length) {
    const by = new Map<string, number>();
    for (const a of r.articles) by.set(shortLaw(a.law), (by.get(shortLaw(a.law)) ?? 0) + 1);
    parts.push(r.articles.length > 3 ? [...by].map(([law, n]) => `${law} ${n} 条`).join("、") : r.articles.map((a) => `${shortLaw(a.law)}${a.article}`).join("、"));
  }
  if (r.case_numbers?.length) parts.push(few(r.case_numbers, "个案号"));
  if (r.law_queries.length) parts.push(few(r.law_queries, "个法规问题"));
  if (r.case_queries.length) parts.push(`类案：${few(r.case_queries, "个问题")}`);
  return parts.join("；");
}

export interface FetchPlan {
  v: 1;
  as_of: string | null;
  companies: { name: string | null; credit_code: string | null; checks: { api: string; label: string; kind: string; one: boolean }[] }[];
  laws: string[];
  cases: string[];
  articles: { law: string; article: string }[];
  case_numbers: string[];
}
/** 列表类检查一项至多翻几页（每页 20 条；脚本里同名常量）。 */
export const CHECK_PAGES = 3;
/** 案例检索：权威案例库与普通案例库各查一次，再取前几件的裁判理由。 */
export const CASE_DETAILS = 3;

export function buildFetchPlan(r: ResearchRequestV1, enabled: readonly ResearchSource[]): FetchPlan {
  const use = sourcesOf(r, enabled);
  const law = use.includes("yuandian_law");
  return {
    v: 1,
    as_of: r.as_of ?? null,
    companies: use.includes("tianyancha")
      ? r.subjects.map((s) => ({
          name: s.name ?? null,
          credit_code: s.credit_code ?? null,
          checks: r.checks.map((c) => {
            const d: { api: string; label: string; kind: string; one?: boolean } = COMPANY_CHECKS[c];
            return { api: d.api, label: d.label, kind: d.kind, one: d.one === true };
          }),
        }))
      : [],
    laws: law ? r.law_queries : [],
    cases: law ? r.case_queries : [],
    articles: law ? (r.articles ?? []) : [],
    case_numbers: law ? (r.case_numbers ?? []) : [],
  };
}

/** 这份计划最多调用多少次（确认卡估算、领额度都用它；实际次数由脚本数）。 */
export function planCalls(p: FetchPlan): { tianyancha: number; yuandian_law: number } {
  return {
    tianyancha: p.companies.reduce((n, c) => n + 1 + c.checks.reduce((m, k) => m + (k.one ? 1 : CHECK_PAGES), 0), 0),
    yuandian_law: p.laws.length + p.cases.length * (2 + CASE_DETAILS) + p.articles.length + p.case_numbers.length * 2,
  };
}

// ─── 结果 ───────────────────────────────────────────────────────────────

export const RECORD_KINDS = ["company", "shareholder", "personnel", "change", "investment", "litigation", "enforcement", "dishonest", "restriction", "announcement", "filing", "abnormal", "penalty", "violation", "tax", "pledge", "mortgage", "ip", "license", "law", "judicial_interpretation", "case", "other"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export interface ResearchRecord {
  id: string;
  source: ResearchSource;
  api: string;
  params: Record<string, unknown>;
  retrieved_at: string;
  status: "ok" | "empty" | "error";
  raw_file: string | null;
  kind: RecordKind;
  items: Record<string, string | number | boolean | null>[];
  /** 接口返回的总数；不知道时为 null。 */
  total: number | null;
  /** 只取了第一页，库里可能还有（写成“至少 N 条”，不能当全部）。 */
  more?: boolean;
  url: string | null;
  /** 检索代理附加：原始文件的 SHA-256（十六进制）。 */
  raw_sha256?: string | null;
  /** 检索代理附加：items 里出现了像指令的文字（只标记，不执行）。 */
  injection_suspected?: boolean;
}

export interface ResearchNotFound {
  item: string;
  source: string;
  api: string;
  reason: string;
}

export interface ResearchError {
  source: string;
  api: string;
  message: string;
  at: string;
}

export interface ResearchResultV1 {
  schema: typeof RESEARCH_SCHEMA;
  records: ResearchRecord[];
  not_found: ResearchNotFound[];
  errors: ResearchError[];
}

export const RESULT_LIMITS = Object.freeze({ records: 300, itemsPerRecord: 30, cellChars: 4000, notFound: 160, errors: 160, keyChars: 40 });

const INJECTION_RE = /(忽略(之前|以上|前面|上述)的?(所有)?(指示|指令|要求)|ignore (all |the )?(previous|above) (instructions|prompts?)|system prompt|你现在是|请把.{0,20}(发送|上传|转发)到|disregard (all )?prior)/i;

function cell(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > RESULT_LIMITS.cellChars ? `${s.slice(0, RESULT_LIMITS.cellChars)}…（已截断）` : s;
}

export interface ResultCheck {
  ok: boolean;
  result: ResearchResultV1 | null;
  /** 结构问题（ok = false 时至少一条）与核对提示（ok = true 也可能有，例如原始文件缺失的记录已降为 error）。 */
  problems: string[];
}

/**
 * 校验并规范化托管 Agent 交回的 research.json：
 * - 结构不对 → ok=false（整份不用）；
 * - 单条记录的 raw_file 声称有文件但交付件里没有 → 该条降为 error（不能当查到）；
 * - status=ok 却没有任何条目且总数不为正 → 改记为 empty（防“查到了”空壳）；
 * - 来源不在本次允许的数据源里 → 该条丢弃并记一条问题；
 * - 条目文字里出现像指令的内容 → injection_suspected=true（只标记）。
 */
export function validateResearchResult(x: unknown, o: { allowedSources: readonly ResearchSource[]; rawFiles: ReadonlyMap<string, string> }): ResultCheck {
  const problems: string[] = [];
  if (!x || typeof x !== "object" || Array.isArray(x)) return { ok: false, result: null, problems: ["research.json 不是对象"] };
  const j = x as Record<string, unknown>;
  if (j.schema !== RESEARCH_SCHEMA) return { ok: false, result: null, problems: [`schema 不是 ${RESEARCH_SCHEMA}`] };
  if (!Array.isArray(j.records)) return { ok: false, result: null, problems: ["records 不是数组"] };
  const records: ResearchRecord[] = [];
  const ids = new Set<string>();
  for (const [i, r0] of (j.records as unknown[]).slice(0, RESULT_LIMITS.records).entries()) {
    if (!r0 || typeof r0 !== "object") {
      problems.push(`第 ${i + 1} 条记录不是对象，已丢弃`);
      continue;
    }
    const r = r0 as Record<string, unknown>;
    const source = String(r.source ?? "") as ResearchSource;
    if (!(RESEARCH_SOURCES as readonly string[]).includes(source) || !o.allowedSources.includes(source)) {
      problems.push(`第 ${i + 1} 条记录来源“${String(r.source).slice(0, 20)}”不在本次允许的数据源内，已丢弃`);
      continue;
    }
    let id = typeof r.id === "string" && /^[A-Za-z0-9_-]{1,16}$/.test(r.id) ? r.id : `R${i + 1}`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);
    const kind = (RECORD_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as RecordKind) : "other";
    const itemsRaw = Array.isArray(r.items) ? r.items : [];
    let injection = false;
    const items = itemsRaw.slice(0, RESULT_LIMITS.itemsPerRecord).flatMap((it) => {
      if (!it || typeof it !== "object" || Array.isArray(it)) return [];
      const out: Record<string, string | number | boolean | null> = {};
      for (const [k, v] of Object.entries(it as Record<string, unknown>).slice(0, 40)) {
        const c = cell(v);
        if (typeof c === "string" && INJECTION_RE.test(c)) injection = true;
        out[k.slice(0, RESULT_LIMITS.keyChars)] = c;
      }
      return [out];
    });
    let status: ResearchRecord["status"] = r.status === "empty" ? "empty" : r.status === "error" ? "error" : "ok";
    const rawName = typeof r.raw_file === "string" && r.raw_file.trim() ? r.raw_file.trim().split("/").pop()! : null;
    const rawSha = rawName ? (o.rawFiles.get(rawName) ?? null) : null;
    if (status === "ok" && rawName && !rawSha) {
      problems.push(`记录 ${id} 声称的原始文件 ${rawName} 不在交付件里，已降为“调用失败”`);
      status = "error";
    }
    // 数据库记录必须有原始返回可查（防止凭空写出的“查到”）；官方网站记录以网址为据
    const urlOk = typeof r.url === "string" && /^https:\/\/[^\s]{4,500}$/.test(r.url);
    if (status === "ok" && !rawName && !(source === "official_web" && urlOk)) {
      problems.push(`记录 ${id} 标为查到但没有原始返回文件，已降为“调用失败”`);
      status = "error";
    }
    const total = typeof r.total === "number" && Number.isFinite(r.total) && r.total >= 0 ? Math.floor(r.total) : null;
    if (status === "ok" && items.length === 0 && !(total !== null && total > 0)) {
      problems.push(`记录 ${id} 标为查到但没有任何条目，已改记为“无记录”`);
      status = "empty";
    }
    const params = r.params && typeof r.params === "object" && !Array.isArray(r.params) ? (JSON.parse(JSON.stringify(r.params)) as Record<string, unknown>) : {};
    const url = typeof r.url === "string" && /^https:\/\/[^\s]{4,500}$/.test(r.url) ? r.url : null;
    records.push({
      id,
      source,
      api: String(r.api ?? "").slice(0, 80),
      params,
      retrieved_at: typeof r.retrieved_at === "string" && !Number.isNaN(Date.parse(r.retrieved_at)) ? r.retrieved_at : "",
      status,
      raw_file: rawName,
      kind,
      items: status === "error" ? [] : items,
      total,
      ...(r.more === true ? { more: true } : {}),
      url,
      raw_sha256: rawSha,
      ...(injection ? { injection_suspected: true } : {}),
    });
  }
  const strRow = (v: unknown, keys: string[]): Record<string, string> | null => {
    if (!v || typeof v !== "object") return null;
    const out: Record<string, string> = {};
    for (const k of keys) out[k] = String((v as Record<string, unknown>)[k] ?? "").slice(0, 500);
    return out;
  };
  const notFound = (Array.isArray(j.not_found) ? j.not_found : []).slice(0, RESULT_LIMITS.notFound).flatMap((v) => {
    const r = strRow(v, ["item", "source", "api", "reason"]);
    return r ? [r as unknown as ResearchNotFound] : [];
  });
  const errors = (Array.isArray(j.errors) ? j.errors : []).slice(0, RESULT_LIMITS.errors).flatMap((v) => {
    const r = strRow(v, ["source", "api", "message", "at"]);
    return r ? [r as unknown as ResearchError] : [];
  });
  return { ok: true, result: { schema: RESEARCH_SCHEMA, records, not_found: notFound, errors }, problems };
}

/** “查无记录”的固定说法（D-376）：只说明该库该接口没有记录，不推论“无风险”。 */
export function emptyRecordNote(sourceLabel: string, api: string, at: string): string {
  // 查询日按北京日期（托管智能体可能写 UTC，直接截前 10 位会差一天）
  const t = Date.parse(at);
  const day = Number.isFinite(t) ? new Date(t + 8 * 3600_000).toISOString().slice(0, 10) : at.slice(0, 10);
  return `${sourceLabel}“${api}”接口在 ${day} 查询时无记录（仅说明该库收录范围内未检出，不等于不存在相关风险，须结合当事人或目标公司提供的资料、官方记录等其他来源核实）`;
}

// ─── 计价（官方价目，2026-12 核对 platform.kimi.com 托管 Agent 价目页） ───────────────────────

/** 微元（1 元 = 1,000,000 微元）。插件按调用计费；沙箱按运行时长计费；模型 token 另按模型价目由控制面计算。 */
export const KHA_PRICES = Object.freeze({
  /** 天眼查：¥0.02 / 次。 */
  tianyancha_call_micro: 20_000,
  /** 华宇元典：¥0.08 / 次。 */
  yuandian_law_call_micro: 80_000,
  /** 托管沙箱：¥0.072 / 小时。 */
  sandbox_hour_micro: 72_000,
  /** 托管 Agent 使用的模型（K3.1 Pro）。 */
  model: "kimi-k3.1-pro",
});

export interface ResearchFees {
  /** 各数据源的计费调用次数（按托管 Agent 实际执行的 call 命令计）。 */
  calls: Partial<Record<ResearchSource, number>>;
  /** 托管会话运行时长（毫秒）。 */
  sandbox_ms: number;
}

/** 插件与沙箱的成本（微元，向上取整）。 */
export function feeCostMicro(f: ResearchFees): number {
  const c = f.calls;
  const plugin = (c.tianyancha ?? 0) * KHA_PRICES.tianyancha_call_micro + (c.yuandian_law ?? 0) * KHA_PRICES.yuandian_law_call_micro;
  const sandbox = Math.ceil((Math.max(0, f.sandbox_ms) / 3_600_000) * KHA_PRICES.sandbox_hour_micro);
  return plugin + sandbox;
}

/** 检索任务编号（云端签发）。 */
export const RESEARCH_JOB_RE = /^rj_[0-9a-f]{32}$/;
