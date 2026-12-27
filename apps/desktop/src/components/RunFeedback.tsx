/**
 * 任务页的一行（V57 D-723）：这次看出哪几类问题。没打开反馈也看得到，只留在这台电脑上；打开了可以补一句话。
 * 补的话先换掉名字、扫一遍，把将要发出的每个字给律师看，他点“发送”才发。
 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { improveApi, type ImproveDict, type ImproveWire, type NoteCheck } from "../api-improve.ts";
import { hitText, issueTexts, keyOf } from "../lib/improve.ts";
import { Modal } from "./Modal.tsx";
import { Select } from "./Select.tsx";

export function RunFeedback({ runId }: { runId: string }) {
  const [at, setAt] = useState<{ active: boolean; tasks: ImproveWire[]; dict: ImproveDict } | null>(null);
  const [write, setWrite] = useState(false);
  const [sent, setSent] = useState("");
  useEffect(() => {
    let live = true;
    // 可有可无的一行：读不出来就不出现
    void Promise.all([improveApi.state(), improveApi.ofRun(runId)]).then(([s, r]) => live && s.available && setAt({ ...r, dict: s.dict }), () => {});
    return () => {
      live = false;
    };
  }, [runId]);
  const issues = at?.tasks.flatMap((w) => w.hits.map((h) => ({ key: keyOf(w, h), text: hitText(at.dict, h) }))) ?? [];
  if (!at || issues.length === 0) return null;
  const kinds = at.tasks.flatMap((w) => issueTexts(at.dict, w.hits));
  return (
    <div className="lk-keep">
      <span className="muted">这次看出 {kinds.length} 类问题：{kinds.slice(0, 3).join("、")}{kinds.length > 3 ? "等" : ""}。</span>
      {at.active ? (
        <button type="button" className="btn-link" onClick={() => (setSent(""), setWrite(true))}>补一句给平台</button>
      ) : (
        <button type="button" className="btn-link" onClick={() => nav("/learned/feedback")}>要不要告诉平台去改</button>
      )}
      {sent && <span role="status" className="lk-hint">{sent}<button type="button" className="btn-link" onClick={() => nav("/learned/feedback")}>去看</button></span>}
      {write && <NoteDialog runId={runId} issues={issues} onClose={() => setWrite(false)} onSent={() => (setWrite(false), setSent("发出去了。"))} />}
    </div>
  );
}

function NoteDialog({ runId, issues, onClose, onSent }: { runId: string; issues: { key: string; text: string }[]; onClose: () => void; onSent: () => void }) {
  const [issue, setIssue] = useState(issues[0]!.key);
  const [text, setText] = useState("");
  const [check, setCheck] = useState<NoteCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = (fn: () => Promise<void>): void => {
    setBusy(true);
    setErr("");
    fn().catch((e) => setErr((e as Error).message)).finally(() => setBusy(false));
  };
  return (
    <Modal title="补一句给平台" onClose={() => !busy && onClose()}>
      <div className="lk-form">
        <label className="field">
          <span>说的是哪一类</span>
          <Select aria-label="说的是哪一类" value={issue} options={issues.map((i) => ({ value: i.key, label: i.text }))} onChange={setIssue} />
        </label>
        <label className="field">
          <span>一句话说清哪里不对，不写案情</span>
          <textarea rows={3} autoFocus maxLength={200} placeholder="例如：几笔款项加起来，合计总是不复算" value={text} onChange={(e) => (setText(e.target.value), setCheck(null))} />
        </label>
        {check && (
          <div>
            <p className="lk-hint">{check.problem ? "这样还不能发" : `将要发出的就是下面这几个字${check.replaced > 0 ? `，换掉了 ${check.replaced} 处名字` : ""}：`}</p>
            {check.problem ? <p className="lk-err" role="alert">{check.problem}，请改掉再看一遍。</p> : <p className="lk-quote">{check.text}</p>}
          </div>
        )}
        {err && <p className="lk-err" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          {check && !check.problem ? (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => run(async () => (await improveApi.sendNote(runId, issue, text, check.sha), onSent()))}>发送</button>
          ) : (
            <button type="button" className="btn-primary" disabled={busy || !text.trim()} onClick={() => run(async () => setCheck(await improveApi.checkNote(runId, text)))}>看看会发出什么</button>
          )}
        </div>
      </div>
    </Modal>
  );
}
