/** 一个任务（含追问链）里律师说过什么：executor 的独立复核与任务结束时的写回共用。纯查询。 */
import type { KernelDb } from "../db.ts";

/** 载荷里带律师原话（answer_lines）的事件，写进 SQL 的 IN 列表。 */
export const LAWYER_WORDS = "'agent.question_answered','agent.approval_decided','agent.user_said'";

/** 任务进行中补的一句（最多 4,000 字，全留），记进律师说过的话里（独立复核、写回都据此知道他后来又要求了什么）。 */
export const saidLine = (text: string): string => `律师在任务进行中补充：${text.slice(0, 4000)}`;

/**
 * 律师在这些任务里的作答、退回计划的意见与中途补的话（代号形态），按账本先后（第 55 批 K2）：取自镜像进 run_events 的
 * 三种事件载荷里的 answer_lines。纯查询。
 */
export function ledgerAnswers(db: KernelDb, runIds: readonly string[]): string[] {
  if (runIds.length === 0) return [];
  const rows = db.all<{ payload: string }>(
    `SELECT payload FROM run_events WHERE run_id IN (${runIds.map(() => "?").join(",")}) AND type IN (${LAWYER_WORDS}) ORDER BY event_id`,
    [...runIds],
  );
  const out: string[] = [];
  for (const r of rows) {
    let lines: unknown = null;
    try {
      lines = JSON.parse(r.payload)?.answer_lines;
    } catch {
      lines = null;
    }
    if (Array.isArray(lines)) for (const l of lines) if (typeof l === "string" && l) out.push(l);
  }
  return out;
}

/** 几道题一起问、律师跳过没答的那几道（代号形态）：界面写了“答复里写明是怎么处理的”，验收时照着看答复写没写。纯查询。 */
export function skippedQuestionsOf(db: KernelDb, runId: string): string[] {
  const rows = db.all<{ q: string | null; at: number }>(
    `SELECT json_extract(s.value, '$.q') AS q, e.event_id AS at FROM run_events e, json_each(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END, '$.skipped') s WHERE e.run_id = ? AND e.type = 'agent.question_answered' ORDER BY e.event_id, s.key`,
    [runId],
  );
  // 先跳过、后来同一题又问了一次并答了的，不算没答
  const later = db.all<{ l: string; at: number }>(`SELECT l.value AS l, e.event_id AS at FROM run_events e, json_each(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END, '$.answer_lines') l WHERE e.run_id = ? AND e.type = 'agent.question_answered'`, [runId]);
  return [...new Set(rows.flatMap((r) => (r.q?.trim() && !later.some((x) => x.at > r.at && String(x.l).startsWith(`问：${r.q!.trim()}`)) ? [r.q.trim()] : [])))];
}

/** 追问链上的各次任务，从最初那次到本次（沿 input_snapshot.followup_of 回溯；防环，至多 100 步）。不是追问时只有本次。 */
export function followUpChain(db: KernelDb, runId: string): string[] {
  const chain: string[] = [];
  let cur: string | null = runId;
  while (cur && chain.length < 100 && !chain.includes(cur)) {
    chain.unshift(cur);
    const raw: string | null | undefined = db.get<{ input_snapshot: string | null }>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [cur])?.input_snapshot;
    let prev: unknown = null;
    try {
      prev = JSON.parse(raw ?? "{}")?.followup_of;
    } catch {
      prev = null;
    }
    cur = typeof prev === "string" && prev ? prev : null;
  }
  return chain;
}

/** 只留律师自己说的那一半：作答去掉助手写的问题，退回意见去掉系统加的前缀（写回事项记录只认律师的话）。 */
export const lawyerAnswers = (db: KernelDb, runIds: readonly string[]): string[] =>
  ledgerAnswers(db, runIds).map((l) => l.replace(/^问：[\s\S]*?　答：/, "").replace(/^律师(?:退回计划时的修改意见|在任务进行中补充)：/, ""));

/** 名称可以据以判断的文字：事项上登记的当事人、律师历次的委托与回答。 */
export function nameSources(db: KernelDb, matterId: string): string[] {
  const m = db.get<{ client_name: string | null; counterparty: string | null }>(`SELECT client_name, counterparty FROM matters WHERE matter_id = ?`, [matterId]);
  const parties = db.all<{ name: string }>(`SELECT name FROM matter_parties WHERE matter_id = ?`, [matterId]).map((r) => r.name);
  const runs = db.all<{ run_id: string; goal: string | null }>(`SELECT run_id, json_extract(input_snapshot, '$.goal') AS goal FROM runs WHERE matter_id = ? ORDER BY created_at DESC LIMIT 40`, [matterId]);
  return [m?.client_name ?? "", m?.counterparty ?? "", ...parties, ...runs.map((r) => r.goal ?? ""), ...ledgerAnswers(db, runs.map((r) => r.run_id))].filter(Boolean);
}
