/**
 * 看一份材料（V57）：原件按真实版面看（Word、Excel、PPT、PDF、扫描件、图片），旁边可以对着看本机识别出的文字。
 * 原件只读、只在这台电脑上打开，不发给 AI。没留原件的（只登记了位置）只给文字。PDF 可以批注：写在另存的批注稿里。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type OcrUnclear } from "../api.ts";
import { unclearLine } from "../lib/labels.ts";
import { unclearCites } from "../lib/marks.ts";
import { isPdf } from "../lib/pdf-notes.ts";
import { KimiPulse } from "./Loading.tsx";
import { MaterialNotes } from "./MaterialNotes.tsx";
import { Modal } from "./Modal.tsx";
import { OfficeView } from "./OfficeView.tsx";
import { isOfficeFile } from "../lib/office-view.ts";
import { TextPreview } from "./TextPreview.tsx";
import { saveToKb } from "./KbSave.tsx";

type Side = "origin" | "notes" | "text" | "both";
const isImage = (filename: string): boolean => /\.(png|jpe?g)$/i.test(filename);

/** notes：能不能批注（本人能写，或已经有批注可看）；start：一打开就看哪一面 */
export function MaterialViewer({ doc, onClose, foot, notes = false, start }: { doc: { document_version_id: string; filename: string }; onClose: () => void; foot?: ReactNode; notes?: boolean; start?: "notes" }) {
  const viewable = isOfficeFile(doc.filename) || isImage(doc.filename);
  const [side, setSide] = useState<Side>(start ?? (viewable ? "origin" : "text"));
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [unclear, setUnclear] = useState<OcrUnclear[]>([]);
  // 在识别出的文字里选中一段：可以存进知识库（V57）。原件里的字选不到，切到“对照”或“识别出的文字”
  const wordsRef = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState("");
  useEffect(() => {
    const on = (): void => {
      const s = window.getSelection();
      setPicked(s && !s.isCollapsed && wordsRef.current?.contains(s.anchorNode) && wordsRef.current.contains(s.focusNode) ? s.toString().trim() : "");
    };
    document.addEventListener("selectionchange", on);
    return () => document.removeEventListener("selectionchange", on);
  }, []);
  useEffect(() => {
    let live = true;
    api
      .materialText(doc.document_version_id)
      .then((r) => {
        if (!live) return;
        setText(r.paragraphs.join("\n"));
        setUnclear(r.unclear ?? []);
      })
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [doc.document_version_id]);
  const origin = isImage(doc.filename) ? <OriginImage doc={doc} /> : <OfficeView source={{ document_version_id: doc.document_version_id }} title={doc.filename} />;
  const cites = useMemo(() => unclearCites(text ?? "", unclear), [text, unclear]);
  const words = err ? (
    <p className="banner banner-red" role="alert">{err}</p>
  ) : text === null ? (
    <KimiPulse label="正在读取文字" />
  ) : text.trim() ? (
    <>
      {unclear.length > 0 && (
        <div className="mat-unclear">
          <p>这 {unclear.length} 处请对照原件。其余的字没有查出问题，日期、金额和号码用到时也请对一眼原件：</p>
          <ul>{unclear.slice(0, 12).map((u, i) => <li key={i}>{unclearLine(u)}</li>)}</ul>
          {unclear.length > 12 && <p className="muted">另有 {unclear.length - 12} 处，在下面的文字里标了“？”。</p>}
        </div>
      )}
      <TextPreview filename="文字.txt" text={text} cites={cites} />
    </>
  ) : (
    <p className="muted">这份材料没有可显示的文字，可能还没识别完。</p>
  );
  return (
    <Modal
      title={doc.filename}
      size="xl"
      onClose={onClose}
      headExtra={
        viewable && (
          <div className="seg" role="radiogroup" aria-label="看原件还是文字">
            {([["origin", "原件"], ...(notes && isPdf(doc.filename) ? [["notes", "批注"] as const] : []), ["both", "对照"], ["text", "识别出的文字"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={side === k} className={`seg-btn${side === k ? " on" : ""}`} onClick={() => setSide(k)}>
                {label}
              </button>
            ))}
          </div>
        )
      }
    >
      <div className={`mat-sides${side === "both" ? " mat-both" : ""}`}>
        {viewable && side !== "notes" && <div className="mat-origin" hidden={side === "text"}>{origin}</div>}
        {side === "notes" && <MaterialNotes doc={doc} />}
        {(side === "text" || side === "both") && <div ref={wordsRef} className="mat-words">{words}</div>}
      </div>
      {(foot || picked) && (
        <div className="modal-actions">
          {picked && <button type="button" className="btn-ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => { saveToKb({ source: { document_version_id: doc.document_version_id }, body: picked }); onClose(); }}>把选中的字存进知识库</button>}
          {foot}
        </div>
      )}
    </Modal>
  );
}

function OriginImage({ doc }: { doc: { document_version_id: string; filename: string } }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .materialImage(doc.document_version_id)
      .then((r) => live && setSrc(`data:${r.mime};base64,${r.data_base64}`))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [doc.document_version_id]);
  if (err) return <p className="banner banner-red" role="alert">{err}</p>;
  if (!src) return <KimiPulse label="正在打开图片" />;
  return (
    <button type="button" className={`mat-image${full ? " full" : ""}`} title={full ? "缩到窗口大小" : "看原始大小"} onClick={() => setFull((f) => !f)}>
      <img src={src} alt={doc.filename} draggable={false} />
    </button>
  );
}
