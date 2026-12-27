/** 设一个定时任务，或改它的时间（V56）：选一件做过的任务当样子，写多久做一次、用哪些材料。 */
import { useState } from "react";
import { dateWrong, timeWrong } from "../lib/date-input.ts";
import { recurringApi, type Cadence, type RecurringItem } from "../api-recurring.ts";
import { CADENCES, WEEKDAYS } from "../lib/tasks-page.ts";
import { DateField, TimeField } from "./DateField.tsx";
import { BusyLabel } from "./Loading.tsx";
import { Modal } from "./Modal.tsx";
import { Select } from "./Select.tsx";

export interface RecurringSource {
  run_id: string;
  name: string;
  matter_title: string;
}

export function RecurringEditor({ sources, item, onClose, onSaved }: { sources: readonly RecurringSource[]; item?: RecurringItem; onClose: () => void; onSaved: (i: RecurringItem) => void }) {
  const [src, setSrc] = useState(sources[0]?.run_id ?? "");
  const [c, setC] = useState<Cadence>(item?.cadence ?? { kind: "weekly", time: "09:00", dow: 1 });
  const [materials, setMaterials] = useState<"current" | "same">(item?.materials ?? "current");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const kind = (k: Cadence["kind"]): void => setC({ kind: k, time: c.time, ...(k === "weekly" ? { dow: c.dow ?? 1 } : k === "monthly" ? { dom: c.dom ?? 1 } : k === "once" ? { date: c.date ?? "" } : {}) });
  const save = (): void => {
    setBusy(true);
    setErr("");
    const done = item ? recurringApi.update({ recurring_id: item.recurring_id, cadence: c, materials }) : recurringApi.create({ source_run_id: src, cadence: c, materials });
    done.then((r) => onSaved(r.item)).catch((e) => {
      setErr((e as Error).message);
      setBusy(false);
    });
  };
  const one = sources.find((s) => s.run_id === src);
  return (
    <Modal title={item ? "改时间" : "定时再做"} subtitle={item ? `${item.title}〈${item.matter_title}〉` : sources.length === 1 && one ? `${one.name}〈${one.matter_title}〉` : "到点照做过的一件任务再做一次"} onClose={onClose}>
      <div className="rc-form">
        {!item && sources.length > 1 && (
          <div className="field">
            <span>照哪件任务做</span>
            <Select aria-label="照哪件任务做" value={src} onChange={setSrc} options={sources.map((s) => ({ value: s.run_id, label: `${s.name}〈${s.matter_title}〉` }))} />
          </div>
        )}
        <div className="rc-when">
          <div className="field">
            <span>多久做一次</span>
            <Select aria-label="多久做一次" value={c.kind} onChange={(v) => kind(v as Cadence["kind"])} options={[...CADENCES]} />
          </div>
          {c.kind === "weekly" && (
            <div className="field">
              <span>星期几</span>
              <Select aria-label="星期几" value={String(c.dow ?? 1)} onChange={(v) => setC({ ...c, dow: Number(v) })} options={WEEKDAYS.map((label, i) => ({ value: String(i + 1), label }))} />
            </div>
          )}
          {c.kind === "monthly" && (
            <div className="field">
              <span>几号</span>
              <Select aria-label="几号" value={String(c.dom ?? 1)} onChange={(v) => setC({ ...c, dom: Number(v) })} options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} 日` }))} />
            </div>
          )}
          {c.kind === "once" && (
            <div className="field">
              <span>哪一天</span>
              <DateField label="哪一天" value={c.date ?? ""} onChange={(date) => setC({ ...c, date })} />
            </div>
          )}
          <label className="field">
            <span>几点（北京时间）</span>
            <TimeField label="几点（北京时间）" value={c.time} onChange={(time) => setC({ ...c, time })} />
          </label>
        </div>
        <div className="field">
          <span>用哪些材料</span>
          <Select aria-label="用哪些材料" value={materials} onChange={(v) => setMaterials(v as "current" | "same")} options={[{ value: "current", label: "到时事项里的材料（含后来新加的）" }, { value: "same", label: "只用那次的几份" }]} />
        </div>
        <p className="muted rc-tip">到点时这台电脑要开着并登录，错过两小时以上的不自动补做。要查外部数据库、要你确认的，仍会停下来等你。</p>
        {err && <p role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn-primary" disabled={busy || (!item && !src) || !c.time || !!timeWrong(c.time) || (c.kind === "once" && (!c.date || !!dateWrong(c.date)))} onClick={save}><BusyLabel busy={busy}>保存</BusyLabel></button>
        </div>
      </div>
    </Modal>
  );
}
