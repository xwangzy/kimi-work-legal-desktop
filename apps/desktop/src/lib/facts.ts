/** 事实表的计数与出处一句话（复核 R15B-01）。纯函数。 */
import type { FactRow } from "../api.ts";

export function factCounts(facts: Pick<FactRow, "status">[]): { proposed: number; confirmed: number; rejected: number } {
  const out = { proposed: 0, confirmed: 0, rejected: 0 };
  for (const f of facts) out[f.status] += 1;
  return out;
}

/** 事实序号的写法（V16 第 41 批）：与交付件里的“事实 12”一致，律师按序号在事实页找到它。旧内核没有序号时为空。 */
export function factRef(f: Partial<Pick<FactRow, "no">>): string {
  return typeof f.no === "number" && f.no > 0 ? `事实 ${f.no}` : "";
}

/** 出处：材料名 + 能否在材料里定位到原文。 */
export function factSourceText(f: Pick<FactRow, "document_version_id" | "anchor_status" | "page"> & Partial<Pick<FactRow, "quote">>, fileOf: Map<string, string>): string {
  if (!f.document_version_id) return "没有关联材料";
  const name = fileOf.get(f.document_version_id) ?? "材料";
  // 按页解析的材料（PDF 等）带页码（v9.4 第 22 批）；Word 没有版面页码
  if (f.anchor_status === "located") return f.page ? `${name} 第 ${f.page} 页` : name;
  if (f.anchor_status === "ambiguous") return `${name}（原文出现多处）`;
  // 律师自己加的、只写了材料没摘原句：不说“没有找到”
  if (f.quote === null) return `${name}（没有摘原句）`;
  return `${name}（没有找到原文，确认前请核对）`;
}

/**
 * 按发生日期排（第 55 批：事实页是一条时间线）。日期不明的排在最后；同一天的按序号。不改原数组。
 * 日期可能只到月或年（“2025-03”），按字符串比较即可（ISO 写法）。
 */
export function sortFactsByDate<T extends Pick<FactRow, "occurred_on"> & Partial<Pick<FactRow, "no">>>(facts: readonly T[]): T[] {
  return [...facts].sort((a, b) => {
    if (a.occurred_on && b.occurred_on) return a.occurred_on < b.occurred_on ? -1 : a.occurred_on > b.occurred_on ? 1 : (a.no ?? 0) - (b.no ?? 0);
    if (a.occurred_on) return -1;
    if (b.occurred_on) return 1;
    return (a.no ?? 0) - (b.no ?? 0);
  });
}

/**
 * 页首说明（第 75 批，V49 评审 §4 第 6 条）：照实写——助手起草时也会用到未确认的事实，文书预览里标“未确认事实”；签发前逐条确认或改正。
 * 不再说“只有你确认过的才会被文书采用”（内核起草会用材料载明、尚未确认的事实，写得保守并列进核对清单）。
 */
export const FACTS_NOTE = "都是材料里的记载，不是认定。起草会用到未确认的事实，预览里标“未确认事实”；签发前请逐条确认或改正。";

/** 两句话共有的二字组占比（Dice）：判断是不是在说同一件事。 */
function overlap(a: string, b: string): number {
  const g = (t: string): Set<string> => {
    // 数字不算：同一件事两份材料金额写得不一样，正是要并在一起看的
    const s = t.replace(/[\s，。；：、“”"'（）()【】〔〕《》\d,.]/g, "");
    const out = new Set<string>();
    for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
    return out;
  };
  const ga = g(a);
  const gb = g(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let n = 0;
  for (const x of ga) if (gb.has(x)) n++;
  return (2 * n) / (ga.size + gb.size);
}
type FactLite = Pick<FactRow, "fact_id" | "statement" | "occurred_on" | "amount_yuan" | "document_version_id" | "status">;
/** 同一天、说法大半相同的算同一件事（V56 P2-9：109 条事实里多处说同一件事）。没有日期的不合并，宁可不并也不并错。 */
export const sameEvent = (a: FactLite, b: FactLite): boolean => !!a.occurred_on && a.occurred_on === b.occurred_on && overlap(a.statement, b.statement) >= 0.5;

export interface FactGroup<T extends FactLite> {
  lead: T;
  rest: T[];
  /** 不同材料对同一件事的金额写得不一样 */
  conflict: { amounts: number[] } | null;
}
/** 把同一件事的几条并成一组，保持原来的先后；组内第一条打头。纯函数。 */
export function mergeFacts<T extends FactLite>(list: readonly T[]): FactGroup<T>[] {
  const groups: T[][] = [];
  for (const f of list) {
    const g = groups.find((x) => x.some((y) => sameEvent(y, f)));
    if (g) g.push(f);
    else groups.push([f]);
  }
  return groups.map((g) => {
    const amounts = [...new Set(g.filter((f) => f.amount_yuan !== null).map((f) => f.amount_yuan!))];
    const docs = new Set(g.map((f) => f.document_version_id).filter(Boolean));
    return { lead: g[0]!, rest: g.slice(1), conflict: amounts.length > 1 && docs.size > 1 ? { amounts } : null };
  });
}

/**
 * 说法不一致的事实（V56 P2-14）：同一件事两份材料金额写得不一样的；律师连过“说法不一致”的两段原文里，引文落在这条事实出处上的。
 * 只按记录与数字判，不让 AI 猜。
 */
export function conflictingFacts<T extends FactLite & Pick<FactRow, "quote">>(facts: readonly T[], links: readonly { rel: string; from: { document_version_id: string; quote: string }; to: { document_version_id: string; quote: string } }[]): Set<string> {
  const out = new Set<string>();
  for (const g of mergeFacts(facts.filter((f) => f.status !== "rejected"))) if (g.conflict) for (const f of [g.lead, ...g.rest]) out.add(f.fact_id);
  const flat = (t: string): string => t.replace(/\s/g, "");
  const ends = links.filter((l) => l.rel === "conflicts").flatMap((l) => [l.from, l.to]);
  for (const f of facts) {
    if (f.status === "rejected" || !f.document_version_id || !f.quote) continue;
    const q = flat(f.quote);
    if (q.length >= 4 && ends.some((e) => e.document_version_id === f.document_version_id && flat(e.quote).length >= 4 && (flat(e.quote).includes(q) || q.includes(flat(e.quote))))) out.add(f.fact_id);
  }
  return out;
}
