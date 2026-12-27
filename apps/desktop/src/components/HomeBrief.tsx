/**
 * 首页输入框上方的一行“等我处理”（V56）：只说最急的一件和总数，全部在任务页看，不把输入框挤到页面下半部。
 * 正在跑的任务并在同一块里，各占一行。
 */
import { useState } from "react";
import { nav } from "../App.tsx";
import type { HomeInbox } from "../api-home.ts";
import { inboxTop } from "../lib/home-inbox.ts";
import { Icon } from "./Icons.tsx";
import { RegisterDeadline } from "./RegisterDeadline.tsx";

export interface LiveTask {
  run_id: string;
  matter_id: string;
  matter_title: string;
  name: string;
  /** 这件做完还排着几件（D-617） */
  next?: number;
  state: "wait" | "queued" | "run";
}
const LIVE_WORD: Record<LiveTask["state"], string> = { wait: "等你回答", queued: "排队中", run: "正在跑" };

export function HomeBrief({ inbox, live }: { inbox: HomeInbox | null; live: LiveTask[] }) {
  const top = inbox ? inboxTop(inbox) : null;
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null);
  if (!top && live.length === 0 && !said) return null;
  const urgent = top ? [top.overdue > 0 ? `${top.overdue} 件已过期` : "", top.today > 0 ? `${top.today} 件今天到期` : ""].filter(Boolean).join("，") : "";
  return (
    <section className="brief" aria-label="等我处理">
      {live.slice(0, 3).map((r) => (
        <button key={r.run_id} type="button" className="brief-row" onClick={() => nav(`/run/${r.run_id}/${r.matter_id}`)}>
          <span className={`act-dot ${r.state === "wait" ? "act-wait" : "act-run"}`} aria-hidden="true" />
          <b className="brief-k">{LIVE_WORD[r.state]}</b>
          <span className="brief-text">
            {r.name}
            <span className="brief-sub">〈{r.matter_title}〉</span>
          </span>
          {!!r.next && <span className="brief-next">还排着 {r.next} 件</span>}
          <span className="brief-go" aria-hidden="true"><Icon.right /></span>
        </button>
      ))}
      {top && (
        <div className="brief-line">
          <button type="button" className="brief-row" onClick={() => nav(top.row.to)}>
            <span className="brief-ico" aria-hidden="true"><Icon.bell /></span>
            <b className={`brief-k${top.overdue > 0 ? " is-late" : top.row.soon ? " is-soon" : ""}`}>{urgent || top.row.left || (top.row.due ? "最近的" : "等你处理")}</b>
            <span className="brief-what">
              {top.row.due ? `${top.row.due.slice(5)} ` : ""}
              {top.row.text}
              {top.row.note ? `（${top.row.note}）` : ""}
            </span>
            {/* 放不下时只截事项名：还剩几天、登记没登记不能被截掉 */}
            <span className="brief-text brief-sub" title={`〈${top.row.matter}〉`}>〈{top.row.matter}〉</span>
          </button>
          {/* 不登记就不会提醒：七天内到期的直接在这里登记 */}
          {top.row.register && top.row.near && <RegisterDeadline key={top.row.key} matterId={top.row.register.matter_id} dueKey={top.row.register.key} due={top.row.register.due} name={top.row.register.name} onSaid={(text, ok) => setSaid({ text, ok })} />}
          {top.count > 1 && <button type="button" className="brief-all" onClick={() => nav("/tasks/todo")}>全部 {top.count} 件 <Icon.right /></button>}
        </div>
      )}
      {said && <p className={`brief-said${said.ok ? "" : " is-bad"}`} role={said.ok ? "status" : "alert"}>{said.text}</p>}
    </section>
  );
}
