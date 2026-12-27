/**
 * 算得出、还没登记的期限（V56 评审 P1-6）：哪天届满、还有几天、怎么来的；勾好一次登记，登记后按期限提醒。
 * 用在任务结论最前面与事项的“期限与分工”。没有就不显示。
 */
import { useCallback, useEffect, useState } from "react";
import { casework, type BoardView, type ProposedDeadline } from "../api-casework.ts";
import { dueWords } from "../lib/deadline-page.ts";
import { dismiss, dismissed } from "../lib/hint-dismiss.ts";
import { notifyDataChanged, onDataChanged } from "../lib/events.ts";
import { BusyLabel } from "./Loading.tsx";
import { EditDeadlineDate } from "./RegisterDeadline.tsx";

export function PendingDeadlines(p: { matterId: string; onSaved?: (b: BoardView, msg: string) => void }) {
  const [items, setItems] = useState<ProposedDeadline[]>([]);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  /** 对着原件改过的日期；editing = 正在改哪一项 */
  const [dates, setDates] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => {
    casework
      .proposedDeadlines(p.matterId)
      .then((r) => {
        setItems(r.items.filter((x) => !dismissed(x.key)));
        setDates({});
      })
      .catch(() => setItems([]));
  }, [p.matterId]);
  useEffect(load, [load]);
  useEffect(() => onDataChanged(load), [load]);
  const picked = items.filter((x) => !off.has(x.key));
  const save = async (): Promise<void> => {
    setBusy(true);
    setMsg(null);
    try {
      const b = await casework.acceptDeadlines(p.matterId, picked, dates);
      const text = `已登记 ${b.added} 项期限，到期前会提醒你。送达方式写的是“方式待补”，请对着送达回证补上。${b.double_entry}。`;
      setMsg({ ok: true, text });
      p.onSaved?.(b, text);
      notifyDataChanged();
    } catch (e) {
      setMsg({ ok: false, text: `没有登记：${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };
  if (items.length === 0) return msg && !p.onSaved ? <p className="muted" role="status">{msg.text}</p> : null;
  return (
    <section className="cw-sugg" aria-label="待登记的期限">
      <p><b>这 {items.length} 个期限还没登记</b>，日期请对着文书原件核一遍。</p>
      {items.map((x) => (
        <div key={x.key} className="cw-due-row">
          <label className="cw-check" title={[x.basis, ...x.notes].filter(Boolean).join("；")}>
            <input type="checkbox" checked={!off.has(x.key)} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(x.key); else n.add(x.key); return n; })} />
            <span>
              <b>{x.due}</b> {x.name}（{dueWords(x.due).text}）<span className="muted"> {x.from}</span>
            </span>
          </label>
          {editing === x.key ? (
            <EditDeadlineDate focus onWrong={setWrong} matterId={p.matterId} item={x} items={items} dates={dates} onError={(text) => setMsg({ ok: false, text })} onChange={(d, all) => { setMsg(null); setDates(d); setItems((cur) => cur.map((y) => all.find((z) => z.key === y.key) ?? y)); }} />
          ) : (
            <button type="button" className="btn-link" aria-label={`改${x.name}的日期`} onClick={() => setEditing(x.key)}>
              改日期
            </button>
          )}
        </div>
      ))}
      <p>
        <button type="button" className="btn-primary btn-sm" disabled={busy || picked.length === 0 || (wrong && !!editing)} onClick={() => void save()}>
          <BusyLabel busy={busy} busyText="正在登记…">登记这 {picked.length} 个期限</BusyLabel>
        </button>
        <button type="button" className="btn-link" onClick={() => { items.forEach((x) => dismiss(x.key)); setItems([]); }}>
          都不用
        </button>
      </p>
      {msg && !msg.ok && <p className="cw-due-red" role="alert">{msg.text}</p>}
    </section>
  );
}
