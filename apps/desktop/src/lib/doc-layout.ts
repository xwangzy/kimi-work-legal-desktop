/** 成果页“版面”视图（V57）：编辑器只认文字，侧栏认段落键；这里在两者之间对上。 */
import type { DocBlock, DocChange } from "../api-doc.ts";
import type { EditorChange } from "../api-editor.ts";

const VIEW_KEY = "kwl.doc.view";
export type DocView = "layout" | "blocks";
export function savedDocView(): DocView {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "blocks" ? "blocks" : "layout";
  } catch {
    return "layout";
  }
}
export function saveDocView(v: DocView): void {
  try {
    window.localStorage.setItem(VIEW_KEY, v);
  } catch {
    // 存不下：只在这次有效
  }
}

const strip = (s: string): string => s.replace(/[\s\u00a0\u3000]+/g, "");

/** 段落里全部的字，连同没处理的加和删（编辑器里的段落文字就是这样），去掉空白。 */
const marked = (b: DocBlock): string => strip(b.spans.map((s) => s.t).join(""));

/** 编辑器说的一段在哪儿：同样文字里的第几处（从 0 数）、一共几处、从头数第几段（空段不算）。 */
export interface ParaSpot {
  nth: number;
  of: number;
  at: number;
}
/**
 * 编辑器里的段落文字 → 段落键。带着位置的照位置认：一样的文字有几处，取同一处；手头刚改过、还没读回来的两边会差一截，
 * 按包含再找，只认位置挨着的——认不准就不给，由页面写“对整份稿子说意见”，不能把意见落到别的段上（V57 第七轮界面评审必改 1）。
 * 没带位置的（看过哪几段），一样的文字取离上一段最近的。
 */
export function keysOfTexts(blocks: readonly DocBlock[], texts: readonly string[], near = 0, spots?: readonly (ParaSpot | null)[]): string[] {
  const all = blocks.map(marked);
  /** 第几个不空的段 → 在 blocks 里的下标 */
  const full = all.flatMap((x, i) => (x ? [i] : []));
  const out: string[] = [];
  let last = near;
  texts.forEach((raw, n) => {
    const t = strip(raw);
    if (!t) return;
    const spot = spots?.[n];
    if (spots && !spot) return;
    const want = spot ? (full[Math.min(spot.at, full.length - 1)] ?? 0) : last;
    const nearest = (l: readonly number[]): number => l.reduce((best, i) => (best < 0 || Math.abs(i - want) < Math.abs(best - want) ? i : best), -1);
    const hits = (ok: (x: string) => boolean): number[] => all.flatMap((x, i) => (x && ok(x) ? [i] : []));
    const same = hits((x) => x === t);
    let i = spot && same.length === spot.of ? same[spot.nth]! : nearest(same);
    if (i < 0) {
      const like = [hits((x) => t.length > 7 && x.length > 7 && (t.includes(x) || x.includes(t))), hits((x) => t.length > 15 && x.slice(0, 12) === t.slice(0, 12))].find((l) => l.length > 0) ?? [];
      i = nearest(like);
      if (spot && like.length > 1 && Math.abs(i - want) > NEARBY) i = -1;
    }
    if (i < 0) return;
    last = i;
    if (!out.includes(blocks[i]!.key)) out.push(blocks[i]!.key);
  });
  return out;
}
/** 刚写的还没读回来，前后会差几段 */
const NEARBY = 6;

/** 这一段是同样文字里的第几处。 */
export function nthOfText(blocks: readonly DocBlock[], key: string): { text: string; para: string; nth: number } | null {
  const i = blocks.findIndex((b) => b.key === key);
  if (i < 0) return null;
  const para = marked(blocks[i]!);
  return { text: blocks[i]!.text, para, nth: blocks.slice(0, i).filter((b) => marked(b) === para).length };
}

/** 点了“去改”、版面里却没找到那几个字：说清楚是哪一处，让他自己翻过去（V57 第六轮界面评审必改 1）。 */
export function notThere(blocks: readonly DocBlock[], key: string, mark: string): string {
  const b = blocks.find((x) => x.key === key);
  const near = (b?.text ?? "").split(mark)[0]!.trim() || (b?.cell ? (blocks.find((x) => x.cell?.table === b.cell!.table && x.cell.row === b.cell!.row && x.text.trim() && x !== b)?.text ?? "").trim() : "");
  return `没能跳到这一处${near ? `：${b?.cell ? "表格里的" : ""}“${[...near].slice(-24).join("")}”` : ""}。稿子可能刚改过，请在正文里找一下。`;
}

/** 侧栏的一处修改 → 编辑器里的哪一段、第几个字到第几个字。不在正文里（页眉、脚注）的返回 null。 */
export function editorChange(blocks: readonly DocBlock[], c: DocChange): EditorChange | null {
  const i = blocks.findIndex((b) => b.changes.some((x) => x.id === c.id));
  if (i < 0) return null;
  const whole = c.kind === "insert_block" || c.kind === "delete_block";
  // 整段的加删里又有别的修改：不能选中整段一起处理
  if (whole && blocks[i]!.changes.length > 1) return null;
  const para = marked(blocks[i]!);
  const cuts: EditorChange["cuts"] = [];
  let at = 0;
  for (const s of blocks[i]!.spans) {
    const n = strip(s.t).length;
    if (s.c === c.id && s.k && n > 0) {
      const kind = s.k === "del" ? "del" : "add";
      const prev = cuts.at(-1);
      // 同一处修改里字体不一样的几截接成一截
      if (prev && prev.kind === kind && prev.to === at) prev.to += n;
      else cuts.push({ kind, from: at, to: at + n });
    }
    at += n;
  }
  return cuts.length > 0 ? { kind: c.kind, author: c.author, para, nth: blocks.slice(0, i).filter((b) => marked(b) === para).length, cuts } : null;
}
