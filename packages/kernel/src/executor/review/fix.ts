/** ③ 把复核意见交回原会话修改，登记改出来的新版本。 */
import { PATCHUP_SEQ, REVIEW_SEQ } from "./limits.ts";
import { AGENT_STALL_MS } from "../outcome-text.ts";
import { chainEditTargets, reviewLawLines, fixTargetsOf, currentDraftText, revisedSinceFix } from "../review-material.ts";
import { type ReviewFinding, lawRefsIn, patchUpPrompt, fixPrompt } from "../../services/independent-review.ts";
import { openCardsText } from "../../services/review-cards.ts";
import { appendEvent, taskModelArgs, assertNotCancelled, mirrorAgentEvent, notifyAgentFailure } from "../run-context.ts";
import type { ReviewRoom } from "./room.ts";
import { placesText } from "../../services/round-delta.ts";
import type { ReviewResult } from "./first-review.ts";
import { redlineFilesOf } from "../agent-stages.ts";
import { kernelStallMs, storeStageFiles, watchTask } from "../agent-task.ts";
/** 律师这一轮叫改的、助手已经改了的几处（两版比出来）：改稿轮重写答复时丢掉过，写成“本轮未改动文书”。 */
const askedDone = (room: ReviewRoom): string =>
  // 真实追问“压到一页”：改稿轮的答复开头成了“这次只改了第一问一处”，说的是复核带来的那一处，律师问的那句话落到第二段
  (room.followUp && room.p.askNow?.trim()
    ? `\n\n=== 律师这次说的话 ===\n${room.p.askNow.trim().slice(0, 1_500)}\n重写最终答复时，第一句先回答这句话：做到了没有、现在是什么样。按复核意见另外改的几处不是律师叫改的，不放在开头，不写“这次只改了……”。`
    : "") +
  (room.asked && room.asked.places.length > 0
    ? `\n\n=== 律师这次叫改的，你前面已经改了 ${room.asked.places.length} 处（系统比对前后两版得出） ===\n${placesText(room.asked.places, 12)}\n重写最终答复时，这几处照样写在最前面，不写“本轮未改动文书”。按复核意见另外动了哪几处，系统会比对两版写进答复，你只写改动的理由。`
    : "");
export type FixResult = { status: string; files: number; revised?: number; error?: string };

  // patchUp：补改那一次（V55 m07：七条必须改落实了六条，第六条表格里漏改一列，任务就停在“部分完成”，漏的那一格留给律师自己改）。
  // 同一段会话、同一套计时与登记，只是交回的只有没落实的几处
export function fixRunner(room: ReviewRoom, review: ReviewResult, sid: string) {
  const { ctx, run, runId, attemptId, identity, p, db, agentClient, picked, tok, decidedSent } = room;
  return (findings: readonly ReviewFinding[], patchUp: boolean) => ctx.step(patchUp ? "independent_review_fix_2" : "independent_review_fix", async (): Promise<FixResult> => {
    const S = patchUp ? PATCHUP_SEQ : REVIEW_SEQ;
    assertNotCancelled(db, runId);
    const limit = ctx.deps.reviewFixLimitMs ?? null;
    const stallMs = ctx.deps.agentStallMs ?? AGENT_STALL_MS;
    // 复核意见里涉及的法条（含“改为第二十五条”这种只写条号的）同样查库附原文，助手不必再查就能判断意见是否成立
    const findingTexts = findings.length > 0 ? findings.map((f) => [f.where, f.problem, f.basis, f.fix].join(" ")) : [review.text];
    const laws = reviewLawLines(ctx.deps.lawdb, lawRefsIn(findingTexts, { followBare: true }), p.ctxM.asOf);
    // 这一轮改的正是前几轮交出的那份：律师要的是改稿，答复先写改了哪几段；第一次写成的，答复先写请求多少、风险在哪
    const before = new Set(room.followUp ? chainEditTargets(db, room.chain.slice(0, -1), run.matter_id).map((t) => t.filename) : []);
    const asked = fixTargetsOf(db, runId, run.matter_id).some((t) => before.has(t.filename));
    const goal = tok([(patchUp ? patchUpPrompt : fixPrompt)(picked.kind, findings, review.text, limit ?? undefined, fixTargetsOf(db, runId, run.matter_id), laws, picked.kind === "revise" ? [] : redlineFilesOf(db, runId, run.matter_id), openCardsText(db, run.matter_id, runId).split("\n").filter(Boolean).length, decidedSent, asked) + (picked.kind === "revise" || picked.kind === "rules" ? "" : currentDraftText(ctx.deps, runId, run.matter_id)) + askedDone(room)])[0]!;
    // 这段提示经助手宿主的会话出站：登记为内核担保的文字，闸门对逐字出现的这一段只换已知名单（复核意见里引用的“曾根据”不再被认成新姓名）
    ctx.deps.vouchKnownOnly?.(runId, goal);
    let taskId: string;
    try {
      // 材料快照照样交给这一轮：宿主每轮清空并重写材料区，传空列表等于让助手在修改时读不到材料
      taskId = await agentClient.start(identity, { goal, materials: p.agentMaterials ?? p.snapshot, ...(limit ? { timeout_ms: limit } : {}), stall_ms: stallMs, wall_ms: p.wallMs, purpose: p.purpose, fx: p.fx, continue_session_id: String(sid), plan_first: false, task_suffix: patchUp ? "review2" : "review", ...taskModelArgs(ctx.deps, runId) });
    } catch (e) {
      const error = String((e as Error)?.message ?? e).slice(0, 200);
      appendEvent(ctx.deps, runId, attemptId, S.fixOutcome, "review.fix_outcome", { status: "start_failed", error });
      return { status: "start_failed", files: 0, error };
    }
    appendEvent(ctx.deps, runId, attemptId, S.fixStarted, "review.fix_started", { agent_task_id: taskId, findings: findings.length, ...(patchUp ? { patch_up: true } : {}) });
    const t0 = Date.now();
    const { poll } = await watchTask(ctx, runId, identity, taskId, {
      limitMs: limit,
      wallMs: p.wallMs,
      stallMs: kernelStallMs(stallMs),
      why: "review fix ended",
      onEvent: (ev) => void mirrorAgentEvent(ctx.deps, runId, attemptId, S.fixMirror + ev.seq, ev),
    });
    ctx.assertOpen?.();
    // 没做完时也记下已改出的新版本（工具当场登记，不随修改轮超时作废）：界面据此区分“文书是复核前的版本”与“已改出新版本”（D-223 顺带）
    if (!poll) {
      const r = revisedSinceFix(db, runId, run.matter_id);
      appendEvent(ctx.deps, runId, attemptId, S.fixOutcome, "review.fix_outcome", { status: "timed_out", revised: r.versions, revised_files: r.filenames });
      return { status: "timed_out", files: 0 };
    }
    if (poll.status !== "succeeded" && poll.status !== "partial") {
      notifyAgentFailure(ctx.deps, poll.error);
      const r = revisedSinceFix(db, runId, run.matter_id);
      appendEvent(ctx.deps, runId, attemptId, S.fixOutcome, "review.fix_outcome", { status: poll.status, reason: poll.reason, error: poll.error, revised: r.versions, revised_files: r.filenames });
      return { status: String(poll.status), files: 0, ...(poll.error ? { error: poll.error } : {}) };
    }
    const files = storeStageFiles(ctx, run, runId, attemptId, { taskId, poll, seq: S.fixArtifacts, stage: "independent_review_fix", note: "独立复核后的修改与最终答复（A1 产物状态只能是草稿）" });
    // files 是这一轮交回的文件数（含最终答复）；revised 是这一轮新登记的交付件版本数（Word 文书、修订稿、清洁稿、表格）。
    // V16 第 41 批真实任务：助手自述“尚未实际写入原文书”，文书最高版本仍是修改轮之前的，却记“成功、1 个文件”（那个 1 是最终答复）
    const revisedNow = revisedSinceFix(db, runId, run.matter_id);
    const must = findings.filter((f) => f.must).length;
    appendEvent(ctx.deps, runId, attemptId, S.fixOutcome, "review.fix_outcome", { status: poll.status, files, revised: revisedNow.versions, revised_files: revisedNow.filenames, must, seconds: Math.round((Date.now() - t0) / 1000), ...(patchUp ? { patch_up: true } : {}) });
    return { status: String(poll.status), files, revised: revisedNow.versions };
  });
}
export type FixRunner = ReturnType<typeof fixRunner>;
