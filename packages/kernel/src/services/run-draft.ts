/** 把一份内部草稿登记成某个任务的成果（工具登记的、把没写完的几节存下来的，同一条路）。 */
import { DomainError, newId } from "@zr-legal/domain";
import type { KernelDb } from "../db.ts";
import { parentVersionOf, runLineage } from "./artifact-lineage.ts";
import { reviveSuperseded } from "./attempt-supersede.ts";

export interface RunDraft {
  kind: string;
  filename: string;
  sha256: string;
  storage_uri: string;
  manifest: Record<string, unknown>;
}

export function registerRunDraft(db: KernelDb, matterId: string, runId: string, art: RunDraft): { artifact_version_id: string; filename: string; reused: boolean } {
  const run = db.get<{ tenant_id: string; created_by: string; matter_id: string }>(`SELECT tenant_id, created_by, matter_id FROM runs WHERE run_id = ?`, [runId]);
  if (!run || run.matter_id !== matterId) throw new DomainError("not_found", "任务不存在", 404);
  const existing = db.get<{ artifact_version_id: string }>(`SELECT artifact_version_id FROM artifact_versions WHERE matter_id = ? AND run_id = ? AND kind = ? AND audience = 'internal' AND sha256 = ? ORDER BY version DESC LIMIT 1`, [matterId, runId, art.kind, art.sha256]);
  // 只和同名的最新一版比：照更早那一版原样重出（“照改稿前那一版加回来”），是要它成为最新一版，不能指回旧版就算完（架构第十一轮 S5）
  const newest = db.get<{ sha256: string }>(`SELECT sha256 FROM artifact_versions WHERE matter_id = ? AND run_id = ? AND kind = ? AND audience = 'internal' AND filename = ? AND status NOT IN ('superseded', 'discarded') ORDER BY version DESC LIMIT 1`, [matterId, runId, art.kind, art.filename]);
  if (existing && (!newest || newest.sha256 === art.sha256)) {
    // 重新运行生成了与上一次字节相同的文件（第 44 批）：上一次那一行已被取代，这一份就是这一次的成果，恢复成草稿
    reviveSuperseded(db, existing.artifact_version_id);
    return { artifact_version_id: existing.artifact_version_id, filename: art.filename, reused: true };
  }
  const id = newId("artifactVersion");
  const lineage = runLineage(db, runId, art.kind, art.filename);
  const from = typeof art.manifest.edited_from === "string" ? art.manifest.edited_from : null;
  db.tx(() => {
    const v = db.get<{ next: number }>(`SELECT COALESCE(MAX(version), 0) + 1 AS next FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = 'internal'`, [matterId, art.kind])!;
    db.run(
      `INSERT INTO artifact_versions (artifact_version_id, tenant_id, matter_id, run_id, kind, version, baseline_id, audience, status, filename, sha256, storage_uri, open_items, manifest, created_by, lineage)
       VALUES (?,?,?,?,?,?,?,'internal','draft',?,?,?,'[]',?,?,?)`,
      [id, run.tenant_id, matterId, runId, art.kind, v.next, parentVersionOf(db, { matter_id: matterId, kind: art.kind, audience: "internal", lineage }, from), art.filename, art.sha256, art.storage_uri, JSON.stringify(art.manifest), run.created_by, lineage],
    );
  });
  return { artifact_version_id: id, filename: art.filename, reused: false };
}
