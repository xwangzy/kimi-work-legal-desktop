/**
 * 在 PDF 材料上批注（V57 D-1041）：划线、写批注都落在另存的批注稿里，原件不动。停笔几秒自动存在这台电脑上，
 * 一起办案的人看到的是同一份。下载的批注稿在别的 PDF 阅读器里也看得到批注。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type NotesBranch } from "../api.ts";
import { docApi } from "../api-doc.ts";
import type { EditorRoom } from "../api-editor.ts";
import { branchName, notesLine, notesName } from "../lib/pdf-notes.ts";
import { BusyLabel, KimiPulse } from "./Loading.tsx";
import { OfficeEditor, type EditorHandle } from "./OfficeEditor.tsx";

export function MaterialNotes({ doc }: { doc: { document_version_id: string; filename: string } }) {
  const [id, setId] = useState<string | null>(null);
  const [view, setView] = useState(false);
  const [err, setErr] = useState("");
  const [dirty, setDirty] = useState(false);
  const [touched, setTouched] = useState(false);
  const [room, setRoom] = useState<EditorRoom | null>(null);
  const [busy, setBusy] = useState(false);
  /** 没有合进最新一份的另外几版；正在看其中哪一版（空：看的是最新一份） */
  const [others, setOthers] = useState<NotesBranch[]>([]);
  const [branch, setBranch] = useState<NotesBranch | null>(null);
  const ed = useRef<EditorHandle>(null);
  /** 写着的时候可能已换到新的一版上（空闲自动合成、同事存过） */
  const at = useRef("");
  /** 换着看哪一版：编辑器收起时会把没存的先存上。 */
  const show = useCallback((to: string, b: NotesBranch | null): void => {
    at.current = to;
    setErr("");
    setDirty(false);
    setTouched(false);
    setRoom(null);
    setBranch(b);
    setId(to);
  }, []);
  const latest = useCallback(
    () =>
      api.annotateMaterial(doc.document_version_id).then((r) => {
        setOthers(r.others);
        return r.artifact_version_id;
      }),
    [doc.document_version_id],
  );
  useEffect(() => {
    let live = true;
    latest()
      .then((to) => live && show(to, null))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [latest, show]);
  const download = async (): Promise<void> => {
    setBusy(true);
    setErr("");
    try {
      if (!view) {
        const s = await ed.current?.flush();
        if (s) at.current = s.artifact_version_id;
        at.current = (await docApi.commit(at.current)).artifact_version_id;
      }
      await api.downloadArtifact(at.current, notesName(doc.filename));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!id) return err ? <p className="banner banner-red" role="alert">{err}</p> : <KimiPulse label="正在打开批注稿" />;
  const people = (room?.people ?? []).filter((x) => !x.me).map((x) => x.name);
  return (
    <div className="mat-notes">
      <div className="mat-notes-bar">
        <span className="muted" role="status">{err || (branch ? "" : notesLine({ view, dirty, touched, others: people }))}</span>
        <button type="button" className="btn-ghost btn-sm" disabled={busy} aria-busy={busy} onClick={() => void download()}>
          <BusyLabel busy={busy} busyText="正在存…">下载批注稿</BusyLabel>
        </button>
      </div>
      {(branch || others.length > 0) && (
        <p className="mat-notes-other" role="note">
          {branch ? (
            <>
              正在看{branchName(branch)}，它没有合进最新的一份。
              <button type="button" className="btn-link" onClick={() => void latest().then((to) => show(to, null), (e: Error) => setErr(e.message))}>
                回到最新的一份
              </button>
            </>
          ) : (
            <>
              各自写的时候没有连上，另有 {others.length} 版批注没有合进这一份：
              {others.map((x) => (
                <button key={x.artifact_version_id} type="button" className="btn-link" onClick={() => show(x.artifact_version_id, x)}>
                  看{branchName(x)}
                </button>
              ))}
            </>
          )}
        </p>
      )}
      <OfficeEditor
        key={id}
        view={!!branch}
        ref={ed}
        source={{ artifact_version_id: id }}
        title={notesName(doc.filename)}
        onReady={(o) => {
          if (o.artifact_version_id) at.current = o.artifact_version_id;
          setView(o.view);
          if (o.rev > 0) setTouched(true);
        }}
        onRoom={setRoom}
        onDirty={(d) => {
          setDirty(d);
          if (d) setTouched(true);
        }}
        onSaved={(s) => {
          at.current = s.artifact_version_id;
        }}
        onNotice={setErr}
        onAside={() => {
          setBranch(null);
          void latest().catch(() => undefined);
          setErr("别处也批注过这一份，你在这里写的另存成了一版，两版都在。");
        }}
      />
    </div>
  );
}
