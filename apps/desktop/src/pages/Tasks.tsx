/**
 * 任务（V56）：一处看完“等我处理的”、各事项的任务做到哪了、到点自动再做的。
 * 等我处理与首页那一行同一份数据；任务跨事项列出，不用逐个事项点开找。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { nav } from "../App.tsx";
import { api, onKernelEvent } from "../api.ts";
import { homeInbox, type HomeInbox } from "../api-home.ts";
import { recurringApi, type RecurringItem } from "../api-recurring.ts";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { HomeInboxPanel } from "../components/HomeInbox.tsx";
import { Icon } from "../components/Icons.tsx";
import { ListSkeleton, LoadError } from "../components/Loading.tsx";
import { RecurringEditor, type RecurringSource } from "../components/RecurringEditor.tsx";
import { inboxCount } from "../lib/home-inbox.ts";
import { LIVE } from "../lib/matter-ask.ts";
import { fmtWhen } from "../lib/labels.ts";
import { nextText, oneRowEach, recurringNote, taskGroups, taskName, taskStatus, taskTone, type TaskRun } from "../lib/tasks-page.ts";
import "../styles-home.css";
import "../styles-tasks.css";

export type TasksTab = "todo" | "all" | "timed";

export function TasksPage({ tab: want }: { tab?: TasksTab }) {
  const [inbox, setInbox] = useState<HomeInbox | null>(null);
  const [runs, setRuns] = useState<TaskRun[] | null>(null);
  const [timed, setTimed] = useState<RecurringItem[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr("");
    homeInbox().then(setInbox).catch((e) => setErr((e as Error).message));
    api.recentRuns(100).then((r) => setRuns(r.runs)).catch((e) => setErr((e as Error).message));
    recurringApi.list().then((r) => setTimed(r.items)).catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(() => {
    load();
    return onKernelEvent((m) => ["run.updated", "run.settled", "recurring.changed", "sync.applied"].includes(String(m?.type)) && load());
  }, [load]);

  const todo = inbox ? inboxCount(inbox) : 0;
  // 没有要处理的就直接看任务，不停在一张空页上
  const tab: TasksTab = want ?? (inbox && todo === 0 ? "all" : "todo");
  const missed = timed?.filter((t) => t.missed_at).length ?? 0;
  const tabs: [TasksTab, string, number][] = [["todo", "等我处理", todo], ["all", "全部任务", 0], ["timed", "定时", missed]];
  const loading = <ListSkeleton rows={6} />;
  return (
    <main className="main">
      <div className="main-wide tk-page">
        <header className="tk-head">
          <h1 className="page-title">任务</h1>
          <button type="button" className="btn-primary" onClick={() => nav("/")}><Icon.plus /> 新建任务</button>
        </header>
        <nav className="tabs tabs-line" aria-label="任务">
          {tabs.map(([k, label, n]) => (
            <button key={k} type="button" className={`tab${tab === k ? " active" : ""}`} aria-current={tab === k ? "page" : undefined} onClick={() => nav(`/tasks/${k}`)}>
              {label}
              {n > 0 && <span className="tk-n">{n}</span>}
            </button>
          ))}
        </nav>
        {err && <LoadError what="任务" message={err} onRetry={load} />}
        {tab === "todo" && (!inbox ? !err && loading : todo > 0 ? <HomeInboxPanel inbox={inbox} full /> : <p className="tk-empty">没有等你处理的。</p>)}
        {tab === "all" && (!runs ? !err && loading : <AllTasks runs={runs} />)}
        {tab === "timed" && (!timed ? !err && loading : <Timed items={timed} runs={runs ?? []} reload={load} />)}
      </div>
    </main>
  );
}

function AllTasks({ runs }: { runs: TaskRun[] }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    const rows = oneRowEach(runs);
    return k ? rows.filter((r) => `${taskName(r)} ${r.matter_title}`.toLowerCase().includes(k)) : rows;
  }, [runs, q]);
  if (runs.length === 0) return <p className="tk-empty">还没有做过任务。</p>;
  return (
    <>
      <label className="dl-search tk-search">
        <span className="dl-search-icon" aria-hidden="true"><Icon.search /></span>
        <input type="search" aria-label="搜索任务" placeholder="搜索任务或事项" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {taskGroups(shown).map((g) => (
        <section key={g.id} className="tk-group" aria-label={g.title}>
          <h2 className="tk-h">{g.title}</h2>
          {g.rows.map((r) => (
            <button key={r.run_id} type="button" className="tk-row" onClick={() => nav(`/run/${r.run_id}/${r.matter_id}`)}>
              <span className={`tk-dot is-${taskTone(r.status)}`} aria-hidden="true" />
              <span className="tk-main">
                <span className="tk-name">{taskName(r, 40)}</span>
                <span className="tk-matter">{r.matter_title}{r.next && LIVE.has(r.status) ? ` · 还排着 ${r.next} 件` : ""}</span>
              </span>
              <span className={`tk-status is-${taskTone(r.status)}`}>{taskStatus(r.status)}</span>
              <span className="tk-when">{fmtWhen(r.updated_at)}</span>
            </button>
          ))}
        </section>
      ))}
      {shown.length === 0 && <p className="tk-empty">没有找到“{q.trim()}”。</p>}
      {runs.length >= 100 && !q && <p className="muted tk-foot">只列最近 100 件。更早的在各事项里看。</p>}
    </>
  );
}

function Timed({ items, runs, reload }: { items: RecurringItem[]; runs: TaskRun[]; reload: () => void }) {
  const [edit, setEdit] = useState<"new" | RecurringItem | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const sources: RecurringSource[] = runs.filter((r) => r.can_repeat).map((r) => ({ run_id: r.run_id, name: taskName(r, 24), matter_title: r.matter_title }));
  const act = (id: string, p: Promise<unknown>, then?: (r: never) => void): void => {
    setBusy(id);
    setErr("");
    p.then((r) => (then ? then(r as never) : reload())).catch((e) => setErr((e as Error).message)).finally(() => setBusy(""));
  };
  return (
    <section aria-label="定时">
      <div className="tk-timed-head">
        <p className="muted">把做过的任务设成到点再做，例如每周一更新案件进展、每月核一次合同履约。结果照样是草稿，等你看。</p>
        <button type="button" className="btn-ghost" disabled={sources.length === 0} title={sources.length === 0 ? "先做完一件任务，再设定时" : undefined} onClick={() => setEdit("new")}><Icon.clock /> 设一个</button>
      </div>
      {err && <p role="alert">{err}</p>}
      {items.length === 0 && <p className="tk-empty">{sources.length === 0 ? "先做完一件任务，再设定时。" : "还没有定时任务。"}</p>}
      {items.map((x) => {
        const note = recurringNote(x);
        const off = busy === x.recurring_id;
        return (
          <div key={x.recurring_id} className="tk-timed">
            <span className={`tk-ico${x.status === "active" ? "" : " is-off"}`} aria-hidden="true"><Icon.clock /></span>
            <span className="tk-main">
              <span className="tk-name">{x.title}</span>
              <span className="tk-matter">{x.matter_title}</span>
            </span>
            <span className="tk-cad">
              <b>{x.cadence_text}</b>
              <span className={note.tone === "bad" ? "tk-bad" : undefined}>{note.text}</span>
              {x.last && x.times > 0 && <button type="button" className="btn-link" onClick={() => nav(`/run/${x.last!.run_id}/${x.matter_id}`)}>上一次 {nextText(x.last.at)} · {taskStatus(x.last.status)}</button>}
            </span>
            <span className="tk-acts">
              {x.missed_at && <button type="button" className="btn-ghost" disabled={off} onClick={() => act(x.recurring_id, recurringApi.runNow(x.recurring_id), (r: { run_id: string; matter_id: string }) => nav(`/run/${r.run_id}/${r.matter_id}`))}>现在补做</button>}
              {!x.missed_at && x.status !== "ended" && <button type="button" className="btn-link" disabled={off} onClick={() => act(x.recurring_id, recurringApi.runNow(x.recurring_id), (r: { run_id: string; matter_id: string }) => nav(`/run/${r.run_id}/${r.matter_id}`))}>现在做</button>}
              <button type="button" className="btn-link" disabled={off} onClick={() => setEdit(x)}>改时间</button>
              {x.status === "active" && <button type="button" className="btn-link" disabled={off} onClick={() => act(x.recurring_id, recurringApi.update({ recurring_id: x.recurring_id, status: "paused" }))}>停</button>}
              {x.status === "paused" && <button type="button" className="btn-link" disabled={off} onClick={() => act(x.recurring_id, recurringApi.update({ recurring_id: x.recurring_id, status: "active" }))}>恢复</button>}
              <ConfirmButton className="btn-link" label="删除" question="以后不再自动做。已经做出来的成果不受影响。" confirmLabel="删除" onConfirm={() => act(x.recurring_id, recurringApi.remove(x.recurring_id))} />
            </span>
          </div>
        );
      })}
      {edit && (
        <RecurringEditor
          sources={edit === "new" ? sources : []}
          {...(edit === "new" ? {} : { item: edit })}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            reload();
          }}
        />
      )}
    </section>
  );
}
