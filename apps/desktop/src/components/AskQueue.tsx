/**
 * 排着的下一件（V56 第八轮界面评审 S4、D-617）。
 * - QueueRunner 挂在应用上：上一件一做完就把轮到的那件接着开始，律师在哪一页都算数；开始不了的改成等他看一眼，进“等我处理”。
 * - QueueRows 是输入框上面那几行：排着什么、什么时候开始，可以改、可以撤回。
 */
import { useEffect, useRef, useState } from "react";
import { api, onKernelEvent, type Matter } from "../api.ts";
import { matterAsk, type AskedNext } from "../api-matter-ask.ts";
import { aiStopped } from "../lib/ai-block.ts";
import { directPlan } from "../lib/ask-direct.ts";
import { draftChoice, queueLine } from "../lib/matter-ask.ts";
import { toast } from "../lib/toast.ts";
import { notifyDataChanged, QUEUE_CHANGED, QUEUED_STARTED } from "../lib/events.ts";
import { answerChoice, defaultChoice } from "./ModeSelector.tsx";
import { KimiPulse } from "./Loading.tsx";
import { launchRun, prepareStart } from "./RunSheet.tsx";

async function startQueued(q: AskedNext): Promise<string> {
  const [m, at] = await Promise.all([api.getMatter(q.matter_id), matterAsk.context(q.matter_id, q.body.viewing ?? null)]);
  if (aiStopped(at.ai_block)) throw new Error("现在还不能用 AI");
  const chosen = q.body.chosen ? (await matterAsk.thread(q.matter_id, q.body.chosen)).thread : null;
  const ctx = chosen?.follow ? { ...at, follow: { ...chosen.follow, title: chosen.title } } : at;
  const docs = m.documents.filter((d: any) => !d.quarantined_at) as { document_version_id: string; filename: string }[];
  const found = q.body.draft ? draftChoice(`《${q.body.draft}》`, ctx.follow?.drafts ?? [], ctx.drafts ?? []) : null;
  const target = found?.options.find((d) => d.title === q.body.draft) ?? null;
  if (q.body.draft && !target) throw new Error(`《${q.body.draft}》找不到了`);
  const plan = directPlan({ words: q.words, docs: q.body.document_ids ?? [], fresh: !!q.body.fresh, answer: !!q.body.answer, target, viewing: q.body.viewing ?? null, length: q.body.length ?? null }, ctx, new Set(docs.map((d) => d.document_version_id)));
  if (plan.openDoc) throw new Error("写那份稿子的任务接不上了");
  const choice = (q.body.answer ? answerChoice(m.run_policy ?? null) : null) ?? defaultChoice(m.run_policy ?? null);
  const pending = await prepareStart(m.matter as Matter, { goal: plan.goal, scenario: "a1.agent_task", documentIds: plan.documentIds, choice }, { viewing: plan.viewing, length: q.body.length ?? null, stay: () => {}, docNames: docs.filter((d) => plan.documentIds.includes(d.document_version_id)).map((d) => d.filename), ...(plan.followOf ? { followOf: plan.followOf } : {}), ...(plan.replyOf ? { replyOf: plan.replyOf } : {}) });
  const dw = pending.estimate.data_where;
  if (dw?.start_blocked || dw?.warning || (dw?.send_summary?.suspects.said ?? 0) > 0) throw new Error("发出去的内容要你先看一眼");
  return launchRun(pending);
}

export function QueueRunner() {
  const busy = useRef(false);
  useEffect(() => {
    let live = true;
    const tick = async (): Promise<void> => {
      if (busy.current || !live) return;
      busy.current = true;
      try {
        const { next } = await matterAsk.queueTake();
        for (const q of next.filter((x) => x.state === "starting")) {
          try {
            const runId = await startQueued(q);
            await matterAsk.queueDone(q.queue_id, { run_id: runId });
            window.dispatchEvent(new CustomEvent(QUEUED_STARTED, { detail: { matterId: q.matter_id, runId } }));
          } catch (e) {
            await matterAsk.queueDone(q.queue_id, { note: (e as Error).message.replace(/[。.]\s*$/, "") }).catch(() => {});
          }
        }
        if (next.length > 0) notifyDataChanged();
      } catch {
        // 内核还没起来、正在退出：下一次再看
      } finally {
        busy.current = false;
      }
    };
    const soon = (): void => void setTimeout(() => void tick(), 400);
    const off = onKernelEvent((m) => m?.type === "run.settled" && soon());
    window.addEventListener(QUEUE_CHANGED, soon);
    const t = setInterval(() => void tick(), 20_000);
    soon();
    return () => {
      live = false;
      off();
      window.removeEventListener(QUEUE_CHANGED, soon);
      clearInterval(t);
    };
  }, []);
  return null;
}

export function QueueRows({ rows, liveStatus, onEdit, onLook, onChanged, onErr }: { rows: readonly AskedNext[]; liveStatus: string | null; onEdit: (q: AskedNext) => void; onLook: (q: AskedNext) => void; onChanged: () => void; onErr: (m: string) => void }) {
  const [busy, setBusy] = useState("");
  if (rows.length === 0) return null;
  const drop = (q: AskedNext, then?: () => void): void => {
    setBusy(q.queue_id);
    matterAsk
      .queueDrop(q.queue_id)
      .then(() => then?.(), (e) => onErr((e as Error).message))
      .finally(() => {
        setBusy("");
        onChanged();
      });
  };
  const n = rows.filter((q) => q.state !== "ready").length;
  return (
    <section className="ask-next" aria-label="排着的">
      {n > 0 && <h3 className="ask-next-h">还排着 {n} 件</h3>}
      <ul>
        {rows.map((q, i) => (
          <li key={q.queue_id} className={q.state === "ready" ? "is-ready" : undefined}>
            {q.state === "starting" && <KimiPulse />}
            <span className="ask-next-t" title={q.words}>{q.words}</span>
            <span className="muted">{queueLine(q, liveStatus, i === 0)}</span>
            <span className="spacer" />
            {q.state === "ready" && (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy !== ""} onClick={() => onLook(q)}>
                看一眼
              </button>
            )}
            {q.state !== "starting" && (
              <>
                <button type="button" className="btn-link" disabled={busy !== ""} onClick={() => drop(q, () => onEdit(q))}>
                  改一下
                </button>
                <button type="button" className="btn-link" disabled={busy !== ""} onClick={() => drop(q, () => toast(`已撤回：${q.words.length > 24 ? `${q.words.slice(0, 24)}…` : q.words}`))}>
                  撤回
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
