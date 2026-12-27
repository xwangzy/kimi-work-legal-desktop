/**
 * AI 做任务时的思考过程，与调用工具之前写的话（V56 D-540）：和原厂 Kimi Code 一样留着给律师看。
 * 正文是换成代号之后的原文，只在这台电脑的 run_thoughts；账本 run_events 只记时刻与字数（会同步、有签名，不宜放模型的长文字）。
 * 随事项删除、随材料移除一并删除；同事电脑上发起的任务这里没有正文，界面照实写明。
 */
import type { KernelDb } from "../db.ts";

/** 有正文留在本机的事件；“自动批准”的正文是按律师定的改好的那一份计划。 */
export const THOUGHT_EVENTS: ReadonlySet<string> = new Set(["agent.thought", "agent.said", "agent.approval_auto"]);
/** 一次任务最多留这么多字（约合几百段思考）；到了上限后只留时刻与字数。 */
const RUN_CAP = 600_000;

export function saveThought(db: KernelDb, runId: string, attemptId: string, seq: number, text: unknown): void {
  const body = typeof text === "string" ? text.trim().slice(0, 20_000) : "";
  if (!body) return;
  const used = db.get<{ n: number | null }>(`SELECT SUM(LENGTH(body)) AS n FROM run_thoughts WHERE run_id = ?`, [runId])?.n ?? 0;
  if (used + body.length > RUN_CAP) return;
  db.run(
    `INSERT OR IGNORE INTO run_thoughts (run_id, attempt_id, seq, matter_id, body, created_at) SELECT run_id, ?, ?, matter_id, ?, ? FROM runs WHERE run_id = ?`,
    [attemptId, seq, body, new Date().toISOString(), runId],
  );
}

/** 某次任务的思考正文：键为“尝试号#序号”。 */
export function thoughtsOf(db: KernelDb, runId: string): Map<string, string> {
  return new Map(db.all<{ attempt_id: string; seq: number; body: string }>(`SELECT attempt_id, seq, body FROM run_thoughts WHERE run_id = ?`, [runId]).map((r) => [`${r.attempt_id}#${r.seq}`, r.body]));
}

export const dropThoughts = (db: KernelDb, runId: string): void => void db.run(`DELETE FROM run_thoughts WHERE run_id = ?`, [runId]);
