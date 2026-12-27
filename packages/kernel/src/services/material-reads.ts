/**
 * 没勾材料的任务实际读了哪几份（第 71 批 D1）。
 *
 * D-183：开始面板一份材料都不勾 = 本事项的现行材料都可读，助手用 materials.read_excerpt 按需读取。此前复核页“系统已核对 · 材料读取”
 * 只看发起时的勾选（materials.loaded 的 loaded / requested），没勾就写成“已读 0/0 份”并打绿勾——助手明明读了 3 份，
 * 给律师的读材料证据与事实相反。现在：
 * - 发起时把本事项的现行材料（未隔离、未被新版本取代）记进 materials.loaded 的 on_demand（份数与编号）——分母；
 * - 助手每次成功读取材料片段，工具账本（tool_operations.result_summary）记下读的是哪份材料的编号——分子按去重后的份数算；
 * - 老任务没有这两样记录的，如实写“没有逐份读取记录”，不推算。
 */
import type { KernelDb } from "../db.ts";
import { withoutUse } from "./material-use.ts";
import { MATERIAL_DIGEST_TOOL, MATERIAL_READ_TOOL } from "../tools/result-summary.ts";

/** 发起时记下的本事项现行材料（编号最多记 500 份，份数照实）。 */
export interface OnDemandMaterials {
  total: number;
  ids: string[];
}

const MAX_IDS = 500;

/** 本事项的现行材料：未隔离、没有被新版本取代（与 materials.list 给助手的“本事项全部现行材料”同一口径）。 */
export function onDemandMaterialsOf(db: KernelDb, matterId: string): OnDemandMaterials {
  const rows = db.all<{ document_version_id: string }>(
    `SELECT dv.document_version_id FROM document_versions dv
      WHERE dv.matter_id = ? AND dv.quarantined_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM document_versions n WHERE n.supersedes = dv.document_version_id)
      ORDER BY dv.created_at`,
    [matterId],
  );
  return { total: rows.length, ids: rows.slice(0, MAX_IDS).map((r) => r.document_version_id) };
}

/** 这几次运行里助手成功读过的材料编号（去重；工具账本里没记编号的老记录不算）。 */
export function materialIdsRead(db: KernelDb, runIds: readonly string[]): Set<string> {
  const out = new Set<string>();
  if (runIds.length === 0) return out;
  const rows = db.all<{ result_summary: string | null }>(
    `SELECT result_summary FROM tool_operations WHERE tool IN (?, ?) AND status = 'succeeded' AND run_id IN (${runIds.map(() => "?").join(",")})`,
    [MATERIAL_READ_TOOL, MATERIAL_DIGEST_TOOL, ...runIds],
  );
  for (const r of rows) {
    try {
      const s = r.result_summary ? (JSON.parse(r.result_summary) as { doc?: unknown; docs?: unknown }) : {};
      for (const doc of [s.doc, ...(Array.isArray(s.docs) ? s.docs : [])]) if (typeof doc === "string" && doc) out.add(doc);
    } catch {
      // 摘要坏了不影响别的行
    }
  }
  return out;
}

/** 这几次运行里助手用读文件的工具打开过的材料名（过程记录里的“阅读材料”一行）；打开失败的不算。 */
function filesOpened(db: KernelDb, runIds: readonly string[]): Set<string> {
  const out = new Set<string>();
  if (runIds.length === 0) return out;
  const marks = runIds.map(() => "?").join(",");
  for (const r of db.all<{ name: string | null }>(
    `SELECT json_extract(s.payload, '$.arg') AS name FROM run_events s
      WHERE s.run_id IN (${marks}) AND s.type = 'agent.tool_started' AND json_extract(s.payload, '$.tool') = 'Read'
        AND NOT EXISTS (SELECT 1 FROM run_events e WHERE e.run_id = s.run_id AND e.type = 'agent.tool_result'
              AND json_extract(e.payload, '$.tool_call_id') = json_extract(s.payload, '$.tool_call_id') AND json_extract(e.payload, '$.is_error') = 1)`,
    [...runIds],
  ))
    // 材料区里的文件名后面可能带着用途（“……txt · 我方材料”）：去掉再和案卷对（第十一轮界面评审小毛病 3）
    if (r.name) out.add(r.name).add(withoutUse(r.name));
  return out;
}

/**
 * 这几次运行里助手读过的材料：工具账本记下的，加上从任务目录里逐份打开的。
 * 勾选的材料放在任务目录里由助手自己打开，“交给它了”不等于读过（V56 第五轮界面评审 P9：四份都打开读了，页面写“没读的材料：4 份”）。
 */
export function materialIdsSeen(db: KernelDb, matterId: string, runIds: readonly string[]): Set<string> {
  const out = materialIdsRead(db, runIds);
  const names = [...filesOpened(db, runIds)];
  for (const r of names.length === 0 ? [] : db.all<{ id: string }>(`SELECT document_version_id AS id FROM document_versions WHERE matter_id = ? AND filename IN (${names.map(() => "?").join(",")})`, [matterId, ...names])) out.add(r.id);
  return out;
}

/** 没勾材料的任务，推演、提问核对、另算一遍、独立复核对照了哪几份（隐私第七轮 S4）。 */
export const REFERENCE_EVENT = "materials.reference";
/**
 * 没勾材料的任务，除助手自己打开的以外，还有哪几份的正文交给过模型。移除材料、发现密级标志时，用过它的成果要标出来：
 * 原来只算助手打开过的，5 次请求带着原句，页面却写“用过它的成果 0 份”。
 * 老任务没有这条记录：做过独立复核的，按当时交给它的办法算（现行材料不超过一次对照的上限，就是全部；超过的说不准是哪几份，也全算）。
 */
export function materialIdsReferenced(db: KernelDb, runId: string): Set<string> {
  const read = (type: string): any[] =>
    db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = ?`, [runId, type]).flatMap((r) => {
      try {
        return [JSON.parse(r.payload)];
      } catch {
        return [];
      }
    });
  const noted = read(REFERENCE_EVENT);
  if (noted.length > 0) return new Set(noted.flatMap((x) => (Array.isArray(x?.ids) ? x.ids.map(String) : [])));
  if (!db.get(`SELECT 1 AS x FROM run_events WHERE run_id = ? AND type = 'review.started'`, [runId])) return new Set();
  return new Set(read("materials.loaded").flatMap((x) => (Array.isArray(x?.on_demand?.ids) ? x.on_demand.ids.map(String) : [])));
}
/** 没勾材料的任务，正文到过模型那里的全部材料。 */
export const materialIdsUsed = (db: KernelDb, matterId: string, runId: string): Set<string> => new Set([...materialIdsSeen(db, matterId, [runId]), ...materialIdsReferenced(db, runId)]);

/** 复核页“材料读取”一项的数据（内核完整性单 completeness.materials）。 */
export type MaterialsCheck =
  | { note: string }
  /** 勾了材料：read 是其中助手打开过的份数（没有逐份记录的不带） */
  | { loaded: number; requested: number; failed: number; read?: number; unread_files?: string[] }
  | { on_demand: true; total: number; read: number; unread_files: string[]; tracked: true }
  | { on_demand: true; tracked: false }
  /**
   * 第 74 批 FX4（10-真实端到端验收-A P2-2）：任务是在另一台电脑上发起、执行的（团队共享事项里同事的任务，或本人另一台电脑上的）——
   * 逐份读取记录（工具账本）只在那台电脑上、不随同步过来，这里如实说没有，不写成“已读 0 份”。by_name：发起的同事（本人另一台电脑为 null，mine 为 true）。
   */
  | { on_demand: true; tracked: false; elsewhere: { by_name: string | null; mine: boolean } };

/**
 * 由 materials.loaded 的记录与实际读取记录得出“材料读取”一项。纯函数（文件名由调用方按编号查好传入）。
 * - 勾了材料：发起时放进任务目录的份数（loaded / requested / failed），另写其中打开过几份；
 * - 没勾、有 on_demand 记录：分母是发起时本事项的现行材料份数，分子是其中实际读过的份数，另列没读的文件名（最多 5 个）；
 * - 没勾、老任务没有 on_demand 记录：tracked=false，界面如实写“没有逐份读取记录”。
 */
export function materialsCheckOf(loaded: Record<string, unknown> | null, readIds: ReadonlySet<string>, nameOf: (id: string) => string | null): MaterialsCheck {
  if (!loaded) return { note: "非任务产出" };
  const requested = Number(loaded.requested ?? 0) || 0;
  if (requested > 0) {
    const base = { loaded: Number(loaded.loaded ?? 0) || 0, requested, failed: Number(loaded.failed ?? 0) || 0 };
    const given = (Array.isArray(loaded.parse_versions) ? loaded.parse_versions : []).map((v: { document_version_id?: unknown } | null) => String(v?.document_version_id ?? "")).filter(Boolean);
    const seen = given.filter((x) => readIds.has(x));
    if (seen.length === 0) return base;
    return { ...base, read: seen.length, unread_files: given.filter((x) => !readIds.has(x)).slice(0, 5).map((x) => nameOf(x)).filter((x): x is string => !!x) };
  }
  const od = loaded.on_demand as { total?: unknown; ids?: unknown } | undefined;
  if (!od || typeof od !== "object" || !Array.isArray(od.ids)) return { on_demand: true, tracked: false };
  const ids = (od.ids as unknown[]).map(String);
  const total = Math.max(Number(od.total ?? ids.length) || 0, ids.length);
  const readList = ids.filter((id) => readIds.has(id));
  const unread = ids.filter((id) => !readIds.has(id));
  return {
    on_demand: true,
    tracked: true,
    total,
    read: readList.length,
    unread_files: unread
      .slice(0, 5)
      .map((id) => nameOf(id))
      .filter((n): n is string => !!n),
  };
}
