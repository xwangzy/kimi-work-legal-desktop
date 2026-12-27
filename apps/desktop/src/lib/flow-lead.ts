import type { EgressSummary } from "../api.ts";
import { TOKEN_CATEGORY_LABELS } from "./labels.ts";

/** 头一句只说结论：发没发、发之前换没换、原件动没动。 */
export function flowLead(s: EgressSummary): string {
  const asked = s.search.sent + (s.databases?.sent ?? 0) + s.fetch.pages > 0;
  if (s.model.requests === 0 && !asked) return "这次没有内容离开这台电脑。";
  const swapped = Object.entries(s.model.tokens_present).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k]) => TOKEN_CATEGORY_LABELS[k] ?? k);
  return `${s.model.requests > 0 ? (swapped.length > 0 ? `文字发给 AI 之前，${swapped.slice(0, 3).join("、")}${swapped.length > 3 ? "等" : ""}已换成代号` : "发给 AI 的内容里没有要换成代号的当事人信息") : "没有发给 AI"}；原件和成果文件没有发出。`;
}
