/**
 * law.get_version / law.search（确定性，方案 §9：法条核验全部离线完成——
 * 名称归一、条号存在性、按适用时点取版本、效力状态、条号迁移表）。
 * 数据源为签名法规库包（@zr-legal/lawdb）；注册库没有就明说，故障不伪造法源（§4.1 W3）。
 */
import { localToday } from "../../services/local-date.ts";
import { embeddedRefNote } from "../../services/topic-article.ts";
import { DomainError } from "@zr-legal/domain";
import { articleLabel, DELETED, versionAt, type Lawdb, type LawVersionRow } from "@zr-legal/lawdb";
import { cnToInt, intToCn } from "./cn-numerals.ts";
import { LAW_ALIASES, lawNameCandidates } from "./law-names.ts";
import { searchLawArticles } from "../../services/kb-laws.ts";
import { askOf } from "../../services/kb-text.ts";
import { snippetOf } from "../../services/kb-notes.ts";
import { notedVersion, suffixNo } from "./citations.ts";

export interface LawGetVersionParams {
  law: string; // 法名或简称（名称归一：书名号/空白/全半角不敏感）
  as_of: string; // 适用时点 YYYY-MM-DD
  topic?: string; // 主题（用于条号映射核验，如“保密义务”）
}

export interface LawVersionResult {
  found: boolean;
  law_name?: string;
  version?: {
    lsv_id: string;
    promulgated: string;
    effective: string;
    superseded: string | null;
    effectiveness: string;
    total_articles: number;
  };
  topic_article?: number | null;
  all_versions?: { lsv_id: string; effective: string; superseded: string | null; effectiveness: string }[];
  license_note?: string;
  checked_at: string;
}

export function lawGetVersion(lawdb: Lawdb, params: LawGetVersionParams): LawVersionResult {
  if (!params.law || !/^\d{4}-\d{2}-\d{2}$/.test(params.as_of ?? "")) {
    throw new DomainError("validation", "law.get_version 需要 law 与 as_of(YYYY-MM-DD)", 422);
  }
  const rows = lawdb.findLawVersions(params.law);
  const checkedAt = new Date().toISOString();
  if (rows.length === 0) {
    // 不伪造：注册库没有就明说
    return { found: false, checked_at: checkedAt };
  }
  // 展示动作校验（Source Registry §2.2 运行时强制：all_versions 逐版本核对各自来源，不足即停）
  for (const r of rows) lawdb.assertAction(r.source_license_id, "display");
  const v = versionAt(rows, params.as_of);
  const result: LawVersionResult = {
    found: true,
    law_name: rows[0]!.law_name,
    all_versions: rows.map((r) => ({
      lsv_id: r.lsv_id,
      effective: r.effective,
      superseded: r.superseded,
      effectiveness: r.effectiveness,
    })),
    license_note: lawdb.licenseNoteOf(rows[0]!.source_license_id),
    checked_at: checkedAt,
  };
  if (v) {
    result.version = {
      lsv_id: v.lsv_id,
      promulgated: v.promulgated,
      effective: v.effective,
      superseded: v.superseded,
      effectiveness: v.effectiveness,
      total_articles: v.total_articles,
    };
    if (params.topic) result.topic_article = lawdb.topicArticle(v.lsv_id, params.topic);
  }
  return result;
}

/** 简称表的名字（长的在前）：检索前把律师常写、法规库别名里没有的简称（“民诉解释”“调解仲裁法”）换成全称。 */
const ALIAS_KEYS = Object.keys(LAW_ALIASES).sort((a, b) => b.length - a.length);

/**
 * 检索词里的简称换成全称（V32）：按空白与逗号切词，词以简称开头、后面为空或紧接“第”的才换（“公司法定代表人”不换）；
 * 换出来的全称由法规库按法名整体认、作过滤（见 Lawdb.searchArticles）。纯函数。
 */
export function expandLawAliases(q: string): string {
  return q
    .split(/([\s，,。；;:：]+)/)
    .map((tok) => {
      const t = tok.replace(/[《》〈〉]/g, "");
      const key = ALIAS_KEYS.find((k) => t.startsWith(k) && (t.length === k.length || t[k.length] === "第"));
      return key ? `${LAW_ALIASES[key]}${t.slice(key.length)}` : tok;
    })
    .join("");
}

/** Lawdb.searchArticles 给点名到条的那几条的分数 */
const PINNED = 99;
type ArticleHit = Omit<ReturnType<Lawdb["searchArticles"]>[number], "score">;
/**
 * 条文检索两路合并（V57 D-783）。按词精确找的一路，点名哪部法就只在那部法里找：“民法典 抵销 通知到达 生效”只出民法典，
 * 写着“通知到达时在同等数额内消灭”的合同编通则解释第五十五条出不来——真实任务里答辩状就在这一点上写错了。
 * 按意思找的一路（知识库同一套，D-741）能把它带出来。两路的名次交错着排，点名到条的排最前。
 */
export function findArticles(lawdb: Lawdb, query: string, limit: number, asOf?: string): { articles: ArticleHit[]; loose: boolean } {
  const q = expandLawAliases(query);
  const exact = lawdb.searchArticles(q, limit, asOf);
  const pinned = exact.filter((a) => a.score === PINNED);
  const plain = exact.map(({ score: _s, ...a }) => a);
  // 只写了法名和条号的：要的就是那几条
  if (pinned.length > 0 && pinned.length === exact.length) return { articles: plain, loose: false };
  const ask = askOf(q);
  // 查询里写了某一部法的全名、那部法里又没有哪条原样写着这几个词的（“食安法 惩罚性赔偿”，第一百四十八条写的是“价款十倍”）：那部法里最像的排前面，不让名称里带这几个词的解释把整页占满
  const wide = searchLawArticles(lawdb, ask, exact.length === 0 ? limit * 6 : limit, asOf ?? localToday());
  const inNamed = exact.length === 0 ? wide.filter((a) => q.includes(a.law_name)) : [];
  const near = [...inNamed, ...wide.filter((a) => !inNamed.includes(a))].slice(0, limit).map((a): ArticleHit => ({ law_name: a.law_name, lsv_id: a.lsv_id, article_no: a.article, suffix: a.suffix, effectiveness: a.effectiveness, effective: a.effective, snippet: snippetOf(a.text, ask, 100) }));
  const out = new Map<string, ArticleHit>();
  const key = (a: ArticleHit): string => `${a.lsv_id}#${a.article_no}#${a.suffix}`;
  const add = (a: ArticleHit | undefined): void => {
    const k = a ? key(a) : "";
    // 同一条两路都有：片段用精确那一路的，它围着命中的词截
    if (a && !out.has(k)) out.set(k, plain.find((x) => key(x) === k) ?? a);
  };
  plain.slice(0, pinned.length).forEach(add);
  // 点名了一部法的，那部法里的先排
  const law = new Set(exact.map((x) => x.law_name)).size === 1 ? exact[0]!.law_name.replace("中华人民共和国", "") : "";
  const named = law !== "" && q.includes(law);
  for (let i = 0; i < limit; i += 1) for (const list of named ? [plain.slice(pinned.length), near] : [near, plain.slice(pinned.length)]) add(list[i]);
  return { articles: [...out.values()].slice(0, limit), loose: exact.length === 0 };
}

export function lawSearch(lawdb: Lawdb, params: { query: string; as_of?: string }) {
  const q = (params.query ?? "").trim();
  if (!q) throw new DomainError("validation", "law.search 需要 query", 422);
  const hits = lawdb.searchLaws(q);
  // 条文检索（第 35 批）：按关键词在已收录的条文里找，法名之外也能按“竞业限制”“违法解除 赔偿金”定位到条；
  // V32：简称先换成全称（“民诉解释 举证责任”），法名后写了条号的那几条排在最前
  // as_of（第 78 批）：查某一时点施行的条文（含此后已废止、已修改的版本）；不给是现行版本
  const asOf = params.as_of && /^\d{4}-\d{2}-\d{2}$/.test(params.as_of) ? params.as_of : undefined;
  const found = findArticles(lawdb, q, 10, asOf);
  // 只写了法名的：给版本就够，不拿条文充数
  const articles = (found.loose && hits.length > 0 ? [] : found.articles).map(({ suffix, ...a }) => (suffix > 0 ? { ...a, article: articleLabel(a.article_no, suffix) } : a));
  // 检索动作逐命中校验（§2.2「运行时每次检索……校验」；不足即停，不让模型补全未获授权内容）
  for (const lsv of new Set([...hits.map((h) => h.lsv_id), ...articles.map((a) => a.lsv_id)])) {
    const src = lawdb.sourceOfVersion(lsv);
    if (src) lawdb.assertAction(src, "search");
  }
  return {
    results: hits,
    articles,
    note:
      hits.length + articles.length === 0
        ? "法名与条文都没有命中：换更短的关键词（如“竞业限制”“经济补偿”）或直接写法名再查；仍查不到的写“法规库未收录”"
        : found.loose && articles.length > 0
          ? "没有哪一条写着这几个词；articles 是按意思找的，可能不相干：逐条看片段，都不对题的写“法规库未收录”，不要硬引"
          : "results 是按法名命中的法规版本；articles 是条文里含查询关键词的条（只覆盖法规库收录的条文，片段不是全文）。要引用的条用 law.get_article 取原文逐款核对",
  };
}

// ─── law.get_article：取条文原文（v9.4 评审 S1 §6.2 第 4 项） ───

export interface LawGetArticleParams {
  law: string; // 法名或简称（与 law.get_version 同一归一；查不到再按简称表、加去“中华人民共和国”前缀查）
  article: number | string; // 585、"585"、"第585条"、"第五百八十五条"、"第二百一十九条之一"（带“第二款”等时按条返回全文）
  as_of?: string; // 适用时点 YYYY-MM-DD，缺省为今天；法名里写了版本（“公司法（2018年修正）”）的取那一版
}

export interface LawArticleResult {
  found: boolean;
  /** found=false 时的原因：库外法源 / 该时点无适用版本 / 条号超出该版本条数 / 条号存在但正文未采集。 */
  reason?: "law_not_in_lawdb" | "no_applicable_version" | "article_not_exist" | "text_not_collected";
  law_name?: string;
  lsv_id?: string;
  effective?: string;
  superseded?: string | null;
  effectiveness?: string;
  article_no?: number;
  /** 取的是“第二百一十九条之一”这类条时的写法。 */
  article?: string;
  /** 这一条后面另有的“之一”“之二”，连同原文一并给出。 */
  sub_articles?: { article: string; text: string }[];
  /** 这一条已由修正案删去。 */
  deleted?: true;
  /** 条文原文（法规库采集文本，逐字；库内没有就不给，绝不补写）。 */
  text?: string;
  /** 来源可信度（Source Registry 原样返回；demo_seed 为演示数据，不得引用）。 */
  reliability?: string;
  source_license_id?: string;
  license_note?: string;
  /** 该版本已有被取代日（V57）：换版日与登记过的新条号。 */
  version_change?: string;
  /** 转介与例外用语（第 61 批）：有就给出，提示先查被转介或优先的规定、核对但书。 */
  referral?: string[];
  referral_note?: string;
  as_of: string;
  note: string;
  checked_at: string;
}

const CN_NUM = "0-9零〇一二两三四五六七八九十百千";
const ARTICLE_RE = new RegExp(`^第?([${CN_NUM}]+)条?((?:第[${CN_NUM}]+[款项目])*)$`);

/** 条号写法 → 整数（数字、阿拉伯数字串、“第五百八十五条”“第585条”；“第二款”等下级单位只认不取）。 */
export function parseArticleNo(article: unknown): number | null {
  if (typeof article === "number") return Number.isInteger(article) && article >= 1 ? article : null;
  if (typeof article !== "string") return null;
  const t = article.replace(/\s+/g, "").replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  const m = ARTICLE_RE.exec(t);
  if (!m) return null;
  const n = cnToInt(m[1]!.replace(/〇/g, "零").replace(/两/g, "二"));
  return n !== null && n >= 1 && n <= 9999 ? n : null;
}

/** 一部法的全部版本：名称对不上时按简称、别名逐个再找。 */
export function findRows(lawdb: Lawdb, law: string): LawVersionRow[] {
  let rows = lawdb.findLawVersions(law);
  for (const name of lawNameCandidates(law)) {
    if (rows.length > 0) break;
    rows = lawdb.findLawVersions(name);
  }
  return rows;
}

/**
 * 转介与例外用语（第 61 批，D-259；外部评估 R3 体系解释一节）：条文里有“法律另有规定的除外 / 依照其规定 / 参照适用 / 适用……的规定 / 但是”
 * 这类用语时，单看这一条下不了结论——要么有特别规定优先，要么要按被转介的条文判断，要么有但书例外。在取条文的返回里点出来，
 * 让助手先查被转介或可能优先的规定、核对但书是否适用，再写论点（复核也按“条件遗漏”查）。纯函数。
 */
export const REFERRAL_NOTE = "这一条有转介或例外用语（见 referral）：先查被转介的规定或可能优先适用的特别规定、核对但书情形是否排除本案，再据以下结论；论点里写明查了什么、为什么仍适用这一条";
const REFERRAL_CUES: readonly { re: RegExp; label: string }[] = [
  { re: /(?:法律|行政法规|法律、行政法规)另有规定的?(?:，依照其规定|除外)?|另有规定的除外|另有约定的除外|另有约定的，按照其约定/, label: "另有规定或约定的除外（须查特别规定或合同约定）" },
  { re: /依照其规定|依照[^。；]{1,30}的规定(?:处理|执行|办理)?/, label: "依照其他规定（须取被转介的条文）" },
  { re: /参照适用|参照[^。；]{1,30}(?:的)?(?:有关)?规定/, label: "参照适用（须取被参照的规定并说明相似之处）" },
  { re: /适用本法[^。；]{0,10}(?:编|章|节)?(?:的)?(?:有关)?规定|适用[^。；]{1,20}(?:的)?(?:有关)?规定/, label: "适用其他规定（须取被指向的条文）" },
  { re: /但是[^。；]{2,}|但[^。；]{0,4}(?:除外|不在此限)/, label: "但书例外（须核对本案是否属于例外情形）" },
];
export function referralCues(text: string): string[] {
  return REFERRAL_CUES.filter((c) => c.re.test(text)).map((c) => c.label);
}

/**
 * 内置法规库查不到时往哪里去（第 78 批 A/B/C 对照：库外法律、旧版本、类案由本所订阅数据库补，内置库不删）。
 * 没连接数据库时 prodb.query 不在工具列表里，助手照后半句办。
 */
const PRODB_HINT = "本所已连接订阅数据库（北大法宝、威科先行）的，用 prodb.query 取官方原文（旧版在法规名称里写版本，如“公司法(2018修正)”）；没有连接的，须律师查官方文本核对";

export function lawGetArticle(lawdb: Lawdb, params: LawGetArticleParams): LawArticleResult {
  const law = typeof params?.law === "string" ? params.law.trim() : "";
  if (!law) throw new DomainError("validation", "law.get_article 需要 law（法名或简称）", 422);
  // “第二百一十九条之一”是单独的一条（V57）：主条号与“之几”分开认，不拿主条顶替
  const sub = typeof params.article === "string" ? /^(.*条)(之[一二三四五六七八九十]+)(.*)$/.exec(params.article.replace(/\s+/g, "")) : null;
  const suffix = suffixNo(sub?.[2]);
  const articleNo = parseArticleNo(sub ? `${sub[1]}${sub[3]}` : params.article);
  if (articleNo === null) throw new DomainError("validation", "law.get_article 的 article 须为条号整数或“第五百八十五条”这类写法", 422);
  let asOf = params.as_of ?? localToday();
  // 真实日期才收（v9.4 复核 Q1-06：原来 2026-13-45 也能过，按字符串比较选版本）
  const asOfDate = new Date(`${asOf}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(asOfDate.getTime()) || asOfDate.toISOString().slice(0, 10) !== asOf) throw new DomainError("validation", "law.get_article 的 as_of 须为真实日期 YYYY-MM-DD", 422);
  const checkedAt = new Date().toISOString();
  const rows = findRows(lawdb, law);
  if (rows.length === 0) {
    return { found: false, reason: "law_not_in_lawdb", article_no: articleNo, as_of: asOf, note: `法规库未收录该法源：不提供条文文本。${PRODB_HINT}`, checked_at: checkedAt };
  }
  // 没给时点、法名里写了版本的（“公司法（2018年修正）”）：取那一版，不能悄悄给现行文本
  const noted = params.as_of ? null : notedVersion(rows, law);
  if (noted?.row) asOf = versionAt(rows, asOf)?.lsv_id === noted.row.lsv_id ? asOf : noted.row.effective;
  const v = noted ? noted.row : versionAt(rows, asOf);
  if (!v) {
    return {
      found: false,
      reason: "no_applicable_version",
      law_name: rows[0]!.law_name,
      article_no: articleNo,
      as_of: asOf,
      note: `法规库内该法${noted ? `没有“${noted.text}”这一版` : `在 ${asOf} 没有适用版本`}（库内版本施行日：${rows.map((r) => r.effective).join("、")}）。要旧版原文的，${PRODB_HINT}`,
      checked_at: checkedAt,
    };
  }
  const base = {
    law_name: v.law_name,
    // 第 65 批（V39，外部第二轮评估 R1 conflict-resolution / legal-norm-validity-check）：位阶（法律 / 行政法规 / 司法解释 / 部门规章 / 司法指导性文件），
    // 法规库一直有这个字段却没交出去——“上位法优于下位法”“违反规章不当然导致合同无效”“会议纪要不作裁判依据”都要先知道位阶
    ...(v.law_level ? { level: v.law_level } : {}),
    lsv_id: v.lsv_id,
    effective: v.effective,
    superseded: v.superseded,
    effectiveness: v.effectiveness,
    article_no: articleNo,
    ...(suffix > 0 ? { article: articleLabel(articleNo, suffix) } : {}),
    source_license_id: v.source_license_id,
    as_of: asOf,
    checked_at: checkedAt,
  };
  if (articleNo > v.total_articles) {
    return { found: false, reason: "article_not_exist", ...base, note: `该版本共 ${v.total_articles} 条，第 ${articleNo} 条不存在` };
  }
  const text = lawdb.getArticle(v.lsv_id, articleNo, suffix);
  if (suffix > 0 && text === null && lawdb.getArticle(v.lsv_id, articleNo) !== null) {
    return { found: false, reason: "article_not_exist", ...base, note: `该版本有第 ${articleNo} 条，没有“${articleLabel(articleNo, suffix)}”：核对条号，不要改用主条代替` };
  }
  if (text === DELETED) {
    return { found: false, reason: "article_not_exist", deleted: true, ...base, note: `${articleLabel(articleNo, suffix)}已由修正案删去，条号空着，没有条文可引` };
  }
  if (text === null) {
    // V32 法规目录：只登记了名称、施行日与总条数的规范，如实说“这一条存在，但正文没收”
    const meta = lawdb.getSource(v.source_license_id)?.reliability === "official_metadata_only";
    return {
      found: false,
      reason: "text_not_collected",
      ...base,
      note: meta
        ? `这部规范在法规目录里只登记了名称、施行日与总条数（共 ${v.total_articles} 条，官方出处），没有收正文：第 ${articleNo} 条存在，内容须律师查官方文本核对，不要凭记忆写条文内容`
        : "条号存在，但法规库尚未采集该条正文：不提供文本，须律师查官方文本核对",
    };
  }
  // 引用原文与送入模型上下文两个动作都要来源授权（Source Registry §2.2；Lawdb.getArticle 注释：送模型前须 assertAction model）
  lawdb.assertAction(v.source_license_id, "quote");
  lawdb.assertAction(v.source_license_id, "model");
  const reliability = lawdb.getSource(v.source_license_id)?.reliability ?? "";
  // V16 第 41 批：合读提示（这一条被别的文件限定、须一并读）与不分条文件（批复等，本条即全文）
  const readWith = lawdb.articleNotes(v.lsv_id, articleNo, suffix);
  const whole = lawdb.isWholeText(v.lsv_id);
  return {
    found: true,
    ...base,
    text,
    ...((): { sub_articles?: { article: string; text: string }[] } => {
      const subs = suffix > 0 ? [] : lawdb.articleParts(v.lsv_id, articleNo).filter((x) => x.suffix > 0);
      return subs.length > 0 ? { sub_articles: subs.map((x) => ({ article: x.label, text: x.text })) } : {};
    })(),
    reliability,
    license_note: lawdb.licenseNoteOf(v.source_license_id),
    ...(readWith.length > 0 ? { read_with: readWith, read_with_note: "这一条须与 read_with 列出的文件合读：先取那份文件核对，再下结论；交付件里引用这一条时一并写明" } : {}),
    ...(whole ? { whole_text: true } : {}),
    // V56（D-625）：规则常写在引用这一条的那条里（劳动合同法第四十二条列情形，第四十五条才写“应当续延”）
    ...((): { cited_by?: string[] } => {
      const by = lawdb.articlesCiting(v.law_name, articleNo, 3, asOf, suffix);
      return by.length > 0 ? { cited_by: by.map((x) => `${x.law_name}第${x.article_no}条${x.suffix ? `之${intToCn(x.suffix)}` : ""}`) } : {};
    })(),
    // V57：所取版本已经定了被取代的日子（商标法 2026 年修订 2027-01-01 施行、条号全部重排）——写明换版日与登记过的新条号，
    // 免得年底写的函、合同到了新法施行后还引旧条号
    ...((): { version_change?: string } => {
      if (!v.superseded) return {};
      const next = rows.find((r) => r.effective === v.superseded);
      const to = next ? lawdb.getRenumbering(v.law_id, v.lsv_id, next.lsv_id).filter((r) => r.from_article === articleNo) : [];
      return {
        version_change: `该版本施行至 ${v.superseded}（当日起不再适用）${next ? `，此后施行 ${next.promulgated} 公布的版本${to.length > 0 ? `，本条内容改在第 ${[...new Set(to.map((x) => x.to_article))].join("、")} 条` : "，条号可能不同"}` : ""}：行为发生在该日以后，或者文书要在该日以后递交、发出的，用 as_of 取新版原文核对，写明适用哪一版`,
      };
    })(),
    ...((): { referral?: string[]; referral_note?: string } => {
      const r = referralCues(text);
      return r.length > 0 ? { referral: r, referral_note: REFERRAL_NOTE } : {};
    })(),
    // 第 65 批（D-283）：司法解释正文里嵌着母法修正前的旧条号——照抄进文书前先换成现行条号
    ...((): { embedded_ref_note?: string } => {
      const n = embeddedRefNote(v.law_id, articleNo);
      return n ? { embedded_ref_note: `${n}：引用本条内容时，母法条号写现行条号，不照抄本条里的旧号` } : {};
    })(),
    note:
      reliability === "demo_seed"
        ? "演示数据（reliability=demo_seed），不得作为正式引用；正式引用以官方公报文本为准"
        : reliability === "inferred_from_amendment_decision"
          ? "依据修改决定推定的条文（修正本逐字全文待采集，见 license_note）：正式引用前须对照官方文本；是否支持结论由律师比对判断"
          : whole
          ? "该文件不分条，以上即全文（法规库采集原文）：引用时写文件名称与文号，不写条号；是否支持结论由律师比对判断"
          : "法规库采集原文；是否支持结论由律师比对判断（本工具不判支持）",
  };
}
