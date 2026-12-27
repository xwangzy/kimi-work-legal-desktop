/**
 * PDF 材料的批注稿（V57 D-1041）。
 *
 * 律师在对方的合同、判决、扫描的证据上划线、写批注：原件一个字节不动，另存一份“〈原名〉（批注稿）.pdf”。编辑器把批注追加在原件后面，
 * 是标准的 PDF 批注，别的阅读器也看得到。自动保存、版本、几个人同时批注，走和表格同一套（editor-api、doc-page）。
 *
 * 批注稿跟着材料走，不算成果：不进成果列表与搜索，不送签发；材料移除或隔离时，里面带着材料全文的批注稿一并清掉。
 */
import { DomainError, newId } from "@zr-legal/domain";
import type { KernelDb } from "../db.ts";
import type { BlobStore } from "../blobs.ts";

export const PDF_NOTES_KIND = "pdf_notes";
/** 成果列表、搜索、时间线里不列批注稿 */
export const NOT_PDF_NOTES = `kind <> '${PDF_NOTES_KIND}'`;

/** 随材料移除一并收掉的批注稿 */
export const GONE_NOTES = `(kind = '${PDF_NOTES_KIND}' AND status = 'withdrawn')`;

const lineOf = (documentVersionId: string): string => `notes:${documentVersionId}`;
/** 同步来的一行是不是某份材料的批注稿；是则返回材料编号。 */
export function notedDocument(row: { kind?: unknown; lineage?: unknown }): string | null {
  return row.kind === PDF_NOTES_KIND && typeof row.lineage === "string" && row.lineage.startsWith("notes:") ? row.lineage.slice(6) : null;
}

type NotesRow = { artifact_version_id: string; storage_uri: string };

/** 写过东西的（存过下一版，或这台电脑上还有没合成版本的）；第一版只是原件本身。 */
const WRITTEN = `(a.baseline_id IS NOT NULL OR EXISTS (SELECT 1 FROM doc_drafts d WHERE d.base_version_id = a.artifact_version_id))`;

type NotesVersion = NotesRow & { baseline_id: string | null; created_by: string; created_at: string; written: number };
/** 一份材料的各版批注，写过东西的在前、再按版本从新到旧。 */
function notesOf(db: KernelDb, documentVersionId: string): NotesVersion[] {
  return db.all<NotesVersion>(
    `SELECT a.artifact_version_id, a.storage_uri, a.baseline_id, a.created_by, a.created_at, ${WRITTEN} AS written FROM artifact_versions a
      WHERE a.kind = ? AND a.lineage = ? AND a.status <> 'withdrawn' ORDER BY written DESC, a.version DESC`,
    [PDF_NOTES_KIND, lineOf(documentVersionId)],
  );
}

export function latestNotes(db: KernelDb, documentVersionId: string): NotesRow | null {
  return notesOf(db, documentVersionId)[0] ?? null;
}

/**
 * 没有合进最新一份的批注（架构第十六轮 L1）：两个人断着网、或还没同步时各写各的，同步以后两版都在，
 * 只打开版本号大的一版，另一个人写的就谁也看不到。每条岔开的线取最后一版；最新一份的各个旧版不算。
 */
export function otherNotes(db: KernelDb, documentVersionId: string): NotesVersion[] {
  const all = notesOf(db, documentVersionId);
  const byId = new Map(all.map((x) => [x.artifact_version_id, x]));
  const line = new Set<string>();
  for (let x = all[0]; x && !line.has(x.artifact_version_id); x = byId.get(x.baseline_id ?? "")) line.add(x.artifact_version_id);
  const followed = new Set(all.map((x) => x.baseline_id));
  return all.filter((x) => x.written && !line.has(x.artifact_version_id) && !followed.has(x.artifact_version_id));
}

/** 这件事项里哪些材料已经写过批注（只点开、什么都没写的不算）。 */
export function notedDocuments(db: KernelDb, matterId: string): Set<string> {
  const rows = db.all<{ l: string }>(
    `SELECT DISTINCT a.lineage AS l FROM artifact_versions a
      WHERE a.matter_id = ? AND a.kind = ? AND a.status <> 'withdrawn' AND ${WRITTEN}`,
    [matterId, PDF_NOTES_KIND],
  );
  return new Set(rows.map((r) => r.l.slice(6)));
}

/** 开一份批注稿：第一版就是原件本身。调用方已核对能不能看、能不能写。 */
export function startNotes(d: { db: KernelDb; blobs: BlobStore }, doc: { document_version_id: string; matter_id: string; tenant_id: string; filename: string }, bytes: Buffer, userId: string): string {
  if (!/\.pdf$/i.test(doc.filename) || bytes.subarray(0, 1024).indexOf("%PDF-") < 0) throw new DomainError("unsupported_file", "只有 PDF 材料能直接批注", 422);
  const put = d.blobs.put(bytes, doc.matter_id);
  const id = newId("artifactVersion");
  d.db.tx(() => {
    const v = d.db.get<{ n: number }>(`SELECT COALESCE(MAX(version), 0) + 1 AS n FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = 'internal'`, [doc.matter_id, PDF_NOTES_KIND])!.n;
    d.db.run(
      `INSERT INTO artifact_versions (artifact_version_id, tenant_id, matter_id, run_id, kind, version, baseline_id, audience, status, filename, sha256, storage_uri, manifest, created_by, lineage)
       VALUES (?,?,?,NULL,?,?,NULL,'internal','draft',?,?,?,?,?,?)`,
      [id, doc.tenant_id, doc.matter_id, PDF_NOTES_KIND, v, doc.filename.replace(/\.pdf$/i, "（批注稿）.pdf"), put.sha256, put.storage_uri, JSON.stringify({ tool: "materials.annotate", document_version_id: doc.document_version_id, draft: { form: "original", authors: {}, by: userId } }), userId, lineOf(doc.document_version_id)],
    );
  });
  return id;
}

/**
 * 材料移除、隔离：批注稿里有材料全文，一并作废。登记行留着（成果记录不删），返回要删的块，由调用方在事务提交之后删。
 * 在隔离的事务里调用。
 */
export function withdrawNotes(db: KernelDb, documentVersionId: string): string[] {
  const rows = db.all<NotesRow>(`SELECT artifact_version_id, storage_uri FROM artifact_versions WHERE kind = ? AND lineage = ?`, [PDF_NOTES_KIND, lineOf(documentVersionId)]);
  const uris: string[] = [];
  for (const r of rows) {
    uris.push(r.storage_uri, ...db.all<{ u: string }>(`SELECT storage_uri AS u FROM doc_drafts WHERE base_version_id = ?`, [r.artifact_version_id]).map((x) => x.u));
    db.run(`DELETE FROM doc_drafts WHERE base_version_id = ?`, [r.artifact_version_id]);
    db.run(`UPDATE artifact_versions SET status = 'withdrawn' WHERE artifact_version_id = ?`, [r.artifact_version_id]);
  }
  return [...new Set(uris)];
}

/** 这个块还有没有成果在用（作废的批注稿不算）。 */
export function usedByArtifact(db: KernelDb, storageUri: string): boolean {
  return !!db.get(`SELECT 1 AS x FROM artifact_versions WHERE storage_uri = ? AND NOT (kind = ? AND status = 'withdrawn')`, [storageUri, PDF_NOTES_KIND]);
}
