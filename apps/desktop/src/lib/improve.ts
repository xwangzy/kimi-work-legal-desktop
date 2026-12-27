/** 共性问题反馈的说法（V57 D-723）：代码翻成律师看得懂的话。纯函数。 */
import type { ImproveDict, ImproveHit, ImproveItem, ImproveNoteWire, ImproveOutcome, ImproveWire } from "../api-improve.ts";
import { methodName } from "./labels.ts";

export const skillName = (d: ImproveDict, id: string): string => (id === "general" ? "没有用技能的任务" : methodName(d.skills[id] ?? id));
export const reasonName = (d: ImproveDict, r: string): string => d.reasons[r]?.label ?? r;
export const stageName = (d: ImproveDict, s: string): string => d.stages[s]?.label ?? s;
/** “金额或算法不对（复核指出）” */
export const hitText = (d: ImproveDict, h: Pick<ImproveHit, "s" | "r">): string => `${reasonName(d, h.r)}（${stageName(d, h.s)}）`;
/** 同一类问题在几个环节都出现的并成一项：“金额或算法不对（复核指出、改过仍在）” */
export function issueTexts(d: ImproveDict, hits: ImproveHit[]): string[] {
  const by = new Map<string, ImproveHit[]>();
  for (const h of [...hits].sort((a, b) => ORDER.indexOf(a.s) - ORDER.indexOf(b.s))) by.set(h.r, [...(by.get(h.r) ?? []), h]);
  return [...by].map(([r, hs]) => `${reasonName(d, r)}（${hs.map((h) => `${stageName(d, h.s)}${h.n > 1 ? ` ${h.n} 次` : ""}`).join("、")}）`);
}
const ORDER = ["review", "check", "fix", "ask", "edit", "tool", "finish"];
export const keyOf = (w: Pick<ImproveWire, "skill">, h: Pick<ImproveHit, "s" | "r">): string => `${w.skill}|${h.s}|${h.r}`;

export const TOUCH = ["没改就用了", "改了不到 5%", "改了 5%～20%", "改了 20%～50%", "改了一半以上"] as const;
/** 一条任务记录说成一句话：发出去的每一项都在里面。 */
export function wireText(d: ImproveDict, w: ImproveWire): string {
  const hits = w.hits.length > 0 ? issueTexts(d, w.hits).join("、") : "没有发现问题";
  return `${skillName(d, w.skill)} ${w.ver} 版，${weekText(w.week)}：${hits}${w.touch === null ? "" : `；你${TOUCH[w.touch]}`}`;
}
/** 发出的只有那一周的星期一，不是哪一天 */
export const weekText = (w: string): string => {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(w);
  return m ? `${Number(m[1])} 月 ${Number(m[2])} 日那一周` : w;
};
const DROPPED: Readonly<Record<string, string>> = { too_old: "放了太久，没发", rejected: "云端没收", invalid: "内容不合格，没发" };
export function itemState(i: Pick<ImproveItem, "sent_at" | "dropped" | "erased_at">): { text: string; tone: "green" | "gray" | "orange" } {
  if (i.erased_at) return { text: "云端已删除", tone: "gray" };
  if (i.sent_at) return { text: "已发出", tone: "green" };
  return i.dropped ? { text: DROPPED[i.dropped] ?? "没发", tone: "gray" } : { text: "等着发", tone: "orange" };
}
/** 平台处理到哪一步 */
export function outcomeText(o: ImproveOutcome): string {
  const ver = o.fixed_ver ? `${o.fixed_ver} 版` : "新版";
  const what = o.what ? `：${o.what.replace(/。$/, "")}` : "";
  if (o.state === "reproduced") return "平台已经用虚构材料复现，正在改。";
  if (o.state === "returned") return o.fixed_ver ? `${ver}改过${what}。没有改好，已经退回重做。` : "平台看过，没有改技能：照着做没能重现，或原因不在技能。";
  const effect = o.effect === "better" ? "用上之后这类问题少了。" : o.effect === "worse" ? "用上之后反而多了，平台会撤回重做。" : o.effect === "same" ? "用上之后还看不出变化。" : o.state === "fixed" ? "" : "还在看效果。";
  return `${ver}改了${what}。${effect}`;
}
export const noteText = (d: ImproveDict, n: ImproveNoteWire): string => `${skillName(d, n.skill)} · ${hitText(d, n)}`;
