/** 主任务之后接着做的几段：写回分析台、出修订稿、独立复核与修改轮（V56 从 executor.ts 拆出）。 */
import type { KernelDb } from "../db.ts";
import { WRITE_BACK_ASK } from "../services/write-back.ts";
import { unwrittenRevisions } from "../tools/tools/revise.ts";
import { LIVE_ARTIFACT } from "../services/attempt-supersede.ts";
import { redlineWrapUpMs, redlineStagePrompt } from "./prompt-text.ts";
import { sessionOf, storeStageFiles, watchTask, type TaskIdentity } from "./agent-task.ts";
import { type Ctx, type RunRow, appendEvent, taskModelArgs, assertNotCancelled, mirrorAgentEvent, notifyAgentFailure } from "./run-context.ts";

/** 出修订稿那一段的工作时限缺省值（不含等待律师确认或回答的时间）。三次真实任务里这一步实际用 3～12 分钟。 */
export const REDLINE_LIMIT_MS = 25 * 60_000;
/** 出修订稿那一段的计时（只这一段用；用例可替换 now 模拟时间流逝，不影响别处的计时）。 */
export const redlineClock = { now: (): number => Date.now() };
/** 出修订稿那一段的事件序号：与工作流固定序号、成果段、独立复核段（9_100+）、宿主事件镜像都不冲突；这一段的宿主事件镜像到 50000+。 */
const REDLINE_SEQ = { started: 9_060, outcome: 9_061, skipped: 9_062, wrapUp: 9_063, artifacts: 9_300, mirror: 50_000 } as const;

/** 写回那一步的工作时限：只调一次工具。 */
export const WRITE_BACK_LIMIT_MS = 3 * 60_000;
const WRITE_BACK_SEQ = { started: 9_070, outcome: 9_071 } as const;
const wroteBack = (db: KernelDb, matterId: string, runId: string): boolean => !!db.get(`SELECT 1 AS x FROM work_records WHERE matter_id = ? AND kind = 'run.recorded' AND subject_id = ?`, [matterId, runId]);

export async function runWriteBackStage(ctx: Ctx, run: RunRow, runId: string, attemptId: string, identity: TaskIdentity, p: { snapshot: { filename: string; text: string }[]; purpose: string; fx: readonly string[]; wallMs: number }): Promise<void> {
  const { db, agentClient } = ctx.deps;
  await ctx.step("write_back", async () => {
    if (wroteBack(db, run.matter_id, runId)) return true;
    const done = (status: string, asked: boolean): true => {
      appendEvent(ctx.deps, runId, attemptId, WRITE_BACK_SEQ.outcome, "record.outcome", { status: wroteBack(db, run.matter_id, runId) ? "recorded" : "missing", asked, ...(status ? { reason: status } : {}) });
      return true;
    };
    const sid = sessionOf(db, runId);
    if (!sid) return done("no_session", false);
    // 内核自己写的固定文字
    ctx.deps.vouchKnownOnly?.(runId, WRITE_BACK_ASK);
    let taskId: string;
    try {
      taskId = await agentClient.start(identity, { goal: WRITE_BACK_ASK, materials: p.snapshot, timeout_ms: WRITE_BACK_LIMIT_MS, wall_ms: p.wallMs, purpose: p.purpose, fx: p.fx, continue_session_id: sid, plan_first: false, task_suffix: "record", ...taskModelArgs(ctx.deps, runId) });
    } catch {
      return done("start_failed", true);
    }
    appendEvent(ctx.deps, runId, attemptId, WRITE_BACK_SEQ.started, "record.asked", { agent_task_id: taskId });
    const w = await watchTask(ctx, runId, identity, taskId, { limitMs: WRITE_BACK_LIMIT_MS, graceMs: 30_000, wallMs: p.wallMs, stallMs: null, everyMs: 500, why: "write back ended" });
    ctx.assertOpen?.();
    return done(!w.poll ? "timed_out" : w.poll.status === "succeeded" ? "" : String(w.poll.status), true);
  });
}

/**
 * 任务结束时还没写进修订稿的修改（第 76 批 L-1）：出修订稿那一段收束时被拦下的、超过时限时还在写的、被退回或只试写没写入的，
 * 逐份列给律师（助手也被要求写进最终答复；这里不依赖助手照办）。只提示、不改变任务状态。纯查询。
 */
export function unwrittenRevisionLines(db: KernelDb, runId: string): string[] {
  try {
    return unwrittenRevisions(db, runId).map((u) => {
      const list = u.items.slice(0, 5).map((x) => `第 ${x.index} 条“${x.anchor}”${x.proposed ? `→“${x.proposed}”` : "（删除）"}`).join("；");
      const more = u.items.length > 5 ? `等 ${u.items.length} 条` : "";
      const removed = u.removed > 0 ? `${u.items.length > 0 ? "；另有 " : ""}${u.removed} 条要撤掉的修改仍在修订稿里` : "";
      const why = u.outcome === "wrap_up" ? "出修订稿那一段最后几分钟不再出新版本" : "最后一次提交没有写成";
      return `《${u.filename}》${u.version ? `（第 ${u.version} 版）` : ""}之后还有修改没有写进修订稿（${why}）：${list}${more}${removed}——请对照最终答复在 Word 里补改，或发起修改任务`;
    });
  } catch {
    return [];
  }
}

/** 本任务已登记的修订稿、清洁稿文件名（在原件上修订的产物）。纯查询。 */
export function redlineFilesOf(db: KernelDb, runId: string, matterId: string): string[] {
  return [...new Set(db.all<{ filename: string }>(`SELECT filename FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('revision_draft','revision_clean') AND ${LIVE_ARTIFACT} ORDER BY created_at`, [runId, matterId]).map((r) => r.filename))];
}

/**
 * 出建议修订稿那一段（V16 第 41 批，偏离 D-178）：审查交出后接着原会话发起（不出计划、单独时限，等待律师确认或回答的时间不计）。
 * 有检查点：重试时不重做。结果只影响“还差什么”与是否记部分完成，审查成果不受影响。
 */
export async function runRedlineStage(
  ctx: Ctx,
  run: RunRow,
  runId: string,
  attemptId: string,
  identity: TaskIdentity,
  p: { snapshot: { filename: string; text: string }[]; purpose: string; fx: readonly string[]; wallMs: number },
): Promise<{ remaining: string[]; partial: boolean }> {
  const { db, agentClient } = ctx.deps;
  const fallback = "可以在审查工作台逐条处理后点“生成修订稿”，或重新发起";
  const r = await ctx.step("redline_stage", async (): Promise<{ status: string; files: string[]; error?: string }> => {
    assertNotCancelled(db, runId);
    // 审查那一轮已经把修订稿写了（没按分段的要求办）：不再重做
    const already = redlineFilesOf(db, runId, run.matter_id);
    if (already.length > 0) {
      appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.skipped, "redline.skipped", { reason: "already_done", files: already.length });
      return { status: "succeeded", files: already };
    }
    const sid = sessionOf(db, runId);
    if (!sid) {
      appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.skipped, "redline.skipped", { reason: "no_session" });
      return { status: "no_session", files: [] };
    }
    const limit = ctx.deps.redlineLimitMs ?? REDLINE_LIMIT_MS;
    const wrapUp = redlineWrapUpMs(limit);
    const goal = redlineStagePrompt(limit, wrapUp);
    // 内核自己写的话，不含当事人信息：登记为担保文字，闸门不从里面“认新名字”
    ctx.deps.vouchKnownOnly?.(runId, goal);
    let taskId: string;
    try {
      taskId = await agentClient.start(identity, { goal, materials: p.snapshot, timeout_ms: limit, wall_ms: p.wallMs, purpose: p.purpose, fx: p.fx, continue_session_id: sid, plan_first: false, task_suffix: "redline", ...taskModelArgs(ctx.deps, runId) });
    } catch (e) {
      const error = String((e as Error)?.message ?? e).slice(0, 200);
      appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.outcome, "redline.outcome", { status: "start_failed", error });
      return { status: "start_failed", files: [], error };
    }
    appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.started, "redline.started", { agent_task_id: taskId, limit_ms: limit, wrap_up_ms: wrapUp });
    const t0 = redlineClock.now();
    let wrapped = false;
    const { poll } = await watchTask(ctx, runId, identity, taskId, {
      limitMs: limit,
      wallMs: p.wallMs,
      stallMs: null,
      now: () => redlineClock.now(),
      why: "redline stage ended",
      onEvent: (ev) => void mirrorAgentEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.mirror + ev.seq, ev),
      // 第 76 批 L-1：进入最后几分钟（等律师的时间已顺延）——记一条事件，docx.revise 见到它就不再出新版本
      // （返回 wrap_up，把没写入的条目交给助手列进最终答复）
      onTick: (left, elapsed) => {
        if (wrapped || left > wrapUp) return;
        wrapped = true;
        appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.wrapUp, "redline.wrap_up", { elapsed_ms: elapsed, wrap_up_ms: wrapUp });
      },
    });
    ctx.assertOpen?.();
    const seconds = Math.round((redlineClock.now() - t0) / 1000);
    if (!poll || (poll.status !== "succeeded" && poll.status !== "partial")) {
      const status = poll ? String(poll.status) : "timed_out";
      const files = redlineFilesOf(db, runId, run.matter_id);
      notifyAgentFailure(ctx.deps, poll?.error);
      appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.outcome, "redline.outcome", { status, files: files.length, seconds, ...(poll?.reason ? { reason: poll.reason } : {}), ...(poll?.error ? { error: poll.error } : {}) });
      return { status, files, ...(poll?.error ? { error: poll.error } : {}) };
    }
    storeStageFiles(ctx, run, runId, attemptId, { taskId, poll, seq: REDLINE_SEQ.artifacts, stage: "redline", note: "出建议修订稿那一段的最终答复（A1 产物状态只能是草稿）" });
    const files = redlineFilesOf(db, runId, run.matter_id);
    appendEvent(ctx.deps, runId, attemptId, REDLINE_SEQ.outcome, "redline.outcome", { status: poll.status, files: files.length, seconds });
    return { status: String(poll.status), files };
  });
  if (r.status === "succeeded" && r.files.length > 0) return { remaining: [], partial: false };
  if (r.status === "succeeded") return { remaining: [`审查已完成；出建议修订稿那一段正常结束，但没有生成修订稿（原因见最终答复）：${fallback}`], partial: true };
  const why = r.status === "timed_out" ? "超过这一段的时限" : r.status === "no_session" ? "找不到原会话" : r.error ?? r.status;
  if (r.files.length > 0) return { remaining: [`审查已完成；建议修订稿已生成，但这一段的核对与最终答复没有做完（${why}）：请对照意见书核对修订稿是否写全`], partial: true };
  return { remaining: [`审查已完成；建议修订稿没有做出来（${why}）：${fallback}`], partial: true };
}

/** 本任务是否用了某个方法：律师从卡片指定的，或助手自己加载的（agent.skill 事件）。纯查询。 */
export function runUsedSkill(db: KernelDb, runId: string, skill: string | null, wanted: string): boolean {
  if (skill === wanted) return true;
  return db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'agent.skill'`, [runId]).some((r) => {
    try {
      return JSON.parse(r.payload)?.skill === wanted;
    } catch {
      return false;
    }
  });
}
