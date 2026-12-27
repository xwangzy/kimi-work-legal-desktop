/** 过程活动组（原厂 ActivityRun）要的数据：把时间线步骤排成它认的条目（V56 D-540）。纯函数。 */
import type { ActivityItem } from "@zr-legal/kimi-ui";
import type { RunProgress } from "../api.ts";
import { thoughtWords } from "./lawyer-words.ts";
import type { FlowItem, Step } from "./timeline.ts";
import { toolIcon, toolUnit } from "./tool-labels.ts";

export type LiveThought = NonNullable<RunProgress["thought"]>;

/**
 * 过程里的思考先收拾一遍：只留给律师看得懂的句子；整段没有的、和前面一字不差的（模型有时把上一段照抄一遍）不出现。
 */
export function readable(items: readonly FlowItem[]): FlowItem[] {
  const seen = new Set<string>();
  const keep = (s: Step): Step[] => {
    if (!s.thought) return [s];
    const text = thoughtWords(s.thought.text);
    if (!text || seen.has(text)) return [];
    seen.add(text);
    return [{ ...s, thought: { ...s.thought, text } }];
  };
  return items.flatMap((it): FlowItem[] => {
    if (it.kind !== "activity") return [it];
    const steps = it.steps.flatMap(keep);
    return steps.length > 0 ? [{ ...it, steps }] : [];
  });
}

/** plain：把代号还原成真名、把内部说法换成律师话。live：接在最后的、正在进行的思考。 */
export function activityItems(steps: readonly Step[], plain: (t: string) => string, live: LiveThought | null = null): ActivityItem[] {
  const out = steps.map((s, sourceIndex): ActivityItem =>
    s.thought
      ? { kind: "thinking", thinking: plain(s.thought.text), sourceIndex, ...(s.thought.startedAt ? { startedAt: s.thought.startedAt } : {}), durationMs: s.thought.durationMs ?? 0 }
      : {
          kind: "tool",
          sourceIndex,
          tool: { id: s.key, name: s.title, arg: plain(s.tool?.arg ?? ""), status: s.icon === "wait" ? "running" : s.icon === "fail" ? "error" : "ok", icon: toolIcon(s.tool?.name ?? ""), unit: toolUnit(s.title), ...(s.detail ? { detail: plain(s.detail) } : {}) },
        },
  );
  if (live) out.push({ kind: "thinking", thinking: plain(thoughtWords(live.text, true)) || "还在想，想清楚的会写在这里。", startedAt: live.started_at, sourceIndex: out.length });
  return out;
}

/**
 * 正在进行的思考接在哪儿：过程快照里有就用它；刚结束、全文还没随事件到（每秒取一次）时先留着上一次的，免得闪一下。
 * 事件里已经有同一起点的那一段了，就不再重复画。
 */
export function liveThought(now: LiveThought | null | undefined, last: LiveThought | null, steps: readonly Step[]): LiveThought | null {
  const t = now ?? last;
  if (!t) return null;
  return steps.some((s) => s.thought?.startedAt === t.started_at) ? null : t;
}
