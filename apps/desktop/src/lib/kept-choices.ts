/** 你在提问里选过的写法，最后一版没有照写的几处（内核 review.choices）：写在任务页结论的第一行。纯函数。 */
import type { RunEvent } from "../api.ts";

export interface UnmetChoice {
  want: string;
  chose: string;
  now: string;
  why: string;
}

export function unmetChoices(events: readonly RunEvent[]): UnmetChoice[] {
  const e = [...events].reverse().find((x) => x.type === "review.choices");
  const raw = Array.isArray(e?.payload?.unmet) ? (e!.payload.unmet as any[]) : [];
  return raw.slice(0, 6).map((x) => ({ want: String(x?.want ?? ""), chose: String(x?.chose ?? ""), now: String(x?.now ?? ""), why: String(x?.why ?? "") })).filter((x) => x.want);
}

export const unmetHead = (list: readonly UnmetChoice[]): string => `你选的 ${list.length} 处，文书没有照写：`;
export const unmetLine = (x: UnmetChoice): string => `${x.want}——${x.now ? `现在写的是“${x.now}”` : "文书里没有写"}${x.why ? `，因为${x.why.replace(/^因为/, "")}` : "，答复里没有说原因"}。`;
/** 点“改回我选的写法”发出的追问。 */
export const unmetAsk = (list: readonly UnmetChoice[]): string => ["把下面几处改回我在提问里选的写法，其余不动：", ...list.map((x, i) => `${i + 1}. ${x.want}：${x.chose}`)].join("\n");
