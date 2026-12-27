/**
 * 事项资料里的阶段条与当事人信息（v9.4 第 20 批）。
 * - 阶段条：律师点选当前阶段（不由 AI 推断）；旁边是事件时点与地域——签发前按它们核对引用的适用版本与地方性规定（S-08）；
 * - 当事人信息：填一次，各份文书的首部自动带入。
 */
import { useState } from "react";
import { api, type Matter } from "../api.ts";
import { dismiss, dismissed } from "../lib/hint-dismiss.ts";
import { stanceLabel } from "../lib/labels.ts";
import { ALL_STAGES, eventDateProblem, STAGE_LABELS, stagesFor, type Stage } from "../lib/matter-stage.ts";
import { notifyDataChanged } from "../lib/events.ts";
import { STANCE_OPTIONS } from "./NewMatter.tsx";
import { Select } from "./Select.tsx";
import { agentLabelFor, agentsLine, partiesDigest } from "../lib/parties.ts";
import { PartiesDialog, usePartiesInfo, type PartiesDocRow } from "./PartiesInfo.tsx";

export function StageStrip({ matter, readOnly, onChanged }: { matter: Matter; readOnly: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [eventDate, setEventDate] = useState(matter.event_date ?? "");
  const [region, setRegion] = useState(matter.region ?? "");
  const [stance, setStance] = useState(matter.stance);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const stages = stagesFor(matter.stance, matter.stage);
  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await api.updateMatter(matter.matter_id, patch);
      notifyDataChanged();
      onChanged();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const problem = eventDateProblem(eventDate);
  return (
    <div className="stage-strip">
      {/* 第 73 批（11c T13）：只读时不摆可点的阶段条（伪操作），只写当前阶段 */}
      {readOnly ? (
        <div className="stage-ro">
          当前阶段 <b>{matter.stage && matter.stage in STAGE_LABELS ? STAGE_LABELS[matter.stage as Stage] : "未填"}</b>
        </div>
      ) : (
      <div className="stage-line" role="radiogroup" aria-label="当前阶段">
        {stages.map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={matter.stage === s}
            className={`stage-step${matter.stage === s ? " on" : ""}`}
            disabled={readOnly || busy}
            onClick={() => void save({ stage: matter.stage === s ? null : s })}
            title={matter.stage === s ? "再点一次取消" : `当前阶段改为${STAGE_LABELS[s]}`}
          >
            {STAGE_LABELS[s]}
          </button>
        ))}
        {!readOnly && (
          <Select
            aria-label="其他阶段"
            value=""
            placeholder="其他阶段"
            onChange={(v) => v && void save({ stage: v })}
            options={ALL_STAGES.filter((s) => !stages.includes(s)).map((s: Stage) => ({ value: s, label: STAGE_LABELS[s] }))}
          />
        )}
      </div>
      )}
      {!editing ? (
        <div className="stage-facts">
          <span>
            我方地位 <b>{stanceLabel(matter.stance)}</b>
          </span>
          <span>
            事件时点 <b>{matter.event_date || "未填"}</b>
          </span>
          <span>
            地域 <b>{matter.region || "未填"}</b>
          </span>
          {!readOnly && (
            <button className="btn-link" onClick={() => setEditing(true)}>
              修改
            </button>
          )}
          {!matter.event_date && !readOnly && <span className="muted">填了以后，签发前按事件发生时的版本核对引用</span>}
        </div>
      ) : (
        <div className="stage-facts stage-edit">
          <label>
            我方地位
            <Select aria-label="我方地位" value={stance} placeholder="选择我方地位" onChange={setStance} options={STANCE_OPTIONS} />
          </label>
          <label>
            事件时点
            <input value={eventDate} onChange={(e) => setEventDate(e.target.value)} placeholder="2023-05 或 2023-05-06" aria-label="事件时点" size={14} />
          </label>
          <label>
            地域
            <input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="如 上海市" aria-label="地域" size={10} maxLength={20} />
          </label>
          <button className="btn-ghost btn-sm" disabled={busy || !!problem} onClick={() => void save({ event_date: eventDate.trim() || null, region: region.trim() || null, ...(stance !== matter.stance ? { stance } : {}) }).then((ok) => ok && setEditing(false))}>
            保存
          </button>
          <button className="btn-link" onClick={() => { setEditing(false); setStance(matter.stance); setEventDate(matter.event_date ?? ""); setRegion(matter.region ?? ""); setErr(""); }}>
            取消
          </button>
          {problem && <span className="muted">{problem}</span>}
          {!problem && stance !== matter.stance && <span className="muted">以后起草、期限推算和导出前的核对都按新的地位来；已经写好的稿子不会跟着改</span>}
        </div>
      )}
      {err && <div className="banner banner-red">{err}</div>}
    </div>
  );
}

/**
 * 当事人信息（D-224）：事项里存一次、各文书首部自动带入。没填时一行安静的提示；填了每方一行（称谓 名称 · 已填几项），
 * 有委托诉讼代理人的下面再一行（第 64 批）。点开是 PartiesDialog，保存成本事项的一份材料（新版本替换旧版本）。
 */
export function PartiesInfoRow({ matter, docs, readOnly, onChanged }: { matter: Matter; docs: PartiesDocRow[]; readOnly: boolean; onChanged: () => void }) {
  const info = usePartiesInfo(docs);
  const [open, setOpen] = useState(false);
  const rows = info.parties ? partiesDigest(info.parties) : [];
  const label = agentLabelFor(null, info.text);
  return (
    <div className="pi-row">
      <span className="pi-k">当事人信息</span>
      {!info.doc ? (
        <span className="pi-v muted">{readOnly ? "还没有填当事人信息" : "还没有填当事人信息——起诉状、律师函等文书的首部会留【待填】"}</span>
      ) : info.loading ? (
        <span className="pi-v muted">载入中…</span>
      ) : rows.length > 0 ? (
        <span className="pi-v pi-list">
          {rows.map((r, i) => (
            <span key={i} className="pi-item">
              <span className="pi-item-main">
                <span className="pi-side">{r.role}</span>
                <span className="pi-name">{r.name}</span>
                <span className={`pi-state${r.missing.length > 0 ? " pi-state-due" : ""}`} title={r.missing.length > 0 ? `待补：${r.missing.join("、")}` : undefined}>
                  · 已填 {r.filled}/{r.expected}
                </span>
              </span>
              {r.agents.length > 0 && <span className="pi-agentline">{agentsLine(r.agents, label)}</span>}
            </span>
          ))}
        </span>
      ) : (
        <span className="pi-v muted">{info.parties ? "已建，还没有写内容" : "已填（格式改过，打开看原文）"}</span>
      )}
      {!readOnly && (
        <button className="btn-link pi-edit" onClick={() => setOpen(true)} disabled={info.loading}>
          {info.doc ? "修改" : "现在填"}
        </button>
      )}
      {open && (
        <PartiesDialog
          matter={matter}
          info={info}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** 还没填当事人信息：在材料页顶上提醒一句（原来只有翻到“看板”才看得到）。点过“不用”的不再提。 */
export function PartiesMissing({ matter, docs, onChanged }: { matter: Matter; docs: PartiesDocRow[]; onChanged: () => void }) {
  const info = usePartiesInfo(docs);
  const key = `parties|${matter.matter_id}`;
  const [off, setOff] = useState(() => dismissed(key));
  const [open, setOpen] = useState(false);
  if (off || info.loading || (info.doc && !open)) return null;
  return (
    <span className="mat-hint" title="起诉状、答辩状、律师函的首部要用；没填的地方会留【待填】">
      当事人的住所、证件号还没填
      <button type="button" className="btn-link" onClick={() => setOpen(true)}>现在填</button>
      <button type="button" className="btn-link" onClick={() => { dismiss(key); setOff(true); }}>不用</button>
      {open && (
        <PartiesDialog
          matter={matter}
          info={info}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onChanged();
          }}
        />
      )}
    </span>
  );
}
