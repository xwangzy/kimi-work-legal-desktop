/**
 * 引擎整理上下文（自动压缩）之后，把“这个任务已经交出了什么”补给助手（V56 D-551）。
 *
 * 真实合同审查里，意见书刚合成登记，紧接着发生整理，摘要里没留下这个结果：助手再交最后几节时只得到“前面没有收到”，
 * 于是把 51 条意见的整份文书从头重写了一遍。整理后的第一次工具调用把已有成果、没写完的文书、已登记的意见与事实条数一并带回，
 * 每次整理只带一次。
 */
import type { KernelDb } from "../db.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { listParts } from "./draft-parts.ts";

/** 任务 → 已经提醒到第几次整理；进程重启后丢失，至多多提醒一次。 */
const TOLD = new Map<string, number>();

/** 本任务每个文件名的最新一版。 */
export function latestDeliverables(db: KernelDb, runId: string): { artifact_version_id: string; filename: string; version: number }[] {
  const rows = db.all<{ artifact_version_id: string; filename: string; version: number }>(
    `SELECT artifact_version_id, filename, version FROM artifact_versions WHERE run_id = ? AND kind IN ('agent_report','agent_table','revision_draft') AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId],
  );
  return [...new Map(rows.map((r) => [r.filename, r])).values()];
}

/** 整理之后第一次调用工具时要带的话；没有整理过、或已经带过的返回空。 */
export function compactionReminder(db: KernelDb, runId: string): string | null {
  const n = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM run_events WHERE run_id = ? AND type = 'agent.compaction' AND payload LIKE '%"completed"%'`, [runId])?.n ?? 0;
  if (n <= (TOLD.get(runId) ?? 0)) return null;
  TOLD.set(runId, n);
  if (TOLD.size > 200) TOLD.delete(TOLD.keys().next().value!);
  const files = latestDeliverables(db, runId);
  const parts = listParts(db, runId);
  const count = (table: "risk_cards" | "matter_facts"): number => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE run_id = ?`, [runId])?.n ?? 0;
  const cards = count("risk_cards");
  const facts = count("matter_facts");
  const said = [
    files.length > 0 ? `已经生成的文件：${files.map((f) => `《${f.filename}》第 ${f.version} 版（${f.artifact_version_id}）`).join("、")}` : "",
    parts.length > 0 ? `没写完的文书：${parts.map((p) => `《${p.title}》已收到 ${p.sections.length} 节，最后一节是“${p.sections.at(-1)?.heading ?? ""}”`).join("；")}，接着交后面的节` : "",
    cards > 0 ? `已登记审查意见 ${cards} 条` : "",
    facts > 0 ? `已登记事实 ${facts} 条` : "",
  ].filter(Boolean);
  if (said.length === 0) return null;
  return `对话刚整理过，前面的工具结果可能没有留下。${said.join("；")}。这些都有效，不要重做；要改已生成的文件，用 docx.edit_draft / xlsx.edit_cells 在原文件上改。`;
}
