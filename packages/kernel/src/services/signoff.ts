/**
 * 签发页（V55 06 §5.7，04 §3.5）：把签发前要看的东西分成两区。
 *
 * 一区是核对性的事：独立复核提出的自认、事实、数额、引用四类意见，以及系统按承认词与数额拦下的句子。起草人先处置、留名，签发人看清单，可以改回“我要重看”。
 * 二区是取舍：程序性事项提不提、承认哪几项、承认到哪里、答“不知情”的、带理由放行的、有没有与对方文书对照过。只有签发人本人逐条点过才算。
 *
 * 每一条都带 state（它当时是什么样的摘要）。决定、承认范围、稿中对应的句子任何一样变了，原来的确认自动失效，不需要谁记得去清。
 */
import { citationsIn, joinCitationCells } from "../tools/tools/citations.ts";
import { lostRefs } from "./artifact-citations.ts";
import { lawyerWordsOf, saidOnProc } from "./issues.ts";
import { servedFacts, staleDates } from "./served-dates.ts";
import { localToday } from "./local-date.ts";
import { createHash } from "node:crypto";
import { DomainError } from "@zr-legal/domain";
import { projectDocx, readCreatedXlsx } from "@zr-legal/docx-engine";
import { blockKeysOf, blockRefs, concurrentVersions, lineageVersions, load, listRequests, withMoved, originalBytes, originOfAuthor, authorsOf, parseManifest, pendingChanges, sectionsOf, artOf, draftOf, type ArtRow, type PageDeps, type RequestView } from "./doc-page.ts";
import { docNameOf } from "./doc-type.ts";
import { aimsOfBlocks, docTypeOf, limitationWarning, LITIGATION_DOCS, admissionWords, ourRolesOf, overScope, runDeliveryChecks, scopeQuantitiesOf, sentencesOf, type CheckBlock, type CheckFinding, type DocType } from "./delivery-checks.ts";
import { CHOICE_LABEL, listIssues, type IssueView } from "./matter-record.ts";
import { ownRecordsOfIssues, PLACEHOLDER_RE, procDef } from "./issues.ts";
import { opponentProgress } from "./opponent-map.ts";
import { blocksOfSections } from "./amount-check.ts";
import { calcCentsOf, sourceCents, uncheckedAmounts, type UncheckedAmount } from "./unchecked-amounts.ts";
import { sectionsOfDocx } from "../tools/tools/edit-draft.ts";
import { listRecords, writeRecord } from "./work-records.ts";
import { unplacedReviewItems } from "./reviewer-requests.ts";
import { blanksIn, cellNames, type Blank } from "./placeholders.ts";
import { droppedIn } from "./reply-handling.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { staleCopies, type StaleCopy } from "./stale-copies.ts";
import { reviewStageOf, type ReviewStage } from "./review-stage-of.ts";

const sha = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);
export const REVIEWER_MUST: ReadonlySet<string> = new Set(["admission", "fact", "amount", "citation"]);
export const CATEGORY_LABEL: Readonly<Record<string, string>> = { admission: "替我方自认", fact: "事实", amount: "数额", citation: "引用", other: "其他" };

export interface QuoteLine {
  block: string;
  no: number | null;
  section: string;
  text: string;
  /** 起草人标成误拦的句子 */
  marked: boolean;
  /** 与承认范围的数额对不上 */
  off_scope: boolean;
  /** 起草时没有记下、按小标题或句子里写的“第几项”认出来的 */
  inferred?: boolean;
  /** 这一句写了承认 */
  admits: boolean;
  /** 直接露出来的；其余收在“还有几句”里 */
  lead?: boolean;
}

/** 引给签发人看的句子：分号落在括号里的、单独一个“（证据1）”的，并回前一句，不给碎片。 */
export function quoteUnits(text: string): { text: string; parts: string[] }[] {
  const out: { text: string; parts: string[] }[] = [];
  const open = (t: string): number => (t.match(/[（(]/g)?.length ?? 0) - (t.match(/[）)]/g)?.length ?? 0);
  for (const s of sentencesOf(text)) {
    const last = out.at(-1);
    if (last && (open(last.text) > 0 || s.replace(/[（(][^（）()]*[）)]/g, "").replace(/[\s。；，、：]/g, "") === "")) {
      last.text += s;
      last.parts.push(s);
    } else out.push({ text: s, parts: [s] });
  }
  // 分号把“（证据2、3；申请人证据5）”切开的：拼完整了再看，只剩括号的并回前一句；句首挂着上一句出处的，去掉再给人看
  return out.reduce<{ text: string; parts: string[] }[]>((done, x) => {
    const last = done.at(-1);
    if (last && x.text.replace(/[（(][^（）()]*[）)]/g, "").replace(/[\s。；，、：]/g, "") === "") {
      last.text += x.text;
      last.parts.push(...x.parts);
    } else done.push(last ? { ...x, text: x.text.replace(/^\s*[（(][^（）()]*[）)]\s*/, "") || x.text } : x);
    return done;
  }, []);
}

const pairsOf = (t: string): Set<string> => {
  const c = [...t.replace(/申请人|被申请人|原告|被告|答辩人|主张|公司|请求|[\s，。；、：“”（）()《》,]/g, "")];
  return new Set(c.slice(1).map((x, i) => c[i]! + x));
};
/** 这一句说的是不是这一项：两字词的重合比例。 */
function closeness(claim: string, sentence: string): number {
  const a = pairsOf(claim);
  const b = pairsOf(sentence);
  return a.size === 0 ? 0 : [...a].filter((x) => b.has(x)).length / a.size;
}

/** 一区的一行。 */
export interface CheckedRow {
  item: string;
  state: string;
  kind: "reviewer" | "admission" | "partial_number" | "served_date";
  /** 同一种情况的归一组：一次看完几句、一起处理 */
  group: string;
  title: string;
  quote: string | null;
  /** 意见点到的字稿子里已经没有了 */
  moved?: string;
  block: string | null;
  block_no: number | null;
  inferred: boolean;
  /** 谁、什么时候、怎么处置的；null = 还没有人处置 */
  done: { by: string; at: string; action: string; note: string | null } | null;
  /** 签发人要重看：须他本人点过才算 */
  recheck: boolean;
  request_id: string | null;
  block_issue: string | null;
}

/** 二区的一行。 */
export interface ConfirmRow {
  item: string;
  state: string;
  kind: "procedural" | "admit" | "partial" | "unknown" | "release" | "compared";
  title: string;
  /** 起草人的建议与理由（谁定的） */
  by: string | null;
  told_by: string | null;
  choice: string | null;
  /** 律师自己写的理由 */
  reason: string | null;
  /** 助手列这一项时给的理由：律师只点了怎么定，不能写成他说的（V56 第七轮界面评审 R5） */
  ai_reason: string | null;
  /** 理由里写着更正之前的日期 */
  reason_stale: string | null;
  scope: string | null;
  quotes: QuoteLine[];
  issue_ids: string[];
  warning: { text: string; item: string } | null;
  confirmed: boolean;
  returned: string | null;
  /** 他确认过，之后稿子或决定变了：那次确认作废，要重新点 */
  expired: boolean;
  /** 要单独点：承认、不知情、放行、有提醒的、稿中的数对不上范围的、确认之后又变过的。其余同一类的可以逐条看完一起确认 */
  alone: boolean;
  /** 承认、部分承认，但没在稿子里找到对应的话：签发人要自己看稿，写明在哪里才能确认 */
  unfound: boolean;
}

export interface Blocker {
  code: "pending_changes" | "unsaved" | "placeholder" | "decided_not_written" | "procedural" | "check_open" | "reviewer_open" | "unmapped" | "confirm" | "returned" | "stale" | "concurrent" | "reviewing" | "card_unwritten";
  text: string;
  count: number;
  /** 对着哪份合同（审查意见那几项才有） */
  doc?: string;
  items: { title: string; block: string | null; block_no: number | null; issue_id: string | null }[];
}

export interface SignoffView {
  applies: boolean;
  doc_type: DocType;
  litigation: boolean;
  artifact_version_id: string;
  sha256: string;
  refs_known: boolean;
  checked: CheckedRow[];
  confirm: ConfirmRow[];
  blockers: Blocker[];
  /** 独立复核做到哪了；waived：签发人点过“不等复核” */
  review: ReviewStage & { waived?: boolean; left?: number; note_id?: string; note_run?: string };
  unseen: { key: string; title: string; no: number }[];
  other_open_requests: number;
  /** 任务页还列着、没有标到稿子上的复核意见有几条（早先的任务）：不拦签发，说一声、给去处 */
  review_unplaced?: { n: number; run_id: string };
  /** 算出来、却没有经过复算的数：提示人自己核，不拦签发 */
  unchecked_amounts: UncheckedAmount[];
  /** 写了“第几条”、没认出是哪部法的地方：点过去自己核 */
  unknown_refs: { text: string; block: string; block_no: number | null }[];
  /** 【待填】“（原文待核）”：不补完导不出对外版 */
  blanks: Blank[];
  /** 稿子里的数律师改过了，同一次任务的另外几份还写着旧的 */
  stale: StaleCopy[];
  compared: { artifact_version_id: string; version: number; changed: { key: string; no: number | null; text: string }[] } | null;
}

export interface SignoffDeps extends PageDeps {
  /** 事项的当事人与我方地位（真名） */
  matterFacts: (matterId: string) => { stance: string; client: string | null; counterparty: string | null; title?: string | null };
  /** 程序性事项已经算得出的截止日（登记过的，或按填过的收到日期算出、还没登记的） */
  procDues?: (matterId: string) => { proc_key: string; due: string; registered: boolean; hearing?: boolean }[];
  /** 本机法规库：只写了条号、顺着前一句猜出来的引用，拿它对一遍总条数 */
  lawdb?: Parameters<typeof citationsIn>[0];
  /** 度量：签发页算出来的拦截记进本机账本 */
  onFindings?: (art: ArtRow, findings: readonly CheckFinding[]) => void;
  /** 审合同：律师接受了、改写了，这份修订稿里还没有的几条意见 */
  unwritten?: (art: ArtRow, userId: string) => { doc: string; names: string[]; turned?: string[] } | null;
}

interface Doc {
  blocks: CheckBlock[];
  keys: string[];
  projection: ReturnType<typeof projectDocx>;
  bytes: Buffer;
}

/** 按版本本身读（不含任何人没保存的工作副本）：签发签的就是这一版的字节。 */
export function docOf(deps: PageDeps, art: ArtRow): Doc {
  const bytes = originalBytes(deps, art);
  const projection = projectDocx(bytes);
  const { keys } = blockKeysOf(deps, art);
  const refs = blockRefs(deps, art.matter_id, art.artifact_version_id);
  let no = 0;
  const blocks = projection.blocks.map((b, i): CheckBlock => {
    const r = refs?.get(keys[i]!);
    return { key: keys[i]!, no: b.text.trim() ? ++no : null, kind: b.kind, text: b.text, section: projection.sections[b.section]?.title ?? "", issues: r && r.issues.length > 0 ? r.issues : null, inferred: r ? r.source === "model" || r.source === "unmatched" : true };
  });
  return { blocks, keys, projection, bytes };
}

/** 最近一次处置（同一份文件各版上的都算；内容没变编号与 state 就不变）。 */
function marksOf(deps: PageDeps, art: ArtRow, kind: "check.mark" | "signoff.confirm"): Map<string, { action: string; state: string; by: string; at: string; note: string | null }> {
  const ids = new Set(lineageVersions(deps, art).map((v) => v.artifact_version_id).concat(art.artifact_version_id));
  const out = new Map<string, { action: string; state: string; by: string; at: string; note: string | null }>();
  for (const r of listRecords(deps, art.matter_id, [kind])) if (ids.has(r.subject_id)) out.set(`${kind === "signoff.confirm" ? `${r.author}|` : ""}${r.body.item}`, { action: r.body.action, state: r.body.state, by: r.author, at: r.at, note: r.body.note ?? null });
  return out;
}

const typeOfDoc = (deps: SignoffDeps, art: ArtRow, doc: Doc): DocType => docTypeOf(docNameOf(deps.db, art, doc.blocks.map((b) => b.text)));

export function findingsOf(deps: SignoffDeps, art: ArtRow, doc: Doc = docOf(deps, art)): { findings: CheckFinding[]; issues: IssueView[]; docType: DocType; refsKnown: boolean } {
  const docType = typeOfDoc(deps, art, doc);
  const issues = listIssues(deps, art.matter_id);
  const refsKnown = blockRefs(deps, art.matter_id, art.artifact_version_id) !== null;
  const ourRoles = ourRolesOf({ ...deps.matterFacts(art.matter_id), docType, filename: art.filename, text: doc.blocks.map((b) => b.text).join("\n") });
  const found = runDeliveryChecks({ docType, blocks: doc.blocks, issues, refsKnown, ourRoles, calc: calcCentsOf(deps.db, art.matter_id), procDues: docType === "answer" ? (deps.procDues?.(art.matter_id) ?? []) : [], today: localToday() });
  const undecided = found.filter((f) => f.kind === "procedural" && f.issue_id);
  const words = undecided.length > 0 ? lawyerWordsOf(deps, art.matter_id) : [];
  for (const f of undecided) {
    const said = saidOnProc(words, issues.find((i) => i.issue_id === f.issue_id)?.proc_key ?? null);
    if (said) f.title += `。你说过“${said.quote}”，去点一下就定`;
  }
  // 收到日期更正过、稿子里还是旧日期的（V56）
  for (const h of staleDates(doc.blocks.map((b) => b.text), servedFacts(deps, art.matter_id))) {
    const b = doc.blocks[h.at]!;
    found.push({ item: `srv:${h.id}`, kind: "served_date", title: h.title, quote: h.quote, block: b.key, block_no: b.no, issue_id: null, issue_no: null, inferred: false, release: "mark" });
  }
  return { findings: found, issues, docType, refsKnown };
}

interface StaleDoc { count: number; first: { title: string; block: string }; places?: { at: string; quote: string }[] }
const staleSeen = new Map<string, StaleDoc | null>();
/** 更正过收到日期的事项里，哪几份文书的最新版还写着旧日期（期限页点过去改）。没有更正过的不读文件。 */
export function staleDocs(deps: PageDeps, matterId: string): ({ artifact_version_id: string; filename: string } & StaleDoc)[] {
  const facts = servedFacts(deps, matterId).filter((f) => f.was.length > 0);
  if (facts.length === 0) return [];
  const rows = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND (lower(filename) LIKE '%.docx' OR lower(filename) LIKE '%.xlsx') AND status <> 'superseded' AND audience = 'internal' ORDER BY version`, [matterId]);
  const latest = new Map(rows.map((r) => [`${r.kind}|${r.lineage}`, r]));
  return [...latest.values()].flatMap((art) => {
    const key = `${art.artifact_version_id}|${facts.map((f) => `${f.served_on}<${f.was.join()}`).join()}`;
    if (!staleSeen.has(key)) {
      if (staleSeen.size > 500) staleSeen.clear();
      try {
        // 附表也看（V56 第六轮界面评审 Q3）：答辩状改了，核对清单还请客户 12-30 前答复，而答辩期 12-29 就到
        const doc = isDocx(art) ? docOf(deps, art) : null;
        const sheets = doc ? [] : (readCreatedXlsx(originalBytes(deps, art)) ?? []);
        const lines = sheets.flatMap((s) => s.rows.map((r, i) => ({ at: `${sheets.length > 1 ? `“${s.name}”表` : ""}第 ${i + 1} 行`, text: r.map((c) => String(c ?? "")).join("；") })));
        const texts = doc ? doc.blocks.map((b) => b.text) : lines.map((l) => l.text);
        const hits = staleDates(texts, facts);
        staleSeen.set(key, hits.length > 0 ? { count: hits.length, first: { title: hits[0]!.title, block: doc?.blocks[hits[0]!.at]!.key ?? "" }, ...(doc ? {} : { places: hits.slice(0, 6).map((h) => ({ at: lines[h.at]!.at, quote: h.quote.length > 40 ? `${h.quote.slice(0, 40)}…` : h.quote })) }) } : null);
      } catch {
        return []; // 文件缺失或读不出来：成果页另有提示
      }
    }
    const hit = staleSeen.get(key);
    return hit ? [{ artifact_version_id: art.artifact_version_id, filename: art.filename, ...hit }] : [];
  });
}

/** 稿子里没写明是哪部法规的“第几条”（合同自己的条号不算，见 unrecognizedRefsAt）。 */
export function unknownRefs(blocks: readonly CheckBlock[], lawdb: Parameters<typeof citationsIn>[0] = { findLawVersions: () => [] }): SignoffView["unknown_refs"] {
  const body = blocks.map((b) => b.text).join("\n");
  // 与任务页、文书页同一个口径：表格里法名、条号分在两格的先接起来再认；接起来以后位置变了，按“第几次出现”找回原处
  const joined = joinCitationCells(body);
  const spots = lostRefs(joined, citationsIn(lawdb, joined)).unrecognized_refs.map((r) => {
    let at = -1;
    for (let k = 0; k < r.nth; k++) at = body.indexOf(r.raw, at + 1);
    return at;
  });
  let i = 0;
  let from = 0;
  return spots.filter((at) => at >= 0).map((at) => {
    while (at > from + blocks[i]!.text.length) from += blocks[i++]!.text.length + 1;
    const b = blocks[i]!;
    const p = at - from;
    return { text: `${p > 14 ? "…" : ""}${b.text.slice(Math.max(0, p - 14), p + 22)}${b.text.length > p + 22 ? "…" : ""}`, block: b.key, block_no: b.no };
  });
}

const isDocx = (art: ArtRow): boolean => /\.docx$/i.test(art.filename);
/** 一处修改说成一句：删了什么、加了什么，各取前 16 个字。签发页靠它分清同一段里的几处。 */
const brief = (t: string): string => ((x) => (x.length > 16 ? `${x.slice(0, 16).join("")}…` : x.join("")))([...t.replace(/\s+/g, " ").trim()]);
export const changeBrief = (c: { before: string; after: string }): string => (c.before && c.after ? `“${brief(c.before)}”改成“${brief(c.after)}”` : c.after ? `加上“${brief(c.after)}”` : c.before ? `删掉“${brief(c.before)}”` : "格式");
const plural = (b: Blocker["items"], n = 200): Blocker["items"] => b.slice(0, n);

/** 独立复核提了、没有交回修改的有几条，写在哪份《独立复核意见》里（V57 产品负责人第二轮：签发页说“没有留下要核对的”，那份里写着还有 14 条）。 */
function leftOver(deps: SignoffDeps, art: ArtRow): { left?: number; note_id?: string; note_run?: string } {
  if (!art.run_id) return {};
  const n = deps.db.get<{ id: string; storage_uri: string }>(`SELECT artifact_version_id AS id, storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'a1_review_note' AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, version DESC LIMIT 1`, [art.run_id, art.matter_id]);
  const left = n ? droppedIn(deps.blobs.read(n.storage_uri).toString("utf8")) : 0;
  return left > 0 ? { left, note_id: n!.id, note_run: art.run_id } : {};
}

export function signoffView(deps: SignoffDeps, art: ArtRow, userId: string): SignoffView {
  const doc = isDocx(art) ? docOf(deps, art) : null;
  const docType = doc ? typeOfDoc(deps, art, doc) : docTypeOf(art.filename);
  const base = { applies: isDocx(art), doc_type: docType, litigation: LITIGATION_DOCS.has(docType), artifact_version_id: art.artifact_version_id, sha256: art.sha256 };
  const stage = reviewStageOf(deps.db, art);
  // 任务没跑完：复核意见还没出来，稿子也可能再改一版
  const waived = stage.state === "running" && ((m) => m?.state === "reviewing" && m.action === "confirm")(marksOf(deps, art, "signoff.confirm").get(`${userId}|run:${stage.run_id}`));
  const review = { ...stage, ...(waived ? { waived } : {}), ...leftOver(deps, art) };
  const reviewing: Blocker[] = stage.state === "running" && !waived ? [{ code: "reviewing", text: stage.first ? "独立复核还没做完：意见还没出来，这一稿可能还要改" : "助手正在接着改这件事，这一稿可能还要改", count: 1, items: [] }] : [];
  if (!doc) return { ...base, review, refs_known: false, checked: [], confirm: [], blockers: reviewing, unseen: [], other_open_requests: 0, unchecked_amounts: [], unknown_refs: [], blanks: [], stale: [], compared: null };
  const { findings, issues, refsKnown } = findingsOf(deps, art, doc);
  deps.onFindings?.(art, findings);
  const marks = marksOf(deps, art, "check.mark");
  const mine = marksOf(deps, art, "signoff.confirm");
  const confirmOf = (item: string, state: string): { confirmed: boolean; returned: string | null; recheck: boolean; expired: boolean } => {
    const m = mine.get(`${userId}|${item}`);
    if (!m || m.state !== state) return { confirmed: false, returned: null, recheck: false, expired: m?.action === "confirm" };
    return { confirmed: m.action === "confirm", returned: m.action === "return" ? (m.note ?? "") : null, recheck: m.action === "recheck", expired: false };
  };
  const requests = withMoved(listRequests(deps, art).filter((r) => !r.held), doc.blocks.map((b) => b.text).join("\n"));
  const keyNo = new Map(doc.blocks.map((b) => [b.key, b.no]));
  const blockers: Blocker[] = [...reviewing];
  const add = (code: Blocker["code"], text: string, items: Blocker["items"]): void => void (items.length > 0 && blockers.push({ code, text, count: items.length, items: plural(items) }));

  // ── 未处理的修改（任何来源）
  // 本人有没存成版本的草稿时按草稿数（稿子页也是这么数的）；草稿没存，下面照样拦着不让签
  const draft = draftOf(deps, art.artifact_version_id, userId);
  const authors = authorsOf(art, draft);
  const pend = pendingChanges(draft ? load(deps, art, userId) : { art, draft: null, bytes: doc.bytes, projection: doc.projection, keys: doc.keys }, userId);
  // 本人改的（含按审查卡片逐张决定过的）不用再逐处点：保存成新的一版时并入正文
  const own = pend.filter((c) => originOfAuthor(c.change.author, authors, userId) === "self");
  const others = pend.filter((c) => !own.includes(c));
  add("pending_changes", `还有 ${others.length} 处修改没有处理`, others.map((c) => ({ title: `${{ ai: "AI 的", member: "同事的", self: "本人的", external: "外部的" }[originOfAuthor(c.change.author, authors, userId)]}修改：${changeBrief(c.change)}`, block: c.block, block_no: c.block ? (keyNo.get(c.block) ?? null) : null, issue_id: null })));
  const miss = art.kind === "revision_draft" ? deps.unwritten?.(art, userId) : null;
  if (miss && miss.names.length > 0)
    blockers.push({ code: "card_unwritten", doc: miss.doc, text: `有 ${miss.names.length} 条审查意见你接受了，修订稿里还没有：写进去，或撤回`, count: miss.names.length, items: miss.names.map((title) => ({ title, block: null, block_no: null, issue_id: null })) });
  if (miss?.turned?.length)
    blockers.push({ code: "card_unwritten", doc: miss.doc, text: `有 ${miss.turned.length} 条审查意见，你在助手做的时候改了主意，这一稿里还是原来定的：到稿子里改，或在工作台撤回`, count: miss.turned.length, items: miss.turned.map((title) => ({ title, block: null, block_no: null, issue_id: null })) });
  const vs = lineageVersions(deps, art);
  const forks = concurrentVersions(vs);
  if (forks.length > 0 && (vs.at(-1)?.artifact_version_id === art.artifact_version_id || forks.some((v) => v.artifact_version_id === art.artifact_version_id)))
    add("concurrent", "还有一版没有合并：同一份文书有人各改出了一版", [...forks, vs.at(-1)!].filter((v) => v.artifact_version_id !== art.artifact_version_id).map((v) => ({ title: `第 ${vs.indexOf(v) + 1} 版：合进来，或写明以哪一版为准`, block: null, block_no: null, issue_id: null })));
  if (own.length > 0) add("unsaved", `你自己改的 ${own.length} 处还带着修订痕迹，保存成新的一版时并入正文`, [{ title: "你自己的修改，不用逐处处理", block: own[0]!.block, block_no: null, issue_id: null }]);
  else if (draft) add("unsaved", "你在这一版上还有没保存成版本的改动", [{ title: "先保存或放弃改动", block: null, block_no: null, issue_id: null }]);

  // ── 一区
  const checked: CheckedRow[] = [];
  const row = (r: Omit<CheckedRow, "recheck">): void => {
    const c = confirmOf(r.item, r.state);
    checked.push({ ...r, recheck: c.recheck });
    // 重看之后签发人自己点过“确认”：视作本人处置
    if (c.confirmed && !r.done) checked[checked.length - 1]!.done = { by: userId, at: "", action: "confirm", note: null };
  };
  for (const q of requests.filter((r) => r.source === "reviewer" && REVIEWER_MUST.has(r.category ?? ""))) {
    const st = sha([q.request_id, q.status, q.status_at]);
    const closed = q.status === "done" || q.status === "declined";
    // 系统回看认的“已改到”，没有人点过：写明是系统认的
    const bySystem = closed && q.status_by === null;
    row({ item: `rq:${q.request_id}`, state: st, kind: "reviewer", group: `rq:${q.request_id}`, title: `独立复核 · ${CATEGORY_LABEL[q.category ?? "other"]}：${q.text}`, quote: q.quote, ...(q.moved ? { moved: q.moved } : {}), block: q.blocks[0] ?? null, block_no: keyNo.get(q.blocks[0] ?? "") ?? null, inferred: false, done: closed ? { by: q.status_by ?? "", at: q.status_at ?? "", action: bySystem ? "system" : q.status, note: q.note } : null, request_id: q.request_id, block_issue: null });
  }
  for (const f of findings.filter((x) => x.kind === "admission" || x.kind === "partial_number" || x.kind === "served_date")) {
    const m = marks.get(f.item);
    const ok = m?.action === "false_positive";
    row({ item: f.item, state: sha(f.item), kind: f.kind as "admission" | "partial_number" | "served_date", group: `${f.kind}|${f.title}`, title: `系统拦下 · ${f.kind === "admission" ? "承认类用词" : f.kind === "served_date" ? "日期没跟着更正" : "数额比对"}：${f.title}`, quote: f.quote, block: f.block, block_no: f.block_no, inferred: f.inferred, done: ok ? { by: m.by, at: m.at, action: "false_positive", note: m.note } : null, request_id: null, block_issue: f.issue_id });
  }
  const rowItems = (xs: CheckedRow[]): Blocker["items"] => xs.map((x) => ({ title: x.title, block: x.block, block_no: x.block_no, issue_id: x.block_issue }));
  add("reviewer_open", "独立复核提出的自认、事实、数额、引用类意见还没有逐条处置", rowItems(checked.filter((c) => c.kind === "reviewer" && !c.done)));
  add("check_open", "系统拦下的句子还没有处理：改稿，或看过认为写得对", rowItems(checked.filter((c) => c.kind !== "reviewer" && !c.done)));

  // ── 只能改稿或改决定的
  const fixItems = (k: CheckFinding["kind"]): Blocker["items"] => findings.filter((f) => f.kind === k).map((f) => ({ title: f.title, block: f.block, block_no: f.block_no, issue_id: f.issue_id }));
  add("placeholder", "还有没定回应方式的主张", fixItems("placeholder"));
  add("decided_not_written", "已经定了、还没写进稿子", fixItems("decided_not_written"));
  add("procedural", "管辖、时效、反申请这些程序性事项，要不要提还没定", fixItems("procedural"));

  // ── 二区
  const confirm: ConfirmRow[] = [];
  const served = servedFacts(deps, art.matter_id);
  const push = (r: Omit<ConfirmRow, "confirmed" | "returned" | "expired" | "warning" | "alone" | "unfound" | "ai_reason" | "reason_stale"> & { warning?: ConfirmRow["warning"]; ai_reason?: string | null }): void => {
    const c = confirmOf(r.item, r.state);
    const unfound = (r.kind === "admit" || r.kind === "partial") && r.quotes.length === 0;
    // 部分承认也是承认：逐条点，不和别的一起确认；能一起点的只有程序性事项
    const alone = r.kind !== "procedural" || !!r.warning || c.expired;
    const reason_stale = staleDates([r.reason, r.ai_reason].filter((x): x is string => !!x), served)[0]?.title ?? null;
    confirm.push({ warning: null, ai_reason: null, ...r, reason_stale, confirmed: c.confirmed, returned: c.returned, expired: c.expired, alone, unfound });
  };
  const opp = issues.filter((i) => i.type === "opponent");
  if (docType === "answer" || docType === "statement" || docType === "cross_exam") {
    const warn = docType === "answer" ? limitationWarning(issues) : null;
    if (docType === "answer")
      for (const i of issues.filter((x) => x.type === "procedural" && x.choice !== "undecided")) {
        const d = procDef(i.track, i.proc_key);
        if (!d?.must) continue;
        const item = `proc:${i.issue_id}`;
        push({ item, state: sha([i.issue_id, i.choice, i.decision_reason]), kind: "procedural", title: `程序 · ${i.text}`, by: i.decided_by, told_by: i.told_by, choice: CHOICE_LABEL[i.choice] ?? i.choice, reason: i.decision_reason, ai_reason: i.reason && i.reason !== i.decision_reason ? i.reason : null, scope: null, quotes: [], issue_ids: [i.issue_id], ...(i.proc_key === "limitation" && warn ? { warning: { text: `稿中第 ${warn.order} 项承认了欠款：之后再提时效，可能被认为已同意履行`, item: `${warn.choice}:${warn.issue_id}` } } : {}) });
      }
    const aims = aimsOfBlocks(doc.blocks, opp);
    const calc = calcCentsOf(deps.db, art.matter_id);
    const ourRoles = ourRolesOf({ ...deps.matterFacts(art.matter_id), docType, filename: art.filename, text: doc.blocks.map((b) => b.text).join("\n") });
    const quotesFor = (group: readonly IssueView[], all: boolean): QuoteLine[] => {
      const named = new Set(group.flatMap((i) => scopeQuantitiesOf(i.scope ?? "")).map((q) => q.norm));
      return doc.blocks
        .flatMap((b, at): QuoteLine[] => {
          const { by, list } = aims[at]!;
          if (by === "similar" || !group.some((i) => list.includes(i))) return [];
          const inferred = !group.some((i) => b.issues?.includes(i.issue_id));
          return quoteUnits(b.text).flatMap(({ text: t, parts }): QuoteLine[] => {
            const admits = parts.some((x) => admissionWords(x, ourRoles).length > 0);
            // 部分承认：写了承认的、写了承认范围里那个数的才列；只是带着别的数字的句子不列（V56 产品评审 M1：真正承认的话没有数字，漏掉了）。
            // 小标题、表格格子归进来的，只列写了承认的那几句：整张表抄一遍没有用
            if (!admits && (inferred || (!all && !scopeQuantitiesOf(t).some((q) => named.has(q.norm))))) return [];
            // 只有写了承认、数又超出律师定的范围，才说它对不上：与第一部分的系统检查是同一个判断。摆事实、算金额、写不认可的句子不标
            const off = parts.some((s) => overScope(s, list, ourRoles, calc).some((x) => group.includes(x.issue)));
            const fp = findings.some((f) => parts.includes(f.quote ?? "") && marks.get(f.item)?.action === "false_positive");
            return [{ block: b.key, no: b.no, section: b.section, text: t, marked: fp, off_scope: off, admits, ...(inferred ? { inferred } : {}) }];
          });
        })
        .sort((x, y) => Number(y.off_scope) - Number(x.off_scope) || Number(y.admits) - Number(x.admits));
    };
    // 对方把一件事写成两项、律师给的是同一句话的，合成一条看：同样的句子不叫人确认两遍
    const groups = new Map<string, IssueView[]>();
    for (const i of opp.filter((x) => x.choice === "admit" || x.choice === "partial")) {
      const k = i.scope?.trim() ? `${i.choice}|${i.scope.trim()}|${i.decided_by}` : i.issue_id;
      groups.set(k, [...(groups.get(k) ?? []), i]);
    }
    // 先放说的就是这一项的（V56 界面评审 S8：入职日期那一项，露在外面的两句都在讲医疗期）。写了承认的一句都不丢：
    // 更像在说别的项的，在那一项下面露出来，这里收进“还有几句”；没有别的项认领的，就在这里露出来
    const quoted = [...groups.values()].map((g) => ({ g, quotes: quotesFor(g, g[0]!.choice === "admit") }));
    const near = (g: readonly IssueView[], q: QuoteLine): number => Math.max(0, ...g.map((i) => closeness(i.text, q.text)));
    const ranked = (g: readonly IssueView[], quotes: readonly QuoteLine[]): QuoteLine[] =>
      quotes
        .map((q) => {
          const own = near(g, q);
          const best = Math.max(0, ...quoted.filter((o) => o.g !== g && o.quotes.some((x) => x.block === q.block && x.text === q.text)).map((o) => near(o.g, q)));
          const mine = q.admits && (own >= best || (own >= 0.15 && own >= best * 0.6));
          return { q, own, mine, rank: own + (mine ? 0.25 : 0) };
        })
        .sort((x, y) => Number(y.q.off_scope) - Number(x.q.off_scope) || y.rank - x.rank)
        .map((x, n) => ({ ...x.q, lead: x.q.off_scope || x.mine || (n === 0 && x.own > 0) }));
    for (const { g, quotes: raw } of quoted) {
      const i = g[0]!;
      const quotes = ranked(g, raw);
      push({
        item: `${i.choice}:${g.map((x) => x.issue_id).join("+")}`,
        state: sha([g.map((x) => [x.issue_id, x.choice, x.scope, x.text]), quotes.map((q) => q.text).sort()]),
        kind: i.choice === "admit" ? "admit" : "partial",
        title: `${i.choice === "admit" ? "承认" : "部分承认"} · 第 ${g.map((x) => x.order).join("、")} 项：${g.map((x) => x.text).join("；")}`,
        by: i.decided_by,
        told_by: i.told_by,
        choice: CHOICE_LABEL[i.choice] ?? null,
        reason: i.decision_reason,
        scope: i.scope,
        quotes,
        issue_ids: g.map((x) => x.issue_id),
        ...(g.some((x) => x.issue_id === warn?.issue_id) ? { warning: { text: "与时效抗辩有关", item: `proc:${issues.find((x) => x.proc_key === "limitation" && x.type === "procedural")?.issue_id ?? ""}` } } : {}),
      });
    }
    const unk = opp.filter((i) => i.choice === "unknown");
    // 我方自己的材料写着同一天的这件事：签发人要看得到，再决定认不认这个“不知情”
    const told = unk.length > 0 ? ownRecordsOfIssues(deps, art.matter_id, unk) : new Map<string, { filename: string; quote: string }>();
    const toldOf = (i: IssueView): string => (told.has(i.issue_id) ? `（我方《${told.get(i.issue_id)!.filename}》写着：“${told.get(i.issue_id)!.quote}”，答不知情可能站不住）` : "");
    if (unk.length > 0) push({ item: "unknown", state: sha(unk.map((i) => [i.issue_id, i.text, toldOf(i)])), kind: "unknown", title: `不知情（${unk.length} 项）：第 ${unk.map((i) => i.order).join("、")} 项${told.size > 0 ? `；其中 ${told.size} 项我方材料有记录` : ""}`, by: null, told_by: null, choice: "不知情，由对方举证", reason: null, scope: null, quotes: unk.map((i) => ({ block: "", no: null, section: `第 ${i.order} 项`, text: `${i.text}${toldOf(i)}`, marked: false, off_scope: false, admits: false })), issue_ids: unk.map((i) => i.issue_id) });
  }
  // 带理由放行：没写理由的先拦着（起草人补），写了的由签发人确认
  const needReason = findings.filter((f) => f.release === "reason");
  add("check_open", "稿中缺少的回应要补写，或写一句理由请签发人确认", needReason.filter((f) => marks.get(f.item)?.action !== "explained").map((f) => ({ title: f.title, block: f.block, block_no: f.block_no, issue_id: f.issue_id })));
  for (const f of needReason) {
    const m = marks.get(f.item);
    if (m?.action === "explained") push({ item: `rel:${f.item}`, state: sha([f.item, m.note]), kind: "release", title: `带理由放行 · ${f.title}`, by: m.by, told_by: null, choice: null, reason: m.note, scope: null, quotes: f.quote ? [{ block: f.block ?? "", no: f.block_no, section: "", text: f.quote, marked: false, off_scope: false, admits: false }] : [], issue_ids: f.issue_id ? [f.issue_id] : [] });
  }
  // 对方文书逐段对照：做过的按结果判；没做的由签发人自己勾
  if (docType === "answer" && opp.length > 0) {
    const pr = opponentProgress(deps, art.matter_id);
    if (pr && pr.unmapped > 0) add("unmapped", "对方文书还有段落没有对照", Array.from({ length: pr.unmapped }, () => ({ title: "对方文书里的一段", block: null, block_no: null, issue_id: null })));
    else if (!pr) push({ item: "compared", state: sha(["compared", art.sha256]), kind: "compared", title: "我已自行与对方文书逐段对照", by: null, told_by: null, choice: null, reason: null, scope: null, quotes: [], issue_ids: [] });
  }

  const returned = confirm.filter((c) => c.returned !== null);
  add("returned", "有标记退回的项：退回给起草人，或改为确认", returned.map((c) => ({ title: c.title, block: null, block_no: null, issue_id: c.issue_ids[0] ?? null })));
  add("confirm", "还有要你本人逐条确认的取舍", confirm.filter((c) => !c.confirmed && c.returned === null).map((c) => ({ title: c.title, block: null, block_no: null, issue_id: c.issue_ids[0] ?? null })));
  const recheck = checked.filter((c) => c.recheck);
  add("confirm", "标了“我要重看”的还没有确认", rowItems(recheck));

  // ── 按节看过（签发人本人）
  const unseen = sectionsOf(deps, art, doc.projection, doc.keys, userId).map((s, i) => ({ key: s.key, title: s.title || `第 ${i + 1} 节`, no: i + 1, seen: s.seen, from: s.from, to: s.to })).filter((s) => !s.seen && doc.projection.blocks.slice(s.from, s.to + 1).some((b) => b.text.trim())).map(({ key, title, no }) => ({ key, title, no }));
  // ── 未复算的数
  const rows = ((): ReturnType<typeof blocksOfSections>["rows"] => {
    try {
      return blocksOfSections(sectionsOfDocx(doc.bytes).sections).rows;
    } catch {
      return []; // 读不成表格结构的（外部文件的复杂表格）只看段落
    }
  })();
  const unchecked_amounts = uncheckedAmounts({ blocks: doc.blocks, rows: rows ?? [], calc: calcCentsOf(deps.db, art.matter_id), sources: sourceCents(deps.db, art.matter_id, issues) });
  // 没有对方主张要回应的稿子（上诉状、催告函……），不提“没有记下在回应哪一项”
  return { ...base, review, refs_known: refsKnown || !issues.some((i) => i.type === "opponent"), checked, confirm, blockers, unseen, unchecked_amounts, unknown_refs: unknownRefs(doc.blocks, deps.lawdb), stale: staleCopies(deps, art, (a) => (a.artifact_version_id === art.artifact_version_id ? doc : docOf(deps, a)).blocks), blanks: blanksIn(doc.blocks, cellNames(doc.projection.blocks)), other_open_requests: requests.filter((r) => (r.status === "open" || r.status === "pending_adoption") && !(r.source === "reviewer" && REVIEWER_MUST.has(r.category ?? ""))).length, ...((n) => (n > 0 ? { review_unplaced: { n, run_id: art.run_id! } } : {}))(unplacedReviewItems(deps, art)), compared: comparedToLastSigned(deps, art, doc) };
}

/** 和上次签发的版本比：改了哪几段。 */
function comparedToLastSigned(deps: PageDeps, art: ArtRow, doc: Doc): SignoffView["compared"] {
  const versions = lineageVersions(deps, art);
  const at = versions.findIndex((v) => v.artifact_version_id === art.artifact_version_id);
  const prev = versions.slice(0, at < 0 ? versions.length : at).reverse().find((v) => v.status === "approved" || v.status === "issued" || deps.db.get(`SELECT 1 AS x FROM approvals WHERE artifact_version_id = ? AND decision = 'approved' AND assurance_level = 'device_signature'`, [v.artifact_version_id]));
  const pa = prev ? artOf(deps, prev.artifact_version_id) : null;
  if (!prev || !pa || !isDocx(pa)) return null;
  const old = docOf(deps, pa);
  const was = new Map(old.blocks.map((b) => [b.key, b.text]));
  const changed = doc.blocks.filter((b) => (b.text.trim() || was.get(b.key)?.trim()) && was.get(b.key) !== b.text).map((b) => ({ key: b.key, no: b.no, text: [...b.text].slice(0, 200).join("") }));
  return { artifact_version_id: prev.artifact_version_id, version: versions.indexOf(prev) + 1, changed };
}

/** 起草人做的处置：误拦、带理由放行。只认当前稿子里真有的那一条。 */
export function markCheck(deps: SignoffDeps, art: ArtRow, userId: string, p: { item: string; action: "false_positive" | "explained" | "clear"; note?: string | null }): void {
  const f = findingsOf(deps, art).findings.find((x) => x.item === p.item);
  if (!f) throw new DomainError("stale_change", "这一条已经变了，请刷新后再处理", 409);
  const note = typeof p.note === "string" ? p.note.trim().slice(0, 400) : "";
  if (p.action === "false_positive" && f.release !== "mark") throw new DomainError("validation", "这一条不能这样放行", 422);
  if (p.action === "explained") {
    if (f.release !== "reason") throw new DomainError("validation", "这一条要改稿或改决定，不能凭理由放行", 422);
    if ([...note].length < 4) throw new DomainError("validation", "请写一句理由（至少 4 个字），签发人会看到", 422);
  }
  writeRecord(deps, { matterId: art.matter_id, kind: "check.mark", subjectId: art.artifact_version_id, author: userId, body: { item: p.item, state: sha(p.item), action: p.action, ...(note ? { note } : {}) } });
}

/** 同一种情况的几句一起放行：逐条都要是当前稿子里真有的。 */
export function markChecks(deps: SignoffDeps, art: ArtRow, userId: string, items: readonly string[]): void {
  for (const item of new Set(items)) markCheck(deps, art, userId, { item, action: "false_positive" });
}

/**
 * 同一类的几项看完一起确认（第 56 批：一份答辩书逐条点要五十次，点到后来没有人还在看）。
 * 每一项照样各记一条、各带自己的 state；要单独点的、看过之后又变了的，混在里面就整批不收。
 */
export function confirmItems(deps: SignoffDeps, art: ArtRow, userId: string, items: readonly { item: string; state: string }[]): void {
  const v = signoffView(deps, art, userId);
  const rows = items.map((x) => {
    const c = v.confirm.find((r) => r.item === x.item);
    if (!c || c.state !== x.state) throw new DomainError("stale_change", "其中有一项刚刚变过，请看过新的再确认", 409);
    if (c.alone) throw new DomainError("validation", `“${c.title.slice(0, 40)}”要单独确认`, 422);
    return c;
  });
  if (rows.length === 0 || new Set(rows.map((r) => r.kind)).size > 1) throw new DomainError("validation", "只能把同一类的几项一起确认", 422);
  for (const c of rows) writeRecord(deps, { matterId: art.matter_id, kind: "signoff.confirm", subjectId: art.artifact_version_id, author: userId, body: { item: c.item, state: c.state, action: "confirm" } });
}

/** 签发人逐条确认、退回、改回重看。state 由内核按当前内容算，界面带来的只用来核对没有看旧页面。 */
export function confirmItem(deps: SignoffDeps, art: ArtRow, userId: string, p: { item: string; state: string; action: "confirm" | "return" | "clear" | "recheck"; note?: string | null }): void {
  const v = signoffView(deps, art, userId);
  const c = v.confirm.find((x) => x.item === p.item);
  const k = v.checked.find((x) => x.item === p.item);
  const cur = c ?? k;
  if (!cur || cur.state !== p.state) throw new DomainError("stale_change", "这一条的内容刚刚变过，请看过新的再确认", 409);
  if (p.action === "recheck" && !k) throw new DomainError("validation", "只有已由他人核对的条目能改回重看", 422);
  if (p.action === "confirm" && c?.unfound && [...(p.note?.trim() ?? "")].length < 2) throw new DomainError("validation", "稿子里没找到写这一项承认的话：请打开稿子看过，写明在哪一段再确认", 422);
  writeRecord(deps, { matterId: art.matter_id, kind: "signoff.confirm", subjectId: art.artifact_version_id, author: userId, body: { item: p.item, state: cur.state, action: p.action, ...(p.note?.trim() ? { note: p.note.trim().slice(0, 400) } : {}) } });
}

/** 任务还没跑完、签发人不等复核：记下是谁点的，写进签发记录。 */
export function skipReview(deps: SignoffDeps, art: ArtRow, userId: string): void {
  const stage = reviewStageOf(deps.db, art);
  if (stage.state !== "running") throw new DomainError("stale_change", "任务已经做完了，请刷新后看复核意见", 409);
  writeRecord(deps, { matterId: art.matter_id, kind: "signoff.confirm", subjectId: art.artifact_version_id, author: userId, body: { item: `run:${stage.run_id}`, state: "reviewing", action: "confirm" } });
}

/** 签发前的闸门。返回写进签发记录的摘要；不能签时抛错并给出差什么。 */
export function assertSignable(deps: SignoffDeps, art: ArtRow, userId: string): Record<string, unknown> | null {
  const v = signoffView(deps, art, userId);
  if (v.blockers.length > 0) throw new DomainError("signoff_incomplete", `还不能签发：${v.blockers.map((b) => b.text).join("；")}`, 409, { reason: "signoff", blockers: v.blockers.map((b) => ({ code: b.code, count: b.count, text: b.text })) });
  if (!isDocx(art)) return v.review.waived ? { review: "没有等独立复核做完" } : null;
  return {
    doc_type: v.doc_type,
    refs_known: v.refs_known,
    checked: v.checked.map((c) => ({ item: c.item, by: c.done?.by ?? null, action: c.done?.action ?? null })),
    confirmed: v.confirm.map((c) => ({ item: c.item, state: c.state })),
    // 没打开过的节可以签，但这一句进审计
    unseen_sections: v.unseen.map((s) => s.title.slice(0, 80)),
    review: v.review.waived ? "没有等独立复核做完" : v.review.state,
  };
}

/** 退回时给起草人的一段话：签发人写的加上标记退回的几项。 */
export function returnNote(deps: SignoffDeps, art: ArtRow, userId: string, note: string | null): string {
  const items = isDocx(art) ? signoffView(deps, art, userId).confirm.filter((c) => c.returned !== null) : [];
  return [note?.trim() || null, ...items.map((c) => `${c.title.slice(0, 60)}${c.returned ? `：${c.returned}` : ""}`)].filter(Boolean).join("；").slice(0, 200);
}

export const placeholderCount = (text: string): number => [...text.matchAll(PLACEHOLDER_RE)].length;
export type { RequestView };
export { parseManifest };
