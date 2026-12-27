/**
 * 修订落错了条（V57 律师评审）：把原来的“第二条 本制度自……起施行”整条改写成定义条款，施行日期另在新增的第二十一条里再写一遍，
 * 修订痕迹看上去是删了一条、又凭空多一条，对方（和领导）没法逐条对照。原文的意思跑到了哪一条，就该在哪一条上改。纯函数。
 */
import { textSimilarity } from "@zr-legal/docx-engine";

export interface PlacedPatch {
  anchor?: unknown;
  proposed_text?: unknown;
  insert_after?: unknown;
  insert_after_table?: unknown;
  insert_row_after?: unknown;
  delete_row?: unknown;
}

/** 条号不参与比较：重新编号后每一条的开头都不一样。 */
const bare = (t: string): string => t.replace(/^\s*(?:第\s*[0-9一二三四五六七八九十百零〇]+\s*[条章节款]|[0-9]+(?:\.[0-9]+)*[.、]?)\s*/, "").trim();

/** 新文字里与原文最像的那一句：原文往往只成了新条款里的一句。 */
const nearest = (old: string, text: string): number => Math.max(...[text, ...text.split(/[。；\n]/)].map((x) => textSimilarity(old, bare(x))));

export function misplacedIn(patches: readonly PlacedPatch[]): { index: number; text: string; now_in: number }[] {
  const out: { index: number; text: string; now_in: number }[] = [];
  const news = patches.map((p) => String(p.proposed_text ?? ""));
  patches.forEach((p, i) => {
    if (p.insert_after === true || p.insert_after_table === true || p.insert_row_after === true || p.delete_row === true) return;
    const old = bare(String(p.anchor ?? ""));
    if (old.replace(/\s/g, "").length < 10 || !news[i]!.trim()) return;
    if (nearest(old, news[i]!) >= 0.35) return;
    let best = { at: -1, s: 0.6 };
    news.forEach((t, j) => {
      if (j === i || !t.trim()) return;
      const s = nearest(old, t);
      if (s > best.s) best = { at: j, s };
    });
    if (best.at >= 0) out.push({ index: i + 1, text: old.slice(0, 40), now_in: best.at + 1 });
  });
  return out;
}
