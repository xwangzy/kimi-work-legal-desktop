/**
 * 把两段原文连起来（V55 R-08，V56 实施）：左右各开一份材料，各选一段，说清是什么关系。之后的任务都会带上，不用再截图喂给助手。
 * 文字是本机解析出来的，不联网、不发给 AI。
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { casework, type LinkRel, type MatterRecordView } from "../api-casework.ts";
import { Modal } from "./Modal.tsx";
import { Select } from "./Select.tsx";
import { BusyLabel, WaitBlock } from "./Loading.tsx";

export const LINK_REL_TEXT: Readonly<Record<LinkRel, string>> = { changes: "改了", cites: "引用了", conflicts: "说法不一致", depends: "以它为前提", except: "是它的例外", supports: "能印证" };
type Doc = { document_version_id: string; filename: string };

function Side({ label, docs, doc, onDoc, quote, onQuote }: { label: string; docs: readonly Doc[]; doc: string; onDoc: (id: string) => void; quote: string; onQuote: (q: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setText(null);
    setErr("");
    api
      .materialText(doc)
      .then((r) => live && setText(r.paragraphs.filter((x) => x.trim()).join("\n")))
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [doc]);
  // 只认选在这一栏里的文字；点一下没拖选，就取整段
  const take = (): void => {
    const s = window.getSelection();
    if (!s || s.rangeCount === 0 || !body.current?.contains(s.anchorNode) || !body.current.contains(s.focusNode)) return;
    const t = s.toString().trim();
    if (t) return onQuote(t);
    const p = (s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement)?.closest("p")?.textContent?.trim();
    if (p) onQuote(p);
  };
  return (
    <section className="pl-side" aria-label={label}>
      <Select aria-label={`${label}：哪份材料`} value={doc} onChange={(v) => { onDoc(v); onQuote(""); }} options={docs.map((d) => ({ value: d.document_version_id, label: d.filename }))} />
      <div className="pl-text" ref={body} tabIndex={0} role="document" aria-label={`${label}的原文`} onMouseUp={take} onKeyUp={take}>
        {err ? <p className="lk-err" role="alert">{err}</p> : text === null ? <WaitBlock title="正在读取…" /> : text ? text.split("\n").map((t, i) => <p key={i} className={quote && (t.trim() === quote || (quote.length >= 6 && t.includes(quote))) ? "on" : undefined}>{t}</p>) : <p className="muted">这份材料没有可显示的文字。</p>}
      </div>
      <p className="pl-quote" aria-live="polite">{quote ? <q>{quote.length > 120 ? `${quote.slice(0, 120)}…` : quote}</q> : <span className="muted">点一段，或拖选几个字</span>}</p>
    </section>
  );
}

/** init：从事实、材料预览点进来时，左边先放好那一段（V56 P2-14：入口原来只在争点页最底） */
export function PassageLinker({ matterId, docs, init, onClose, onSaved }: { matterId: string; docs: readonly Doc[]; init?: { document_version_id: string; quote: string }; onClose: () => void; onSaved: (v: MatterRecordView) => void }) {
  const first = init && docs.some((d) => d.document_version_id === init.document_version_id) ? init.document_version_id : docs[0]!.document_version_id;
  const [a, setA] = useState(first);
  const [b, setB] = useState((docs.find((d) => d.document_version_id !== first) ?? docs[0]!).document_version_id);
  const [qa, setQa] = useState(init && first === init.document_version_id ? init.quote.trim() : "");
  const [qb, setQb] = useState("");
  const [rel, setRel] = useState<LinkRel | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (): Promise<void> => {
    setBusy(true);
    setErr("");
    try {
      onSaved(await casework.setLink(matterId, { rel: rel!, from: { document_version_id: a, quote: qa }, to: { document_version_id: b, quote: qb }, ...(note.trim() ? { note: note.trim() } : {}) }));
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  const need = !qa ? "左边还没选" : !qb ? "右边还没选" : !rel ? "选一种关系" : "";
  return (
    <Modal title="把两段原文连起来" subtitle="之后在这个事项里开始的任务都会带上" onClose={() => !busy && onClose()} wide>
      <div className="pl">
        <div className="pl-cols">
          <Side label="左边" docs={docs} doc={a} onDoc={setA} quote={qa} onQuote={setQa} />
          <Side label="右边" docs={docs} doc={b} onDoc={setB} quote={qb} onQuote={setQb} />
        </div>
        <div className="pl-rel" role="radiogroup" aria-label="左边这段和右边是什么关系">
          <span>左边</span>
          <span className="seg">
          {(Object.keys(LINK_REL_TEXT) as LinkRel[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={rel === k} className={`seg-btn${rel === k ? " on" : ""}`} onClick={() => setRel(k)}>{LINK_REL_TEXT[k]}</button>
          ))}
          </span>
          <span>右边</span>
        </div>
        <label className="field">
          <span>你的想法（可不写）</span>
          <input type="text" maxLength={300} value={note} placeholder="例如：补充协议把付款期改短了，逾期利息要按新日期起算" onChange={(e) => setNote(e.target.value)} />
        </label>
        {err && <p className="lk-err" role="alert">{err}</p>}
        <div className="modal-actions">
          {need && <span className="lk-hint">{need}</span>}
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="btn-primary" disabled={busy || !!need} aria-busy={busy} onClick={() => void save()}><BusyLabel busy={busy} busyText="正在保存…">保存</BusyLabel></button>
        </div>
      </div>
    </Modal>
  );
}
