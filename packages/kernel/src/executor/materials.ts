/** 取这次任务勾选的材料文字。 */
import { onDemandMaterialsOf } from "../services/material-reads.ts";
import { inputSnapshot, getRun, appendEvent, assertNotCancelled, type Ctx, type ExecutorDeps } from "./run-context.ts";

export interface MaterialSlice {
  document_version_id: string;
  parse_version_id: string;
  filename: string;
  chars: number;
  sha256: string;
  text: string;
  quality_flags: string[];
  page_count?: number | null | undefined;
  pages?: { pageNo: number; quality: string; note?: string | undefined }[] | undefined;
}

/** 一份材料最新一次解析出的文字；还没解析出来、已移除的返回 null。 */
export function sliceOf(db: ExecutorDeps["db"], matterId: string, docId: string): MaterialSlice | null {
  const r = db.get<any>(
    `SELECT dv.document_version_id, dv.filename, dv.sha256, pv.parse_version_id, pv.quality_flags, pv.page_count, pt.content
       FROM document_versions dv
       JOIN parse_versions pv ON pv.document_version_id = dv.document_version_id
       JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id
      WHERE dv.document_version_id = ? AND dv.matter_id = ? AND dv.quarantined_at IS NULL
      ORDER BY pv.created_at DESC LIMIT 1`,
    [docId, matterId],
  );
  if (!r) return null;
  const pages = db.all<{ page_no: number; quality: string; note: string | null }>(`SELECT page_no, quality, note FROM parse_pages WHERE parse_version_id = ? ORDER BY page_no`, [r.parse_version_id]);
  return {
    document_version_id: r.document_version_id,
    parse_version_id: r.parse_version_id,
    filename: r.filename,
    chars: (r.content as string).length,
    sha256: r.sha256,
    text: (r.content as string).slice(0, 50_000),
    quality_flags: typeof r.quality_flags === "string" ? JSON.parse(r.quality_flags) : (r.quality_flags ?? []),
    page_count: r.page_count ?? null,
    pages: pages.map((pg) => ({ pageNo: pg.page_no, quality: pg.quality, note: pg.note ?? undefined })),
  };
}

export async function stepLoadMaterials(ctx: Ctx, runId: string, attemptId: string): Promise<MaterialSlice[]> {
  const { db } = ctx.deps;
  assertNotCancelled(db, runId);
  const run = getRun(db, runId);
  const docIds: string[] = inputSnapshot(run)?.document_version_ids ?? [];
  const out: MaterialSlice[] = [];
  let failed = 0;
  // 没读到的材料（复核 RB16B-07：签发页直接列出是哪几份，而不是只给份数）
  const missing: { document_version_id: string; filename: string | null }[] = [];
  for (const docId of docIds) {
    const m = sliceOf(db, run.matter_id, docId);
    if (m) {
      out.push(m);
      continue;
    }
    failed += 1;
    missing.push({ document_version_id: docId, filename: db.get<{ filename: string }>(`SELECT filename FROM document_versions WHERE document_version_id = ?`, [docId])?.filename ?? null });
  }
  // 没勾材料（D-183：本事项的现行材料都可读，助手按需读取）：记下发起时本事项有哪几份现行材料，
  // 复核页“材料读取”按实际读过的份数 / 这几份写（第 71 批 D1：此前写成“已读 0/0 份”并打绿勾）
  const onDemand = docIds.length === 0 ? onDemandMaterialsOf(db, run.matter_id) : null;
  // 进度只说事实（第 2 篇 §4.4 交互 2）
  appendEvent(ctx.deps, runId, attemptId, 20, "materials.loaded", {
    requested: docIds.length,
    loaded: out.length,
    failed,
    ...(onDemand ? { on_demand: onDemand } : {}),
    files: out.map((m) => ({ name: m.filename, chars: m.chars, quality: m.quality_flags })),
    ...(missing.length ? { missing } : {}),
    // 本次读的是哪一版解析结果、哪几份只读了前 5 万字（复核页按这一版列读不清的页；余项续复核 RC-B-05）
    parse_versions: out.map((m) => ({ document_version_id: m.document_version_id, parse_version_id: m.parse_version_id })),
    ...(out.some((m) => m.chars > 50_000) ? { truncated: out.filter((m) => m.chars > 50_000).map((m) => m.filename) } : {}),
  });
  return out;
}
