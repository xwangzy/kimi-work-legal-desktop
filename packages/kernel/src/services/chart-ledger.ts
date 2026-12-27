/** 事项里已经整理好的事实、要件、证据 → 时间轴与证据关系图（V57 D-699）。界面和助手用同一份规则。 */
import type { Scene, Tone } from "@zr-legal/docx-engine";
import { validation } from "@zr-legal/domain";
import type { KernelDb } from "../db.ts";
import { factAttrs, type AnalysisDeps, type FactAttr } from "./analysis.ts";
import { ahead, bare, brief, proofScenes, timelineScenes, undated, type ChartEvent } from "./case-chart.ts";
import { dateSortKey, timelineFacts } from "./facts-timeline.ts";
import { proofMap } from "./proof-map.ts";
import { quotePages } from "./review-cards.ts";

export const TIMELINE_LANES = ["经过", "有争议"] as const;
/** 对方否认的、对方自己说的，画在下面；对方已认、不用证明、还没人提出不同意见的画在上面。 */
const DISPUTED: ReadonlySet<FactAttr["stance"]> = new Set(["denied", "theirs"]);

export function ledgerEvents(db: KernelDb, matterId: string, attrs: ReadonlyMap<string, FactAttr>, restore: (t: string) => string, o: { max?: number; only?: ReadonlySet<string>; pages?: ReturnType<typeof quotePages> } = {}): ChartEvent[] {
  const seen = new Set<string>();
  const dated = timelineFacts(db, matterId)
    .filter((f) => f.occurred_on && (!o.only || o.only.has(f.fact_id)))
    // 同一天、同一句话记了两遍的只画一次
    .filter((f) => ((k) => (seen.has(k) ? false : (seen.add(k), true)))(`${f.occurred_on}|${f.statement.replace(/[\s，。；、]/g, "")}`))
    .sort((a, b) => dateSortKey(a.occurred_on).localeCompare(dateSortKey(b.occurred_on)));
  const lane = (f: (typeof dated)[number]): 0 | 1 => ((x) => (x !== undefined && DISPUTED.has(x) ? 1 : 0))(attrs.get(f.fact_id)?.stance);
  // 同一天、同一份材料里的几条并成一格（一份合同签订那天常有五六条约定），写明另有几条
  const groups = new Map<string, typeof dated>();
  for (const f of dated) ((k) => groups.set(k, [...(groups.get(k) ?? []), f]))(f.document_version_id ? `${f.occurred_on}|${f.document_version_id}|${lane(f)}` : f.fact_id);
  // 放不下时先留律师确认过的、有争议的
  const weight = ([f]: typeof dated): number => (f!.status === "confirmed" ? 2 : 0) + (attrs.has(f!.fact_id) ? 1 : 0);
  const all = [...groups.values()];
  const kept = o.max && all.length > o.max ? new Set([...all].sort((a, b) => weight(b) - weight(a)).slice(0, o.max)) : null;
  return all.filter((g) => !kept || kept.has(g)).map((g): ChartEvent => {
    const f = g[0]!;
    const against = lane(f) === 1;
    const open = f.status !== "confirmed" && !against;
    const page = o.pages?.get(f.fact_id);
    const from = f.filename ? `${bare(f.filename)}${page ? ` 第 ${page} 页` : ""}` : null;
    return {
      on: f.occurred_on!, text: brief(undated(restore(f.statement), f.occurred_on)), lane: against ? 1 : 0, tone: (against ? "bad" : open ? "quiet" : "plain") as Tone, ...(open ? { dashed: true } : {}),
      source: from, ...(g.length > 1 ? { more: g.length - 1 } : {}), ref: { fact_id: f.fact_id },
    };
  });
}

export const TIMELINE_NOTES = (events: readonly ChartEvent[]): { tone: Tone; dashed?: boolean; text: string }[] => [
  ...(events.some((e) => e.tone === "plain") ? [{ tone: "plain" as Tone, text: "没看到有人争" }] : []),
  ...(events.some((e) => e.tone === "quiet") ? [{ tone: "quiet" as Tone, dashed: true, text: "AI 列的，还没确认" }] : []),
  ...(events.some((e) => e.tone === "warn") ? [{ tone: "warn" as Tone, dashed: true, text: events.some((e) => e.reckoned) ? "推算的期限，或还没到的日期" : "还没到的日期" }] : []),
  ...(events.some((e) => e.tone === "bad") ? [{ tone: "bad" as Tone, text: "有争议" }] : []),
];

export type LedgerChart = "timeline" | "proof";
/** 一张时间轴最多画多少个节点：再多就没人看了，先留律师确认过的、对方表过态的。 */
const MOST = 42;

export interface LedgerView {
  kind: LedgerChart;
  title: string;
  scenes: Scene[];
  /** 没画进去的：没有日期的事实、超出上限的 */
  left_out: { undated: number; over: number };
}
/** 用事项里已有的内容画一张。没有可画的，scenes 为空。 */
export function ledgerChart(d: AnalysisDeps, matterId: string, kind: LedgerChart, asOf: string): LedgerView {
  const name = d.db.get<{ title: string }>(`SELECT title FROM matters WHERE matter_id = ?`, [matterId])!.title;
  const restore = (t: string): string => (d.tokens ? d.tokens.restore(matterId, t).text : t);
  if (kind === "proof") return { kind, title: `${name}：证据关系图`, scenes: proofScenes(proofMap(d, matterId), { title: `${name}：证据关系图` }) ?? [], left_out: { undated: 0, over: 0 } };
  const facts = timelineFacts(d.db, matterId);
  const pages = quotePages({ db: d.db, blobs: d.blobs, ...(d.tokens ? { tokens: d.tokens } : {}) }, matterId, facts.map((f) => ({ key: f.fact_id, document_version_id: f.document_version_id, quote: f.quote })));
  const all = ledgerEvents(d.db, matterId, factAttrs(d, matterId), restore, { pages });
  const events = ahead(all.length > MOST ? ledgerEvents(d.db, matterId, factAttrs(d, matterId), restore, { pages, max: MOST }) : all, asOf);
  const title = `${name}：时间轴`;
  const sub = `截至 ${asOf.replace(/-/g, ".")}`;
  return { kind, title, scenes: events.length > 0 ? timelineScenes(title, sub, TIMELINE_LANES, events, TIMELINE_NOTES(events), asOf) : [], left_out: { undated: facts.filter((f) => !f.occurred_on).length, over: all.length - events.length } };
}
export const ledgerKind = (v: unknown): LedgerChart => {
  if (v !== "timeline" && v !== "proof") throw validation("图的种类不对");
  return v;
};
