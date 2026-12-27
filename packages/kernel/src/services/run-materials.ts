/**
 * 这次任务能读哪些材料（V56，D-655）。
 *
 * 系统核对会把材料原句写进意见，意见又交给 AI 改稿：没勾选的材料原句因此跟着出去，与页面上“没勾的 N 份这次不会读取，也不会发给 AI”相反。
 * 凡是结论会交给 AI 的核对，材料都从这里取。
 */
import type { KernelDb } from "../db.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import { strictWhy, summarizeSend, unsureNamesIn } from "./send-preview.ts";

export interface MatterText {
  id: string;
  filename: string;
  content: string;
}

/** 这次勾了哪些材料（追问时补勾的也在内）；一份都没勾 = 全部可读，返回 null。 */
export function pickedIds(db: KernelDb, runId: string): Set<string> | null {
  try {
    const ids = (JSON.parse(db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [runId])?.s ?? "null") as { document_version_ids?: unknown } | null)?.document_version_ids;
    return Array.isArray(ids) && ids.length > 0 ? new Set(ids.map(String)) : null;
  } catch {
    return null;
  }
}
/** 律师发起这次任务时写的话；读不出来为空。 */
export function goalOfRun(db: KernelDb, runId: string): string {
  try {
    const g = (JSON.parse(db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [runId])?.s ?? "null") as { goal?: unknown } | null)?.goal;
    return typeof g === "string" ? g : "";
  } catch {
    return "";
  }
}

/**
 * 敏感、全部化名的事项，任务开始以后才放进来（或重新识别过）、里面还有像姓名的没核对的材料：这次先不给 AI 看
 * （隐私第十三轮 S2：发起时核对过的只是当时那几份；第十四轮 M2：助手读不到，复核和几道系统核对却照样把它全文带了出去）。
 * 所以凡是给 AI 取材料的地方都从这里问。返回编号与给 AI 看的称呼——文件名里也可能有姓名（“宛青的收条”）。
 * nameOnly：反正不给正文、只列文件名的，只看文件名要不要换成称呼。
 */
export function heldBack(db: KernelDb, tokens: MatterTokenStore | null | undefined, matterId: string, runId: string | null, o: { nameOnly?: boolean } = {}): Map<string, string> {
  if (!tokens || !strictWhy(db, matterId)) return new Map();
  const from = (runId ? db.get<{ t: string }>(`SELECT created_at AS t FROM runs WHERE run_id = ?`, [runId])?.t : null) ?? "";
  const late = db.all<{ id: string; filename: string }>(
    `SELECT document_version_id AS id, filename FROM document_versions d WHERE matter_id = ? AND quarantined_at IS NULL
        AND (created_at > ? OR EXISTS (SELECT 1 FROM parse_versions pv WHERE pv.document_version_id = d.document_version_id AND pv.created_at > ?)) ORDER BY created_at, rowid`,
    [matterId, from, from],
  );
  return new Map(
    late.flatMap((d, i): [string, string][] =>
      (o.nameOnly ? unsureNamesIn(db, tokens, matterId, [d.filename]) : summarizeSend(db, tokens, matterId, [d.id], "", true, { fullScan: true, only: true }).summary.suspects.unreviewed) > 0 ? [[d.id, `新放进来的材料${i + 1}`]] : [],
    ),
  );
}

/** 结论会交给 AI 的核对，材料从这里取：这次勾了的（一份都没勾 = 全部），去掉还没核对姓名的。 */
export function runTexts(deps: { db: KernelDb; tokens?: MatterTokenStore | null | undefined }, runId: string, matterId: string): MatterText[] {
  const picked = pickedIds(deps.db, runId);
  const held = heldBack(deps.db, deps.tokens, matterId, runId);
  return matterTexts(deps.db, matterId).filter((m) => (!picked || picked.has(m.id)) && !held.has(m.id));
}

/**
 * 这次不能给 AI 看的材料：没勾选的，和已经移除的。勾了某一份的，它的旧版本跟着算勾了；一份都没勾 = 全部可读，只剩移除的。
 * 给了 tokens 的，还没核对姓名的（heldBack）也算在内。
 * 据这些材料记下的事实、风险意见带着原句，同样不给（V56 第十四轮技术评审 M1）。
 */
export function outOfScope(db: KernelDb, matterId: string, runId: string | null, tokens?: MatterTokenStore | null): Set<string> {
  const held = heldBack(db, tokens, matterId, runId);
  const docs = db.all<{ id: string; prev: string | null; gone: string | null }>(`SELECT document_version_id AS id, supersedes AS prev, quarantined_at AS gone FROM document_versions WHERE matter_id = ?`, [matterId]);
  const picked = runId ? pickedIds(db, runId) : null;
  if (!picked) return new Set(docs.filter((d) => d.gone || held.has(d.id)).map((d) => d.id));
  const prev = new Map(docs.map((d) => [d.id, d.prev]));
  const ok = new Set<string>();
  for (const id of picked) for (let at: string | null | undefined = id; at && !ok.has(at); at = prev.get(at)) ok.add(at);
  return new Set(docs.filter((d) => d.gone || !ok.has(d.id) || held.has(d.id)).map((d) => d.id));
}

/** 事项里每份未移除材料最新一次解析出的文字（真名）。 */
export function matterTexts(db: KernelDb, matterId: string): MatterText[] {
  return db.all<MatterText>(
    `SELECT d.document_version_id AS id, d.filename, pt.content FROM document_versions d JOIN parse_versions pv ON pv.document_version_id = d.document_version_id JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id
      WHERE d.matter_id = ? AND d.quarantined_at IS NULL AND pv.created_at = (SELECT MAX(x.created_at) FROM parse_versions x WHERE x.document_version_id = d.document_version_id)`,
    [matterId],
  );
}

/**
 * 这几次任务用过、后来从事项里移除了的材料（文件名；同样内容的还有一份在事项里的不算）。
 * AI 的对话记录和前几轮意见里还留着它的原话，所以这样的任务不能接着问，意见也不再带给复核人（D-655）。
 */
export function removedAfterUse(db: KernelDb, matterId: string, runIds: readonly string[]): { runId: string; filename: string }[] {
  const gone = db.all<{ id: string; filename: string; created: string; gone: string }>(
    `SELECT document_version_id AS id, filename, created_at AS created, quarantined_at AS gone FROM document_versions d
      WHERE matter_id = ? AND quarantined_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_versions x WHERE x.matter_id = d.matter_id AND x.sha256 = d.sha256 AND x.quarantined_at IS NULL)`,
    [matterId],
  );
  if (gone.length === 0) return [];
  return runIds.flatMap((runId) => {
    const used = pickedIds(db, runId);
    const from = Date.parse(db.get<{ t: string }>(`SELECT created_at AS t FROM runs WHERE run_id = ?`, [runId])?.t ?? "");
    // 没勾选 = 当时全部可读：开始时已经在、之后才移除的算用过
    return gone.filter((d) => (used ? used.has(d.id) : Date.parse(d.created) <= from && Date.parse(d.gone) >= from)).map((d) => ({ runId, filename: d.filename }));
  });
}
