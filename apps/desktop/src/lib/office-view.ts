/** 只看的预览里不碰界面的部分：哪些文件按版面看、核对结果怎么收成一行。 */
import type { DiffRow } from "../api-doc.ts";
import { FACT_SUP_LABEL, type FactState, type PreviewCite } from "./marks.ts";

/** 预览里刚点到的那一处：接着“打开修改”，稿子停在同一处、字也选中（V57 第八轮界面评审）。只留在内存里，用一次就清。 */
let place: { id: string; raw: string; nth: number; at: number } | null = null;
export const keepPlace = (id: string, raw: string, nth: number, at = Date.now()): void => void (place = { id, raw, nth, at });
export function takePlace(id: string, blocks: readonly { key: string; text: string }[], now = Date.now()): { block: string; mark: string } | null {
  const p = place;
  if (!p || p.id !== id) return null;
  place = null;
  if (now - p.at > 10 * 60_000) return null;
  let left = p.nth;
  const holds = blocks.filter((b) => b.text.includes(p.raw));
  for (const b of holds) {
    left -= b.text.split(p.raw).length - 1;
    if (left < 0) return { block: b.key, mark: p.raw };
  }
  return holds[0] ? { block: holds[0].key, mark: p.raw } : null;
}

/** 能按版面看的文件 */
export const isOfficeFile = (filename: string): boolean => /\.(docx?|wps|rtf|odt|xlsx?|et|ods|pptx?|dps|odp|pdf)$/i.test(filename);

/** 在成果详情页里直接改的：表格与演示稿（Word 文书在成果页改） */
export const isSheet = (filename: string): boolean => /\.(xlsx|pptx)$/i.test(filename);

const brief = (t: string, n = 40): string => {
  const x = t.replace(/\s+/g, " ").trim();
  return [...x].length > n ? `${[...x].slice(0, n - 1).join("")}…` : x;
};
/** 一格里字多的，各取变了的那一截前后几个字：两边都只取前四十字，常常看不出哪里不一样（V57 第十轮界面评审）。 */
function nearChange(before: string, after: string): [string, string] {
  const [a, b] = [before, after].map((t) => [...t.replace(/\s+/g, " ").trim()]) as [string[], string[]];
  if (a.length <= 40 && b.length <= 40) return [a.join(""), b.join("")];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const from = Math.max(0, head - 8);
  const cut = (t: string[]): string => {
    const to = Math.min(t.length, t.length - tail + 8, from + 40);
    return `${from > 0 ? "…" : ""}${t.slice(from, to).join("")}${to < t.length ? "…" : ""}`;
  };
  return [cut(a), cut(b)];
}
/** 表格改了哪几格：一行一格，写旧的和新的；点了跳到那一格（V57 第九轮界面评审该改 1：逐格对着两版才找得出改了哪里）。 */
export function changedCells(rows: readonly DiffRow[]): { key: string; label: string; title: string; hint: string; to: { cell: { sheet: string; ref: string } } | null }[] {
  const sheets = new Set(rows.map((r) => r.sheet)).size;
  return rows.map((r) => {
    const [was, now] = nearChange(r.before, r.after);
    const said = r.kind === "added" ? "新加的一行" : r.kind === "removed" ? "删掉了" : r.at === "表头" ? now || `${was}，删掉了` : `${was || "空"} → ${now || "空"}${r.computed ? " · 跟着算出来的" : ""}`;
    return {
      key: `${r.key}-${r.kind}`,
      label: `${(r.at ?? "").trim()}${sheets > 1 && r.sheet ? `（${r.sheet}）` : ""}`,
      title: r.kind === "changed" ? `原来：${r.before.trim() || "空"}\n现在：${r.after.trim() || "空"}` : (r.after || r.before),
      hint: said,
      // 删掉的那一行，现在的表里没有了
      to: r.kind !== "removed" && r.sheet && r.ref ? { cell: { sheet: r.sheet, ref: r.ref } } : null,
    };
  });
}

export const MARK_STATE: Record<PreviewCite["tone"], string> = { red: "不合用", gray: "没核到来源", orange: "待你定", confirmed: "已确认", ack: "已知悉" };
/** 三个页面用同一句 */
export const lostLine = (n: number): string => `${n} 处条号没写明出处`;
const RANK: Record<PreviewCite["tone"], number> = { red: 0, gray: 1, orange: 2, ack: 3, confirmed: 4 };
const FACT_RANK: Record<FactState, number> = { proposed: 0, unlisted: 1, wider: 2, confirmed: 3 };

/** 表格里的日期、金额大多是一格格算出来的：材料里找不到原样的多到几处时并成一行，不埋住真要核的（V57 第八轮界面评审）。文书里的照旧逐处列。 */
const MANY = 4;
const workedOut = (list: readonly PreviewCite[], sheet: boolean): PreviewCite[] => {
  const w = sheet ? list.filter((m) => m.unsourced) : [];
  return w.length >= MANY ? w : [];
};

const factsLeft = (all: readonly PreviewCite[], sheet: boolean): string => {
  const worked = workedOut(all, sheet).length;
  const n = (s: PreviewCite["fact"]): number => all.filter((m) => m.fact === s).length;
  const open = new Set(all.filter((m) => m.fact === "proposed").flatMap(labelsOf)).size;
  return [open ? `${open} 条待你确认` : "", n("unlisted") > worked ? `${n("unlisted") - worked} 处写了清单里没有的日期或金额` : "", n("wider") ? `${n("wider")} 处和清单不全一样` : "", worked ? `${worked} 处多是算出来的` : ""].filter(Boolean).join("，");
};
const labelsOf = (m: PreviewCite): string[] => m.labels ?? [m.label ?? m.raw];
/** 一行核对结果：要处理的排在前面。橙字只给要律师做决定的。 */
export function marksLine(marks: readonly PreviewCite[], sheet = false): { label: string; warn: boolean; info?: true; list: PreviewCite[] }[] {
  const group = (label: string, all: PreviewCite[]): { label: string; warn: boolean; info?: true; list: PreviewCite[] }[] => {
    if (all.length === 0) return [];
    const byRank = [...all].sort((a, b) => RANK[a.tone] - RANK[b.tone]);
    if (all[0]!.fact) {
      const left = factsLeft(all, sheet);
      const open = all.some((m) => m.fact === "proposed");
      return [{ label: `${label} ${all.length} 处，${left || "都确认过"}`, warn: open, ...(left && !open ? { info: true as const } : {}), list: byRank.sort((a, b) => FACT_RANK[a.fact!] - FACT_RANK[b.fact!]) }];
    }
    // 分开写：系统核到原文、只等律师判断合不合用的，不与没核到来源的混成一个“待核对”（V57 真实任务：8 处已比对过原文，也被写成待核对）
    const n = (...tones: PreviewCite["tone"][]) => all.filter((m) => tones.includes(m.tone)).length;
    const [red, gray, wait] = [n("red"), n("gray"), n("orange")];
    const rest = all.length - red - gray - wait;
    const parts = [
      red ? `${red} 处不合用` : "",
      gray ? `${gray} 处没核到来源` : "",
      wait ? (wait === all.length ? "原文都核到了，合不合用待你定" : `${wait} 处原文核到了，待你定`) : "",
      // 余下的也写出来，几个数加得起来
      rest > 0 && rest < all.length ? `${rest} 处你定过了` : "",
    ].filter(Boolean);
    return [{ label: `${label} ${all.length} 处${parts.length > 0 ? `，${parts.join("，")}` : "，都确认过"}`, warn: red + gray > 0, list: byRank }];
  };
  const lost = marks.filter((m) => m.lost);
  // 条号没写明出处的，常是合同自己的条：提一句、点得到，不挂橙字（真实顾问答复：20 处“没核到来源”里没有一处是真的）
  return [...group("引用", marks.filter((m) => !m.fact && !m.lost)), ...(lost.length > 0 ? [{ label: lostLine(lost.length), warn: false, info: true as const, list: lost }] : []), ...group("案件事实", marks.filter((m) => m.fact))];
}

const stateOf = (m: PreviewCite): string => (m.lost ? "没写明出处" : m.fact ? FACT_SUP_LABEL[m.fact] : MARK_STATE[m.tone]);
/** 条号要看得见：法规名太长时缩短名字，不让条号被挤掉。 */
const shortLaw = (t: string): string => t.replace(/《([^》]{19,})》/g, (_, n: string) => `《${n.slice(0, 16)}…》`);

/** 下拉里的一行：同一条法、同一句事实用在几处的并成一行，点一次去下一处。 */
export interface MarkRow {
  label: string;
  title: string;
  hint: string;
  marks: PreviewCite[];
}
export function markRows(list: readonly PreviewCite[], sheet = false): MarkRow[] {
  const by = new Map<string, MarkRow>();
  const worked = workedOut(list, sheet);
  for (const m of list) {
    if (worked.includes(m)) continue;
    const state = stateOf(m);
    for (const title of labelsOf(m)) {
      const row = by.get(`${title}|${state}`);
      if (row) row.marks.push(m);
      else by.set(`${title}|${state}`, { label: m.fact ? title : shortLaw(title), title, hint: state, marks: [m] });
    }
  }
  const rows = [...by.values()].map((r) => (r.marks.length > 1 ? { ...r, hint: `用在 ${r.marks.length} 处 · ${r.hint}` } : r));
  return worked.length > 0 ? [...rows, { label: `材料里没有原样写着的 ${worked.length} 处`, title: "多是算出来的日期、金额：点一次看下一处，对照计算过程", hint: "多是算出来的", marks: worked }] : rows;
}
