/**
 * 表格、演示稿直接改（V57）：成果详情页里点“编辑”，整块换成编辑器；停笔几秒自动存在这台电脑上，点“保存为新版本”才出下一版。
 * 没有逐处的修订可接受或拒绝（那是 Word 文书的事），改了什么看版本。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { docApi } from "../api-doc.ts";
import type { EditorRoom } from "../api-editor.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { BusyLabel } from "./Loading.tsx";
import { OfficeEditor, type EditorHandle } from "./OfficeEditor.tsx";

export interface SheetEditing {
  /** 能不能改（最新一版、本人可写、是表格或演示稿） */
  can: boolean;
  on: boolean;
  signed: boolean;
  start: () => void;
  /** 页头的动作与存盘状态 */
  bar: ReactNode;
  body: ReactNode;
}

export function useSheetEditing(p: {
  artifactId: string;
  title: string;
  can: boolean;
  /** 点“打开修改”进来的：能改就直接进编辑 */
  open: boolean;
  /** 已签发：改了就是新的一版，要重新签发 */
  signed: boolean;
  /** 存好了，去看这一版 */
  onSaved: (artifactVersionId: string) => void;
}): SheetEditing {
  const ed = useRef<EditorHandle>(null);
  const [on, setOn] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [room, setRoom] = useState<EditorRoom | null>(null);
  /** 编辑途中这份稿子可能已换到新的一版上（空闲自动合成、同事存过） */
  const at = useRef(p.artifactId);

  // 上次改过还没存成新版本的：回到这一页接着改，不让它和签发检查看的那一版混在一起
  useEffect(() => {
    at.current = p.artifactId;
    setOn(false);
    setDirty(false);
    setTouched(false);
    setMsg("");
    if (!p.can) return;
    if (p.open) setOn(true);
    let live = true;
    docApi
      .status(p.artifactId)
      .then((s) => {
        if (!live || !s.can_write || s.rev === 0) return;
        setTouched(true);
        setOn(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [p.artifactId, p.can, p.open]);

  const save = useCallback(async () => {
    setBusy(true);
    setMsg("");
    try {
      const s = await ed.current?.flush();
      if (s) at.current = s.artifact_version_id;
      const r = await docApi.commit(at.current);
      if (r.saved || r.artifact_version_id !== p.artifactId) return p.onSaved(r.artifact_version_id);
      setOn(false);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [p]);
  const discard = async (): Promise<void> => {
    setBusy(true);
    setMsg("");
    try {
      await ed.current?.flush();
      await docApi.discard(at.current);
      setOn(false);
      setTouched(false);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const others = (room?.people ?? []).filter((x) => !x.me).map((x) => x.name);

  return {
    can: p.can,
    on,
    signed: p.signed,
    start: () => setOn(true),
    bar: (
      <>
        <span className="rv-hint" role="status">
          {msg || (others.length > 0 ? `和${others.join("、")}一起编辑` : dirty ? "正在保存…" : touched ? "已自动保存，还没有存成新版本" : p.signed ? "已签发的那一版不动，改完是新的一版" : "改动会自动保存")}
        </span>
        {touched && others.length === 0 ? (
          <ConfirmButton label="放弃改动" className="btn-ghost" question="这次改的内容都不要了，回到打开时的样子。" confirmLabel="放弃" onConfirm={discard} disabled={busy} />
        ) : (
          <button className="btn-ghost" disabled={busy} onClick={() => setOn(false)}>
            不改了
          </button>
        )}
        <button className="btn-primary" disabled={busy || (!touched && !dirty)} aria-busy={busy} onClick={() => void save()}>
          <BusyLabel busy={busy} busyText="正在保存…">保存为新版本</BusyLabel>
        </button>
      </>
    ),
    body: on ? (
      <div className="sheet-edit">
        <OfficeEditor
          ref={ed}
          source={{ artifact_version_id: p.artifactId }}
          title={p.title}
          reopen={p.signed}
          onReady={(o) => {
            if (o.artifact_version_id) at.current = o.artifact_version_id;
            if (o.rev > 0) setTouched(true);
          }}
          onRoom={setRoom}
          onDirty={(d) => {
            setDirty(d);
            if (d) setTouched(true);
          }}
          onSaved={(s) => {
            at.current = s.artifact_version_id;
            setTouched(s.rev > 0);
          }}
          onNotice={setMsg}
        />
      </div>
    ) : null,
  };
}
