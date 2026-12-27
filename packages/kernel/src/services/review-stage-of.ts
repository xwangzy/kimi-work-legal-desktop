/**
 * 这一稿的独立复核做到哪了（V57 产品负责人评审：复核还在跑就能从“成果”进来签，签发页还写“没有留下要核对的条目”——
 * 当时附件里正写着客户的采购预算）。没做完、没做成、没做过，和查过没有问题，是四回事。
 */
import type { KernelDb } from "../db.ts";
import { SETTLED_RUN_STATUSES } from "@zr-legal/domain";
import { followUpChain } from "./run-answers.ts";

/** running：写它的任务还没跑完，或接着这件事做的任务正在改它 */
export type ReviewStage = { state: "running"; run_id: string; first: boolean } | { state: "done" | "failed" | "none" };
const SETTLED: ReadonlySet<string> = new Set(SETTLED_RUN_STATUSES);

export function reviewStageOf(db: KernelDb, art: { matter_id: string; run_id: string | null }): ReviewStage {
  if (!art.run_id) return { state: "none" };
  const own = db.get<{ status: string }>(`SELECT status FROM runs WHERE run_id = ?`, [art.run_id]);
  if (!own) return { state: "none" };
  if (!SETTLED.has(own.status)) return { state: "running", run_id: art.run_id, first: true };
  const live = db
    .all<{ run_id: string; status: string }>(`SELECT run_id, status FROM runs WHERE matter_id = ? AND scenario = 'a1.agent_task' ORDER BY created_at DESC LIMIT 5`, [art.matter_id])
    .find((r) => !SETTLED.has(r.status) && followUpChain(db, r.run_id).includes(art.run_id!));
  if (live) return { state: "running", run_id: live.run_id, first: false };
  const ev = db.all<{ type: string; payload: string | null }>(`SELECT type, payload FROM run_events WHERE run_id = ? AND type IN ('review.completed','review.skipped') ORDER BY event_id`, [art.run_id]);
  if (ev.some((e) => e.type === "review.completed")) return { state: "done" };
  return { state: ev.some((e) => /review_failed|model_unavailable/.test(e.payload ?? "")) ? "failed" : "none" };
}
