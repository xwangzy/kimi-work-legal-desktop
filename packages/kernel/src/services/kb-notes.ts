/**
 * 本地知识库（V57 D-742、D-743）：一条知识是一页正文加少量属性。只存在本人的加密账本里，不随事项同步；
 * 给团队用要提交到知识库、经批准人批准（library.ts），那一份随知识库事项端到端加密同步。
 *
 * 从案件里存下来的，默认只能用在同一客户的事项：里面的事实、名字、数字都是那位客户的。要改成“哪个案件都能用”，先把当事人和证件号改掉。
 * 来源事项设了隔离、本人不在名单里的，这条连标题也不再给看。
 */
import { DomainError, newId, validation } from "@zr-legal/domain";
import type { Lawdb } from "@zr-legal/lawdb";
import type { KernelDb } from "../db.ts";
import { hostileIn } from "./hostile-text.ts";
import { isolation } from "./isolation.ts";
import { ftsSearch, indexValues, type Hit, type IndexRow } from "./kb-search.ts";
import { citesIn, cleanTitle, dropRefs, hideRefs, lawStateOf, lawTrouble, linkMention, linksIn, mentionsOf, renameIn, titleKey, type LawRef, type NoteLink } from "./kb-links.ts";
import { askOf, grams, KB_TEXT_V, plain, refGram, type Ask } from "./kb-text.ts";

export const KINDS = ["rule", "case", "practice", "clause", "other"] as const;
export type NoteKind = (typeof KINDS)[number];
export const KIND_TEXT: Readonly<Record<NoteKind, string>> = { rule: "规则与法条", case: "案例", practice: "办案经验", clause: "条款写法", other: "其他" };
export type NoteStatus = "active" | "doubt" | "old";
export type Reach = "any" | "client" | "matter";
export type SourceKind = "own" | "import" | "artifact" | "answer" | "material" | "law" | "team";
/** 一条知识是一页，不是一本书：再长就该放进事项材料 */
export const BODY_MAX = 100_000;
const BASIS_MAX = 1000;
/** 旧名一直留着，外面写着旧名的链接才找得到。 */
const ALIASES_MAX = 60;

export interface KbDeps {
  db: KernelDb;
  tenantId: string;
  lawdb: Lawdb;
  /** 这个事项的当事人里，有哪些写在这段文字里 */
  namesIn: (matterId: string, text: string) => string[];
  today: () => string;
}

export interface NoteRow {
  seq: number;
  note_id: string;
  tenant_id: string;
  user_id: string;
  title: string;
  title_key: string;
  aliases: string;
  kind: NoteKind;
  area: string;
  body: string;
  basis: string;
  status: NoteStatus;
  checked_on: string;
  source_kind: SourceKind;
  source_matter_id: string | null;
  source_ref: string;
  reach: Reach;
  library_matter_id: string | null;
  library_item_id: string | null;
  rev: number;
  created_at: string;
  updated_at: string;
}
export interface SourceRef {
  artifact_version_id?: string;
  document_version_id?: string;
  run_id?: string;
  filename?: string;
  /** 法条：法名与条号 */
  law?: string;
  article?: number;
  /** 导入时在文件夹里的位置 */
  path?: string;
  /** 导入时没写核对日期，按文件最后改动的日子算的 */
  file_day?: string;
  /** 从团队知识库抄来的 */
  library?: string;
}

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max) : "");
const list = (s: string): string[] => JSON.parse(s) as string[];
const now = (): string => new Date().toISOString();
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// ── 索引 ───────────────────────────────────────────────────

export const indexRow = (n: Pick<NoteRow, "title" | "aliases" | "area" | "basis" | "body">): IndexRow => ({
  title: n.title,
  tags: [...list(n.aliases), n.area].join(" "),
  // 引“第二百一十九条之一”的，看第二百一十九条时也列出来：那一页连着显示
  refs: [...new Set(citesIn(`${n.body}\n${n.basis}`).flatMap((c) => [refGram(c), refGram({ ...c, suffix: 0 })]))].join(" "),
  body: n.basis ? `${n.body}\n${n.basis}` : n.body,
});
const putIndex = (db: KernelDb, seq: number, r: IndexRow): void => void db.run(`INSERT INTO kb_fts (rowid, title, tags, refs, body) VALUES (?,?,?,?,?)`, [seq, ...indexValues(r)]);
/** 索引不存原文，删一行要把当时存进去的词原样交回去。 */
const cutIndex = (db: KernelDb, seq: number, r: IndexRow): void => void db.run(`INSERT INTO kb_fts (kb_fts, rowid, title, tags, refs, body) VALUES ('delete',?,?,?,?,?)`, [seq, ...indexValues(r)]);

/** 取词规则换过版（或第一次用）：整份重建。启动后第一次用到时查一次。 */
const checked = new WeakSet<KernelDb>();
export function ensureIndex(db: KernelDb): void {
  if (checked.has(db)) return;
  if (db.get<{ v: number }>(`SELECT text_v AS v FROM kb_index_state WHERE one = 1`)?.v !== KB_TEXT_V)
    db.tx(() => {
      db.run(`INSERT INTO kb_fts (kb_fts) VALUES ('delete-all')`);
      for (const n of db.all<NoteRow>(`SELECT * FROM kb_notes`)) putIndex(db, n.seq, indexRow(n));
      db.run(`INSERT INTO kb_index_state (one, text_v) VALUES (1, ?) ON CONFLICT (one) DO UPDATE SET text_v = excluded.text_v`, [KB_TEXT_V]);
    });
  db.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS temp.kb_terms USING fts5vocab(main, kb_fts, 'row')`);
  checked.add(db);
}

// ── 看得见哪些 ─────────────────────────────────────────────

/** 本人的条目里，来源事项设了隔离而本人不在名单里的那些事项。 */
function walled(d: KbDeps, userId: string): string[] {
  return d.db
    .all<{ m: string }>(`SELECT DISTINCT n.source_matter_id AS m FROM kb_notes n JOIN matter_isolations i ON i.matter_id = n.source_matter_id AND i.active = 1 WHERE n.tenant_id = ? AND n.user_id = ?`, [d.tenantId, userId])
    .map((r) => r.m)
    .filter((m) => !(isolation(d.db, m)?.allowed.includes(userId) ?? true));
}
/** 能看的条目：SQL 条件与参数。检索在排名之前就用它筛，看不见的不占名额。 */
export function visibleNotes(d: KbDeps, userId: string): { where: string; params: string[] } {
  const w = walled(d, userId);
  return { where: `n.tenant_id = ? AND n.user_id = ?${w.length > 0 ? ` AND (n.source_matter_id IS NULL OR n.source_matter_id NOT IN (${w.map(() => "?").join(",")}))` : ""}`, params: [d.tenantId, userId, ...w] };
}
export function noteOf(d: KbDeps, userId: string, noteId: string): NoteRow {
  const m = visibleNotes(d, userId);
  const r = d.db.get<NoteRow>(`SELECT * FROM kb_notes n WHERE n.note_id = ? AND ${m.where}`, [noteId, ...m.params]);
  if (!r) throw new DomainError("not_found", "找不到这条知识", 404);
  return r;
}
export const allNotes = (d: KbDeps, userId: string): NoteRow[] => {
  const m = visibleNotes(d, userId);
  return d.db.all<NoteRow>(`SELECT * FROM kb_notes n WHERE ${m.where} ORDER BY n.updated_at DESC`, m.params);
};

/** 标题或旧名对得上的那条。标题优先。 */
export function findByTitle(d: KbDeps, userId: string, title: string): NoteRow | null {
  const key = titleKey(title);
  const m = visibleNotes(d, userId);
  return (
    d.db.get<NoteRow>(`SELECT * FROM kb_notes n WHERE n.title_key = ? AND ${m.where}`, [key, ...m.params]) ??
    d.db.all<NoteRow>(`SELECT * FROM kb_notes n WHERE n.aliases <> '[]' AND ${m.where}`, m.params).find((n) => list(n.aliases).some((a) => titleKey(a) === key)) ??
    null
  );
}

// ── 写 ─────────────────────────────────────────────────────

/** 身份证号、电话、银行账号，和还没换回名字的代号。案号与金额不拦：公开案例和条款写法本来就有。 */
function personalMark(s: string): string | null {
  if (/〔[^〕]{1,12}〕/.test(s)) return "里面有当事人的代号";
  if (/(?<!\d)\d{17}[\dXx](?!\d)/.test(s)) return "里面有像身份证号的号码";
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(s)) return "里面有像手机号的号码";
  if (/(?<!\d)\d{16,19}(?!\d)/.test(s)) return "里面有像银行账号的号码";
  return null;
}
/** 要用到别的客户的案件里之前：还带着哪位当事人、什么号码。没有返回 null。 */
export function caseMarks(d: KbDeps, userId: string, s: string, except: string | null = null): string | null {
  const p = personalMark(s);
  if (p) return p;
  for (const { m } of d.db.all<{ m: string }>(`SELECT mm.matter_id AS m FROM open_matter_members mm JOIN matters t ON t.matter_id = mm.matter_id WHERE mm.user_id = ? AND t.tenant_id = ? AND t.lifecycle <> 'purged'`, [userId, d.tenantId])) {
    if (m === except) continue;
    const hit = d.namesIn(m, s)[0];
    if (hit) return `里面有你办过的案件的当事人（${hit}）`;
  }
  return null;
}
/** 去掉指向事项、成果的链接里的名字：给别人看、带到别处之前。 */
export const withoutRefs = <T extends Pick<NoteRow, "body" | "basis">>(n: T): T => ({ ...n, body: hideRefs(n.body, new Set()), basis: hideRefs(n.basis, new Set()) });
export const wordsOf = (n: Pick<NoteRow, "title" | "aliases" | "area" | "body" | "basis">): string => [n.title, ...list(n.aliases), n.area, n.body, n.basis].join("\n");

export interface NoteInput {
  note_id?: unknown;
  /** 打开时的版次：别的窗口已经改过就不覆盖 */
  rev?: unknown;
  title?: unknown;
  aliases?: unknown;
  kind?: unknown;
  area?: unknown;
  body?: unknown;
  basis?: unknown;
  status?: unknown;
  checked_on?: unknown;
  reach?: unknown;
}
export interface NoteSource {
  kind: SourceKind;
  matter_id: string | null;
  ref: SourceRef;
}

function setLinks(db: KernelDb, noteId: string, body: string, basis: string): void {
  db.run(`DELETE FROM kb_links WHERE note_id = ?`, [noteId]);
  for (const l of linksIn(body, basis)) db.run(`INSERT INTO kb_links (note_id, kind, target, label) VALUES (?,?,?,?)`, [noteId, l.kind, l.target, l.label.slice(0, 200)]);
}
/** 只改正文（改名、连上、清掉已删事项的名字）：不算本人核对过，核对日期不动。 */
function putBody(db: KernelDb, n: NoteRow, body: string): void {
  cutIndex(db, n.seq, indexRow(n));
  db.run(`UPDATE kb_notes SET body = ?, rev = rev + 1, updated_at = ? WHERE note_id = ?`, [body, now(), n.note_id]);
  putIndex(db, n.seq, indexRow({ ...n, body }));
  setLinks(db, n.note_id, body, n.basis);
}

/** 新建或修改。source 只在新建时用。返回条目编号与跟着改了链接的条目数。调用方已核过对来源事项的权限。 */
export function saveNote(d: KbDeps, userId: string, p: NoteInput, source: NoteSource = { kind: "own", matter_id: null, ref: {} }): { note_id: string; relinked: number } {
  ensureIndex(d.db);
  const old = p.note_id ? noteOf(d, userId, String(p.note_id)) : null;
  if (old && p.rev !== undefined && Number(p.rev) !== old.rev) throw new DomainError("conflict", "这条知识在别处改过了。先复制你写的，重新打开后再改", 409, { reason: "note_changed", rev: old.rev });
  const pick = (k: keyof NoteInput, was: string | undefined, max: number): string => (p[k] === undefined && was !== undefined ? was : text(p[k], max));
  const title = p.title === undefined && old ? old.title : cleanTitle(p.title);
  if (!title) throw validation("请写个标题，以后按它找、按它链接");
  if (typeof p.body === "string" && p.body.length > BODY_MAX) throw validation(`一条知识最多 ${BODY_MAX / 10_000} 万字。整本的资料请放进事项材料，这里只留要点`);
  if (typeof p.basis === "string" && p.basis.trim().length > BASIS_MAX) throw validation(`“依据”最多 ${BASIS_MAX} 字，这里有 ${p.basis.trim().length} 字。原文请写进正文，这里只写出处`);
  const body = pick("body", old?.body, BODY_MAX);
  const basis = pick("basis", old?.basis, BASIS_MAX);
  const area = pick("area", old?.area, 40).replace(/\s+/g, " ");
  const kind = KINDS.includes(p.kind as NoteKind) ? (p.kind as NoteKind) : (old?.kind ?? "other");
  const status: NoteStatus = ["active", "doubt", "old"].includes(p.status as string) ? (p.status as NoteStatus) : (old?.status ?? "active");
  const src = old ? { kind: old.source_kind, matter_id: old.source_matter_id, ref: JSON.parse(old.source_ref) as SourceRef } : source;
  const key = titleKey(title);
  const same = d.db.get<{ id: string }>(`SELECT note_id AS id FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND title_key = ? AND note_id <> ?`, [d.tenantId, userId, key, old?.note_id ?? ""]);
  if (same) {
    // 那一条来自对本人隔离的事项：只说标题用过，不给编号也不叫他去打开
    const see = visibleNotes(d, userId);
    const seen = d.db.get(`SELECT 1 AS x FROM kb_notes n WHERE n.note_id = ? AND ${see.where}`, [same.id, ...see.params]);
    throw new DomainError("conflict", seen ? `已经有一条叫“${title}”的知识。换个标题，或者打开那一条接着写` : `“${title}”这个标题用过了，请换一个`, 409, { reason: "title_taken", ...(seen ? { note_id: same.id } : {}) });
  }

  // 能用在哪里：从案件里来的默认只给同一客户用；没写客户的只给这个事项用
  const client = src.matter_id ? (d.db.get<{ c: string | null }>(`SELECT client_name AS c FROM matters WHERE matter_id = ?`, [src.matter_id])?.c ?? null) : null;
  let reach: Reach = p.reach === "any" || p.reach === "client" || p.reach === "matter" ? p.reach : (old?.reach ?? (src.matter_id ? (client ? "client" : "matter") : "any"));
  // 没有来源事项的只有两种：哪个案件都能用，或只供自己查（matter，不带进任务）
  if (reach === "client" && !client) reach = "matter";
  let aliases = (Array.isArray(p.aliases) ? p.aliases.map(cleanTitle) : old ? list(old.aliases) : []).filter((a) => a && titleKey(a) !== key);
  const renamed = old && titleKey(old.title) !== key;
  // 旧名留作别名：外面的文书、导出过的文件夹里写着旧名的照样找得到
  if (renamed) aliases.push(old.title);
  aliases = aliases.filter((a, i, all) => all.findIndex((b) => titleKey(b) === titleKey(a)) === i).slice(-ALIASES_MAX);
  const row = { title, aliases: JSON.stringify(aliases), area, body, basis };
  if (src.matter_id && reach === "any" && (old?.reach !== "any" || wordsOf(row) !== wordsOf(old))) {
    // 链接文字是事项名、文件名，只有本人看得到：交给同事、带进别的事项、导出时都会换掉，这里不因它拦
    const why = caseMarks(d, userId, wordsOf(withoutRefs(row)));
    if (why) throw new DomainError("validation", `还不能用到别的客户的案件里：${why}。请改成一般说法，或者选“只用在同一客户的事项”`, 422, { reason: "case_like" });
  }
  const bad = hostileIn(wordsOf(row));
  if (bad) throw validation(`这段话不能存进知识库：${bad.why}（“${bad.quote}”）。带给 AI 的内容里不能有这样的指令`);

  const today = d.today();
  const at = now();
  const id = old?.note_id ?? newId("knowledgeNote");
  // 改了正文或依据，就当本人刚看过；只改标题、领域不算
  const touched = !old || body !== old.body || basis !== old.basis;
  const checked_on = isDate(p.checked_on) && p.checked_on <= today ? p.checked_on : touched ? today : old!.checked_on;
  if (old) {
    cutIndex(d.db, old.seq, indexRow(old));
    d.db.run(`UPDATE kb_notes SET title = ?, title_key = ?, aliases = ?, kind = ?, area = ?, body = ?, basis = ?, status = ?, checked_on = ?, reach = ?, source_ref = ?, rev = rev + 1, updated_at = ? WHERE note_id = ?`, [title, key, row.aliases, kind, area, body, basis, status, checked_on, reach, checked_on === old.checked_on ? old.source_ref : looked(old.source_ref), at, id]);
    putIndex(d.db, old.seq, indexRow(row));
  } else {
    const r = d.db.run(
      `INSERT INTO kb_notes (note_id, tenant_id, user_id, title, title_key, aliases, kind, area, body, basis, status, checked_on, source_kind, source_matter_id, source_ref, reach, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, d.tenantId, userId, title, key, row.aliases, kind, area, body, basis, status, checked_on, src.kind, src.matter_id, JSON.stringify(src.ref), reach, at, at],
    );
    putIndex(d.db, Number(r.lastInsertRowid), indexRow(row));
  }
  setLinks(d.db, id, body, basis);
  // 改了标题：别处写着旧标题的链接一起改
  let relinked = 0;
  if (renamed) {
    const keys = new Set([titleKey(old.title)]);
    for (const n of d.db.all<NoteRow>(`SELECT n.* FROM kb_notes n JOIN kb_links l ON l.note_id = n.note_id AND l.kind = 'note' AND l.target = ? WHERE n.tenant_id = ? AND n.user_id = ?`, [titleKey(old.title), d.tenantId, userId])) {
      const next = renameIn(n.body, keys, title);
      if (next === n.body) continue;
      putBody(d.db, n, next);
      if (n.note_id !== id) relinked += 1;
    }
  }
  return { note_id: id, relinked };
}

/** 本人看过了：不再按导入时的文件日期算 */
const looked = (ref: string): string => ((r: SourceRef) => (r.file_day ? JSON.stringify({ ...r, file_day: undefined }) : ref))(JSON.parse(ref) as SourceRef);
/** 核对日期其实是导入时的文件日期，本人还没核过 */
export const onlyFileDay = (n: { source_ref?: string }): boolean => !!n.source_ref && !!(JSON.parse(n.source_ref) as SourceRef).file_day;
/** 核过了，还能用（或者标成待核、不再用）。 */
export function markNote(d: KbDeps, userId: string, noteId: string, status: unknown): void {
  const n = noteOf(d, userId, noteId);
  const s: NoteStatus = status === "doubt" || status === "old" ? status : "active";
  d.db.run(`UPDATE kb_notes SET status = ?, checked_on = ?, source_ref = ?, rev = rev + 1, updated_at = ? WHERE note_id = ?`, [s, s === "active" ? d.today() : n.checked_on, s === "active" ? looked(n.source_ref) : n.source_ref, now(), n.note_id]);
}

const erase = (db: KernelDb, n: NoteRow): void => {
  cutIndex(db, n.seq, indexRow(n));
  db.run(`DELETE FROM kb_links WHERE note_id = ?`, [n.note_id]);
  db.run(`DELETE FROM kb_uses WHERE note_id = ?`, [n.note_id]);
  db.run(`DELETE FROM kb_notes WHERE note_id = ?`, [n.note_id]);
};
export function removeNote(d: KbDeps, userId: string, noteId: string): void {
  ensureIndex(d.db);
  erase(d.db, noteOf(d, userId, noteId));
}
/** 把“提到了但没连”的那一处变成链接。 */
export function connect(d: KbDeps, userId: string, fromId: string, toId: string): void {
  ensureIndex(d.db);
  const from = noteOf(d, userId, fromId);
  const next = linkMention(from.body, noteOf(d, userId, toId).title);
  if (next === null) throw new DomainError("conflict", "那条知识里已经没有这几个字了", 409);
  putBody(d.db, from, next);
}

/**
 * 删除事项时（同一事务里调用）：只能用在这个客户或这个事项的条目一并删除；改成一般说法、哪里都能用的留下，去掉出处里的文件名。
 * 别的条目正文里指向它的链接去掉名字。返回删了几条。
 */
export function purgeMatterNotes(db: KernelDb, matterId: string): number {
  ensureIndex(db);
  let n = 0;
  for (const r of db.all<NoteRow>(`SELECT * FROM kb_notes WHERE source_matter_id = ?`, [matterId])) {
    if (r.reach === "any") db.run(`UPDATE kb_notes SET source_ref = '{}' WHERE note_id = ?`, [r.note_id]);
    else {
      erase(db, r);
      n += 1;
    }
  }
  const gone = new Set([matterId, ...db.all<{ a: string }>(`SELECT artifact_version_id AS a FROM artifact_versions WHERE matter_id = ?`, [matterId]).map((x) => x.a)]);
  for (const r of db.all<NoteRow>(`SELECT DISTINCT n.* FROM kb_notes n JOIN kb_links l ON l.note_id = n.note_id AND l.kind IN ('matter', 'artifact') AND l.target IN (SELECT ? UNION SELECT artifact_version_id FROM artifact_versions WHERE matter_id = ?)`, [matterId, matterId]))
    putBody(db, r, dropRefs(r.body, gone));
  db.run(`DELETE FROM kb_uses WHERE matter_id = ?`, [matterId]);
  return n;
}
/** 本人交给团队、那边也有一份的：同一条不列两遍，按自己手上这份算。 */
export const handedIn = (db: KernelDb, tenantId: string, userId: string): Set<string> => new Set(db.all<{ i: string }>(`SELECT library_item_id AS i FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND library_item_id IS NOT NULL AND status <> 'old'`, [tenantId, userId]).map((r) => r.i));
export const countNotes = (db: KernelDb, tenantId: string, userId: string): number => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM kb_notes WHERE tenant_id = ? AND user_id = ?`, [tenantId, userId])!.n;
/** 离所、清空本机资料：本人的条目全部删除。 */
export function clearNotes(db: KernelDb, tenantId: string, userId: string): number {
  ensureIndex(db);
  const rows = db.all<NoteRow>(`SELECT * FROM kb_notes WHERE tenant_id = ? AND user_id = ?`, [tenantId, userId]);
  for (const r of rows) erase(db, r);
  return rows.length;
}

// ── 找 ─────────────────────────────────────────────────────

/** 在本人的条目里找。停用的也找得到，排在后面。 */
export function searchNotes(d: KbDeps, userId: string, ask: Ask, limit: number): { note: NoteRow; score: number }[] {
  ensureIndex(d.db);
  const m = visibleNotes(d, userId);
  const total = d.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM kb_notes`)!.n;
  const rows = new Map<number, NoteRow>();
  const hits: Hit[] = ftsSearch(
    d.db,
    "kb_fts",
    "temp.kb_terms",
    total,
    ask,
    (ids) => {
      for (const n of d.db.all<NoteRow>(`SELECT * FROM kb_notes n WHERE n.seq IN (${ids.map(() => "?").join(",")})`, ids)) rows.set(n.seq, n);
      return new Map([...rows].map(([k, n]) => [k, indexRow(n)]));
    },
    { limit: limit * 2, only: { where: `+rowid IN (SELECT n.seq FROM kb_notes n WHERE ${m.where})`, params: m.params } },
  );
  return hits
    .map((h) => ({ note: rows.get(h.rowid)!, score: h.score }))
    .sort((a, b) => Number(a.note.status === "old") - Number(b.note.status === "old") || b.score - a.score)
    .slice(0, limit);
}

/** 正文里问到的词最多的那一小段。 */
/** 摘要用的一行字：去掉 Markdown 记号，双链写成它的字，表格一行写成“甲，乙”。 */
export const flatten = (body: string): string =>
  body
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a)
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*(?::?-{3,}:?[ \t]*)?$/gm, "")
    .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_m, r: string) => `${r.split("|").map((c) => c.trim()).filter(Boolean).join("，")}；`)
    .replace(/^[ \t]*(?:[-+*]|\d{1,3}[.)])[ \t]+/gm, "")
    .replace(/[#*>`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
export function snippetOf(body: string, ask: Ask, width = 90): string {
  const flat = flatten(body);
  if (flat.length <= width) return flat;
  const want = new Set([...ask.grams, ...ask.also]);
  let best = { at: 0, n: 0 };
  for (let i = 0; i < flat.length && i < 40_000; i += 30) {
    const n = new Set(grams(flat.slice(i, i + width)).filter((g) => want.has(g))).size;
    if (n > best.n) best = { at: i, n };
  }
  // 从一句话的开头起，不从半句起
  const back = Math.max(...["。", "；", "\n", "！", "？"].map((c) => flat.lastIndexOf(c, best.at)));
  const from = best.at - back <= 40 ? back + 1 : best.at;
  return `${from > 0 ? "…" : ""}${flat.slice(from, from + width).trim()}${from + width < flat.length ? "…" : ""}`;
}

// ── 联系 ───────────────────────────────────────────────────

const keysOf = (n: NoteRow): string[] => [n.title_key, ...list(n.aliases).map(titleKey)];
export interface Backlink {
  note_id: string;
  title: string;
  /** 提到它的那一段 */
  text: string;
}
const around = (body: string, at: number): string => {
  const a = Math.max(body.lastIndexOf("\n", at) + 1, at - 60);
  const b = body.indexOf("\n", at);
  return body.slice(a, b < 0 ? at + 80 : Math.min(b, at + 80)).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, x: string, y?: string) => y ?? x).trim();
};
export function backlinks(d: KbDeps, userId: string, n: NoteRow): Backlink[] {
  const m = visibleNotes(d, userId);
  const keys = keysOf(n);
  return d.db
    .all<NoteRow>(`SELECT DISTINCT n.* FROM kb_notes n JOIN kb_links l ON l.note_id = n.note_id AND l.kind = 'note' AND l.target IN (${keys.map(() => "?").join(",")}) WHERE n.note_id <> ? AND ${m.where} ORDER BY n.updated_at DESC LIMIT 200`, [...keys, n.note_id, ...m.params])
    .map((x) => {
      const hit = [...x.body.matchAll(/\[\[([^\[\]|#\n]+)/g)].find((h) => keys.includes(titleKey(h[1]!)));
      return { note_id: x.note_id, title: x.title, text: hit ? around(x.body, hit.index) : "" };
    });
}
/** 写着它的标题、却没连上的条目。标题太短（两个字）的不找，全是误报。 */
export function mentions(d: KbDeps, userId: string, n: NoteRow, limit = 10): Backlink[] {
  if ([...n.title].length < 3) return [];
  ensureIndex(d.db);
  const gs = [...new Set(grams(n.title))];
  if (gs.length === 0) return [];
  const m = visibleNotes(d, userId);
  const linked = new Set(backlinks(d, userId, n).map((b) => b.note_id));
  return d.db
    .all<NoteRow>(`SELECT * FROM kb_notes n WHERE n.seq IN (SELECT rowid FROM kb_fts WHERE kb_fts MATCH ?) AND n.note_id <> ? AND ${m.where} ORDER BY n.updated_at DESC LIMIT 200`, [`body : (${gs.map((g) => `"${g}"`).join(" AND ")})`, n.note_id, ...m.params])
    .filter((x) => !linked.has(x.note_id))
    .map((x) => ({ x, at: mentionsOf(x.body, n.title) }))
    .filter((r) => r.at >= 0)
    .slice(0, limit)
    .map(({ x, at }) => ({ note_id: x.note_id, title: x.title, text: around(x.body, at) }));
}

/** 正文里每一处链接现在指向谁：没建的 note_id 为 null，看不到的事项不给名字。 */
export function outLinks(d: KbDeps, userId: string, body: string, basis: string, shared: (key: string) => { note_id: string; title: string } | null = () => null): { notes: { label: string; note_id: string | null; title: string }[]; matters: { matter_id: string; title: string | null }[]; artifacts: { artifact_version_id: string; matter_id: string | null; filename: string | null }[]; cases: { label: string; key: string }[]; links: NoteLink[] } {
  const links = linksIn(body, basis);
  const see = (mid: string): string | null => d.db.get<{ t: string }>(`SELECT m.title AS t FROM matters m JOIN open_matter_members mm ON mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL WHERE m.matter_id = ? AND m.tenant_id = ? AND m.lifecycle <> 'purged'`, [userId, mid, d.tenantId])?.t ?? null;
  return {
    links,
    notes: links.filter((l) => l.kind === "note").map((l) => ((n) => ({ label: l.label, note_id: n?.note_id ?? null, title: n?.title ?? l.label }))(findByTitle(d, userId, l.label) ?? shared(l.target))),
    matters: links.filter((l) => l.kind === "matter").map((l) => ({ matter_id: l.target, title: see(l.target) })),
    artifacts: links
      .filter((l) => l.kind === "artifact")
      .map((l) => {
        const a = d.db.get<{ m: string; f: string }>(`SELECT matter_id AS m, filename AS f FROM artifact_versions WHERE artifact_version_id = ?`, [l.target]);
        return a && see(a.m) ? { artifact_version_id: l.target, matter_id: a.m, filename: a.f } : { artifact_version_id: l.target, matter_id: null, filename: null };
      }),
    cases: links.filter((l) => l.kind === "case").map((l) => ({ label: l.label, key: l.target })),
  };
}

/** 这条知识引到的法条现在怎么样。同一条只列一次。 */
export function lawsOf(d: KbDeps, n: Pick<NoteRow, "body" | "basis" | "checked_on">): LawRef[] {
  const seen = new Map<string, LawRef>();
  for (const c of citesIn(`${n.body}\n${n.basis}`)) {
    const t = refGram(c);
    const was = seen.get(t);
    if (!was) seen.set(t, lawStateOf(d.lawdb, c, n.checked_on, d.today()));
    else if (c.raw !== was.raw && !was.also?.includes(c.raw)) was.also = [...(was.also ?? []), c.raw];
  }
  return [...seen.values()];
}
/** 同一条、同一天核对过的，当天只查一次法规库：每次打开列表都要用。 */
const stale = new WeakMap<Lawdb, { day: string; bad: Map<string, boolean> }>();
/** 该重新核对的条目：引的法条在核对之后变了、废止了，或者自己标了待核。 */
export function needCheck(d: KbDeps, userId: string): Set<string> {
  const m = visibleNotes(d, userId);
  const day = d.today();
  let memo = stale.get(d.lawdb);
  if (memo?.day !== day) stale.set(d.lawdb, (memo = { day, bad: new Map() }));
  const out = new Set(d.db.all<{ id: string }>(`SELECT note_id AS id FROM kb_notes n WHERE n.status = 'doubt' AND ${m.where}`, m.params).map((r) => r.id));
  for (const r of d.db.all<{ id: string; label: string; checked_on: string }>(`SELECT n.note_id AS id, l.label, n.checked_on FROM kb_links l JOIN kb_notes n ON n.note_id = l.note_id WHERE l.kind = 'law' AND n.status <> 'old' AND ${m.where}`, m.params)) {
    if (out.has(r.id)) continue;
    const k = `${r.checked_on}|${r.label}`;
    let bad = memo!.bad.get(k);
    if (bad === undefined) {
      const c = citesIn(r.label)[0];
      bad = !!c && lawTrouble(lawStateOf(d.lawdb, c, r.checked_on, day).state);
      memo!.bad.set(k, bad);
    }
    if (bad) out.add(r.id);
  }
  return out;
}

export { askOf, plain, type Ask, type LawRef };
