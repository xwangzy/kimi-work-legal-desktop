/**
 * 律师在上一稿自己写过的字，助手接着出的这一稿里没有了（V57 架构第二十七轮必须改 4）：追问时助手照着自己手里那份重出一稿，
 * 律师写的“验收合格后三十日内付款”只留在旧版里，页面上什么也不说，他会以为那一条已经定过了。
 * 这里只说出来：打开新一稿时列给律师看，助手交稿时当场告诉它补回去。不替谁改。
 */
import { changeHunks, projectDocx, resolveChanges } from "@zr-legal/docx-engine";
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import { artOf, blockKeysOf, type DisposedItem, isAiAuthor, isWord, lineageVersions, originalBytes, parseManifest, versionDiff, type ArtRow, type PageDeps } from "./doc-page.ts";
import { listRecords } from "./work-records.ts";

export interface LostEdits {
  /** 写在哪一版 */
  artifact_version_id: string;
  version: number;
  /** 他写成的那一段；back：他删掉的又回来了，写的是回来的那几个字（整段删的写那一段） */
  items: { text: string; back: boolean }[];
  /** 没有列出来的还有几处 */
  more?: number;
}
const MOST = 20;
const flat = (t: string): string => t.replace(/\s+/g, "");
/** 空格有几种写法（不间断空格、制表符），比改了哪几个字之前先写成一样的 */
const one = (t: string): string => t.replace(/\s+/g, " ");
const clip = (s: string): string => [...s].slice(0, 2000).join("");

/** 一段拆成几截，各有三种写法：s 照他的取舍定下来的，o 合同原来的，f 助手全改完的。 */
type Pieces = { s: string; o: string; f: string }[];
const as = (p: Pieces, k: "s" | "o" | "f"): string => p.map((x) => x[k]).join("");
/** 助手那一版的每一段，照律师的接受、拒绝定下来是什么字：和他存的那一版一样，就是只定了取舍、没有写字。没有记录的照接受算。 */
function settledTexts(deps: PageDeps, ai: ArtRow, after: ReadonlySet<string>): Map<string, Pieces> {
  const said = listRecords<{ items: DisposedItem[] }>(deps, ai.matter_id, ["change.disposed"]).filter((r) => after.has(r.subject_id)).flatMap((r) => r.body.items);
  const { keys } = blockKeysOf(deps, ai);
  return new Map(projectDocx(originalBytes(deps, ai)).blocks.map((b, i) => {
    const key = keys[i]!;
    const kept = new Set(b.changes.filter((c) => isAiAuthor(c.author) && said.find((d) => d.block === key && d.author === c.author.slice(0, 200) && d.before === clip(c.before) && d.after === clip(c.after))?.action === "reject").map((c) => c.id));
    const ours = new Set(b.changes.filter((c) => isAiAuthor(c.author)).map((c) => c.id));
    return [key, b.spans.map(({ t: raw, c, k }) => {
      const t = one(raw);
      if (!c) return { s: t, o: t, f: t };
      const [was, now] = [k === "ins" ? "" : t, k === "del" ? "" : t];
      return { s: kept.has(c) ? was : now, o: ours.has(c) ? was : now, f: now };
    })] as const;
  }));
}
/** 删掉的那几个字，这一稿的同一个地方又有了没有：连着前后几个字一起找；他存的那一版里别处本来就有的不算。 */
function backIn(base: string, h: { a0: number; a1: number }, now: readonly string[], hand: readonly string[]): boolean {
  const cut = flat(base.slice(h.a0, h.a1));
  if ([...cut.replace(/[\p{P}\p{S}]/gu, "")].length < 2) return false;
  const [l, r] = [flat(base.slice(0, h.a0)).slice(-6), flat(base.slice(h.a1)).slice(0, 6)];
  const seen = [...cut].length >= 4 ? [l + cut, cut + r].filter((x) => x !== cut) : [l + cut + r];
  return seen.some((x) => now.some((t) => t.includes(x)) && !hand.some((t) => t.includes(x)));
}

/** 他删的那一截，合同原来的写法和助手全改完的写法各是什么：他先接受了“百分之三十”再删，新稿写回“百分之十”，说的是同一截。 */
function otherWays(p: Pieces, h: { a0: number; a1: number }): { base: string; a0: number; a1: number }[] {
  return (["o", "f"] as const).map((k) => {
    let at = 0;
    let [a0, a1, len] = [-1, 0, 0];
    for (const x of p) {
      const [from, to] = [Math.max(h.a0, at), Math.min(h.a1, at + x.s.length)];
      const inside = x.s ? from < to : h.a0 < at && at < h.a1;
      if (inside) {
        // 两种写法一样的那一截照字数对；不一样的（他取舍过的那几个字）整截算进去
        const [i, j] = x.s === x[k] ? [from - at, to - at] : [0, x[k].length];
        if (a0 < 0) a0 = len + i;
        a1 = len + j;
      }
      at += x.s.length;
      len += x[k].length;
    }
    return { base: as(p, k), a0: Math.max(a0, 0), a1 };
  });
}

export function lostEdits(deps: PageDeps, art: ArtRow): LostEdits | null {
  if (!isWord(art) || parseManifest(art).saved_by) return null;
  const versions = lineageVersions(deps, art);
  const at = versions.findIndex((v) => v.artifact_version_id === art.artifact_version_id);
  const rows = versions.slice(0, Math.max(at, 0)).flatMap((v) => artOf(deps, v.artifact_version_id) ?? []);
  const byHand = (a: ArtRow): boolean => !!parseManifest(a).saved_by;
  const h = rows.findLastIndex(byHand);
  const hand = rows[h];
  const ai = rows.slice(0, Math.max(h, 0)).findLast((a) => !byHand(a));
  if (!hand || !ai) return null;
  const now = projectDocx(originalBytes(deps, art)).blocks.map((b) => flat(b.text)).filter(Boolean);
  // 退回助手的修改不算写字：下一稿里那一处照样等他定
  const aiBytes = originalBytes(deps, ai);
  const ids = projectDocx(aiBytes).blocks.flatMap((b) => b.changes.map((c) => ({ id: c.id, action: "reject" as const })));
  const before = new Set((ids.length > 0 ? projectDocx(resolveChanges(aiBytes, ids)).blocks : []).map((b) => flat(b.text)));
  const handNow = projectDocx(originalBytes(deps, hand)).blocks.map((b) => flat(b.text));
  const settled = settledTexts(deps, ai, new Set(rows.slice(rows.indexOf(ai) + 1).map((a) => a.artifact_version_id)));
  const items = versionDiff(deps, ai, hand).flatMap((d): { text: string; back: boolean }[] => {
    const p = settled.get(d.key);
    if (d.kind === "removed") {
      // 整段是助手加的、他没要：下一稿又加，照样等他定。合同原来就有、他删掉的才算；助手在这一段里改过字的，三种写法有一种回来了就算
      const [s, o] = p ? [as(p, "s"), as(p, "o")] : [d.before, d.before];
      const back = flat(s) && before.has(flat(o)) ? [s, o, d.before].find((x) => now.includes(flat(x))) : undefined;
      return back ? [{ text: back, back: true }] : [];
    }
    const want = flat(d.after);
    if (!want || before.has(want) || now.some((t) => t.includes(want))) return [];
    // 只接受、拒绝了几处，没有写字
    const base = d.kind === "changed" ? (p ? as(p, "s") : one(d.before)) : "";
    if (flat(base) === want) return [];
    const hunks = changeHunks(base, one(d.after));
    const words = hunks.map((x) => flat(x.added)).filter(Boolean);
    // 整段改写过了，他换上去的那几个字还在，不算丢；太短的（换一个数）认不准，按丢了说
    if (words.length > 0 && !words.every((w) => [...w].length >= 4 && now.some((t) => t.includes(w)))) return [{ text: d.after, back: false }];
    // 只删没加的（删了赔偿上限那半句）：又回来了，新稿上不会有任何修改标记，更要说（架构第二十八轮必须改 3）
    return hunks.filter((x) => !flat(x.added)).flatMap((x) => {
      const got = [{ base, a0: x.a0, a1: x.a1 }, ...(p ? otherWays(p, x) : [])].find((w) => backIn(w.base, w, now, handNow));
      return got ? [{ text: got.base.slice(got.a0, got.a1).trim(), back: true }] : [];
    });
  });
  return items.length > 0 ? { artifact_version_id: hand.artifact_version_id, version: h + 1, items: items.slice(0, MOST), ...(items.length > MOST ? { more: items.length - MOST } : {}) } : null;
}

type NoteCtx = { db: KernelDb; blobs: BlobStore; tokens?: MatterTokenStore | null | undefined };
/** 助手交稿时随结果带回，当场补。给模型的文字换成代号。 */
export function lostEditsNote(ctx: NoteCtx, artifactVersionId: string, how: string): { lawyer_edits_missing?: { places: string[]; note: string } } {
  const { db, blobs, tokens } = ctx;
  if (!tokens) return {};
  const deps = { db, blobs, restore: (m: string, t: string) => tokens.restore(m, t) } as unknown as PageDeps;
  const art = artOf(deps, artifactVersionId);
  let lost: LostEdits | null = null;
  try {
    lost = art ? lostEdits(deps, art) : null;
  } catch {
    // 比不出来不挡交稿：打开新一稿时页面还会再比一次
  }
  if (!art || !lost) return {};
  const safe = (t: string): string => tokens.tokenizer(art.matter_id).tokenize([...t].slice(0, 300).join("")).text;
  const rest = Math.max(0, lost.items.length - 8) + (lost.more ?? 0);
  return { lawyer_edits_missing: { places: lost.items.slice(0, 8).map((x) => `${x.back ? "他删掉的，这一稿又有了：" : "他写成："}${safe(x.text)}`), note: `律师自己改过第 ${lost.version} 稿，这几处这次交的稿子里没有照着来${rest > 0 ? `（还有 ${rest} 处没列，对着第 ${lost.version} 稿逐段看）` : ""}。除非他这次就是要你改掉，他写的补回去、他删的再删掉（${how}）；做不到的，在最终答复里写明是哪几处。` } };
}
