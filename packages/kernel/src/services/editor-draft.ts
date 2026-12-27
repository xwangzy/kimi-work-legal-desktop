/**
 * 编辑器里的改动写进工作副本（V57）。
 *
 * 编辑器和成果页用的是同一份工作副本：编辑器停笔几秒存一次，成果页的“存成新版本”、送签发、空闲合成都照旧。
 * 编辑器交回来的是整份文件，这里和上一次的工作副本比，还原出三件事：每一段还是不是原来那一段、
 * 哪些是本人改的、哪几处别人（同事、助手、对方）的修改被接受或拒绝了——与在成果页上逐处点的记录一致，签发时照样能查。
 */
import { type BlockChange, type DocProjection, openXlsx, pptxText, projectDocx, restoreStyleIds } from "@zr-legal/docx-engine";
import { DomainError } from "@zr-legal/domain";
import { docTableTexts, sheetTexts } from "./table-learning.ts";
import { type ArtRow, type ChangeOrigin, type DisposedItem, type DraftRow, type PageDeps, type PendingItem, artOf, assertEditable, assertOpen, assertWritten, authorNameFor, signNameOf, commitDraft, draftOf, isWord, lineageVersions, load, mustArt, originOfAuthor, originalBytes, pendingChanges, putDraft, registerAside, saveDraft, touchedOf } from "./doc-page.ts";

export interface EditorDocument {
  art: ArtRow;
  bytes: Buffer;
  rev: number;
  /** 这份内容的指纹：编辑器开着时别处出了新的一版，靠它分清是不是手头这份存成的 */
  sha: string;
  /** 写进修订与批注的姓名（和文件里已有的外人重名时会加后缀，归属才分得清） */
  author: string;
  /** 这份文书里有未处理修改的人 → 归类（修订颜色与成果页图例一致） */
  people: Record<string, ChangeOrigin>;
}

/** 打开前的核对与内容。view：只看，不核对能不能改。 */
export function editorDocument(deps: PageDeps, artifactVersionId: string, userId: string, o: { view: boolean; reopen: boolean; room?: boolean }): EditorDocument {
  const art = mustArt(deps, artifactVersionId);
  const draft = draftOf(deps, artifactVersionId, userId);
  if (!o.view) {
    // 进大家正在编辑的房间：是不是最新一版由房间说了算（office-rooms.ts）
    assertWritten(deps, art);
    if (o.room) assertOpen(art, draft, o.reopen);
    else assertEditable(deps, art, null, draft, o.reopen);
    if (draft?.running) throw new DomainError("conflict", "助手正在改这份文书，改完再打开编辑", 409, { reason: "running" });
  }
  const bytes = draft ? deps.blobs.read(draft.storage_uri) : originalBytes(deps, art);
  const author = isWord(art) ? authorNameFor(deps, art, draft, projectDocx(bytes), userId) : signNameOf(deps, art.matter_id, userId);
  const people: Record<string, ChangeOrigin> = {};
  if (isWord(art)) {
    const l = load(deps, art, userId);
    for (const x of pendingChanges(l, userId)) people[x.change.author] = x.origin;
    for (const c of l.projection.comments) people[c.author] ??= originOfAuthor(c.author, touchedOf(draft).authors, userId);
  }
  return { art, bytes, rev: draft?.rev ?? 0, sha: draft?.sha256 ?? art.sha256, author, people };
}

/**
 * 编辑器开着的时候，工作副本被合成了一版（空闲合成、在页面上点了保存）：之后的改动接在新的那一版上。
 * 只认内容和编辑器手头这份（seen）一样的那一版。追问里助手出的下一版也记在本人名下，接上去就把助手改的冲掉了，
 * 所以不接，用 passed 告诉调用方：别处已经有编辑器没见过的新一版。
 */
export function followCommitted(deps: PageDeps, artifactVersionId: string, userId: string, seen: string): { id: string; passed: boolean } {
  let id = artifactVersionId;
  for (;;) {
    if (draftOf(deps, id, userId)) return { id, passed: false };
    const next = lineageVersions(deps, mustArt(deps, id)).filter((v) => v.baseline_id === id && v.created_by === userId);
    const mine = next.findLast((v) => v.sha256 === seen);
    if (!mine) return { id, passed: next.length > 0 };
    id = mine.artifact_version_id;
  }
}

export interface EditorSave {
  artifactVersionId: string;
  userId: string;
  /** 打开时、上次存时的修订号：对不上说明页面或助手也写过 */
  rev: number;
  /** 打开时、上次存时那份内容的指纹（EditorDocument.sha） */
  seen: string;
  bytes: Buffer;
  /** 在编辑器里写过字的人：姓名 → 成员编号 */
  authors: Record<string, string>;
  /** 和同事一起编辑时：我的署名。只有带我署名的改动算我改的，不把同事写的学成我的写法 */
  me?: string;
}

export function saveFromEditor(deps: PageDeps, r: EditorSave): { draft: DraftRow | null; artifactVersionId: string; seen: string } {
  const s = storeEdited(deps, r);
  return { ...s, seen: s.draft?.sha256 ?? mustArt(deps, s.artifactVersionId).sha256 };
}

/** 批注窗口开着的时候材料被移除了：批注稿里有材料全文，不能又写回来（403：窗口照关，不当成没存上接着试）。要在另存一版之前核。 */
function stillThere(deps: PageDeps, artifactVersionId: string): void {
  if (artOf(deps, artifactVersionId)?.status === "withdrawn") throw new DomainError("forbidden", "这份材料已从事项里移除，批注稿也一并收掉了", 403);
}

/** 表格每一格的文字与工作表名、演示稿每一行文字；读不出来的返回空，不影响保存。 */
function typedTexts(filename: string, bytes: Buffer): string[] {
  try {
    if (/\.xlsx$/i.test(filename)) return (openXlsx(bytes) ?? []).flatMap((s) => [s.name, ...s.rows.flatMap((r) => r.filter((c): c is string => typeof c === "string" && c.trim() !== ""))]);
    return /\.pptx$/i.test(filename) ? pptxText(bytes).split("\n").filter((t) => t.trim()) : [];
  } catch {
    return [];
  }
}

function storeEdited(deps: PageDeps, r: EditorSave): { draft: DraftRow | null; artifactVersionId: string } {
  stillThere(deps, r.artifactVersionId);
  // 一起编辑时接在哪一版由房间定：自己断网时另存过的那一版不能混进来
  const at = r.me ? { id: r.artifactVersionId, passed: false } : followCommitted(deps, r.artifactVersionId, r.userId, r.seen);
  if (at.passed) throw new DomainError("stale_change", "助手刚出了新的一版，请重新打开编辑", 409, { reason: "version" });
  const id = at.id;
  const art = artOf(deps, id)!;
  stillThere(deps, id);
  const prev = draftOf(deps, id, r.userId);
  const rev = id === r.artifactVersionId ? r.rev : 0;
  // 工作副本不在了（改来改去等于没改、已收掉）：编辑器里的就是当前内容，接着存
  if (prev && prev.rev !== rev) throw new DomainError("stale_change", "这份文书刚刚在别处改过，请重新打开编辑", 409, { reason: "rev" });
  if (!isWord(art)) {
    if (!prev && r.bytes.equals(originalBytes(deps, art))) return { draft: null, artifactVersionId: id };
    // 表格、演示稿里新填的人名也要先认出来：以后助手改到这一格、复核读到这份表，才换得成代号（架构第十七轮 N2）
    if (deps.learn) {
      const had = new Set(typedTexts(art.filename, prev ? deps.blobs.read(prev.storage_uri) : originalBytes(deps, art)));
      const fresh = typedTexts(art.filename, r.bytes).filter((t) => !had.has(t));
      // 连着列头整张去认：两个字的人名单独一格认不出来（隐私第七轮 M1）
      const news = new Set(fresh);
      if (fresh.length > 0) deps.learn(art.matter_id, [...fresh, ...(/\.xlsx$/i.test(art.filename) ? sheetTexts(r.bytes, (c) => news.has(c)) : [])]);
    }
    return { draft: putDraft(deps, art, prev, r.userId, r.bytes, { authors: { ...touchedOf(prev).authors, ...r.authors } }), artifactVersionId: id };
  }
  const l = load(deps, art, r.userId);
  const bytes = restoreStyleIds(r.bytes, l.bytes);
  const t = touchedOf(prev);
  Object.assign(t.authors, r.authors);
  const before = pendingChanges(l, r.userId);
  const now = projectDocx(bytes);
  // 先按文字给每一段认身份（saveDraft 会再算一次并存下），才能说清是哪一段
  const draft = saveDraft(deps, l, r.userId, bytes, t, []);
  const keys = touchedOf(draft).keys ?? [];
  const after = pendingChanges({ art, draft, bytes, projection: now, keys }, r.userId);
  const gone = disposedIn(before, after, now, keys);
  const wroteIt = (k: string): boolean => !r.me || now.blocks[keys.indexOf(k)]!.changes.some((c) => c.author === r.me);
  // 刚接受或拒绝的又撤了回来：那条记录跟着拿掉，也不算本人改了那一段
  const back = disposedIn(after, before, l.projection, l.keys);
  const undone = new Set<string>();
  for (const b of back) {
    const i = t.disposed.findLastIndex((d) => d.block === b.block && d.author === b.author && d.before === b.before && d.after === b.after);
    if (i < 0) continue;
    t.disposed.splice(i, 1);
    undone.add(b.block);
  }
  const selfKeys = changedBlocks(l.projection, l.keys, now, keys).filter((k) => !gone.some((g) => g.block === k) && !undone.has(k) && wroteIt(k));
  t.disposed.push(...gone);
  for (const k of selfKeys) t.self[k] = Date.now();
  // 姓名识别不分谁写的：同事写进来的名字也要先认出来，之后读回给助手时才换得成代号
  const wrote = r.me ? changedBlocks(l.projection, l.keys, now, keys) : selfKeys;
  deps.learn?.(art.matter_id, [...now.blocks.flatMap((b, i) => (wrote.includes(keys[i]!) && b.text.trim() ? [b.text] : [])), ...docTableTexts(now, (i) => wrote.includes(keys[i]!))]);
  t.keys = keys;
  deps.db.run(`UPDATE doc_drafts SET touched = ? WHERE base_version_id = ? AND user_id = ?`, [JSON.stringify(t), id, r.userId]);
  return { draft: draftOf(deps, id, r.userId)!, artifactVersionId: id };
}

/**
 * 编辑器开着的时候，同一份工作副本在别处也写过：那边写的先存成一版（助手还在改的留给它自己存），
 * 编辑器里的另存成一版，两版并列，律师在成果页比较后合并。返回编辑器接着写的那一版。
 */
export function saveAside(deps: PageDeps, r: EditorSave): { artifactVersionId: string; seen: string } {
  stillThere(deps, r.artifactVersionId);
  const art = mustArt(deps, followCommitted(deps, r.artifactVersionId, r.userId, r.seen).id);
  const theirs = draftOf(deps, art.artifact_version_id, r.userId);
  if (theirs && !theirs.running) commitDraft(deps, art.artifact_version_id, r.userId);
  const bytes = isWord(art) ? restoreStyleIds(r.bytes, originalBytes(deps, art)) : r.bytes;
  const made = registerAside(deps, art, r.userId, bytes, { ...touchedOf(theirs).authors, ...r.authors });
  return { artifactVersionId: made.artifact_version_id, seen: made.sha256 };
}

function changedBlocks(was: DocProjection, wasKeys: readonly string[], now: DocProjection, nowKeys: readonly string[]): string[] {
  const old = new Map(wasKeys.map((k, i) => [k, was.blocks[i]!.text]));
  return nowKeys.filter((k, i) => old.get(k) !== now.blocks[i]!.text);
}

const same = (a: BlockChange, b: BlockChange): boolean => a.author === b.author && a.kind === b.kind && a.before === b.before && a.after === b.after;

/**
 * 原来待处理、现在不见了的修改：接受了还是拒绝了。
 * 本人自己的不算；别人的修改被本人接着改（一处拆成几处）时，同一段里那个人还有修改在，仍算待处理。
 */
export function disposedIn(before: readonly PendingItem[], after: readonly PendingItem[], now: DocProjection, keys: readonly string[]): DisposedItem[] {
  const left = [...after];
  const at = new Map(keys.map((k, i) => [k, now.blocks[i]!.text]));
  const missing: PendingItem[] = [];
  for (const p of before) {
    const i = left.findIndex((q) => (q.block === p.block || p.block === null) && same(p.change, q.change));
    if (i >= 0) left.splice(i, 1);
    else if (p.origin !== "self") missing.push(p);
  }
  const clip = (s: string): string => [...s].slice(0, 2000).join("");
  return missing.flatMap((p) => {
    if (left.some((q) => q.block === p.block && q.change.author === p.change.author)) return [];
    const text = p.block === null ? null : at.get(p.block);
    const c = p.change;
    let action: DisposedItem["action"];
    if (c.kind === "insert_block") action = text === undefined ? "reject" : "accept";
    else if (c.kind === "delete_block") action = text === undefined ? "accept" : "reject";
    else if (text === undefined || text === null) action = "accept";
    else action = c.after && text.includes(c.after) ? "accept" : c.before && text.includes(c.before) ? "reject" : c.after ? "reject" : "accept";
    return [{ block: p.block ?? `part:${p.part ?? ""}`, action, origin: p.origin, author: c.author.slice(0, 200), before: clip(c.before), after: clip(c.after) }];
  });
}
