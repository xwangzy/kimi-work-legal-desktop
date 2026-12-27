/** 核对一份材料里的引用（V56）：对方的诉状、合同也能核；先在本机比对，不发给 AI。 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../api.ts";
import type { ArtifactCitations } from "../lib/citation-review.ts";
import { CiteOverview } from "./CiteOverview.tsx";
import { Modal } from "./Modal.tsx";

export function MaterialCitations({ doc, matterId, onClose }: { matterId: string; doc: { document_version_id: string; filename: string }; onClose: () => void }): ReactNode {
  const [c, setC] = useState<ArtifactCitations | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    api.materialCitations(doc.document_version_id).then((r) => setC(r.citations), (e) => setErr((e as Error).message));
  }, [doc.document_version_id]);
  useEffect(load, [load]);
  return (
    <Modal title={`核对引用：${doc.filename}`} subtitle="先用本机法规库逐条比对法条是否存在、版本是否现行；库里没有的法条和案号，可以再去华宇元典核" onClose={onClose}>
      {err ? <div className="banner banner-red">{err}</div> : c ? <CiteOverview citations={c} lookup={{ matterId, onDone: load }} /> : <p className="muted">正在核对…</p>}
    </Modal>
  );
}
