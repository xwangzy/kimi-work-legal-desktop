/** 写一条知识（V57 D-742）：页面里编辑和“存进知识库”对话框共用。显式保存，不自动存。 */
import { useState, type ReactNode } from "react";
import type { NoteFields, NoteKind, NoteSourceView, Reach } from "../api-kb.ts";
import { KIND_OPTIONS, reachOptions, splitNames } from "../lib/kb-page.ts";
import { KbEditor } from "./KbEditor.tsx";
import { BusyLabel } from "./Loading.tsx";
import { Select } from "./Select.tsx";

export interface FormValue extends Omit<NoteFields, "aliases" | "reach"> {
  aliases: string;
  /** 没选过的由内核定：从案件来的只给同一客户用 */
  reach?: Reach;
}
export const EMPTY_FORM: FormValue = { title: "", aliases: "", kind: "practice", area: "", body: "", basis: "", status: "active" };
export const formFields = (v: FormValue): Omit<NoteFields, "reach"> & { reach?: Reach } => ({ ...v, aliases: splitNames(v.aliases) });

export function KbForm({ value, onChange, from, noteId, busy, err, note, onSave, onCancel, saveText = "保存", renames }: {
  value: FormValue;
  onChange: (v: FormValue) => void;
  from?: NoteSourceView | null;
  noteId?: string;
  busy: boolean;
  err: ReactNode;
  /** 表单上方的一句说明 */
  note?: ReactNode;
  onSave: () => void;
  onCancel: () => void;
  saveText?: string;
  /** 改标题会跟着改几处链接 */
  renames?: number;
}) {
  const [more, setMore] = useState(!!(value.area || value.aliases));
  const set = <K extends keyof FormValue>(k: K, x: FormValue[K]): void => onChange({ ...value, [k]: x });
  const inMatter = !!from && (from.matter_id !== null || from.gone);
  const reach = value.reach ?? (inMatter ? (from?.client ? "client" : "matter") : "any");
  const options = reachOptions(from?.client ?? null, inMatter);
  return (
    <div className="kb-form" onKeyDown={(e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!busy) onSave();
      }
    }}>
      {note && <p className="lk-hint">{note}</p>}
      <input type="text" className="kb-title-in" aria-label="标题" placeholder="标题：以后按它找、按它链接" maxLength={80} autoFocus={!value.title} value={value.title} onChange={(e) => set("title", e.target.value)} />
      {!!renames && <p className="lk-hint">改标题后，{renames} 处写着旧标题的链接一起改，旧标题留作别名。</p>}
      <KbEditor value={value.body} onChange={(b) => set("body", b)} {...(noteId ? { noteId } : {})} autoFocus={!!value.title} />
      <div className="kb-form-row">
        <div className="field">
          <span>类别</span>
          <Select aria-label="类别" value={value.kind} options={KIND_OPTIONS} onChange={(k) => set("kind", k as NoteKind)} />
        </div>
        <label className="field kb-grow">
          <span>依据</span>
          <input type="text" maxLength={1000} placeholder="法条、案号或出处；没有就空着" value={value.basis} onChange={(e) => set("basis", e.target.value)} />
        </label>
      </div>
      <div className="kb-form-row">
        <div className="field">
          <span>能带进哪些任务</span>
          <Select aria-label="能带进哪些任务" value={options.some((o) => o.value === reach) ? reach : "matter"} options={options.map((o) => ({ value: o.value, label: o.label }))} onChange={(r) => set("reach", r as Reach)} />
        </div>
        {(() => ((h) => h && <p className="lk-hint kb-grow kb-reach-hint">{h}</p>)(options.find((o) => o.value === reach)?.hint))()}
      </div>
      {more ? (
        <div className="kb-form-row">
          <label className="field">
            <span>领域</span>
            <input type="text" maxLength={40} placeholder="例如：买卖合同" value={value.area} onChange={(e) => set("area", e.target.value)} />
          </label>
          <label className="field kb-grow">
            <span>别名</span>
            <input type="text" maxLength={300} placeholder="别的叫法，用顿号隔开；搜到、链接到都算" value={value.aliases} onChange={(e) => set("aliases", e.target.value)} />
          </label>
        </div>
      ) : (
        <button type="button" className="btn-link kb-more" onClick={() => setMore(true)}>写上领域、别名</button>
      )}
      {err && <p className="lk-err" role="alert">{err}</p>}
      <div className="modal-actions">
        <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>取消</button>
        <button type="button" className="btn-primary" disabled={busy || !value.title.trim()} aria-busy={busy} onClick={onSave}><BusyLabel busy={busy} busyText="正在保存…">{saveText}</BusyLabel></button>
      </div>
    </div>
  );
}
