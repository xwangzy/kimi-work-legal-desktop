/** 首页“等我处理的”与“正在跑”（V55 06 §3）。 */
import { useState } from "react";
import { nav } from "../App.tsx";
import type { HomeInbox as Inbox } from "../api-home.ts";
import { inboxCount, inboxGroups, type InboxGroup } from "../lib/home-inbox.ts";
import { FilterChips } from "./FilterChips.tsx";
import { RegisterDeadline } from "./RegisterDeadline.tsx";

const SHOWN = 3;

/** full：任务页里整页列出，不折叠、不重复标题。 */
export function HomeInboxPanel({ inbox, full = false }: { inbox: Inbox; full?: boolean }) {
  const [todayOnly, setTodayOnly] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const groups = inboxGroups(inbox, { todayOnly });
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null);
  return (
    <section className="hi" aria-label="等我处理的">
      <div className="hi-head">
        {!full && <h2 className="hi-h">等我处理的（{inboxCount(inbox)}）</h2>}
        <FilterChips label="筛选" items={[{ key: "all", label: "全部" }, { key: "today", label: "只看今天到期" }]} value={todayOnly ? "today" : "all"} onChange={(k) => setTodayOnly(k === "today")} />
      </div>
      {said && <p className={`brief-said${said.ok ? "" : " is-bad"}`} role={said.ok ? "status" : "alert"}>{said.text}</p>}
      {groups.length === 0 && <p className="hi-empty">今天没有到期的事。</p>}
      {groups.map((g) => (
        <Group key={g.id} g={g} fold={!full} open={full || !!open[g.id]} onToggle={() => setOpen((o) => ({ ...o, [g.id]: !o[g.id] }))} onSaid={(text, ok) => setSaid({ text, ok })} />
      ))}
    </section>
  );
}

function Group({ g, fold, open, onToggle, onSaid }: { g: InboxGroup; fold: boolean; open: boolean; onToggle: () => void; onSaid: (text: string, ok: boolean) => void }) {
  const rows = open ? g.rows : g.rows.slice(0, SHOWN);
  return (
    <div className="hi-group">
      <div className="hi-gh">
        {g.title}（{g.rows.length}）
      </div>
      {rows.map((r) => (
        <div key={r.key} className="hi-line">
        <button type="button" className={`hi-row${r.overdue ? " over" : r.soon ? " soon" : ""}`} onClick={() => nav(r.to)}>
          {r.due && <span className="hi-due">{r.due.slice(5)}</span>}
          <span className="hi-matter" title={r.matter}>
            {r.matter}
          </span>
          <span className="hi-text">{r.fresh && <span className="hi-new" role="img" aria-label="还没看过" />}{r.text}</span>
          {r.sub && <span className="hi-sub">{r.sub}</span>}
        </button>
        {r.register && <RegisterDeadline matterId={r.register.matter_id} dueKey={r.register.key} due={r.register.due} name={r.register.name} onSaid={onSaid} />}
        </div>
      ))}
      {fold && g.rows.length > SHOWN && (
        <button type="button" className="btn-link hi-more" aria-expanded={open} onClick={onToggle}>
          {open ? "收起" : `还有 ${g.rows.length - SHOWN} 条`}
        </button>
      )}
    </div>
  );
}
