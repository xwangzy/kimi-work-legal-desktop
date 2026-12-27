/**
 * 整单期限复算与跨交付件核对（第 65 批，V39，D-285、D-287）：与整单金额勾稽（D-229）同一层——独立复核之前，内核对本任务最新版的
 * 文书与表格做确定性核对，查出的不一致作为“必须改”（或“须核”）并入复核意见交回修改；修改后由内核重跑同一项核对判断是否落实。
 *
 * - 期限复算（services/deadline-check.ts）：期限表的届满日要有依据，能复算的按期限工具重算——届满日抄错一天就是执业事故，复核模型看不出来；
 * - 跨交付件（services/cross-deliverable-check.ts）：同一编号指向不同证据（必须改）；同一份文件在一份成果里当依据、在另一份里写“不作为依据”（须核，交修改轮与律师判断）。
 *   第 61 批劳动仲裁答辩卡四次没通过，最后两次就是答辩书、证据目录、核对清单对《员工手册（2021版）》的口径相反。
 * - 同一文书内的口径（第 76 批 L-2 / L-6，同文件）：同一依据在同一份文书各处口径一致（一处当依据、另一处写“不作为依据”），
 *   证据目录里同一份文件编了两个号（须核）。跨交付件核对按设计跳过同一文件，V39 m25-r3、m25-r6 最后两轮的残留都在同一文件里。
 * - 质证意见（V55，services/cross-exam-check.ts）：对方异议提得晚没有点明、保留语逐组重复、把内部的材料缺口写给法庭（必须改）；答辩状、代理词同查异议提得晚；劳动仲裁答辩书查年假天数与旷工打架、自认制度瑕疵、工会一项没有规则回应。
 * - 夹杂的英文与改写后留下的重复句（V55，services/deliverable-check.ts leftoverWording）。
 * - 引号里的条文不是法规库里那一条的原文（V55，services/statute-quote-check.ts）：引用核验只核条号与效力。
 * - 律师确认过的法律依据在成稿里丢了（V55，services/outline-basis-check.ts）。
 */
import { clip, problemForLawyer } from "../services/lawyer-words.ts";
import { withoutUse } from "../services/material-use.ts";
import { createHash } from "node:crypto";
import { xlsxToText } from "@zr-legal/docx-engine";
import type { Lawdb } from "@zr-legal/lawdb";
import type { KernelDb } from "../db.ts";
import type { BlobStore } from "../blobs.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import { LIVE_ARTIFACT } from "../services/attempt-supersede.ts";
import { runCrossExamIssues } from "../services/cross-exam-check.ts";
import { runCrossIssues, runSelfConsistencyIssues } from "../services/cross-deliverable-check.ts";
import { runDeadlineIssues } from "../services/deadline-check.ts";
import { materialCaseIndex } from "../services/case-provenance.ts";
import { claimsIssuesOfSections, leftoverWording, wagePeriodIssue } from "../services/deliverable-check.ts";
import type { ReviewFinding } from "../services/independent-review.ts";
import { confirmedStatements, runOutlineBasisIssues } from "../services/outline-basis-check.ts";
import { runSheetIssues } from "../services/sheet-check.ts";
import { checkPendingLaws, checkStatuteQuotes } from "../services/statute-quote-check.ts";
import { sectionsOfDocx } from "../tools/tools/edit-draft.ts";
import { type ChangedFigure, changedFigures, docxParagraphs, figuresGone, heldIn, lostFacts, lostSentences, toldShorter } from "../services/rewrite-check.ts";
import { checkPartyNames } from "../services/party-name-check.ts";
import { nameSources } from "../services/run-answers.ts";
import { runTexts } from "../services/run-materials.ts";
import { type ServedFact, staleDates } from "../services/served-dates.ts";
import { worstIssues } from "../services/worst-check.ts";
import { ADDED_DOC, type Added, addedSentences, type Trimmed, trimmedParagraphs } from "../services/added-check.ts";
import { MAIN_OUTBOUND } from "../services/outbound.ts";
import { ADDED_BASIS, ASK_BASIS, BAN_BASIS, CONCESSION_BASIS, EXHIBIT_BASIS, INSIDER_BASIS, latestAmountDocs, MACHINE_BASIS, ORDER_BASIS } from "./amount-reconcile.ts";

export interface DocIssue {
  key: string;
  filename: string;
  where: string;
  text: string;
  problem: string;
  fix: string;
  /** 见 CrossIssue.how */
  how?: string;
  /** 见 CrossIssue.why */
  why?: string;
  must: boolean;
  /** 见 CrossIssue.judge */
  judge?: boolean;
  /** 见 CrossIssue.regress */
  regress?: boolean;
}

/** 查漏提示的依据栏：不是复算出来的错误，材料不支持时可以不改。 */
const HINT_BASIS = "系统按写好的规则查到的提示（不是模型判断；是否适用以材料为准，不适用的写明理由）";

/** 概括的话逐句对材料（sweeping-check.ts）。 */
const SWEEP_BASIS = "概括的几句话逐句对材料（有没有依据由 AI 判断；原句由程序核对过；不适用的写明理由）";

/** 换到读的人那一头通读出来的（counter-read.ts）：说清是谁判断的，不写成“成稿里没有找到”。 */
const READ_BASIS = "换到读的人那一头把成稿通读了一遍（有没有问题由 AI 判断，原句在不在由程序核对；不同意的写明理由）";

/** 另算一遍对出来的（second-look.ts）。 */
const LOOK_BASIS = "起草的同时，另请 AI 不看推演和成稿、只看委托与材料单独列了一遍，复核时再拿来对（谁对由 AI 回材料裁定，不是律师的决定；先自己回材料重算，不同意的写明理由）";

/** 开工推演的提醒（brief-check.ts）：不是律师的决定，也不是复算。 */
const BRIEF_BASIS = "开工前系统把材料和请求逐项对过一遍，当时记下的提醒（不是律师的决定；材料不支持的不改，写明理由）";

/** 一次并入复核意见的期限与跨交付件核对条数上限（与金额勾稽的 8 条分开计；复核意见总数上限 15 条）。 */
export const DOC_FINDINGS_MAX = 10;
/** 另算一遍对出来的先放几条：律师自己交代过、没做到的排在前面，剩下的名额再给它（架构第二十轮 S3：列满八条，律师的两条交代被推到补改那一轮）。 */
export const LOOK_FIRST = 5;

/** 对本任务最新版成果做期限复算、跨交付件与同一文书内的口径核对；任一项出错只丢那一项（不因核对本身的缺陷拦住交付）。 */
type ReconcileDeps = { db: KernelDb; blobs: BlobStore; tokens?: MatterTokenStore | null | undefined; lawdb?: Lawdb | undefined; servedFacts?: ((matterId: string, tenantId: string) => ServedFact[]) | undefined };
export function runDocIssues(deps: ReconcileDeps, runId: string, matterId: string): DocIssue[] {
  const out: DocIssue[] = [];
  // 各项核对的 key 自带前缀（deadline|、deadline-basis|、role|、evid|、self|、evdup|……），与金额勾稽的 eq|、orphan| 不会撞
  for (const f of [runDeadlineIssues, runCrossExamIssues, runCrossIssues, runSelfConsistencyIssues, runWordingIssues, runSheetIssues, runOutlineBasisIssues, runStatuteQuoteIssues, runServedDateIssues, runPartyNameIssues, runWorstIssues]) {
    try {
      for (const i of f(deps, runId, matterId) as DocIssue[]) out.push(i);
    } catch {
      // 单项核对出错不影响其他项
    }
  }
  return out;
}

/** 收到日期更正过，成果里还按旧日期写的（V56）。 */
function runServedDateIssues(deps: ReconcileDeps, runId: string, matterId: string): DocIssue[] {
  const tenant = deps.db.get<{ t: string }>(`SELECT tenant_id AS t FROM matters WHERE matter_id = ?`, [matterId])?.t;
  const facts = tenant && deps.servedFacts ? deps.servedFacts(matterId, tenant).filter((f) => f.was.length > 0) : [];
  if (facts.length === 0) return [];
  return latestAmountDocs(deps, runId, matterId).flatMap((d) =>
    staleDates([...(d.paragraphs ?? []).map((p) => p.text), ...(d.rows ?? []).map((r) => r.cells.join("；"))], facts).map((h): DocIssue => ({
      key: `served|${d.filename}|${h.id}`,
      filename: d.filename,
      where: "",
      text: h.quote.slice(0, 160),
      problem: `${h.title}。`,
      fix: "照律师登记的收到日期改，按旧日期算的期限和剩余天数一并改。",
      must: true,
    })),
  );
}

/** 成果里的公司名比材料里少了前面几个字；只读这次勾选的材料（D-655）。 */
function runPartyNameIssues(deps: ReconcileDeps, runId: string, matterId: string): DocIssue[] {
  return checkPartyNames(latestAmountDocs(deps, runId, matterId), runTexts(deps, runId, matterId).map((m) => m.content), nameSources(deps.db, matterId));
}

/** 客户问了最坏，说明里要有一个数（worst-check.ts）。 */
function runWorstIssues(deps: ReconcileDeps, runId: string, matterId: string): DocIssue[] {
  const goal = deps.db.get<{ g: string | null }>(`SELECT json_extract(input_snapshot, '$.goal') AS g FROM runs WHERE run_id = ?`, [runId])?.g ?? "";
  return worstIssues(latestAmountDocs(deps, runId, matterId), [goal, ...runTexts(deps, runId, matterId).map((m) => m.content)]);
}

/** 引号里的条文对法规库原文；没装法规库的不核。 */
function runStatuteQuoteIssues(deps: { db: KernelDb; blobs: BlobStore; lawdb?: Lawdb | undefined }, runId: string, matterId: string): DocIssue[] {
  if (!deps.lawdb) return [];
  const docs = latestAmountDocs(deps, runId, matterId);
  return [...checkStatuteQuotes(deps.lawdb, docs), ...checkPendingLaws(deps.lawdb, docs)];
}

/** 各份 Word 文书最新版里夹杂的英文、改写后没删干净的重复（V55）：起草时的检查只是提醒，修改轮之后没有人再看。 */
function runWordingIssues(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string): DocIssue[] {
  const rows = deps.db.all<{ filename: string; storage_uri: string; manifest: string | null }>(
    `SELECT filename, storage_uri, manifest FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'agent_report' AND lower(filename) LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const latest = new Map(rows.filter((r) => /"tool"\s*:\s*"docx\.(?:render_report|edit_draft)"/.test(r.manifest ?? "")).map((r) => [r.filename, r] as const));
  let sources: string | null = null;
  const inSources = (w: string): boolean => {
    if (sources === null) {
      sources = materialCaseIndex(deps.db, matterId, runId).texts.map((t) => t.norm).join("\n").toLowerCase();
    }
    return sources.includes(w.toLowerCase());
  };
  const out: DocIssue[] = [];
  for (const r of latest.values()) {
    const d = sectionsOfDocx(deps.blobs.read(r.storage_uri));
    for (const i of leftoverWording(d.title || r.filename.replace(/\.docx$/i, ""), d.sections, inSources)) {
      out.push({ key: `wording|${r.filename}|${i.text.replace(/\s+/g, "").slice(0, 40)}`, filename: r.filename, ...i, must: true });
    }
    const texts = d.sections.flatMap((x) => {
      const where = `「${x.heading || "正文"}」`;
      return [...(x.paragraphs ?? []).map((t) => ({ where, text: String(t) })), ...(x.table ? [(x.table.columns ?? []).join("｜"), ...(x.table.rows ?? []).map((row) => row.join("｜"))].map((t) => ({ where, text: t })) : [])];
    });
    const wage = wagePeriodIssue(texts);
    if (wage) out.push({ key: `wage-period|${r.filename}`, filename: r.filename, ...wage, must: true, judge: true });
  }
  return out;
}

/** 几道核对会点到同一句话：合成一条，后面的说法接在前面那条的问题里，不占几个名额、也不给出互相打架的改法。 */
export function onePerSentence(issues: readonly DocIssue[]): DocIssue[] {
  const out: DocIssue[] = [];
  const spot = (i: DocIssue): string => i.text.replace(/[\s“”"'‘’｜|]/g, "");
  for (const i of issues) {
    const s = spot(i);
    const same = i.judge && s.length >= 10 ? out.findIndex((x) => x.judge && x.filename === i.filename && (spot(x).includes(s.slice(0, 40)) || (spot(x).length >= 10 && s.includes(spot(x).slice(0, 40))))) : -1;
    if (same < 0) out.push(i);
    else if (!out[same]!.problem.includes("另一道核对")) out[same] = { ...out[same]!, must: out[same]!.must || i.must, problem: `${out[same]!.problem}（另一道核对也点到这句：${i.problem.replace(/“[^”]{20,}”/g, "").slice(0, 120)}）`, fix: i.must && i.fix && i.fix !== out[same]!.fix ? `${out[same]!.fix}（另一道核对的改法：${i.fix.slice(0, 160)}）` : out[same]!.fix };
  }
  return out;
}

/** 不影响主张成不成立的小错：编号、措辞、答复里报的页数和处数。 */
const CLERICAL = new Set(["evcat", "evref", "evdup", "wording", "pages-said", "few-said", "table-seq", "table-column", "dup-word", "half-sentence", "closing-glued"]);
export const clerical = (key: string | undefined): boolean => CLERICAL.has((key ?? "").split("|")[0]!);

/** 写成复核意见（接在金额勾稽之后编号）：必须改的排前面。纯函数。 */
export function docFindings(issues: readonly DocIssue[], startNo: number, max = DOC_FINDINGS_MAX): ReviewFinding[] {
  // 能判定对错的排在查漏提示之前：提示多的时候，前后矛盾这类确定错误不能被挤出去
  // 编号、措辞、页数写错这类排在要回材料判断的必须改之后：它们改稿后自己会再报，真问题挤出去就没人改了（第十五轮律师评审：八条编号占了名额，四条真问题没交回）
  const rank = (i: DocIssue): number => (i.must ? (i.judge ? 1 : clerical(i.key) ? 2 : 0) : 3);
  const ordered = [...issues].sort((a, b) => rank(a) - rank(b));
  return ordered.slice(0, max).map((i, k) => ({
    no: startNo + k,
    // 小标题会重名（意见书五个问题各有一段“（二）结论”）：带上那一段开头的字，助手才不会改错地方（V56 新案 h7：两轮改了别的问题的结论）
    where: `《${i.filename || "交付件"}》${i.where}${/ 第 \d+ 段$/.test(i.where) && i.text.trim().length >= 8 ? `（“${i.text.trim().replace(/[“”]/g, "").slice(0, 24)}……”）` : ""}`,
    problem: withoutUse(i.problem),
    basis: i.key.startsWith("brief-") ? `${i.why ? `${withoutUse(i.why)}；` : ""}${BRIEF_BASIS}` : /^(?:ask-missing|not-drafted|no-annex|skipped-silent|said-not-done|tight-date|no-proof|choice-unmet)\|/.test(i.key) ? ASK_BASIS : i.key.startsWith("concession|") ? CONCESSION_BASIS : i.key.startsWith("counter|") ? READ_BASIS : i.key.startsWith("look-") ? LOOK_BASIS : /^(?:insider-(?:said|clash|todo|unproven|unchecked)|clash-unchecked)/.test(i.key) ? INSIDER_BASIS : i.key.startsWith("sweeping|") ? SWEEP_BASIS : i.key.startsWith("exhibit-") ? EXHIBIT_BASIS : /^ban-(?:said|unchecked)/.test(i.key) ? BAN_BASIS : /^(?:order|list)-/.test(i.key) ? ORDER_BASIS : i.key.startsWith("added-") ? ADDED_BASIS : i.judge ? HINT_BASIS : MACHINE_BASIS,
    fix: withoutUse(i.fix),
    ...(i.how ? { how: i.how } : {}),
    must: i.must,
    level: i.must ? ("must" as const) : ("recheck" as const),
    // 查漏提示不带核对标识：回看由复核人对照文件与不改的理由判断（V55 m13：材料载明对方微信及时反映过，助手不照改是对的，却被判“未落实”）
    ...(i.judge ? { hint_key: i.key } : { machine_key: i.key }),
  }));
}

/** 一次交回修改的意见总数：多了修改轮顾不过来。 */
export const FINDINGS_MAX = 15;

/**
 * 复核人的意见与系统核对的合到一起（上限 FINDINGS_MAX）。名额先给复核人的“必须改”，再给系统判得出对错的，再给查漏提示、编号措辞这类小错，最后是复核人的建议——
 * 系统核对的条数多时，不能把复核人发现的必须改挤掉。放不下的记进 dropped，写进复核意见，不静默丢。
 */
export function mergeFindings(reviewer: readonly ReviewFinding[], amount: readonly ReviewFinding[], doc: readonly ReviewFinding[]): { findings: ReviewFinding[]; dropped: ReviewFinding[] } {
  const groups = [reviewer.filter((f) => f.must), [...amount.filter((f) => f.must), ...doc.filter((f) => f.must && f.machine_key && !clerical(f.machine_key))], doc.filter((f) => f.must && !f.machine_key), doc.filter((f) => f.must && clerical(f.machine_key)), [...reviewer.filter((f) => !f.must), ...amount.filter((f) => !f.must), ...doc.filter((f) => !f.must)]];
  const taken = new Set<ReviewFinding>(groups.flat().slice(0, FINDINGS_MAX));
  const all = [...reviewer, ...amount, ...doc];
  return { findings: all.filter((f) => taken.has(f)), dropped: all.filter((f) => !taken.has(f)) };
}

/** 补改那一轮最多再带几条第一轮放不下的意见。 */
export const LEFTOVER_MAX = 10;
/** 其中先给复核人自己提的留几个位置。 */
const LEFTOVER_OWN = 5;
/** 放不下的意见在《独立复核意见》里的一行。 */
export const droppedLine = (f: Pick<ReviewFinding, "where" | "problem">): string => clip(`${f.where}：${problemForLawyer(f.problem)}`, 200);
/**
 * 第一轮放不下、留到补改那一轮一并处理的（V56 真实任务：四件新案里三件有放不下的意见，都原样丢给了律师）。
 * 系统判得出对错的不在内：它们改稿后还在，会作为新发现自己回来。
 *
 * 复核人自己通读全文提的排最前（律师第十六轮）：两件新案放不下的有 12 条、17 条，只带 6 条，全给了系统的查漏提示——
 * “头盔与腿伤没有关系”“对方中途违约，当年剩下的一半保底还要不要付”这几条真问题都是复核人提的建议，排在最后，没有交回去。
 */
export function leftoverOf(dropped: readonly ReviewFinding[]): ReviewFinding[] {
  const own = dropped.filter((f) => !f.machine_key && !f.hint_key);
  const hints = dropped.filter((f) => !f.machine_key && f.hint_key);
  const byMust = (l: readonly ReviewFinding[]): ReviewFinding[] => [...l.filter((f) => f.must), ...l.filter((f) => !f.must)];
  const first = byMust(own).slice(0, LEFTOVER_OWN);
  return [...first, ...byMust(hints), ...byMust(own).slice(LEFTOVER_OWN)].slice(0, LEFTOVER_MAX).map((f) => ({ ...f, waited: true as const }));
}

/** 说的就是抄下来那一句本身有毛病的几道核对；“委托里要求的没有做全”一类只是拿那一句作说明，不并。 */
const SAME_SPOT = /^(?:counter|sweeping|look-[a-z]+)\|/;
/**
 * 另一道核对点到的，正是复核人已经列为必须改的同一句：并到那一条里，不各占一个名额（律师第十六轮：四十条里两对说的是同一件事，同时有 11 条放不下）。
 * 只看抄下来的原句对不对得上，不看两边怎么说；“依据”里只认写明是成果第几条的，引材料原话、碰巧一样的不算。纯函数。
 */
export function absorbSame(reviewer: readonly ReviewFinding[], issues: readonly DocIssue[]): { reviewer: ReviewFinding[]; issues: DocIssue[] } {
  const bare = (t: string): string => t.replace(/[\s“”"'‘’｜|，。；：:、,.;]/g, "");
  const out = reviewer.map((f) => ({ ...f }));
  const quotes = out.map((f) => (f.must ? [...f.problem.matchAll(/“([^”]{10,300})”/g), ...f.basis.matchAll(/第\s*[\d.一二三四五六七八九十百]+\s*[条款段项][^“”。；]{0,6}[：:]?\s*“([^”]{10,300})”/g)].map((m) => bare(m[1]!)).filter((q) => q.length >= 10) : []));
  const left = issues.filter((i) => {
    const said = bare(i.text);
    if (!SAME_SPOT.test(i.key) || !i.judge || !i.must || said.length < 10) return true;
    const file = i.filename.replace(/\.[a-z]+$/i, "");
    const at = quotes.findIndex((qs, n) => out[n]!.where.includes(file) && qs.some((q) => q.includes(said.slice(0, 40)) || said.includes(q.slice(0, 40))));
    if (at < 0) return true;
    const f = out[at]!;
    f.problem = `${f.problem}（另一道核对也点到这句：${i.problem.replace(/“[^”]{20,}”/g, "这句").slice(0, 160)}）`;
    // 说的可能是两件事（一个说金额不对，一个说没有证据）：写成都要处理，回看才不会只看一件就算落实（架构第二十五轮）
    f.fix = i.fix && !f.fix.includes(i.fix) ? `两件事都要处理：一、${f.fix.replace(/[。；]$/, "")}；二、${i.fix.slice(0, 200).replace(/[。；]$/, "")}。两样顶着、只能做一样的，按律师定的来，并写明另一样为什么没做` : f.fix;
    f.also_key = i.key;
    quotes[at] = [];
    return false;
  });
  return { reviewer: out, issues: left };
}

// ───────────────────────── 第 76 批 L-3：修改引入的前提冲突 ─────────────────────────

/** 修改轮引入的请求冲突（并用 / 择一）：交律师判断，系统不改文字。 */
export interface IntroducedConflict {
  key: string;
  filename: string;
  /** 请求所在段（两项不在同一段时写两处）。 */
  where: string;
  /** 原文片段。 */
  text: string;
  /** 为什么不能并用、怎么改（带法条）。 */
  fix: string;
}

/**
 * 修改轮前后的两版逐句比（D-472）：修改前有、最新版找不到、复核意见又没有点名的句子。findingTexts 是各条意见的全文。
 * 出错返回空（不因核对本身的缺陷拦住交付）。
 */
/** 这一轮修改新写进正文的句子（与修改开始之前的最高版本比）。 */
export function addedInFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): Added[] {
  try {
    const rows = deps.db.all<{ filename: string; storage_uri: string; created_at: string }>(
      `SELECT filename, storage_uri, created_at FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'agent_report' AND lower(filename) LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
      [runId, matterId],
    );
    const was = new Map(rows.filter((r) => r.created_at < since).map((r) => [r.filename, r.storage_uri]));
    const now = new Map(rows.map((r) => [r.filename, r.storage_uri]));
    return [...was].filter(([f, uri]) => ADDED_DOC(f) && now.get(f) !== uri).flatMap(([filename, uri]) => addedSentences(docxParagraphs(deps.blobs.read(uri)), docxParagraphs(deps.blobs.read(now.get(filename)!))).map((text) => ({ filename, text })));
  } catch {
    return [];
  }
}

/** 这一轮修改从对外正文哪几段里删过话、那一段现在写的是什么（D-668）。 */
export function trimmedInFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): Trimmed[] {
  try {
    return outboundPairs(deps, runId, matterId, since).flatMap(({ filename, was, now }) => trimmedParagraphs(was, now).map((t) => ({ filename, ...t })));
  } catch {
    return [];
  }
}

/** 对外正文修改前后的两版段落；没改的不列。 */
function outboundPairs(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): { filename: string; was: string[]; now: string[] }[] {
  const rows = deps.db.all<{ filename: string; storage_uri: string; created_at: string }>(
    `SELECT filename, storage_uri, created_at FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'agent_report' AND lower(filename) LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const was = new Map(rows.filter((r) => r.created_at < since).map((r) => [r.filename, r.storage_uri]));
  const now = new Map(rows.map((r) => [r.filename, r.storage_uri]));
  return [...was].filter(([f, uri]) => MAIN_OUTBOUND(f) && now.get(f) !== uri).map(([filename, uri]) => ({ filename, was: docxParagraphs(deps.blobs.read(uri)), now: docxParagraphs(deps.blobs.read(now.get(filename)!)) }));
}

/** 这一轮修改把对外正文里的哪些日期、金额换成了别的（与修改开始之前的最高版本比）。 */
export function changedInFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): { filename: string; changed: ChangedFigure[] }[] {
  try {
    return outboundPairs(deps, runId, matterId, since).map(({ filename, was, now }) => ({ filename, changed: changedFigures(was, now) })).filter((x) => x.changed.length > 0);
  } catch {
    return [];
  }
}

/** 改稿以前、助手写给律师的最后一版答复（代号形态）；没有的返回空串。 */
export function replyBeforeFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): string {
  try {
    const row = deps.db.get<{ storage_uri: string }>(
      `SELECT storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('a1_agent_draft', 'a1_agent_draft_partial') AND created_at < ? AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, version DESC LIMIT 1`,
      [runId, matterId, since],
    );
    return row ? deps.blobs.read(row.storage_uri).toString("utf8") : "";
  } catch {
    return "";
  }
}

/** 改稿时从证据目录里拿掉的几份：列给律师看一眼（律师第九轮 H1：催交函、交接单等四份关键证据撤掉了，答复里没有说）。 */
export function exhibitsDropped(was: string, now: string): string[] {
  const plain = (t: string): string => t.replace(/[\s“”"'‘’《》（）()]/g, "");
  // 只改了写法（去掉日期、括注）的不算拿掉；但同名不同日期的几份要逐份配对，配过的不再用（“催告函（3月1日）”“催告函（5月1日）”拿掉一份，架构第十轮 F7）
  const flat = (t: string): string => plain(t.replace(/[（(][^（）()\t\n]{0,30}[）)]|\d{4}[年.\-/]\d{1,2}(?:[月.\-/]\d{1,2}日?|月)|\d{1,2}月(?:\d{1,2}日)?/g, "")).replace(/^[、，及和]+/, "");
  const left = namesOf(now);
  // 新目录把几份并成一格的（“银行回单（首付款、尾款）”），这一格可以对上好几份
  const many = (x: string): boolean => /[、，；]|及|[两二三四五六七八九十\d]\s*[份张封笔次]|等/.test(x);
  const take = (hit: (x: string) => boolean): boolean => {
    const i = left.findIndex(hit);
    if (i >= 0 && !many(left[i]!)) left.splice(i, 1);
    return i >= 0;
  };
  // “采购合同补充协议”不是“采购合同”，“最高额保证合同”不是“保证合同”，“送货单汇总表”不是“送货单”
  const within = (long: string, short: string): boolean => {
    for (let i = long.indexOf(short); i >= 0; i = long.indexOf(short, i + 1)) if (!/^(?:的)?(?:补充|变更|附件|解除|汇总|统计)/.test(long.slice(i + short.length)) && !/最高额$/.test(long.slice(0, i))) return true;
    return false;
  };
  // 连日期一起对得上的先配：“催告函（3月1日）及邮寄回执”配走 3 月 1 日那份，剩下的才是拿掉的
  const rest = namesOf(was).filter((n) => plain(n).length >= 3 && !take((x) => plain(x) === plain(n))).filter((n) => !(/\d/.test(n) && take((x) => within(plain(x), plain(n)))));
  // 新目录把几份并成一格、换了表头认不出名称列的，退回在全文里找
  const all = flat(now);
  const lost = rest.flatMap((n): string[] => {
    const found = take((x) => flat(x) === flat(n) || (flat(n).length >= 4 && (within(flat(x), flat(n)) || (flat(n).includes(flat(x)) && flat(x).length >= 4))));
    // 一格写了几份的，逐份看：“报警记录、家庭暴力告诫书”只剩告诫书，也是少了一份（架构第十三轮 T5）
    const parts = n.replace(/[（(][^（）()]*[）)]/g, "").split(/[、；;]|及其?|和/).map((x) => x.trim());
    if (parts.length > 1 && parts.every((x) => flat(x).length >= 3)) {
      // 只看名称那一列：别的栏里提到“员工手册”，不等于目录里还列着它（架构第十四轮）
      const names = flat(namesOf(now).join("、")) || all;
      const gone = parts.filter((x) => !within(names, flat(x)));
      return gone.length === parts.length ? [n] : gone;
    }
    if (found) return [];
    return (namesOf(now).length > 0 && namesOf(was).filter((x) => flat(x) === flat(n)).length > 1) || !within(all, flat(n)) ? [n] : [];
  });
  return [...new Set(lost)].map((n) => n.slice(0, 60));
}

/** 证据目录里“证据名称”那一列。 */
const namesOf = (text: string): string[] => catalogRows(text).map((r) => r.name);
/** 目录里第几项是哪一份：有“序号”“编号”列的按它写的号，没有的按先后。下标就是号数减一。 */
export function namesByNo(text: string): string[] {
  const out: string[] = [];
  catalogRows(text).forEach((r, i) => (out[(r.no ?? i + 1) - 1] ??= r.name));
  return out;
}
function catalogRows(text: string): { no: number | null; name: string }[] {
  let col = -1;
  let noCol = -1;
  const out: { no: number | null; name: string }[] = [];
  for (const line of text.split("\n")) {
    const cells = line.split("\t").map((x) => x.trim()).slice(1);
    if (cells.length < 3) continue;
    const head = cells.findIndex((x) => /^(?:证据名称|证据材料(?:名称)?|名称|材料名称)$/.test(x));
    if (head >= 0) {
      col = head;
      noCol = cells.findIndex((x) => /^(?:证据)?(?:序号|编号|号)$/.test(x));
    } else if (col >= 0 && cells[col]) out.push({ no: Number(/^(?:证据)?(\d{1,2})$/.exec(cells[noCol] ?? "")?.[1] ?? NaN) || null, name: cells[col]! });
  }
  return out;
}
export const exhibitsDroppedInFix = (deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): string[] => catalogInFix(deps, runId, matterId, since).gone;
/** 改稿前那一版证据目录的全文，和改稿时拿掉的几份。 */
export function catalogInFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): { filename: string; before: string; gone: string[]; was: string[] } {
  const none = { filename: "", before: "", gone: [], was: [] };
  try {
    const rows = deps.db.all<{ filename: string; storage_uri: string; created_at: string }>(
      `SELECT filename, storage_uri, created_at FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('agent_report', 'agent_table') AND lower(filename) LIKE '%.xlsx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
      [runId, matterId],
    ).filter((r) => /证据(?:目录|清单)/.test(r.filename));
    const was = rows.filter((r) => r.created_at < since).at(-1);
    const now = rows.at(-1);
    if (!was || !now) return none;
    const text = (uri: string): string => xlsxToText(deps.blobs.read(uri), { rowNumbers: true }).text;
    const before = text(was.storage_uri);
    return { filename: now.filename, before, was: namesByNo(before), gone: was.storage_uri === now.storage_uri ? [] : exhibitsDropped(before, text(now.storage_uri)) };
  } catch {
    return none;
  }
}

/** 律师确认过、这一轮修改却从对外正文里删掉了的事实：要加回去（同一件事不因为证据目录列不出就不写）。 */
export function factsLostInFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): DocIssue[] {
  try {
    const facts = confirmedStatements(deps.db, runId, matterId);
    if (facts.length === 0) return [];
    const rows = deps.db.all<{ filename: string; storage_uri: string; created_at: string }>(
      `SELECT filename, storage_uri, created_at FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'agent_report' AND lower(filename) LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
      [runId, matterId],
    );
    const was = new Map(rows.filter((r) => r.created_at < since).map((r) => [r.filename, r.storage_uri]));
    const now = new Map(rows.map((r) => [r.filename, r.storage_uri]));
    return [...was]
      .filter(([f, uri]) => MAIN_OUTBOUND(f) && now.get(f) !== uri)
      .flatMap(([filename, uri]) =>
        lostFacts(facts, docxParagraphs(deps.blobs.read(uri)), docxParagraphs(deps.blobs.read(now.get(filename)!))).map((s) => ({
          key: `fact-lost|${filename}|${createHash("sha256").update(s).digest("hex").slice(0, 10)}`,
          filename,
          where: "正文",
          text: s.slice(0, 120),
          problem: `律师逐条确认过的事实，改稿前写着、改稿后没有了：“${s.slice(0, 110)}”`,
          fix: "把这件事加回原来的位置，出处写材料名称；证据目录里列不出原件的，事实照写，原件另列为需要补交的材料。确实不该写的，在最终答复里写明原因，请律师定",
          must: true,
          regress: true,
        })),
      );
  } catch {
    return [];
  }
}

const WARNING = /不得|不能|不要|不可|切勿|伪造|虚假|风险|否则|后果|无效|驳回|处罚|逾期|失权|倒签|补写|截止|之前必须/;
/** 意见叫删的那几句：改法写着删、去掉，引号里抄的原话（V57 产品负责人评审：叫删的泄密句删了，又提醒“有 2 句话不见了，要不要留”）。 */
export function toldToCut(findings: readonly Pick<ReviewFinding, "where" | "problem" | "basis" | "fix">[]): string[] {
  return findings
    .filter((f) => /删|去掉|拿掉|不(?:要|再|得)?写(?:进|入)?/.test(f.fix))
    .flatMap((f) => [...`${f.where}${f.problem}${f.basis}${f.fix}`.matchAll(/“([^“”]+)”/g)].flatMap((m) => m[1]!.split(/…+/)))
    .map(squash)
    .filter((q) => q.length >= 8);
}
const squash = (s: string): string => s.replace(/[\s，。；：、（）()“”]/g, "");
export function lostInFix(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string, findingTexts: readonly string[], cut: readonly string[] = []): { filename: string; lost: string[]; total: number }[] {
  try {
    const rows = deps.db.all<{ filename: string; storage_uri: string; created_at: string }>(
      `SELECT filename, storage_uri, created_at FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('agent_report', 'agent_table') AND (lower(filename) LIKE '%.docx' OR lower(filename) LIKE '%核对清单%.xlsx') AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
      [runId, matterId],
    );
    const before = new Map<string, string>();
    const after = new Map<string, string>();
    for (const r of rows) {
      if (r.created_at < since) before.set(r.filename, r.storage_uri);
      after.set(r.filename, r.storage_uri);
    }
    // 压短的那一份：话挪到别的文件里、别处还写着的不算丢
    const kept = (): string => [...after].filter(([f]) => /\.docx$/i.test(f)).flatMap(([, u]) => docxParagraphs(deps.blobs.read(u))).join("\n");
    return [...before].flatMap(([filename, uri]) => {
      const now = after.get(filename)!;
      if (now === uri) return [];
      const list = /\.xlsx$/i.test(filename);
      const read = (u: string): string[] => (list ? xlsxToText(deps.blobs.read(u)).text.split(/[\n\t|]/).map((x) => x.trim()).filter(Boolean) : docxParagraphs(deps.blobs.read(u)));
      const r = lostSentences(read(uri), read(now));
      // 核对清单里换个说法很常见，只看提醒的话（V56 新案 o4：“不得补写或倒签”在重写同一行时丢了）
      const gone = r.lost.filter((s) => (!list || WARNING.test(s)) && !findingTexts.some((t) => heldIn(s, t) >= 0.5) && !cut.some((q) => squash(s).includes(q)));
      const lost = !list && toldShorter(filename, findingTexts) ? figuresGone(gone, kept()) : gone;
      return lost.length > 0 ? [{ filename, lost, total: r.total }] : [];
    });
  } catch {
    return [];
  }
}

/**
 * 回看时核“修改有没有改出相反的前提”（第 76 批 L-3，V39 研究 R39/00:80）：回看原来只核必须改的意见“改没改”，
 * 修改轮为了落实一条意见改写请求项，顺手删掉了“如第1项不予支持，则……”这类择一、备位的写法，定金与违约金、解除与继续履行
 * 就成了并列请求——修改轮制造的新错误比不改更危险，回看却看不到。
 *
 * 做法：本任务修改轮（review.fix_started）之后有新版本的 Word 文书，取修改轮开始之前的最高版本与现在的最高版本，
 * 各跑一遍交付前检查里的诉讼请求并用 / 择一规则（D-286，services/claims-consistency.ts）；修改前没有、修改后出现的规则
 * 就是这一轮改动引入的。修改轮新出的文书（之前没有这个文件）整份算本轮改动。只看起诉状、仲裁申请书、上诉状、律师函这类请求文书
 * （规则本身按标题认文书种类）；合同修订稿不在其内（规则不适用于合同条款）。
 * 只列出、不改文字：哪一项该留、要不要写成先位备位，是律师拿主意的事。出错返回空（不因核对本身的缺陷拦住交付）。
 */
export function introducedConflicts(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string, since: string): IntroducedConflict[] {
  try {
    const rows = deps.db.all<{ artifact_version_id: string; filename: string; storage_uri: string; manifest: string | null; created_at: string }>(
      `SELECT artifact_version_id, filename, storage_uri, manifest, created_at FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'agent_report' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
      [runId, matterId],
    );
    const docx = rows.filter((r) => /\.docx$/i.test(r.filename) && /"tool"\s*:\s*"docx\.(?:render_report|edit_draft)"/.test(r.manifest ?? ""));
    const before = new Map<string, (typeof docx)[number]>();
    const after = new Map<string, (typeof docx)[number]>();
    for (const r of docx) {
      if (r.created_at < since) before.set(r.filename, r);
      after.set(r.filename, r);
    }
    const claimsOf = (r: (typeof docx)[number]) => {
      const d = sectionsOfDocx(deps.blobs.read(r.storage_uri));
      return claimsIssuesOfSections(d.title || r.filename.replace(/\.docx$/i, ""), d.sections);
    };
    const out: IntroducedConflict[] = [];
    for (const [filename, a] of after) {
      const b = before.get(filename);
      if (b && b.artifact_version_id === a.artifact_version_id) continue; // 修改轮没动这份
      // 每条规则一份文书只报一次，修复建议是规则自带的固定写法：以它区分是哪条规则
      const had = new Set((b ? claimsOf(b) : []).map((c) => c.fix));
      for (const c of claimsOf(a)) {
        if (had.has(c.fix)) continue;
        out.push({ key: `introduced|${filename}|${c.fix.slice(0, 40)}`, filename, where: c.where, text: c.text, fix: c.fix });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** 写进系统核对结论与“还差什么”的一句（不带编号）。 */
export function introducedConflictLine(c: IntroducedConflict): string {
  return `《${c.filename}》${c.where}“${c.text}”——${c.fix}`;
}
