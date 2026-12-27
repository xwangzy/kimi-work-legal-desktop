/** 在助手会话里做一段事：找原会话、等它做完、把交回的答复与文件登记成成果。主任务、写回、出修订稿、复核改稿四处共用。 */
import type { KernelDb } from "../db.ts";
import { DomainError, RunStatus, sha256Hex, sleptBetween } from "@zr-legal/domain";
import type { AgentCancelOutcome, AgentClient } from "./agent-client.ts";
import { verifyOfficeArtifact, workspaceArtifactName } from "./outcome-text.ts";
import { replyWithoutLocalPaths } from "./review-material.ts";
import { outlineOpenItems } from "../services/argument-outlines.ts";
import { fileDay } from "./casefile.ts";
import { type Ctx, type RunRow, getRun, registerArtifact, RunCancelled } from "./run-context.ts";

export type TaskIdentity = { tid: string; uid: string; mid: string; rid: string; aid: string; fence: number };
export type TaskPoll = Awaited<ReturnType<AgentClient["poll"]>>;

/** 有工具调用在执行时宿主把停滞判定放宽到 30 分钟（与宿主 TOOL_STALL_MS 同值）。 */
export const AGENT_TOOL_STALL_MS = 30 * 60_000;
/** 宿主自己按 stallMs 判“卡住”；宿主本身不再回任何消息时，内核在其上再加 5 分钟兜底。 */
export const kernelStallMs = (stallMs: number): number => Math.max(stallMs, AGENT_TOOL_STALL_MS) + 5 * 60_000;

/** 这次任务的会话：取最近一次写入的“助手会话已启动”（按写入先后，不按序号：序号是分段的）。 */
export function sessionOf(db: KernelDb, runId: string): string | null {
  const row = db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'agent.started' ORDER BY event_id DESC LIMIT 1`, [runId]);
  try {
    const sid = row ? JSON.parse(row.payload)?.session_id : null;
    return typeof sid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(sid) ? sid : null;
  } catch {
    return null;
  }
}

export interface WatchOptions {
  /** 工作时限（等律师的时间不算）；null = 不设 */
  limitMs: number | null;
  /** 到时限后再等多久：宿主按同一时限自己收尾，内核只兜底 */
  graceMs?: number;
  /** 总时长（含等律师） */
  wallMs: number;
  /** 多久没有任何动静算宿主卡死；null = 不判 */
  stallMs: number | null;
  everyMs?: number;
  now?: () => number;
  onEvent?: (ev: TaskPoll["events"][number]) => void;
  /** 每次检查时；left = 离工作时限还有多久 */
  onTick?: (left: number, elapsed: number) => void;
  /** 没等到做完、停下宿主之前 */
  beforeStop?: (end: Watched) => Promise<void>;
  onStopped?: (c: AgentCancelOutcome | null) => void;
  /** 停下宿主时留的说明 */
  why: string;
}
export type Watched = { end: "done"; poll: TaskPoll } | { end: "limit" | "wall" | "stalled"; waiting: boolean; poll: null };

/**
 * 等这一段做完。等律师确认或回答的时间、电脑合盖睡过去的时间都不算进工作时限；睡过去的也不算进总时长。
 * 没做完就离开的（取消、到时限、出错）一律先把宿主那边停下来，不让它在任务结束之后继续跑。
 */
export async function watchTask(ctx: Ctx, runId: string, identity: TaskIdentity, taskId: string, o: WatchOptions): Promise<Watched> {
  const { db, agentClient } = ctx.deps;
  const now = o.now ?? Date.now;
  const t0 = now();
  let workEnd = o.limitMs === null ? Number.POSITIVE_INFINITY : t0 + o.limitMs;
  let wallEnd = t0 + o.wallMs;
  let last = t0;
  let real = Date.now();
  /** 从这一刻起才开始数“没有动静”：等律师时、刚睡醒时都重新数 */
  let quietFrom = t0;
  let cursor = 0;
  let out: Watched | null = null;
  try {
    while (!out) {
      await new Promise((r) => setTimeout(r, o.everyMs ?? 800));
      const { status } = getRun(db, runId);
      if (status === RunStatus.cancelled) throw new RunCancelled();
      const waiting = status === RunStatus.waitingApproval || status === RunStatus.waitingInput;
      const t = now();
      const slept = sleptBetween(real, Date.now()) > 0;
      real = Date.now();
      if (waiting || slept) {
        workEnd += t - last;
        quietFrom = t;
      }
      if (slept) wallEnd += t - last;
      last = t;
      if (t > wallEnd) out = { end: "wall", waiting, poll: null };
      else if (t > workEnd + (o.graceMs ?? 60_000)) out = { end: "limit", waiting, poll: null };
      if (out) break;
      o.onTick?.(workEnd - t, t - t0);
      const p = await agentClient.poll(identity, taskId, cursor);
      cursor = p.next_cursor;
      const running = p.status === "starting" || p.status === "running";
      if (o.stallMs !== null && !waiting && running && t - Math.max(p.last_activity_at ?? t0, quietFrom) > o.stallMs) {
        out = { end: "stalled", waiting, poll: null };
        break;
      }
      for (const ev of p.events) o.onEvent?.(ev);
      if (!running) out = { end: "done", poll: p };
    }
    return out;
  } finally {
    if (out?.end !== "done") {
      if (out) await o.beforeStop?.(out);
      const c = await agentClient.cancel(identity, taskId, o.why).then(
        (r) => r ?? null,
        (e: unknown): AgentCancelOutcome => ({ confirmed: false, forced: false, cause: "error", error: String((e as Error)?.message ?? e) }),
      );
      o.onStopped?.(c);
    }
  }
}

/** 主任务之后那几段（出修订稿、复核改稿）交回的最终答复与工作区文件照常登记；最终答复与主任务同名，成为同一份答复的新版本。返回登记了几份。 */
export function storeStageFiles(ctx: Ctx, run: RunRow, runId: string, attemptId: string, o: { taskId: string; poll: TaskPoll; seq: number; stage: string; note: string }): number {
  const { db, blobs } = ctx.deps;
  const stored = o.poll.artifacts.flatMap((a) => {
    const buf = Buffer.from(a.bytes);
    if (a.kind === "workspace_file") {
      try {
        verifyOfficeArtifact(a.filename, () => buf);
      } catch {
        return [];
      }
    }
    if (sha256Hex(buf) !== a.sha256) throw new DomainError("internal", "成果 hash 与完成记录不一致（F5）", 502);
    return [{ a, put: blobs.put(replyWithoutLocalPaths(a.kind, buf), run.matter_id) }];
  });
  db.tx(() => {
    stored.forEach(({ a, put }, i) => {
      const isFile = a.kind === "workspace_file";
      registerArtifact(ctx, run, runId, attemptId, {
        kind: isFile ? "a1_workspace_file" : "a1_agent_draft",
        open_items: outlineOpenItems(db, runId),
        filename: isFile ? workspaceArtifactName(a.filename) : `草稿-${fileDay()}.md`,
        sha256: put.sha256,
        storage_uri: put.storage_uri,
        manifest: { agent_task_id: o.taskId, agent_artifact_kind: a.kind, outcome: o.poll.status, stage: o.stage, note: o.note, budget_cap: 60 },
      }, o.seq + i);
    });
  });
  return stored.length;
}
