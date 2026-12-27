/**
 * 成果页的纯逻辑（V55 06 §5）：段落怎么显示、哪些字不能直接改、待处理清单的顺序、说明文字、导入与合并还差什么。
 * 不碰 DOM、不调接口，用例在 test/v55-doc-page-ui.test.ts。
 */
import type { DiffRow, DocBlock, DocChange, DocOp, DocPage, DocRequest, DocRunning, DocVersion, ImportView, MergeConflict, Origin, Take, Who } from "../api-doc.ts";
import type { CitationItem, FactMarkView } from "./citation-review.ts";

export const isWord = (filename: string | null | undefined): boolean => /\.docx$/i.test(filename ?? "");

/** 一份成果的主页面：Word 进成果页，表格、PDF 等仍在原来的查看与签发页。 */
export const docHref = (artifactVersionId: string, filename: string | null | undefined): string => (isWord(filename) ? `/doc/${artifactVersionId}` : `/review/${artifactVersionId}`);

/** “打开修改”去哪：Word 进成果页，表格、演示稿直接进编辑，不用再点一次“编辑”。 */
export const editHref = (artifactVersionId: string, filename: string | null | undefined): string => (/\.(?:xlsx|pptx)$/i.test(filename ?? "") ? `/review/${artifactVersionId}/edit` : docHref(artifactVersionId, filename));

/** 复核、签发在哪一页：Word 在签发页，其余在成果详情页。 */
export const signHref = (artifactVersionId: string, filename: string | null | undefined): string => (isWord(filename) ? `/signoff/${artifactVersionId}` : `/review/${artifactVersionId}`);

export interface DocTarget {
  artifactId: string;
  block?: string;
  /** 这一段里要选中的几个字（“【待填】”），打字就替换 */
  mark?: string;
  importId?: string;
  merge?: boolean;
  /** 打开就和这一版比 */
  from?: string;
}
/** #/doc/<编号>?block=&import=&from=&merge=1 */
export function parseDocTarget(seg: string): DocTarget {
  const i = seg.indexOf("?");
  const q = new URLSearchParams(i < 0 ? "" : seg.slice(i + 1));
  const block = q.get("block");
  const importId = q.get("import");
  return { artifactId: i < 0 ? seg : seg.slice(0, i), ...(block ? { block } : {}), ...(block && q.get("mark") ? { mark: q.get("mark")!.slice(0, 80) } : {}), ...(importId ? { importId } : {}), ...(q.get("merge") ? { merge: true } : {}), ...(q.get("from") ? { from: q.get("from")! } : {}) };
}

/** 整页重取后，没变的段落沿用原来的对象：几百段的文书只重画变了的那几段。 */
export function shareBlocks(prev: readonly DocBlock[], next: readonly DocBlock[]): DocBlock[] {
  const old = new Map(prev.map((b) => [b.key, b]));
  return next.map((b) => {
    const o = old.get(b.key);
    return o && JSON.stringify(o) === JSON.stringify(b) ? o : b;
  });
}

// ─── 一段怎么显示 ───

export interface Piece {
  t: string;
  /** 不属于现在的正文（被删的字）：读取正文时跳过 */
  gone: boolean;
  /** 别人还没处理的修改：不能直接改 */
  locked: boolean;
  change: string | null;
  mark: "ins" | "del" | null;
  origin: Origin | null;
  b: boolean;
  i: boolean;
  u: boolean;
  /** 还没定的占位，例如【第 3 项：回应方式待定】 */
  hole: boolean;
}

const HOLE = /【[^【】]{1,60}】/g;
/** 对方的主张还没定怎么回应的占位：去争点页定。【待填】【待确认】这些在原处填（V57 产品负责人评审：点【待填】整页跳到空的争点清单）。 */
export const isIssueHole = (t: string): boolean => /^【第\s*\d+\s*项[：:]/.test(t);

export function piecesOf(b: DocBlock, o: { marks: boolean; mine: boolean }): Piece[] {
  const by = new Map(b.changes.map((c) => [c.id, c]));
  const out: Piece[] = [];
  for (const s of b.spans) {
    const c = s.c ? by.get(s.c) : undefined;
    const origin = c?.origin ?? null;
    const own = origin === "self";
    const gone = s.k === "del";
    const show = origin === null ? false : own ? o.mine : o.marks;
    if (gone && !show) continue;
    const base = { gone, locked: origin !== null && !own, change: s.c ?? null, mark: show ? (s.k ?? null) : null, origin, b: s.b === true, i: s.i === true, u: s.u === true };
    if (gone) out.push({ ...base, t: s.t, hole: false });
    else {
      let at = 0;
      for (const m of s.t.matchAll(HOLE)) {
        if (m.index > at) out.push({ ...base, t: s.t.slice(at, m.index), hole: false });
        out.push({ ...base, t: m[0], hole: true });
        at = m.index + m[0].length;
      }
      if (at < s.t.length) out.push({ ...base, t: s.t.slice(at), hole: false });
    }
  }
  return out;
}

/** 这一段为什么不能直接改字；能改返回 null。 */
export function editBlock(b: DocBlock): string | null {
  if (b.changes.some((c) => (c.kind === "delete_block" || c.kind === "delete_row") && c.origin !== "self")) return "这一段有人要整段删掉：先接受或拒绝，再改文字";
  if (b.changes.some((c) => c.kind === "delete_block" || c.kind === "delete_row")) return "这一段你已经删掉了：先撤销删除，再改文字";
  if (b.changes.some((c) => c.kind === "insert_block" && c.origin !== "self")) return "这一段是新加进来的，还没处理：先接受或拒绝，再改文字";
  if (/\n/.test(b.text)) return "这一段里有手动换行，在这里改会丢掉换行：请在 Word 里改";
  return null;
}
/** 整段已被删除（还没定稿）：显示原文加删除线。 */
export const isRemoved = (b: DocBlock): boolean => b.changes.some((c) => c.kind === "delete_block" || c.kind === "delete_row");
/** 看得见的段落：有字，或有被删的字。 */
export const isVisible = (b: DocBlock): boolean => (b.text || b.base).trim() !== "" || b.changes.length > 0;
export const othersIn = (b: DocBlock): DocChange[] => b.changes.filter((c) => c.origin !== "self");

// ─── 段落标签 ───

/** “第 3 段”“第 3～5 段”“第 3、7 段” */
export function blocksLabel(keys: readonly string[], blocks: readonly DocBlock[]): string {
  const at = new Map(blocks.map((b) => [b.key, b.no]));
  const ns = [...new Set(keys.map((k) => at.get(k)).filter((n): n is number => typeof n === "number"))].sort((a, b) => a - b);
  if (ns.length === 0) return "";
  const runs: [number, number][] = [];
  for (const n of ns) {
    const last = runs[runs.length - 1];
    if (last && last[1] === n - 1) last[1] = n;
    else runs.push([n, n]);
  }
  return `第 ${runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}、${b}` : `${a}～${b}`)).join("、")} 段`;
}
/** 从一段到另一段（按住 Shift 点另一段的把手），空段不算。 */
export function rangeKeys(blocks: readonly DocBlock[], a: string, b: string): string[] {
  const i = blocks.findIndex((x) => x.key === a);
  const j = blocks.findIndex((x) => x.key === b);
  if (i < 0 || j < 0) return [b];
  return blocks.slice(Math.min(i, j), Math.max(i, j) + 1).filter((x) => x.no !== null).map((x) => x.key);
}

// ─── 待处理清单 ───

export type ListItem = { id: string; type: "change"; block: DocBlock | null; part: string | null; change: DocChange } | { id: string; type: "request"; request: DocRequest } | { id: string; type: "suggestion"; suggestion: DocPage["suggestions"][number] };

/** 右侧“修改与意见”：别人还没处理的修改按正文顺序在前，没处理的意见在后，AI 的建议最后。J / K 按这个顺序走。 */
export function pendingList(p: Pick<DocPage, "blocks" | "outside" | "requests" | "suggestions">): ListItem[] {
  const at = new Map(p.blocks.map((b, i) => [b.key, i]));
  const first = (keys: readonly string[]): number => Math.min(...keys.map((k) => at.get(k) ?? 1e9), 1e9);
  return [
    ...p.blocks.flatMap((b) => othersIn(b).map((c): ListItem => ({ id: `c:${c.id}`, type: "change", block: b, part: null, change: c }))),
    ...p.outside.flatMap((o) => o.changes.filter((c) => c.origin !== "self").map((c): ListItem => ({ id: `c:${c.id}`, type: "change", block: null, part: o.part, change: c }))),
    ...p.requests
      .filter((r) => r.status === "open" || r.status === "pending_adoption")
      .sort((a, b) => first(a.blocks) - first(b.blocks) || a.at.localeCompare(b.at))
      .map((r): ListItem => ({ id: `r:${r.request_id}`, type: "request", request: r })),
    ...p.suggestions.map((s): ListItem => ({ id: `s:${s.suggestion_id}`, type: "suggestion", suggestion: s })),
  ];
}
/** AI 这一轮开始时稿子里已有什么；连着做几条意见算一轮，完了只报这一轮的。 */
export interface RunBatch {
  ids: Set<string>;
  changes: Set<string>;
  suggestions: Set<string>;
}
type RunPage = Pick<DocPage, "blocks" | "outside" | "requests" | "suggestions" | "running">;
const aiChanges = (p: RunPage): { id: string; sig: string }[] => p.blocks.flatMap((b) => b.changes.filter((c) => c.origin === "ai").map((c) => ({ id: `c:${c.id}`, sig: `${b.key}|${c.before}|${c.after}` })));
export function trackRun(batch: RunBatch | null, before: RunPage, now: RunPage): RunBatch | null {
  const b = batch ?? (before.running || now.running ? { ids: new Set<string>(), changes: new Set(aiChanges(before).map((c) => c.sig)), suggestions: new Set(before.suggestions.map((s) => s.suggestion_id)) } : null);
  for (const r of [before.running, now.running]) if (b && r) for (const id of [r.request_id, ...r.queue]) if (id) b.ids.add(id);
  return b;
}
/** 一轮做完说一句：改进正文几处、放到建议里几条、没改成几条；点了去第一处。 */
export function runResult(b: RunBatch, p: RunPage): { text: string; bad: boolean; go: string | null } {
  const done = aiChanges(p).filter((c) => !b.changes.has(c.sig));
  const tips = p.suggestions.filter((s) => !b.suggestions.has(s.suggestion_id));
  // 放到建议里的意见仍开着，不算没改成
  const open = p.requests.filter((r) => b.ids.has(r.request_id) && r.status === "open").length;
  const stuck = Math.max(0, open - tips.length);
  const parts = [done.length > 0 ? `改好了 ${done.length} 处` : "", tips.length > 0 ? `${tips.length} 条改法没有直接改进正文，放在右侧“AI 的建议”里` : "", stuck > 0 ? `${stuck} 条意见没有改成，原因写在意见上` : ""].filter(Boolean);
  return { text: parts.length > 0 ? parts.join("；") : "AI 看过了，没有要改的字；说明写在意见上", bad: stuck > 0, go: done[0]?.id ?? (tips[0] ? `s:${tips[0].suggestion_id}` : null) };
}
export const ownChanges = (p: Pick<DocPage, "blocks" | "outside">): { block: DocBlock | null; part: string | null; change: DocChange }[] => [
  ...p.blocks.flatMap((b) => b.changes.filter((c) => c.origin === "self").map((change) => ({ block: b, part: null, change }))),
  ...p.outside.flatMap((o) => o.changes.filter((c) => c.origin === "self").map((change) => ({ block: null, part: o.part, change }))),
];

/** 每条的记号：修改的编号每存一次都会重排，按所在段、谁改的、前后的字认；一样的按先后数。 */
function marksOf(list: readonly ListItem[]): string[] {
  const n = new Map<string, number>();
  return list.map((x) => {
    if (x.type !== "change") return x.id;
    const m = JSON.stringify([x.block?.key ?? x.part, x.change.kind, x.change.author, x.change.before, x.change.after]);
    n.set(m, (n.get(m) ?? 0) + 1);
    return `${m}#${n.get(m)}`;
  });
}
/** 页面换新后，原来选中的那一条现在是哪一条；已经不在了就是 null。 */
export function carried(before: readonly ListItem[], id: string, after: readonly ListItem[]): string | null {
  const i = before.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const j = marksOf(after).indexOf(marksOf(before)[i]!);
  return j < 0 ? null : after[j]!.id;
}
/** 处理完一条后焦点落到哪一条：原位置往下最近的一条，没有就往上。 */
export function nextAfter(before: readonly ListItem[], done: string, after: readonly ListItem[]): string | null {
  const i = before.findIndex((x) => x.id === done);
  const was = marksOf(before);
  const now = marksOf(after);
  for (const k of [...was.slice(i + 1), ...was.slice(0, Math.max(0, i)).reverse()]) {
    const j = now.indexOf(k);
    if (j >= 0) return after[j]!.id;
  }
  return after[0]?.id ?? null;
}

/** 按来源归并：哪些能一次接受（同事的），哪些只能一次拒绝（AI 的、外部的）。 */
export interface ScopeRow {
  key: string;
  label: string;
  n: number;
  accept: { action: "accept"; author_id: string; origin: "member" } | null;
  reject: { action: "reject"; author_id?: string; origin: Origin };
}
export function scopeRows(p: Pick<DocPage, "blocks" | "outside" | "names">): ScopeRow[] {
  const all = [...p.blocks.flatMap((b) => b.changes), ...p.outside.flatMap((o) => o.changes)];
  const n = (f: (c: DocChange) => boolean): number => all.filter(f).length;
  const rows: ScopeRow[] = [];
  const ai = n((c) => c.origin === "ai");
  if (ai > 1) rows.push({ key: "ai", label: "AI", n: ai, accept: null, reject: { action: "reject", origin: "ai" } });
  for (const u of [...new Set(all.filter((c) => c.origin === "member" && c.author_id).map((c) => c.author_id!))]) {
    const k = n((c) => c.origin === "member" && c.author_id === u);
    if (k > 1) rows.push({ key: u, label: p.names[u] ?? "同事", n: k, accept: { action: "accept", author_id: u, origin: "member" }, reject: { action: "reject", author_id: u, origin: "member" } });
  }
  const ext = n((c) => c.origin === "external");
  if (ext > 1) rows.push({ key: "external", label: "外部", n: ext, accept: null, reject: { action: "reject", origin: "external" } });
  return rows;
}

export const authorLabel = (c: Pick<DocChange, "origin" | "author" | "author_id">, names: Record<string, string>): string => (c.origin === "ai" ? "AI" : c.origin === "self" ? "我" : c.origin === "member" ? ((c.author_id && names[c.author_id]) ?? c.author) : c.author.replace(/（Word 导入）$/, ""));

/** 版面里还没解决的批注（V57）：不列出来就得一页页翻。从 Word 导入时已经变成意见的那几条不重复列。 */
export function openNotes(page: Pick<DocPage, "comments" | "requests" | "blocks">): { id: number; who: string; where: string; text: string; block: string | null }[] {
  const asked = new Set((page.requests ?? []).map((r) => r.text.trim()));
  return (page.comments ?? []).filter((c) => !c.resolved && c.text.trim() !== "" && !asked.has(c.text.trim())).map((c) => {
    const no = page.blocks.find((b) => b.key === c.block)?.no ?? null;
    return { id: c.id, who: c.origin === "self" ? "我" : c.author.replace(/（Word 导入）$/, ""), where: no !== null ? `第 ${no} 段` : "", text: c.text.trim(), block: c.block };
  });
}

const q = (s: string, n = 120): string => `“${[...s].length > n ? `${[...s].slice(0, n).join("")}…` : s}”`;
/** 一处修改说的是什么。 */
export function changeText(c: Pick<DocChange, "kind" | "before" | "after">): string {
  switch (c.kind) {
    case "insert_block":
      return c.after.trim() ? `加了一段：${q(c.after)}` : "加了一个空段";
    case "delete_block":
      return c.before.trim() ? `删掉这一段：${q(c.before)}` : "删掉一个空段";
    case "insert_row":
      return `表格加了一行${c.after ? `：${q(c.after)}` : ""}`;
    case "delete_row":
      return `表格删了一行${c.before ? `：${q(c.before)}` : ""}`;
    case "split":
      return "把这里分成了两段";
    default:
      return !c.after ? `删去${q(c.before)}` : !c.before ? `加入${q(c.after)}` : `${q(c.before)}改为${q(c.after)}`;
  }
}

/** 意见点到的字稿子里已经没有了：多半改过了，由他看一眼再收。 */
export const movedLine = (word: string): string => `稿子里已经没有“${word}”了，可能改过了，请看一眼。`;

/** 意见是谁提的；别人替他录入的写“代录”。 */
export function raisedBy(r: Pick<DocRequest, "source" | "raised_by" | "raised_name" | "entered_by">, names: Record<string, string>, me: string): { who: string; proxy: string | null } {
  const name = (u: string): string => (u === me ? "我" : (names[u] ?? "同事"));
  if (r.source === "reviewer") return { who: "独立复核", proxy: null };
  const who = r.raised_by ? name(r.raised_by) : (r.raised_name ?? (r.source === "external" ? "外部" : "同事"));
  const proxy = r.source === "member" && r.raised_by && r.raised_by !== r.entered_by ? `${name(r.entered_by)}代录` : null;
  return { who, proxy };
}

/** 这几段里有别人没处理的修改：AI 不能动（AI 自己的可以重改）。 */
export function runBlocked(keys: readonly string[], p: Pick<DocPage, "blocks" | "names">): string | null {
  for (const b of p.blocks) {
    if (!keys.includes(b.key)) continue;
    const c = b.changes.find((x) => x.origin === "member" || x.origin === "external");
    if (c) return `第 ${b.no} 段有${authorLabel(c, p.names)}未处理的修改，先处理再让 AI 改。`;
  }
  return null;
}

// ─── 直接改字 ───

const squash = (s: string): string => s.replace(/[\r\n]+/g, "");

/** 在一段中间按回车：分成两段。 */
export function splitOps(key: string, text: string, at: number): DocOp[] {
  const left = text.slice(0, at);
  const right = text.slice(at);
  return [...(right ? [{ op: "replace" as const, block: key, text: left }] : []), { op: "insert_after" as const, block: key, lines: [right] }];
}
export const PASTE_MAX = 50;
/** 粘贴多段文字：第一行接在光标处，其余各成一段，光标后面的字跟在最后一段后。 */
export function pasteOps(key: string, text: string, from: number, to: number, pasted: string): DocOp[] | { text: string } | { tooMany: number } {
  const lines = pasted.split(/\r\n|\r|\n/).filter((l) => l.trim() !== "");
  if (lines.length <= 1) return { text: text.slice(0, from) + squash(lines[0] ?? "") + text.slice(to) };
  if (lines.length > PASTE_MAX) return { tooMany: lines.length };
  const rest = lines.slice(1);
  rest[rest.length - 1] += text.slice(to);
  const first = text.slice(0, from) + lines[0]!;
  return [{ op: "replace", block: key, text: first }, { op: "insert_after", block: key, lines: rest }];
}

/** 一处修改在这一段现在文字里的位置（改后接受时只换这一处的字）。 */
export function changeSpan(b: DocBlock, changeId: string): { from: number; to: number } | null {
  let at = 0;
  let from = -1;
  let to = -1;
  for (const s of b.spans) {
    if (s.c === changeId) {
      if (from < 0) from = at;
      if (s.k !== "del") to = at + s.t.length;
      else if (to < 0) to = at;
    }
    if (s.k !== "del") at += s.t.length;
  }
  return from < 0 ? null : { from, to: Math.max(from, to) };
}
// ─── 状态文字 ───

/** 句子里的时间：“刚刚保存”，其余“在 5 分钟前保存”。 */
export const whenOf = (iso: string | null | undefined, now = Date.now()): string => ((t) => (t === "刚刚" || t === "" ? t : `在${t}`))(ago(iso, now));

const min = (iso: string, now: number): number => Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return "";
  const m = min(iso, now);
  return m < 1 ? "刚刚" : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.floor(m / 60)} 小时前` : `${Math.floor(m / 1440)} 天前`;
}
export function secondsText(since: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(since)) / 1000));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}
export function runningText(r: DocRunning, now = Date.now()): string {
  return `正在按意见修改… 已 ${secondsText(r.started_at, now)}${r.queue.length > 0 ? `，后面还排着 ${r.queue.length} 条` : ""}`;
}
export const HOW: Readonly<Record<string, string>> = { "draft.ai_edit": "让 AI 按意见改", "draft.aside": "在别处也改过，另存的一版", "draft.choose": "选定了一版", "draft.restore": "恢复成以前的一版", "draft.merge": "合并了两版", "word.import": "从 Word 导入" };
/** 这一版是谁写的：任务里写出来的是 AI 生成，不能记成发起人写的（P2-4：版本比较里第 1、2 版标成“我”）。 */
export function versionWho(v: Pick<DocVersion, "by" | "ai">, names: Record<string, string>, me: string): string {
  const person = v.by === me ? "我" : (names[v.by] ?? "同事");
  return v.ai ? `AI 生成 · ${person}发起` : person;
}
/** 合并时两边怎么叫：一边是助手写的、或者两边都是同一个人的，按版本叫，不说成“同事”（V57 产品负责人第二轮）。 */
export function sideNames(ids: readonly string[], versions: readonly Pick<DocVersion, "artifact_version_id" | "version" | "by" | "ai">[], names: Record<string, string>, me: string): Map<string, string> {
  const vs = ids.map((id) => versions.find((v) => v.artifact_version_id === id));
  const person = (v: (typeof vs)[number]): string => (!v ? "同事" : v.ai ? "AI" : v.by === me ? "我" : (names[v.by] ?? "同事"));
  return new Map(ids.map((id, i) => [id, vs.some((v, k) => k !== i && person(v) === person(vs[i])) && vs[i] ? `${person(vs[i])}（第 ${vs[i]!.version} 版）` : person(vs[i])]));
}
export function versionNote(v: DocVersion, names: Record<string, string>, me: string): string {
  const who = versionWho(v, names, me);
  const how = v.imported ? `导入《${v.imported}》` : v.how ? HOW[v.how] : undefined;
  return [who, ago(v.at), how, v.status === "approved" ? "已签发" : v.status === "issued" ? "已发出" : null, v.unadopted ? "未采用" : null].filter(Boolean).join(" · ");
}
/** “改了 2 段、表格删了 1 行（6 律师费发票及付款凭证）”：表格按行数，不按格子数（第十轮界面评审 U2）。没有差别返回空。 */
export function diffCounts(all: readonly { kind: string; cells?: readonly string[]; ref?: string; computed?: true }[]): string[] {
  // 公式算出来的跟着变：不是谁改的，另说一句
  const rows = all.filter((r) => !r.computed);
  const moved = all.length - rows.length;
  const of = (k: string, table: boolean) => rows.filter((r) => r.kind === k && !!r.cells === table);
  const line = (k: string, verb: string): string => {
    const r = of(k, true);
    if (r.length === 0) return "";
    const name = (r[0]!.cells ?? []).slice(0, 2).join(" ");
    return `表格${verb}了 ${r.length} 行${r.length <= 2 && name ? `（${name.length > 22 ? `${name.slice(0, 21)}…` : name}${r.length > 1 ? "等" : ""}）` : ""}`;
  };
  const n = (k: string): number => of(k, false).length;
  const cells = rows.filter((r) => r.kind === "changed" && r.ref).length;
  return [cells ? `改了 ${cells} 格` : "", n("changed") > cells ? `改了 ${n("changed") - cells} 段` : "", n("added") ? `加了 ${n("added")} 段` : "", n("removed") ? `删了 ${n("removed")} 段` : "", line("added", "加"), line("removed", "删"), moved ? `算出来的数跟着变了 ${moved} 格` : ""].filter(Boolean);
}
export function diffSummary(rows: readonly Pick<DiffRow, "kind" | "cells" | "ref" | "computed">[]): string {
  return diffCounts(rows).join("，") || "文字没有变化";
}
/** 同步状态（与事项页同一来源）：个人事项只在本机。 */
export function syncText(s: { team: boolean; held: boolean; blocked: boolean; pending: number; at: string | null }, now = Date.now()): string {
  if (!s.team) return "仅本机";
  if (s.held) return "仅本机，还没给同事看";
  if (s.blocked) return "仅本机，团队同步没有开通";
  if (s.pending > 0) return "等待同步";
  return s.at ? `已同步到团队 · ${ago(s.at, now)}` : "等待同步";
}

// ─── 合并 ───

export const takeLabel = (t: Take | undefined): string => (!t ? "未选" : t.take === "mine" ? "用我的" : t.take === "theirs" ? "用他的" : "我来写");
/** 两边都动过的段里，还有哪几段没选；自己写的不能是空的。 */
export const openConflicts = (cs: readonly MergeConflict[], picked: Readonly<Record<string, Take>>): MergeConflict[] => cs.filter((c) => !picked[c.id] || (picked[c.id]!.take === "text" && !(picked[c.id] as { text: string }).text.trim()));
/** 以其中一版为准时，另一版会丢掉什么。 */
export function lossText(who: string, rows: readonly DiffRow[], next: number): string {
  const ns = rows.map((r) => r.no).filter((n): n is number => n !== null);
  const gone = rows.length - ns.length;
  const where = ns.length > 0 ? `在第 ${ns.slice(0, 8).join("、")}${ns.length > 8 ? " 等" : ""} 段的` : "的";
  return `${who}${where} ${rows.length} 处修改不会进入第 ${next} 版${gone > 0 && ns.length > 0 ? `（其中 ${gone} 处是删段）` : ""}。`;
}

// ─── Word 导回 ───

export interface ImportDraft {
  /** 没有另外指认的作者算谁 */
  who: Who | null;
  authors: Record<string, Who>;
  commentBy: Who | null;
  seen: readonly string[];
  conflicts: Readonly<Record<string, Take>>;
}
/** 还差什么才能导入；一条一句，按页面上的顺序。 */
export function importMissing(v: ImportView, d: ImportDraft): string[] {
  if (v.needs_base || !v.plan) return ["选这份文件是从哪一版导出的"];
  const out: string[] = [];
  if (!d.who) out.push("说明是谁改的");
  const look = v.plan.look.filter((l) => !d.seen.includes(l.id)).length;
  if (look > 0) out.push(`看过剩下的 ${look} 处`);
  const c = openConflicts(v.plan.conflicts, d.conflicts).length;
  if (c > 0) out.push(`选完剩下的 ${c} 段`);
  return out;
}
export const LOOK_TEXT: Readonly<Record<string, string>> = {
  untracked: "导入后会补上标记",
  moved: "挪动看不出来是谁改的，请在 Word 里核对",
  pending_resolved: "看一下是不是有意处理的",
  part: "这里有改动，不在正文里，导入后请在 Word 里核对",
  numbering: "核对正文里引用编号的地方",
  manual: "导入后转成一条意见，请手工改",
  format_lost: "导入后转成一条意见",
  unexplained: "说不清是怎么改的，请核对",
};

// ─── 依据 ───

export interface SourceItem {
  key: string;
  kind: "issue" | "law" | "fact";
  title: string;
  detail: string;
  state: string;
  tone: "ok" | "warn" | "plain";
}
interface Mark {
  raw: string;
  nth: number;
}
/** 全文里第 nth 次出现的这几个字落在哪一段；数不到就取第一个含有它的段。 */
export function blockOfMark(blocks: readonly Pick<DocBlock, "key" | "text">[], m: Mark): string | null {
  let left = Math.max(1, m.nth);
  let first: string | null = null;
  if (!m.raw) return null;
  for (const b of blocks) {
    let i = b.text.indexOf(m.raw);
    while (i >= 0) {
      first ??= b.key;
      if (--left === 0) return b.key;
      i = b.text.indexOf(m.raw, i + m.raw.length);
    }
  }
  return first;
}

const CITE = /^(《.+》|[^第《》]{2,})([（(][^（）()]*[）)])?\s*(第.+)$/s;
/**
 * 一处引用写在哪一段。连着写的照原文找；核对结果里的“《某法》第几条”常常是拼起来的：同一段里法名只写一次、后面跟着几个条号，
 * 或者依据表里法名一格、条号一格——这时找同一段（表格里同一行）里既有法名又有条号的那一处，落在写着条号的那一段或那一格
 * （V57 第六轮界面评审该改 3：原先 47 处里 24 处点了跳不过去）。
 */
export function blockOfCite(blocks: readonly Pick<DocBlock, "key" | "text" | "cell">[], m: Mark, claim = ""): string | null {
  const parts = CITE.exec(m.raw);
  if (!parts) return blockOfMark(blocks, m) ?? inClaim(blocks, claim, articleIn(m.raw));
  // 带着施行日期的先按带日期的找：正文里另写过不带日期的同一条，那是另一处
  return splitCite(blocks, m, `${parts[1]!}${parts[2] ?? ""}`, parts[3]!, claim) ?? (parts[2] ? splitCite(blocks, m, parts[1]!, parts[3]!, claim) : null) ?? inClaim(blocks, claim, parts[3]!);
}
/** 一处引用里的条号那几个字（“第一百零三条第二款”）；跳过去时选中它。 */
export function articleIn(raw: string): string {
  return CITE.exec(raw)?.[3] ?? /第[^第]{1,16}条[^条]{0,12}$/.exec(raw)?.[0] ?? raw;
}
/** 法名在正文里用的是简称，照原文对不上：看引它的那句话在哪一段 */
function inClaim(blocks: readonly Pick<DocBlock, "key" | "text">[], claim: string, no: string): string | null {
  const head = claim.trim().slice(0, 16);
  return head.length < 8 ? null : (blocks.find((b) => b.text.includes(head) && b.text.includes(no))?.key ?? null);
}
function splitCite(blocks: readonly Pick<DocBlock, "key" | "text" | "cell">[], m: Mark, law: string, no: string, claim: string): string | null {
  const rowText = new Map<string, string>();
  const rowOf = (b: Pick<DocBlock, "cell">): string => `${b.cell!.table}:${b.cell!.row}`;
  for (const b of blocks) if (b.cell) rowText.set(rowOf(b), `${rowText.get(rowOf(b)) ?? ""}${b.text}\n`);
  // 不带书名号的简称（“民法典第…条”）不能对到书名号里的那个名字上
  const named = (t: string, from = 0): number => {
    let i = t.indexOf(law, from);
    while (i > 0 && !law.startsWith("《") && /[《〈国]/.test(t[i - 1]!)) i = t.indexOf(law, i + 1);
    return i;
  };
  // 这句话全文只在一段里出现的才算数；几段开头一样（“主要法律依据：……”“依《某法》第……”）的照旧数第几处
  const flat = (t: string): string => t.replace(/\s+/g, " ");
  const said = claim.trim().replace(/…$/, "");
  const holds = said.length > 7 ? blocks.filter((b) => flat(b.cell ? rowText.get(rowOf(b))! : b.text).includes(said) && b.text.includes(no)) : [];
  const only = holds.length === 1 ? holds[0]!.key : null;
  let left = Math.max(1, m.nth);
  let first: string | null = null;
  let hit: string | null = null;
  for (const b of blocks) {
    const whole = b.text.split(m.raw).length - 1;
    const from = b.cell ? 0 : named(b.text);
    const split = whole === 0 && b.text.indexOf(no, Math.max(0, from)) >= 0 && named(b.cell ? rowText.get(rowOf(b))! : b.text) >= 0 ? 1 : 0;
    if (whole + split === 0) continue;
    // 引它的那句话就在这一段，不用数第几处
    if (only !== null && b.key === only) return b.key;
    first ??= b.key;
    left -= whole + split;
    if (left <= 0) hit ??= b.key;
  }
  return hit ?? first;
}

const ISSUE_TYPE: Readonly<Record<string, string>> = { opponent: "对方主张", ours: "我方主张", procedural: "程序性事项" };
export interface IssueLite {
  issue_id: string;
  type: string;
  order: number;
  text: string;
  choice: string;
  choice_label: string | null;
  evidence?: { quote: string | null; note: string | null }[];
}
/** 每一段的依据：回应的是哪一项主张、引了哪条法、写到哪条事实与它的出处。 */
export function sourcesOf(blocks: readonly DocBlock[], cites: readonly CitationItem[], facts: readonly FactMarkView[], issues: readonly IssueLite[], plain: (t: string) => string = (t) => t): Map<string, SourceItem[]> {
  const out = new Map<string, SourceItem[]>();
  const add = (key: string | null, x: SourceItem): void => {
    if (!key) return;
    const l = out.get(key) ?? [];
    if (!l.some((y) => y.key === x.key)) out.set(key, [...l, x]);
  };
  const byId = new Map(issues.map((i) => [i.issue_id, i]));
  for (const b of blocks)
    for (const id of b.issues) {
      const i = byId.get(id);
      if (i) add(b.key, { key: `i:${id}`, kind: "issue", title: `回应${ISSUE_TYPE[i.type] ?? "争点"}第 ${i.order} 项`, detail: i.text, state: i.choice === "undecided" ? "还没定怎么回应" : (i.choice_label ?? ""), tone: i.choice === "undecided" ? "warn" : "plain" });
    }
  for (const c of cites) {
    const raw = plain(c.raw);
    const nth = Number(/#(\d+)$/.exec(c.key ?? "")?.[1] ?? 1);
    const bad = c.kind === "wrong" || c.decision === "unsupported";
    add(blockOfCite(blocks, { raw, nth }, plain(c.claim ?? "")), { key: `l:${c.key ?? raw}`, kind: "law", title: raw, detail: plain(c.article_text ?? c.reason ?? ""), state: c.kind === "wrong" ? "不合用" : c.kind === "case" ? "案号没法在本机核对" : c.kind === "outside" ? "法规库里没有，须人工核对" : c.decision === "supported" ? "律师定了合用" : c.decision === "unsupported" ? "律师标为不合用" : "条文已核对，合不合用待你定", tone: bad ? "warn" : c.kind === "ok" ? "ok" : "warn" });
  }
  for (const m of facts) {
    const key = blockOfMark(blocks, { raw: plain(m.raw), nth: m.nth });
    for (const f of m.facts) add(key, { key: `f:${f.fact_id}`, kind: "fact", title: plain(f.statement), detail: [f.filename ? `《${plain(f.filename)}》` : "", f.quote ? `“${plain(f.quote)}”` : ""].filter(Boolean).join(" "), state: f.status === "confirmed" ? "事实已确认" : "事实还没确认", tone: f.status === "confirmed" ? "ok" : "warn" });
  }
  return out;
}
/** 还没定的占位：待定几处、已定还没写出几处。 */
export function holesOf(blocks: readonly Pick<DocBlock, "text" | "key">[]): { open: number; decided: number; firstOpen: string | null } {
  let open = 0;
  let decided = 0;
  let firstOpen: string | null = null;
  for (const b of blocks)
    for (const m of b.text.matchAll(/【第\s*\d+\s*项[：:]([^【】]*)】/g)) {
      if (/待写出/.test(m[1]!)) decided++;
      else {
        open++;
        firstOpen ??= b.key;
      }
    }
  return { open, decided, firstOpen };
}

/** 说这一段在哪：段首写着条号的说条号（“第 1.1 条”），没有的说第几段（V57 第四轮界面评审该改 6）。 */
export function placeOf(b: { text: string; no: number | null }): string {
  const m = /^\s*(?:第\s*([零〇一二两三四五六七八九十百\d]{1,6})\s*条|(\d{1,2}(?:\.\d{1,2}){1,3})(?![\d.]*\s*[%％元]))/.exec(b.text);
  if (m) return m[1] ? `第${/^\d/.test(m[1]) ? ` ${m[1]} ` : m[1]}条` : `第 ${m[2]} 条`;
  return b.no !== null ? `第 ${b.no} 段` : "";
}
