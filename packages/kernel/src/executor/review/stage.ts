/** 独立复核与修改轮的总流程：复核 → 登记意见 → 交回修改 → 回看 → 收尾。每一步在同目录的一个文件里。 */
import { REVIEW_SEQ } from "./limits.ts";
import { reviewFailureReason, reviewTargets } from "../review-material.ts";
import { findingLevel, reviewNote } from "../../services/independent-review.ts";
import { appendEvent, getRun, inputSnapshot, registerArtifact } from "../run-context.ts";
import { openReviewRoom, type ReviewRoom } from "./room.ts";
import { quietChecks, smallChecks, type SmallChecks } from "./small-checks.ts";
import { independentReview } from "./first-review.ts";
import { fixRunner } from "./fix.ts";
import { followUpRunner } from "./follow-up.ts";
import { settleFix, unfinishedFix } from "./outcome.ts";
import { tidyReply } from "./tidy-reply.ts";
import { replyFixSection, smallChange } from "../../services/small-round.ts";
import { sessionOf } from "../agent-task.ts";
/**
 * 独立复核与交回修改（V13 第 38 批）：主任务成功交出 Word 文书后执行。
 * ①复核：经出站闸门调用法律模型（流式，带时限），不带主任务的对话上下文，只给委托原话、材料快照与交付件文字（均为代号形态）；
 * ②意见登记为《独立复核意见》（内部成果，律师可下载）；③有意见时接着原会话发起一轮修改（不出计划、单独时限），
 * 助手逐条核对、修改或说明理由并重写最终答复。任何一步失败或超时都不影响已交出的文书，只在“还差什么”里如实写明。
 * 返回追加给律师的未完成说明。
 */
export async function runReviewStage(...args: Parameters<typeof openReviewRoom>): Promise<{ remaining: string[]; partial: boolean }> {
  const room = openReviewRoom(...args);
  if (!room) return { remaining: [], partial: false };
  const { db } = room;
  // 只改了几个字的追问：专门的小核对前面几轮都做过，这一轮不再从头来一遍（D-1086）。交回改稿、改的不止几个字了的，照常核全套
  const full = smallChecks(room);
  let checks = room.small ? quietChecks(full) : full;
  const end = await reviewIn(room, checks, () => {
    const from = room.small ? db.get<{ created_at: string }>(`SELECT created_at FROM run_events WHERE run_id = ? AND type = 'review.started' ORDER BY event_id LIMIT 1`, [room.runId])?.created_at : undefined;
    if (from && !smallChange(room.delta({ after: from }))) checks = full;
    return checks;
  });
  await tidyReply(room);
  const more = [...(await choicesKept(room, checks)), ...(room.p.unread ? [room.p.unread] : [])];
  return more.length > 0 ? { ...end, remaining: [...end.remaining, ...more] } : end;
}

/** 定稿之后：律师在提问里选的写法照写了没有。没照写的记一条事件，任务页写在结论第一行（V56 第十一轮界面评审 V2）。 */
async function choicesKept(room: ReviewRoom, checks: SmallChecks): Promise<string[]> {
  const { ctx, run, runId, attemptId, picked, primary, tok } = room;
  const r = await ctx.step("choice_check", async () => {
    const latest = reviewTargets(ctx.deps, runId, run.matter_id, picked.kind, primary);
    if (!latest) return { asked: 0, unmet: [] };
    const texts = tok([...latest.docs.flatMap((d) => [d.filename, d.text]), latest.reply]);
    const got = await checks.checkChoices(latest.docs.map((_, i) => ({ filename: texts[i * 2]!, text: texts[i * 2 + 1]! })), texts.at(-1)!);
    if (got.unmet && got.unmet.length > 0) appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.choices, "review.choices", { asked: got.asked, unmet: got.unmet });
    return got;
  });
  return r.unmet === null ? [`你在提问里答过的 ${r.asked} 项，这一次没有核成文书是不是照写了：请自己对一遍`] : [];
}

async function reviewIn(room: ReviewRoom, checks: SmallChecks, afterFix: () => SmallChecks): Promise<{ remaining: string[]; partial: boolean }> {
  const none = { remaining: [] as string[], partial: false };
  const { ctx, run, runId, attemptId, db, chain, picked, targets } = room;
  const review = await independentReview(room, checks);
  // 复核没做成（已重试）：文书照常交付，但任务记“部分完成”——“成功”只留给经过独立复核的成果（V18 第 43 批；此前记成功）
  if (!review.ok) return { remaining: [`文书已交付，但独立复核没有完成（${reviewFailureReason(review.error)}）：这一稿未经独立复核，请按任务页“你来核对”的清单核对后使用，或过几分钟用追问让助手再检查一遍`], partial: true };

  // 先查出原会话，复核意见的抬头才能如实写是否交回修改
  const sid = sessionOf(db, runId);

  // 只有建议（建议改、建议复算、风险提示）、没有“必须改”（偏离 D-223）：不自动交回修改，意见呈律师、由律师勾选后再改
  const mustCount = review.findings.filter((f) => findingLevel(f) === "must").length;
  const suggestionsOnly = review.findings.length > 0 && mustCount === 0;

  // ② 复核意见登记为内部成果（代号形态，下载时还原）
  await ctx.step("independent_review_note", async () => {
    const buf = Buffer.from(reviewNote(targets.title, review.findings, review.text, suggestionsOnly ? "suggestions_only" : review.findings.length > 0 && sid !== null, chain.slice(1).filter((rid) => (inputSnapshot(getRun(db, rid)) as { resume?: unknown } | null)?.resume !== true).length, review.dropped, review.misread, room.small) + replyFixSection(room.replyFixes), "utf8");
    const stored = ctx.deps.blobs.put(buf, run.matter_id);
    db.tx(() =>
      registerArtifact(ctx, run, runId, attemptId, {
        kind: "a1_review_note",
        filename: `独立复核意见-${targets.title}.md`,
        sha256: stored.sha256,
        storage_uri: stored.storage_uri,
        manifest: {
          note: suggestionsOnly
            ? "独立复核意见：不带起草上下文的复核（V13 第 38 批）；只有建议，没有自动修改，由律师决定是否采纳（D-223）"
            : review.findings.length > 0 && sid
              ? "独立复核意见：不带起草上下文的复核（V13 第 38 批），已交回助手逐条处理"
              : "独立复核意见：不带起草上下文的复核（V13 第 38 批），没有交回修改",
          findings: review.findings.length,
          must: mustCount,
          ...(suggestionsOnly ? { suggestions_only: true } : {}),
        },
      }, REVIEW_SEQ.note),
    );
    return { ok: true };
  });
  if (review.findings.length === 0) return none;
  // 只有建议：记一条“复核意见未自动修改”的事件（任务页据此显示“复核建议 N 条（未自动修改）”），任务照常记成功
  if (suggestionsOnly) {
    appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.skipped, "review.skipped", { kind: picked.kind, reason: "suggestions_only", findings: review.findings.length });
    return none;
  }

  // ③ 交回原会话修改
  if (!sid) {
    appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.skipped, "review.skipped", { kind: picked.kind, reason: "no_session" });
    return { remaining: [`独立复核提出 ${review.findings.length} 条意见，未能交回助手修改（找不到原会话）：请按《独立复核意见》核对`], partial: true };
  }
  const runFix = fixRunner(room, review, sid);
  const fix = await runFix(review.findings, false);
  if (fix.status !== "succeeded") return unfinishedFix(room, review, fix);
  return settleFix(room, review, fix, runFix, followUpRunner(room, afterFix(), review));
}
