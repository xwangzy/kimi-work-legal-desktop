/**
 * 改主意（V57）：接受或拒绝过的一处改回“待处理”；整份恢复成以前的某一版。
 *
 * 改回一处，是把那一段换回这次打开时的样子，再把同一段里其余已经定下的重新做一遍。
 * 那一段后来又改过字的不动：换回去会丢掉那些字，请律师自己定。
 */
import { type BlockChange, projectDocx, putBackBlock, resolveChanges } from "@zr-legal/docx-engine";
import { DomainError } from "@zr-legal/domain";
import { originOfAuthor, resolve, type ArtRow, type DisposedItem, type DraftRow, type PageDeps, type WriteOpts, acceptAs, assertEditable, authorNameFor, authorsOf, blockKeysOf, commitDraft, discardDraft, isWord, lineageVersions, load, mustArt, originalBytes, registerVersion, saveDraft, touchedOf } from "./doc-page.ts";

/** 记录里只留前 2000 字，比的时候也只比这么多。 */
const clip = (s: string): string => [...s].slice(0, 2000).join("");
const isIt = (c: BlockChange, d: DisposedItem): boolean => c.author.slice(0, 200) === d.author && clip(c.before) === d.before && clip(c.after) === d.after;
const shape = (cs: readonly BlockChange[]): string => JSON.stringify(cs.map((c) => [c.kind, c.author, c.before, c.after]));

/** 还能不能单独改回：有哪几处已处理的，按处理的先后。 */
export function disposedView(draft: DraftRow | null, keys: readonly string[], noOf: (key: string) => number | null): { i: number; block: string | null; no: number | null; action: "accept" | "reject"; origin: string; author: string; before: string; after: string; edited?: string; swapped?: string }[] {
  if (!draft) return [];
  return touchedOf(draft).disposed.flatMap((d, i) => (d.origin === "self" ? [] : [{ i, block: keys.includes(d.block) ? d.block : null, no: noOf(d.block), action: d.action, origin: d.origin, author: d.author, before: d.before, after: d.after, ...(d.edited !== undefined ? { edited: d.edited } : {}), ...(d.swapped !== undefined ? { swapped: d.swapped } : {}) }]));
}

const flat = (s: string): string => s.replace(/\s/g, "");
/**
 * 在审查工作台点了“换成这一句”的：助手那一处退回了，换上的字是系统替律师写进去的，不是他后来又改的。改回时先把这几个字撤掉
 * （产品负责人第五轮：原来报“这一段后来又改过字”，只剩放弃整份改动）。换上以后他又动过哪怕一个字，就不撤，照旧请他自己定。
 */
function takeBackSwap(deps: PageDeps, art: ArtRow, o: WriteOpts, d: DisposedItem): void {
  const l = load(deps, art, o.userId);
  const at = l.keys.indexOf(d.block);
  const lines = (d.swapped ?? "").split("\n").map(flat).filter(Boolean);
  if (at < 0 || lines.length === 0) return;
  const authors = authorsOf(art, l.draft);
  const mine = (i: number): BlockChange[] => (l.projection.blocks[i]?.changes ?? []).filter((c) => originOfAuthor(c.author, authors, o.userId) === "self");
  const here = mine(at);
  const wrote = flat(here.map((c) => c.after).join(""));
  const now = flat(l.projection.blocks[at]!.text);
  // 换上的那一句整句还在，他名下写进去的字也都出自这一句（条款号合同里已经有的，写的时候去掉了）
  if (here.length === 0 || !here.every((c) => lines[0]!.includes(flat(c.after))) || wrote.length > lines[0]!.length || !now.includes(lines[0]!.replace(/^(?:第[零一二三四五六七八九十百\d]+条|[\d.．、]+)/, ""))) return;
  const more = lines.slice(1).map((x, i) => (flat(l.projection.blocks[at + 1 + i]?.text ?? "") === x ? mine(at + 1 + i) : []));
  if (more.some((cs) => cs.length === 0)) return;
  resolve(deps, { ...o, rev: null, decisions: [...here, ...more.flat()].map((c) => ({ id: c.id, action: "reject" as const })) });
}

/** 几处已处理的修改改回待处理。items 是 disposedView 给的序号。 */
export function reopenDisposed(deps: PageDeps, o: WriteOpts & { items: readonly number[] }): { draft: DraftRow | null; reopened: number } {
  const art = mustArt(deps, o.artifactVersionId);
  const first = load(deps, art, o.userId);
  assertEditable(deps, art, o.rev, first.draft, o.reopen === true);
  const swaps = new Map(o.items.flatMap((i) => ((d) => (d?.swapped ? [[d.block, d] as const] : []))(touchedOf(first.draft).disposed[i])));
  for (const d of swaps.values()) takeBackSwap(deps, art, o, d);
  const l = swaps.size > 0 ? load(deps, art, o.userId) : first;
  const t = touchedOf(l.draft);
  const picked = new Set(o.items.filter((i) => t.disposed[i]));
  if (!l.draft || picked.size === 0 || picked.size !== new Set(o.items).size) throw new DomainError("stale_change", "这处修改的记录已经不在了，请刷新后再试", 409);
  const left = t.disposed.filter((_, i) => !picked.has(i));
  // 除了取舍什么也没做过、又全部改回：就是打开时的样子
  if (left.length === 0 && !t.ai && Object.keys(t.self).length === 0) {
    discardDraft(deps, art.artifact_version_id, o.userId);
    return { draft: null, reopened: picked.size };
  }
  const base = blockKeysOf(deps, art);
  const baseBytes = originalBytes(deps, art);
  const baseBlocks = projectDocx(baseBytes).blocks;
  const self = authorNameFor(deps, art, l.draft, l.projection, o.userId);
  let bytes = l.bytes;
  let keys = [...l.keys];
  for (const key of new Set([...picked].map((i) => t.disposed[i]!.block))) {
    if (key.startsWith("part:")) throw new DomainError("not_plain_text", "页眉、页脚和脚注里的不能单独改回。可以放弃这次改动，回到打开时的样子。", 409);
    const from = base.keys.indexOf(key);
    if (from < 0) throw new DomainError("stale_change", "这一段是这次新加的，没有原来的样子可以换回", 409);
    const mine = t.disposed.map((d, i) => ({ d, i })).filter((x) => x.d.block === key);
    /** 那一段从打开时的样子起，把给定的几处取舍做一遍 */
    const settled = (src: Buffer, at: number, ds: readonly DisposedItem[]): Buffer => {
      const blocks = projectDocx(src).blocks.length;
      let b = src;
      for (const d of ds) {
        const now = projectDocx(b).blocks;
        // 整段已经随上一处取舍没了
        if (now.length < blocks) break;
        const c = now[at]!.changes.find((x) => isIt(x, d));
        if (c) b = d.edited !== undefined ? acceptAs(b, at, c, d.edited, self) : resolveChanges(b, [{ id: c.id, action: d.action }]);
      }
      return b;
    };
    const at = keys.indexOf(key);
    const whole = projectDocx(settled(baseBytes, from, mine.map((x) => x.d))).blocks;
    if (at >= 0) {
      const cur = projectDocx(bytes).blocks[at]!;
      const should = whole.length === baseBlocks.length ? whole[from]! : null;
      if (!should || should.text !== cur.text || shape(should.changes) !== shape(cur.changes)) throw new DomainError("conflict", "这一段后来又改过字，单独改回会丢掉那些字。可以先撤掉自己在这一段的改动，或者放弃这次改动。", 409, { reason: "edited" });
      bytes = putBackBlock(bytes, at, baseBytes, from, "replace");
    } else {
      // 整段已经不在了：放回它原来的前一段后面
      let up = from - 1;
      while (up >= 0 && !keys.includes(base.keys[up]!)) up--;
      const to = up >= 0 ? keys.indexOf(base.keys[up]!) : 0;
      bytes = putBackBlock(bytes, to, baseBytes, from, up >= 0 ? "after" : "before");
      keys = [...keys.slice(0, up >= 0 ? to + 1 : 0), key, ...keys.slice(up >= 0 ? to + 1 : 0)];
    }
    const now = keys.indexOf(key);
    const count = projectDocx(bytes).blocks.length;
    bytes = settled(bytes, now, mine.filter((x) => !picked.has(x.i)).map((x) => x.d));
    if (projectDocx(bytes).blocks.length < count) keys.splice(now, 1);
    delete t.self[key];
  }
  t.disposed = left;
  return { draft: saveDraft(deps, l, o.userId, bytes, t, keys), reopened: picked.size };
}

/**
 * 恢复成以前的某一版：照它的内容出一个新版本，接在最新一版后面。中间的版本都还在。
 * 手头没存的改动先存成一版，不丢。
 */
export function restoreVersion(deps: PageDeps, artifactVersionId: string, userId: string): ArtRow {
  const old = mustArt(deps, artifactVersionId);
  if (!isWord(old)) throw new DomainError("unsupported_file", "这一步只适用于 Word 文书", 422);
  const before = lineageVersions(deps, old);
  commitDraft(deps, before[before.length - 1]!.artifact_version_id, userId);
  const versions = lineageVersions(deps, old);
  const latest = mustArt(deps, versions[versions.length - 1]!.artifact_version_id);
  if (latest.artifact_version_id === artifactVersionId) throw new DomainError("conflict", "这就是最新的一版", 409);
  assertEditable(deps, latest, null, null, true);
  const bytes = originalBytes(deps, old);
  if (bytes.equals(originalBytes(deps, latest))) throw new DomainError("conflict", "最新一版和这一版内容一样，不用恢复", 409);
  return registerVersion(deps, { parent: latest, userId, bytes, blockKeys: blockKeysOf(deps, old).keys, authors: authorsOf(old, null), extra: { restored_from: artifactVersionId }, tool: "draft.restore" }).art;
}
