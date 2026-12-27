/**
 * 任务结果页结论补一行（V56 产品评审 P2-11：追问后结论只讲最后一轮补改，看不到认了多少）。纯函数。
 * 认了多少按争点页律师定的写（有记录）。
 * 期限另由“待登记的期限”一栏列出。
 */
import type { IssueRow } from "../api-casework.ts";
import { diffCounts } from "./doc-page.ts";

export function issueTally(issues: readonly Pick<IssueRow, "type" | "choice">[]): string | null {
  const opp = issues.filter((i) => i.type === "opponent");
  if (opp.length === 0) return null;
  const n = (c: string): number => opp.filter((i) => i.choice === c).length;
  const parts = [n("admit") ? `认 ${n("admit")} 项` : "", n("partial") ? `部分认 ${n("partial")} 项` : "", n("deny") ? `不认 ${n("deny")} 项` : "", n("unknown") ? `${n("unknown")} 项答不知情` : "", n("undecided") ? `${n("undecided")} 项你还没定` : ""].filter(Boolean);
  return `对方 ${opp.length} 项主张：${parts.join("、") || "都还没定"}`;
}

/** 公式没动、算出来的数跟着变了的：先说合计那一格从多少变成多少（架构第十八轮 N3：合计多了一百多块，页面只说改了一格）。 */
function movedLine(changes: readonly { at?: string; before?: string; after?: string; computed?: true }[]): string {
  const moved = changes.filter((c) => c.computed);
  if (moved.length === 0) return "";
  const by = (re: RegExp): (typeof moved)[number] | undefined => moved.find((c) => re.test(c.at ?? ""));
  const main = by(/总计|合计|总额/) ?? by(/应付|应收|小计|余额/) ?? moved[0]!;
  const what = main.at ? `${main.at}由 ${main.before} 变成 ${main.after}` : "";
  return `算出来的数跟着变了 ${moved.length} 格${what ? (moved.length > 1 ? `，其中${what}` : `：${what}`) : ""}。`;
}

/** 改稿那一轮的结论头一句：改了哪几段、诉讼请求有没有动——系统两版对照得出，不靠助手自述（D-619）。没有差别返回 null。 */
export function revisionLine(d: { changes: readonly { kind: string; cells?: readonly string[]; ref?: string; at?: string; before?: string; after?: string; computed?: true }[]; places?: readonly string[]; asks?: "same" | "changed" | null; from: { version: number | null } | null }, title: string): string | null {
  if (!d.from) return null;
  if (d.changes.length === 0) return `《${title}》和第 ${d.from.version ?? "上一"} 版文字一样，没有改动。`;
  const made = d.changes.filter((c) => !c.computed);
  const what = diffCounts(made).join("、") || "没有改过格子";
  // 表格直接写是哪几格：“序号 4 的“核验状态””
  const cells = [...new Set(made.filter((c) => c.ref && c.kind === "changed").map((c) => c.at ?? ""))].filter(Boolean);
  const moved = movedLine(d.changes);
  if (cells.length > 0 || moved) return `《${title}》比第 ${d.from.version ?? "上一"} 版${what}${cells.length > 0 ? `：${cells.slice(0, 4).join("、")}${cells.length > 4 ? `等 ${cells.length} 格` : ""}` : ""}。${moved}`;
  const at = (d.places ?? []).map((p) => (p === "开头" || /^第 \d+ 段$/.test(p) ? p : `“${p.length > 18 ? `${p.slice(0, 17)}…` : p}”`));
  const where = at.length === 0 ? "" : at.length > 4 ? `，在${at.slice(0, 3).join("、")}等 ${at.length} 处` : `，在${at.join("、")}`;
  return `《${title}》比第 ${d.from.version ?? "上一"} 版${what}${where}。${d.asks === "same" ? "请求事项没有变。" : d.asks === "changed" ? "请求事项有改动，请逐项看。" : ""}`;
}

/** 这一轮改过的是哪几份：同一份文件这一轮会存好几版，处数要拿最后一版比（第十一轮界面评审 V3：删 1 行写成删 7 行）。文书在前、表格在后。 */
export function lastRevised<T extends { filename?: unknown; version?: unknown; since?: unknown }>(artifacts: readonly T[]): T[] {
  const out = new Map<string, T>();
  for (const a of artifacts) {
    const name = String(a.filename ?? "");
    if (!a.since || !/\.(docx|xlsx)$/i.test(name)) continue;
    const had = out.get(name);
    if (!had || Number(a.version ?? 0) > Number(had.version ?? 0)) out.set(name, a);
  }
  const sheet = (a: T): number => (/\.xlsx$/i.test(String(a.filename)) ? 1 : 0);
  return [...out.values()].sort((a, b) => sheet(a) - sheet(b));
}

/** 答复里交代的“超出要求的改动”那一行；没有、写“无”的返回空。 */
export function beyondAsked(reply: string): string | null {
  const m = /^\s*(?:[-*]\s*)?(?:\*\*)?超出(?:律师)?要求的改动(?:\*\*)?[：:](?:\*\*)?\s*(.+)$/m.exec(reply);
  const said = m?.[1]?.replace(/\*\*/g, "").trim() ?? "";
  // “无（除……外）”：括号里的才是要说的
  const t = /^(?:无|没有)[^（(]{0,6}[（(]除(?:了)?(.{2,}?)(?:之)?外[^）)]*[）)]/.exec(said)?.[1] ?? said;
  return !t || /^(?:无|没有|未|不涉及)[。；]?$/.test(t) ? null : t;
}
