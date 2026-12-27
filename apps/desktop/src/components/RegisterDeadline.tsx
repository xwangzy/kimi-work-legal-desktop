/** 算得出、还没登记的期限：就地登记一项（V56）；日子不对的就地改收到日期，先看重算出来的是哪天。登记完说清写了什么、还要补什么。 */
import { useEffect, useRef, useState } from "react";
import { casework, type ProposedDeadline } from "../api-casework.ts";
import { dateWrong } from "../lib/date-input.ts";
import { dateField, dateOf, withDate } from "../lib/deadline-page.ts";
import { notifyDataChanged } from "../lib/events.ts";
import { DateField } from "./DateField.tsx";
import { BusyLabel } from "./Loading.tsx";

/** 改一项的收到日期（起算日、载明日期）：改完当场重算，onChange 给出改过的日期与重算后的整份清单。 */
export function EditDeadlineDate({ matterId, item, items = [], dates, onChange, onError, onWrong, focus = false }: { matterId: string; item: ProposedDeadline; items?: readonly ProposedDeadline[]; dates: Readonly<Record<string, string>>; onChange: (dates: Record<string, string>, items: ProposedDeadline[]) => void; onError: (text: string) => void; /** 框里的日期没写对：外面的“登记”先停用 */ onWrong?: (wrong: boolean) => void; focus?: boolean }) {
  const [text, setText] = useState(dateOf(item));
  useEffect(() => setText(dateOf(item)), [dateOf(item)]);
  const wrong = !text || dateWrong(text) !== "";
  useEffect(() => onWrong?.(wrong), [wrong]);
  const box = useRef<HTMLSpanElement>(null);
  // 点了“改日期”，光标就进日期框（V56 界面评审 N11）
  useEffect(() => void (focus && box.current?.querySelector("input")?.focus()), []);
  const set = (v: string): void => {
    setText(v);
    if (!v || dateWrong(v) || v === dateOf(item)) return;
    const next = withDate(dates, items, item, v);
    casework
      .proposedDeadlines(matterId, next)
      .then((r) => onChange(next, r.items))
      .catch((e) => onError((e as Error).message));
  };
  return (
    <span className="cw-date-edit" ref={box}>
      {dateField(item)}
      <DateField compact label={dateField(item)} value={text} onChange={set} />
    </span>
  );
}

export function RegisterDeadline({ matterId, dueKey, due, name, onSaid }: { matterId: string; dueKey: string; /** 这一行上显示的届满日 */ due?: string; name: string; onSaid: (text: string, ok: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ item: ProposedDeadline; dates: Record<string, string> } | null>(null);
  const [wrong, setWrong] = useState(false);
  const again = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (edit || !back.current) return;
    back.current = false;
    again.current?.focus();
  }, [edit]);
  const open = (): void =>
    void casework
      .proposedDeadlines(matterId)
      .then((r) => {
        const item = r.items.find((x) => x.key === dueKey);
        if (item) setEdit({ item, dates: {} });
        else onSaid("这一项已经登记过，或者已经不在待登记的清单里", false);
      })
      .catch((e) => onSaid((e as Error).message, false));
  const go = async (): Promise<void> => {
    setBusy(true);
    try {
      const b = await casework.acceptDeadlines(matterId, [edit?.item ?? { key: dueKey, ...(due ? { due } : {}) }], edit?.dates);
      onSaid(`已登记 ${b.added} 项期限，到期前会提醒你。送达方式请对着送达回证补上。`, true);
      setEdit(null);
      notifyDataChanged();
    } catch (e) {
      onSaid(`没有登记：${(e as Error).message}`, false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="cw-register">
      {edit ? (
        <>
          <EditDeadlineDate focus onWrong={setWrong} matterId={matterId} item={edit.item} dates={edit.dates} onError={(t) => onSaid(t, false)} onChange={(dates, items) => setEdit({ item: items.find((x) => x.key === dueKey) ?? edit.item, dates })} />
          {!wrong && <span className="muted" role="status">算出来是 {edit.item.due}</span>}
          <button type="button" className="btn-link" onClick={() => { back.current = true; setWrong(false); setEdit(null); }}>
            不改了
          </button>
        </>
      ) : (
        <button ref={again} type="button" className="btn-link" onClick={open}>
          改日期
        </button>
      )}
      <button type="button" className="btn-primary btn-sm" disabled={busy || wrong} aria-label={`登记${name}`} onClick={() => void go()}>
        <BusyLabel busy={busy} busyText="正在登记…">登记</BusyLabel>
      </button>
    </span>
  );
}
