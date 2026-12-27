/**
 * 思考与过程（V56 D-540）：原厂的活动组（ActivityRun）、思考块（ThinkingBlock）、处理中的动效（WorkingIndicator）接进我们的页面。
 * 画面、展开收起与动效都是原厂的；这里只管把代号还原成真名、把内部说法换成律师话。
 */
import { useMemo, useRef, type ReactNode } from "react";
import { KimiView } from "@zr-legal/kimi-ui/react";
import { activityItems, liveThought, readable, type LiveThought } from "../lib/activity.ts";
import { lawyerWords, thoughtWords } from "../lib/lawyer-words.ts";
import type { FlowItem, Step } from "../lib/timeline.ts";
import { restoredPlain } from "../lib/tokens.ts";
import { fmtWait } from "../lib/waiting.ts";
import { useElapsed } from "./Loading.tsx";
import { Bubble } from "./RunChat.tsx";
import { fmtWhen } from "../lib/labels.ts";
import { Markdown } from "./Markdown.tsx";

type Names = Map<string, string | null>;
const NO_NAMES: Names = new Map();

/** 助手正在处理：原厂的蓝色小脸 + 一句话 + 已用时间（since 为开始的毫秒时间戳，每秒走一次；不估算剩余）。 */
export function Working({ label, since = null, hint }: { label: string; since?: number | null; hint?: ReactNode }) {
  const at = since !== null && Number.isFinite(since) ? since : null;
  const ms = useElapsed(at);
  return (
    <div className="kwl-working">
      <KimiView view="working" label={label.replace(/…$/, "")} labelDetail={at === null ? null : fmtWait(ms)} />
      {hint && <p className="kwl-working-hint">{hint}</p>}
    </div>
  );
}

/** 一段思考：在想的时候展开、滚动跟到最新，想完收成一行“思考 12 秒”，点开看全文。 */
export function Thinking({ text, names = NO_NAMES, streaming, startedAt, durationMs }: { text: string; names?: Names; streaming?: boolean; startedAt?: string; durationMs?: number }) {
  const shown = thoughtWords(text, streaming === true) || (streaming ? "还在想，想清楚的会写在这里。" : "");
  if (!shown) return null;
  return <KimiView view="thinking" className="kwl-thinking" text={restoredPlain(shown, names)} streaming={streaming === true} {...(startedAt ? { startedAt } : {})} {...(durationMs === undefined ? {} : { durationMs })} />;
}

/** 正在进行的思考：刚结束、全文还没到时留着上一次的（每秒取一次，免得闪一下）。 */
export function useLiveThought(now: LiveThought | null | undefined, steps: readonly Step[], running: boolean): LiveThought | null {
  const last = useRef<LiveThought | null>(null);
  if (now) last.current = now;
  if (!running) last.current = null;
  return running ? liveThought(now, last.current, steps) : null;
}

/**
 * 一段过程：活动组用原厂组件，助手写的话按正文排，其余（确认、交稿、复核、失败、联网）由 row 画。
 * 活动组按“第几组”取键：正在想的那一段落成记录后还是同一组，不会重新出现一次。
 */
export function Flow({ items, names, running, live, row }: { items: readonly FlowItem[]; names: Names; running: boolean; live: LiveThought | null; row: (s: Step) => ReactNode }) {
  const plain = (t: string) => lawyerWords(restoredPlain(t, names));
  const clean = useMemo(() => readable(items), [items]);
  const list: FlowItem[] = live && clean.at(-1)?.kind !== "activity" ? [...clean, { kind: "activity", key: "live", steps: [] }] : clean;
  let n = 0;
  return (
    <>
      {list.map((it, i) => {
        if (it.kind === "said") return <div key={it.key} className="flow-said"><Markdown text={lawyerWords(it.text)} tokenMap={names} /></div>;
        if (it.kind === "asked") return <Bubble key={it.key} foot={<time dateTime={it.at}>{fmtWhen(it.at)}</time>}><p>{restoredPlain(it.text, names)}</p></Bubble>;
        if (it.kind !== "activity") return row(it.step);
        const last = i === list.length - 1;
        // 只有一段思考：点开直接是正文，不再套一层“思考”
        const only = it.steps.length === 1 ? it.steps[0]!.thought : undefined;
        if (only && !(running && last)) return <Thinking key={it.key} text={only.text} names={names} {...(only.durationMs === undefined ? {} : { durationMs: only.durationMs })} />;
        return <KimiView key={`activity-${n++}`} view="activity" className="flow-activity" items={activityItems(it.steps, plain, last ? live : null)} live={running && last} streaming={running && last && live !== null} />;
      })}
    </>
  );
}
