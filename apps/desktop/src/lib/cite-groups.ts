/** 整份文件的引用核对结论（V56，借鉴 Harvey 的引文核对）：有问题、要你看、核不了、条文核对过，四组先后排。纯函数。 */
import { lostLine } from "./office-view.ts";
import type { ArtifactCitations, CitationItem } from "./citation-review.ts";

export type CiteVerdict = "bad" | "look" | "unknown" | "ok";
export const CITE_VERDICTS: readonly { id: CiteVerdict; label: string }[] = [
  { id: "bad", label: "有问题" },
  { id: "look", label: "要你看" },
  { id: "unknown", label: "核不了" },
  { id: "ok", label: "条文核对过" },
];
export function verdictOf(i: CitationItem): CiteVerdict {
  if (i.kind === "wrong" || i.decision === "unsupported") return "bad";
  // 去专业数据库也没查到的，不是“核不了”，是多半写错了
  if (i.missing && !i.decision) return "look";
  if (i.kind === "outside" || (i.kind === "case" && !i.source)) return "unknown";
  // 律师已经看过并作了决定的，不再反复提醒
  if (i.decision) return "ok";
  return i.kind === "case" || i.timing || i.partial ? "look" : "ok";
}
/** 这一处为什么在这一组，一句话。 */
export function whyOf(i: CitationItem): string {
  if (i.decision === "unsupported") return "你定了“不合用”，需要改";
  if (i.timing) return i.timing;
  if (i.reason) return i.reason;
  if (i.partial) return "只核到条号，款、项没有核，请对照原文";
  if (i.decision) return i.decision === "supported" ? "你定了合用" : "你已看过";
  return i.kind === "ok" ? "条文存在、版本现行；是否支持这句话由你判断" : "本机没法核对，请查官方来源";
}
export interface CiteGroup {
  id: CiteVerdict;
  label: string;
  items: CitationItem[];
}
export function citeGroups(items: readonly CitationItem[]): CiteGroup[] {
  return CITE_VERDICTS.map((v) => ({ ...v, items: items.filter((i) => verdictOf(i) === v.id) })).filter((g) => g.items.length > 0);
}
export function citeHeadline(c: ArtifactCitations): string {
  if (!c.checked) return c.unchecked_reason === "format" ? "这种格式系统读不出文字，引用请人工核对" : "这份文件没有读出来，引用请人工核对";
  const total = Math.max(c.total ?? 0, c.items.length);
  if (total === 0) return c.unrecognized ? `${lostLine(c.unrecognized)}，没法核对` : "没有认出法条或案号引用";
  return `引用 ${total} 处：${citeGroups(c.items).map((g) => `${g.label} ${g.items.length}`).join("，")}${c.unrecognized ? `；另有 ${lostLine(c.unrecognized)}` : ""}`;
}
/** 能拿去华宇元典一起核的那几处 → 一次请求（法条最多 20 条、案号最多 10 个，剩下的再点一次）。 */
export function lookupOf(items: readonly CitationItem[], asOf?: string): { request: Record<string, unknown>; count: number; rest: number } | null {
  const laws = new Map<string, { law: string; article: string }>();
  const cases = new Set<string>();
  for (const { ask } of items) {
    if (!ask) continue;
    if ("case_no" in ask) cases.add(ask.case_no);
    else laws.set(`${ask.law}|${ask.article}`, ask);
  }
  const total = laws.size + cases.size;
  if (total === 0) return null;
  const articles = [...laws.values()].slice(0, 20);
  const case_numbers = [...cases].slice(0, 10);
  const count = articles.length + case_numbers.length;
  return { request: { purpose: "legal_research", ...(articles.length > 0 ? { articles, ...(asOf ? { as_of: asOf } : {}) } : {}), ...(case_numbers.length > 0 ? { case_numbers } : {}) }, count, rest: total - count };
}
/** 让 AI 改这一处时写进意见的话。 */
export const fixText = (i: CitationItem, plain: (t: string) => string = (t) => t): string => `“${plain(i.raw)}”这处引用有问题：${plain(whyOf(i))}。请查法规库改为正确的条文；找不到支持这句话的依据，就删掉引用并把这句话改为不依赖它的写法。`;
