/** PDF 材料的批注稿（V57 D-1041）：什么材料能批注、状态怎么写。 */
import { dayTime } from "./labels.ts";

export const isPdf = (filename: string): boolean => /\.pdf$/i.test(filename);
export const notesName = (filename: string): string => filename.replace(/\.pdf$/i, "（批注稿）.pdf");

/** 岔开的另一版叫什么：“岑某 12 月 25 日 14:03 写的一版”。 */
export const branchName = (x: { mine: boolean; by_name: string | null; created_at: string }): string => `${x.mine ? "你" : (x.by_name ?? "同事")} ${dayTime(x.created_at)} 写的一版`;

export function notesLine(s: { view: boolean; dirty: boolean; touched: boolean; others: readonly string[] }): string {
  if (s.view) return "你只能看这份批注，不能写";
  const saved = s.dirty ? "正在保存…" : s.touched ? "批注已自动保存，原件没有动" : "批注另存成一份，原件不动";
  return s.others.length > 0 ? `和${s.others.join("、")}一起批注 · ${saved}` : saved;
}
