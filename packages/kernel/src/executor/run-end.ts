/** 任务怎么结束：结算，以及失败、取消、超时、过期、待对账。 */
import { RUN_TRANSITIONS, RunStatus, canTransitionRun, isTerminalRun } from "@zr-legal/domain";
import { errFields, slog } from "@zr-legal/safe-log";
import { noteTaskFinished } from "../services/activity-outbox.ts";
import { markRunSourcesQuarantined } from "../services/material-removal.ts";
import { getRun, ownsRun, appendEvent, setStatus, assertAttemptHolds, RunCancelled, type Ctx, type ExecutorDeps } from "./run-context.ts";

export async function stepSettle(ctx: Ctx, runId: string, attemptId: string, terminal: "succeeded" | "partial" = "succeeded", remaining: string[] = []): Promise<void> {
  const { db } = ctx.deps;
  const run = getRun(db, runId);
  if (run.status === RunStatus.cancelled) throw new RunCancelled();
  // 事务完成记录（F5）：结算、状态 CAS、尝试收尾与终态事件同一事务
  db.tx(() => {
    assertAttemptHolds(db, runId, attemptId);
    db.run(`UPDATE runs SET points_charged = points_reserved WHERE run_id = ?`, [runId]);
    setStatus(db, runId, RunStatus.running, terminal);
    db.run(`UPDATE attempts SET status = ?, ended_at = ? WHERE attempt_id = ? AND status = 'running'`, [terminal, new Date().toISOString(), attemptId]);
    // 第 76 批 R4-07：任务进行中所用材料被移除或隔离（例如同事电脑上的移除随同步到了本机）——这次产出的成果补标待处置
    markRunSourcesQuarantined(db, runId);
    // 第 75 批（V49）：使用统计 task.finished 与结算、状态 CAS 同一事务（deliverables = 本次运行登记的成果版本数）
    noteTaskFinished(db, ctx.deps.activity, runId, terminal);
    appendEvent(ctx.deps, runId, attemptId, 60, `run.${terminal}`, {
      points_charged: run.points_reserved,
      ...(terminal === "partial"
        ? { remaining, points_note: "部分完成按已发生的消耗扣点（G0 以预留额代替实耗；按次实耗计量与对账在模型网关 W11 落地）" }
        : remaining.length > 0
          ? { remaining } // 任务完成但有要律师核对的事项（如独立复核未完成、必须改的意见没有改动文书）：原先完成时一律丢掉
          : {}),
    });
  });
}

/** 需要人工对账（副作用结果不明）：任务转 reconciling，不重跑、不结算。 */
export class NeedsReconciliation extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NeedsReconciliation";
  }
}

/** 非失败类终态（超时、过期）。 */
export class RunTerminal extends Error {
  readonly status: "timed_out" | "expired";
  constructor(status: "timed_out" | "expired", message: string) {
    super(message);
    this.name = "RunTerminal";
    this.status = status;
  }
}

/**
 * 终态迁移（v9 第 04 篇 §8“终态转换用 CAS”；审查 R-05）：只从状态机允许迁到目标态的源状态迁移，并带 status_version 期望值；
 * 已在其他终态（例如 API 先置 cancelled）或 reconciling 时**不改写**，只收尾仍在执行的尝试并补对应终态事件。
 */
export async function markTerminal(deps: ExecutorDeps, runId: string, status: "failed" | "cancelled" | "timed_out" | "expired", err: unknown): Promise<void> {
  const db = deps.db;
  // 同事电脑上发起的任务：状态以发起它的电脑为准，这里不收尾（第 74 批 FX4）
  if (!ownsRun(deps, runId)) {
    slog.event("QUEUE_FOREIGN_RUN_SKIPPED", { run: runId, at: "terminal" });
    return;
  }
  const message = (err as Error)?.message?.slice(0, 500) ?? null;
  try {
    // 复审 R-05：reconciling 只能经人工对账（runs.reconcile）迁出，执行器的终态迁移不改写它
    const allowedFrom = (Object.keys(RUN_TRANSITIONS) as RunStatus[]).filter((from) => from !== RunStatus.reconciling && canTransitionRun(from, status));
    let finalStatus = getRun(db, runId).status;
    for (let i = 0; i < 3 && finalStatus !== status; i++) {
      const run = getRun(db, runId);
      finalStatus = run.status;
      if (!allowedFrom.includes(run.status as RunStatus)) break;
      // 第 75 批（V49）：这一次迁移生效时使用统计 task.finished 同一事务（API 先置了 cancelled 等已在终态的不改写、不重记）
      const r = db.tx(() => {
        const u = db.run(
          `UPDATE runs SET status = ?, status_version = status_version + 1, updated_at = ?, points_reserved = 0, terminal_reason = ? WHERE run_id = ? AND status = ? AND status_version = ?`,
          [status, new Date().toISOString(), message, runId, run.status, run.status_version],
        );
        if (u.changes > 0) noteTaskFinished(db, deps.activity, runId, status);
        return u;
      });
      if (r.changes > 0) finalStatus = status;
    }
    const attemptStatus = isTerminalRun(finalStatus) ? (finalStatus === "succeeded" ? "succeeded" : finalStatus) : "interrupted";
    db.run(`UPDATE attempts SET status = ?, ended_at = ?, error = ? WHERE run_id = ? AND status = 'running'`, [attemptStatus, new Date().toISOString(), message, runId]);
    // 第 76 批 R4-07：失败、取消、超时收尾时已登记的成果同样按所用材料补标
    if (isTerminalRun(finalStatus)) markRunSourcesQuarantined(db, runId);
    if (isTerminalRun(finalStatus) && finalStatus !== "succeeded" && finalStatus !== "partial") {
      appendEvent(deps, runId, null, 90, `run.${finalStatus}`, {
        error: (err as Error)?.message ?? String(err),
        note: "保留已完成且可验证的部分；失败不重复扣点（§2.6）",
      });
    }
  } catch (e) {
    slog.event("EXECUTOR_MARK_TERMINAL_FAILED", { run: runId, ...errFields(e) });
  }
}
