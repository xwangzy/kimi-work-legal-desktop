/** 事项页右侧抽屉里，任务没做完时就地说清原因、给出下一步（V56 UI 复评 M5：原来只有“失败”两个字和一个链接）。 */
import { useEffect, useState } from "react";
import { api, type RunEvent } from "../api.ts";
import { nav } from "../App.tsx";
import { RUN_STATUS_LABELS } from "../lib/labels.ts";
import { ISSUE_TITLE, resumeHint, resumeRun, retryRun, runWays, type Started } from "../lib/run-resume.ts";
import { buildSteps, mergeRepeatSteps, problemSteps, type Step } from "../lib/timeline.ts";
import { restoredPlain, restoreTokens, hasTokens } from "../lib/tokens.ts";

async function allEvents(runId: string): Promise<RunEvent[]> {
  const out: RunEvent[] = [];
  for (let cursor = 0, i = 0; i < 40; i++) {
    const r = await api.runEvents(runId, cursor);
    out.push(...r.events);
    if (r.events.length === 0 || r.next_cursor <= cursor) break;
    cursor = r.next_cursor;
  }
  return out;
}

export function RunTrouble(p: { matterId: string; runId: string; onRun: (runId: string) => void }) {
  const { matterId, runId } = p;
  const [got, setGot] = useState<{ run: any; steps: Step[]; unresolved: number; names: Map<string, string | null> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<{ error: string; busyRun: string | null } | null>(null);
  useEffect(() => {
    let on = true;
    Promise.all([api.getRun(runId), allEvents(runId).catch(() => [])])
      .then(async ([g, events]) => {
        const steps = problemSteps(mergeRepeatSteps(buildSteps(events))).slice(0, 4);
        const raw = steps.map((s) => `${s.title}\n${s.detail ?? ""}`).join("\n");
        const names = hasTokens(raw) ? await restoreTokens(matterId, raw).catch(() => new Map<string, string | null>()) : new Map<string, string | null>();
        if (on) setGot({ run: g.run, steps, unresolved: (g.unresolved_operations ?? []).length, names });
      })
      .catch((e) => on && setFail({ error: (e as Error).message, busyRun: null }));
    return () => {
      on = false;
    };
  }, [matterId, runId]);
  const status = String(got?.run?.status ?? "");
  const ways = runWays({ status, scenario: got?.run?.scenario, unresolved: got?.unresolved ?? 0, foreign: !!got?.run?.foreign, followup: !!got?.run?.input_snapshot?.followup_of });
  const say = (t: string): string => restoredPlain(resumeHint(t, ways.resume), got?.names ?? new Map());
  const go = (f: () => Promise<Started>): void => {
    setBusy(true);
    setFail(null);
    void f().then((r) => {
      setBusy(false);
      if ("error" in r) setFail(r);
      else p.onRun(r.run_id);
    });
  };
  if (!got && !fail) return null;
  const reason = got && got.steps.length === 0 && got.run?.terminal_reason ? String(got.run.terminal_reason) : "";
  return (
    <div className="ask-trouble" role="alert">
      {got && <b>{ISSUE_TITLE[status] ?? RUN_STATUS_LABELS[status] ?? "没有做完"}</b>}
      {got && got.steps.length > 0 && (
        <ul>
          {got.steps.map((s) => (
            <li key={s.key}>
              {say(s.title)}
              {s.detail && <span className="muted">{say(s.detail)}</span>}
            </li>
          ))}
        </ul>
      )}
      {reason && <p>{say(reason)}</p>}
      {fail && <p className="ask-trouble-err">{fail.error}</p>}
      {got && got.unresolved > 0 && <p>有 {got.unresolved} 步不确定做没做完，要先逐项告诉我们。</p>}
      <div className="ask-trouble-acts">
        {ways.resume && (
          <button type="button" className="btn-primary btn-sm" data-next disabled={busy} aria-busy={busy} title="从停下的地方继续：已读的材料、已交出的文件都保留" onClick={() => go(() => resumeRun(matterId, runId, got!.run))}>
            接着做
          </button>
        )}
        {ways.retry && (
          <button type="button" className={ways.resume ? "btn-ghost btn-sm" : "btn-primary btn-sm"} disabled={busy} onClick={() => go(() => retryRun(runId))}>
            {status === "cancelled" ? "从头再来" : "重新运行"}
          </button>
        )}
        {fail?.busyRun && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => nav(`/run/${fail.busyRun}/${matterId}`)}>
            看正在做的任务
          </button>
        )}
        {!ways.resume && !ways.retry && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => nav(`/run/${runId}/${matterId}`)}>
            {got && got.unresolved > 0 ? "去核对" : "看过程"}
          </button>
        )}
      </div>
    </div>
  );
}
