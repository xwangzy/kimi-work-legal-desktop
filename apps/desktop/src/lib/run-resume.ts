/**
 * 没做完的任务接着做、重新做（执行页与事项页右侧抽屉共用）。
 * “接着做”在原会话上从停下的地方继续：材料范围与方法沿用原任务（内核同样强制），数据去向也相同，所以一键发起。
 */
import { toast } from "./toast.ts";
import { api } from "../api.ts";
import { resumeTitle, runName } from "./labels.ts";
import { againBody, againDocs } from "./run-again.ts";
import { busyRunOfError } from "./start-block.ts";

/** “接着做”这一轮任务的说明（内核另在前面加固定的续跑指示）。 */
export const RESUME_GOAL = "接着上一轮没做完的部分继续做，做完照原任务交出文书";

export const ISSUE_TITLE: Readonly<Record<string, string>> = { partial: "部分完成：还有没做完的地方", failed: "任务未完成", cancelled: "任务已停止", timed_out: "任务超过时限，没有做完", expired: "任务已过期，没有做完" };
/** 这次能不能从停下的地方接着做、能不能从头重做。纯函数。 */
export function runWays(o: { status: string; scenario?: string | null; unresolved: number; foreign: boolean; /** 这一次本身是追问：从头再来会丢掉前面几轮 */ followup?: boolean }): { resume: boolean; retry: boolean } {
  if (o.foreign || o.unresolved > 0) return { resume: false, retry: false };
  const agent = o.scenario === "a1.agent_task";
  return {
    // 自己停掉的也能接着做、从头再来（V56 第五轮界面评审 P3：停止时说了能重来，停掉后却没有按钮）
    resume: ["failed", "timed_out", "expired", "cancelled"].includes(o.status) && agent,
    retry: o.status === "failed" || (o.status === "cancelled" && agent && !o.followup),
  };
}
/** 能接着做时，内核失败说明里的“点‘重新运行’”改说“接着做”。纯函数。 */
export const resumeHint = (t: string, can: boolean): string => (can ? t.replace(/点“重新运行”/g, "点“接着做”从停下的地方继续（不行再“重新运行”）") : t);

export type Started = { run_id: string } | { error: string; busyRun: string | null };

export async function resumeRun(matterId: string, runId: string, run: any, redirect?: string): Promise<Started> {
  const goal = redirect?.trim() || RESUME_GOAL;
  try {
    const docs: string[] = Array.isArray(run?.input_snapshot?.document_version_ids) ? run.input_snapshot.document_version_ids : [];
    const est = await api.estimate(matterId, { scenario: "a1.agent_task", document_version_ids: docs, goal });
    const dw = est.data_where ?? { start_blocked: false };
    if (dw.start_blocked) return { error: String(dw.warning ?? "现在不能接着做"), busyRun: dw.block_kind === "busy" && typeof dw.busy_run_id === "string" ? dw.busy_run_id : null };
    const r = await api.startRun(matterId, { estimate_id: est.estimate_id, idempotency_key: `${runId}-resume-${Date.now()}`, goal, title: redirect ? `${runName(run).slice(0, 34)}（改方向重写）` : resumeTitle(runName(run)), plan_first: false, followup_of: runId, resume: true });
    return { run_id: r.run_id };
  } catch (e) {
    return { error: (e as Error).message, busyRun: busyRunOfError(e) };
  }
}

export async function retryRun(runId: string): Promise<Started> {
  try {
    const cur = await api.getRun(runId);
    // 自己停掉的：照原来的说明、材料和参数另起一次
    if (cur.run.status === "cancelled") {
      const matterId = String(cur.run.matter_id);
      const body = againBody(cur.run, cur.moved_dates);
      const est = await api.estimate(matterId, { scenario: "a1.agent_task", document_version_ids: againDocs(cur.run.input_snapshot), goal: body.goal ?? "" });
      const dw = est.data_where ?? { start_blocked: false };
      if (dw.start_blocked) return { error: String(dw.warning ?? "现在不能开始"), busyRun: dw.block_kind === "busy" && typeof dw.busy_run_id === "string" ? dw.busy_run_id : null };
      const r = await api.startRun(matterId, { ...body, estimate_id: est.estimate_id, idempotency_key: `${runId}-again-${Date.now()}` });
      return { run_id: r.run_id };
    }
    const r = await api.retryRun(runId, cur.run.status_version);
    // 上次带的知识、要点里，来源事项的客户后来不同意上云的，这次没有再带
    if (r.left?.length) toast(`这次没有再带〈${r.left[0]!.title}〉${r.left.length > 1 ? `等 ${r.left.length} 条` : ""}：${r.left[0]!.why}`);
    return { run_id: runId };
  } catch (e) {
    return { error: (e as Error).message, busyRun: busyRunOfError(e) };
  }
}
