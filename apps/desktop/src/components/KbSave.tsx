/**
 * 存进知识库（V57 D-742）：成果、材料、答复、法条各处都打开这一个对话框。先给律师删改，点保存才存；
 * AI 写的、没签发过的先标“待核对”。用事件打开，各页不用各放一份对话框。
 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { KernelError } from "../api.ts";
import { kbApi, type NoteSourceView, type SourceArg } from "../api-kb.ts";
import { sourceText } from "../lib/kb-page.ts";
import { EMPTY_FORM, formFields, KbForm, type FormValue } from "./KbForm.tsx";
import { ListSkeleton, LoadError } from "./Loading.tsx";
import { Modal } from "./Modal.tsx";
import { toast } from "../lib/toast.ts";

const OPEN = "kwl:kb-save";
/** 存过之后：知识条目页、事项概览跟着更新 */
export const KB_CHANGED = "kwl:kb";
export const kbChanged = (): void => void window.dispatchEvent(new Event(KB_CHANGED));
export interface SaveAsk {
  source: SourceArg;
  title?: string;
  body?: string;
}
export const saveToKb = (ask: SaveAsk): void => void window.dispatchEvent(new CustomEvent<SaveAsk>(OPEN, { detail: ask }));

export function KbSaveHost() {
  const [ask, setAsk] = useState<{ a: SaveAsk; n: number } | null>(null);
  useEffect(() => {
    const on = (e: Event): void => {
      setAsk((x) => ({ a: (e as CustomEvent<SaveAsk>).detail, n: (x?.n ?? 0) + 1 }));
    };
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  return ask && <SaveDialog key={ask.n} ask={ask.a} onClose={() => setAsk(null)} onSaved={(x) => { setAsk(null); kbChanged(); toast(`已存进知识库：${x.title}`, { label: "去看", run: () => nav(`/kb/${x.id}`) }); }} />;
}

/** 重名的直接给去处。 */
export function saveError(e: unknown, onOpen: (id: string) => void) {
  const d = e instanceof KernelError ? (e.detail as { reason?: string; note_id?: string } | undefined) : undefined;
  const id = d?.reason === "title_taken" ? d.note_id : undefined;
  return (
    <>
      {(e as Error).message}。{id && <button type="button" className="btn-link" onClick={() => onOpen(id)}>打开那一条</button>}
    </>
  );
}

function SaveDialog({ ask, onClose, onSaved }: { ask: SaveAsk; onClose: () => void; onSaved: (x: { id: string; title: string }) => void }) {
  const [v, setV] = useState<FormValue | null>(null);
  const [from, setFrom] = useState<NoteSourceView | null>(null);
  const [fail, setFail] = useState("");
  const [err, setErr] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const load = (): void => {
    setFail("");
    kbApi.draft(ask.source).then(
      (d) => {
        setFrom(d.from);
        setV({ ...EMPTY_FORM, title: ask.title ?? d.title, body: ask.body ?? d.body, basis: d.basis, kind: d.kind, status: d.status });
      },
      (e) => setFail((e as Error).message),
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);
  const save = (): void => {
    if (!v) return;
    setBusy(true);
    setErr(null);
    kbApi
      .save({ ...formFields(v), source: ask.source })
      .then((r) => onSaved({ id: r.note.id, title: r.note.title }))
      .catch((e) => {
        setBusy(false);
        setErr(saveError(e, (id) => { onClose(); nav(`/kb/${id}`); }));
      });
  };
  return (
    <Modal title="存进知识库" size="card" onClose={() => !busy && onClose()}>
      {fail ? (
        <LoadError what="要存的内容" message={fail} onRetry={load} />
      ) : !v ? (
        <ListSkeleton rows={4} label="正在取要存的内容" />
      ) : (
        <KbForm value={v} onChange={setV} from={from} busy={busy} err={err} onSave={save} onCancel={onClose}
          note={<>来自{from && sourceText(from)}。只留以后用得上的：做法、要点、依据。{v.status === "doubt" && (from?.kind === "answer" ? "这是 AI 写的，先标成待核对，核过再改。" : "这份还没签发，先标成待核对。")}</>} />
      )}
    </Modal>
  );
}
