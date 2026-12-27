/**
 * 运行过程快照（Kimi Code 增量核查 K7-P）：把引擎里“有、但律师看不到”的过程信息汇成一份最新快照——
 * 助手的工作清单（TodoList）、后台任务、进展通知（NotifyUser）、上下文整理（压缩）、已加载的方法模板、
 * 模型重试。快照只在内存里经 IPC 交内核（与流式文字同一口径，不落账本）；里程碑（整理发生、方法模板加载）另作时间线事件。
 *
 * 事件与字段以锁版上游的 Agent 事件为准（经嵌入入口 hostEvents.ts 原名转发：tool.call.started.args、compaction.*、
 * task.* / background.task.*、turn.step.retrying），由 embed-drift 测试锁定。
 * 内容多为模型生成的文字（令牌形态）：长度一律截断，界面渲染时还原代号。摘要正文（压缩摘要）可能含材料原文，不出宿主。
 *
 * 只收主助手的事件（runtime.ts 已挡掉别的）。整理的触发方式在 `compaction.started` 记下（`completed` 没有该字段），限定为 manual|auto；
 * 方法模板在工具成功返回（`tool.result` 且非错误）后才记——参数校验或审批被拒的调用不算“已按模板执行”（复核 B4-B01）。
 */

export type TodoStatus = "pending" | "in_progress" | "done";
export type TaskStatus = "running" | "done" | "failed" | "stopped";

export interface RunProgress {
  todo: { title: string; status: TodoStatus }[];
  tasks: { id: string; kind: "bash" | "other"; description: string; status: TaskStatus }[];
  notes: { at: string; text: string }[];
  compaction: { count: number; running: boolean; blocked: boolean; last_at: string | null; tokens_before: number | null; tokens_after: number | null };
  skills: string[];
  /** 模型请求失败后引擎正在重试；下一步成功即清除。 */
  /** empty：上一次想得太长、写满了输出上限，没有任何结果（D-546）；界面据此不说成“服务没有回应”。旧宿主没有。 */
  retry: { attempt: number; max: number; status_code: number | null; at: string; empty?: boolean } | null;
  /**
   * 主 Agent 当前在做什么（UIUX 增量评审 P0-D）：思考 / 写回复 / 执行工具 / 重试，及进入该阶段的时刻；
   * heartbeat_at = 引擎最近一次有任何事件（含思考）的时刻——界面据此区分“在忙但还没有可显示的东西”与“真的没动静”。
   */
  activity: { phase: ActivityPhase | null; since: string | null; tool: string | null; heartbeat_at: string | null };
  /** 主 Agent 正在进行的这一段思考（V56 D-540）：只留末尾一截给界面流式显示；这一段结束即为 null，全文走 run.thought 事件。 */
  thought: { text: string; chars: number; started_at: string } | null;
}

/** 一段结束了的思考（V56 D-540）：原文（代号形态）、总字数、起止。 */
export interface ThoughtDone {
  text: string;
  chars: number;
  started_at: string;
  duration_ms: number;
}
/** 快照里只带末尾这么多字；一段思考最多留这么多字（超出的留开头和最后，中间省略）。 */
export const THOUGHT_LIVE_CHARS = 6_000;
export const THOUGHT_MAX_CHARS = 20_000;
const THOUGHT_HEAD_CHARS = 6_000;
/** 想得太长：留开头和最后（界面滚动显示的始终是最新一段，留下来的也看得到它怎么开头、怎么收尾）。 */
const trimThought = (head: string, tail: string, chars: number): string => {
  const cut = chars - head.length - tail.length;
  return cut > 0 ? `${head}\n\n（中间省略 ${cut} 字）\n\n${tail}` : head + tail;
};
/** 这些事件说明主 Agent 这一段思考结束了。 */
const THOUGHT_ENDS: ReadonlySet<string> = new Set(["assistant.delta", "tool.call.started", "turn.step.completed", "turn.ended"]);

export type ActivityPhase = "thinking" | "writing" | "tool" | "retrying";
/** 心跳单独推送的最短间隔（只有心跳变化时不必每条流式事件都推一次快照）。 */
export const HEARTBEAT_PUSH_MS = 15_000;

export const PROGRESS_LIMITS = Object.freeze({ todo: 30, todoTitle: 120, description: 200, tasks: 16, notes: 5, note: 1_000, noteTitle: 120, skills: 8 });
/** 等待返回结果的方法模板调用上限。 */
const PENDING_SKILLS_MAX = 16;

const str = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");

/** 里程碑：进入执行态时间线（账本）的事件，只含编号、状态与计数，不含模型生成的文字。 */
export interface ProgressMilestone {
  type: "run.compaction" | "run.skill";
  payload: Record<string, unknown>;
}

export class ProgressTracker {
  private readonly p: RunProgress = {
    todo: [],
    tasks: [],
    notes: [],
    compaction: { count: 0, running: false, blocked: false, last_at: null, tokens_before: null, tokens_after: null },
    skills: [],
    retry: null,
    activity: { phase: null, since: null, tool: null, heartbeat_at: null },
    thought: null,
  };
  /** 正在进行的这一段思考的全文（封顶）与起点。 */
  private open: { head: string; tail: string; chars: number; at: number } | null = null;
  private lastBeatPush = 0;
  /** 受信的方法模板名（已验签清单）；不在清单内的名字不记（模型可能拼错或编造）。 */
  private readonly trustedSkills: ReadonlySet<string>;
  /** 已发起、尚未返回的方法模板调用（工具调用 ID → 模板名）。 */
  private readonly pendingSkills = new Map<string, string>();
  /** 进行中的上下文整理的触发方式（started 时记下，completed 时带出）。 */
  private compactionTrigger: "manual" | "auto" | null = null;
  constructor(trustedSkills: ReadonlySet<string> = new Set()) {
    this.trustedSkills = trustedSkills;
  }

  snapshot(): RunProgress {
    return structuredClone(this.p);
  }

  /** 应用一条引擎事件；返回 { changed（过程内容变化）, beat（阶段变化或到了心跳推送间隔）, milestone, thought（刚结束的一段思考） }。 */
  apply(type: string, payload: Record<string, any>, now = new Date()): { changed: boolean; beat: boolean; milestone?: ProgressMilestone; thought?: ThoughtDone } {
    const thought = this.think(type, payload, now);
    const r = this.applyContent(type, payload, now);
    return { ...r, changed: r.changed || thought.changed, ...(thought.done ? { thought: thought.done } : {}), beat: this.touch(type, payload, now) };
  }

  /** 思考（V56 D-540）。请求重试时这一步会从头来，没写完的这段不留。 */
  private think(type: string, payload: Record<string, any>, now: Date): { changed: boolean; done?: ThoughtDone } {
    if (type === "thinking.delta") {
      if (typeof payload.delta !== "string" || payload.delta === "") return { changed: false };
      this.open ??= { head: "", tail: "", chars: 0, at: now.getTime() };
      this.open.chars += payload.delta.length;
      const room = Math.max(0, THOUGHT_HEAD_CHARS - this.open.head.length);
      this.open.head += payload.delta.slice(0, room);
      this.open.tail = (this.open.tail + payload.delta.slice(room)).slice(-(THOUGHT_MAX_CHARS - THOUGHT_HEAD_CHARS - 40));
      this.p.thought = { text: (this.open.tail.length >= THOUGHT_LIVE_CHARS ? this.open.tail : this.open.head + this.open.tail).slice(-THOUGHT_LIVE_CHARS), chars: this.open.chars, started_at: new Date(this.open.at).toISOString() };
      return { changed: true };
    }
    if (!this.open || (type !== "turn.step.retrying" && !THOUGHT_ENDS.has(type))) return { changed: false };
    const o = this.open;
    this.open = null;
    this.p.thought = null;
    const text = trimThought(o.head, o.tail, o.chars).trim();
    if (type === "turn.step.retrying" || !text) return { changed: true };
    return { changed: true, done: { text, chars: o.chars, started_at: new Date(o.at).toISOString(), duration_ms: Math.max(0, now.getTime() - o.at) } };
  }

  /** 心跳与阶段：阶段变化即算变化；只有心跳时按 HEARTBEAT_PUSH_MS 节流。 */
  private touch(type: string, payload: Record<string, any>, now: Date): boolean {
    const a = this.p.activity;
    const at = now.toISOString();
    a.heartbeat_at = at;
    let changed = false;
    if (now.getTime() - this.lastBeatPush >= HEARTBEAT_PUSH_MS) changed = true;
    let next: ActivityPhase | null | undefined;
    let tool: string | null = null;
    if (type === "turn.started" || type === "turn.step.started" || type === "thinking.delta" || type === "tool.result") next = "thinking";
    else if (type === "assistant.delta") next = "writing";
    else if (type === "tool.call.started") {
      next = "tool";
      tool = str(payload.name, 40) || null;
    } else if (type === "turn.step.retrying") next = "retrying";
    else if (type === "turn.ended") next = null;
    if (next !== undefined && (next !== a.phase || tool !== a.tool)) {
      a.phase = next;
      a.tool = next === "tool" ? tool : null;
      a.since = next === null ? null : at;
      changed = true;
    }
    if (changed) this.lastBeatPush = now.getTime();
    return changed;
  }

  private applyContent(type: string, payload: Record<string, any>, now: Date): { changed: boolean; milestone?: ProgressMilestone } {
    const at = now.toISOString();
    switch (type) {
      case "tool.call.started": {
        const args = (payload.args ?? {}) as Record<string, unknown>;
        if (payload.name === "TodoList" && Array.isArray(args.todos)) {
          this.p.todo = args.todos.slice(0, PROGRESS_LIMITS.todo).flatMap((t) => {
            const title = str((t as { title?: unknown })?.title, PROGRESS_LIMITS.todoTitle).trim();
            const s = (t as { status?: unknown })?.status;
            return title ? [{ title, status: s === "in_progress" || s === "done" ? s : "pending" }] : [];
          });
          return { changed: true };
        }
        if (payload.name === "NotifyUser") {
          // 上游工具说明要求约 1000 字以内（复核 S5B-02）：超出部分截去并注明，不静默丢字
          // 入参可带一行标题（上游要求约 60 字以内）：标题截到 PROGRESS_LIMITS.noteTitle 后与正文合成一条，总长仍受 note 上限约束
          const body = typeof args.message === "string" ? args.message : typeof args.text === "string" ? args.text : "";
          const title = str(args.title, PROGRESS_LIMITS.noteTitle).trim();
          const raw = title && body.trim() ? `${title}：${body}` : title || body;
          const text = (raw.length > PROGRESS_LIMITS.note ? `${raw.slice(0, PROGRESS_LIMITS.note - 8)}…（已截断）` : raw).trim();
          if (!text) return { changed: false };
          this.p.notes = [...this.p.notes, { at, text }].slice(-PROGRESS_LIMITS.notes);
          return { changed: true };
        }
        if (payload.name === "Skill") {
          // 只记下待返回的调用：成功返回后才算“已按方法模板执行”（复核 B4-B01）
          const name = str(args.skill, 80);
          const callId = str(payload.toolCallId, 200);
          if (!callId || !this.trustedSkills.has(name) || this.p.skills.includes(name)) return { changed: false };
          if (this.pendingSkills.size >= PENDING_SKILLS_MAX) this.pendingSkills.delete(this.pendingSkills.keys().next().value!);
          this.pendingSkills.set(callId, name);
          return { changed: false };
        }
        return { changed: false };
      }
      case "tool.result": {
        const callId = str(payload.toolCallId, 200);
        const name = callId ? this.pendingSkills.get(callId) : undefined;
        if (name === undefined) return { changed: false };
        this.pendingSkills.delete(callId);
        const failed = payload.isError === true || (payload.output as { isError?: unknown } | null | undefined)?.isError === true;
        if (failed || this.p.skills.includes(name)) return { changed: false };
        this.p.skills = [...this.p.skills, name].slice(0, PROGRESS_LIMITS.skills);
        return { changed: true, milestone: { type: "run.skill", payload: { skill: name } } };
      }
      case "compaction.started":
        this.p.compaction.running = true;
        this.compactionTrigger = payload.trigger === "manual" || payload.trigger === "auto" ? payload.trigger : null;
        return { changed: true };
      case "compaction.completed": {
        const r = (payload.result ?? {}) as { tokensBefore?: unknown; tokensAfter?: unknown; droppedCount?: unknown };
        const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
        const c = this.p.compaction;
        c.running = false;
        c.blocked = false;
        c.count += 1;
        c.last_at = at;
        c.tokens_before = num(r.tokensBefore);
        c.tokens_after = num(r.tokensAfter);
        const trigger = this.compactionTrigger;
        this.compactionTrigger = null;
        // 摘要正文不出宿主（可能含材料原文）
        return { changed: true, milestone: { type: "run.compaction", payload: { event: "completed", trigger, tokens_before: c.tokens_before, tokens_after: c.tokens_after, dropped: num(r.droppedCount), count: c.count } } };
      }
      // compaction.blocked 是“本步等整理完成再继续”，不是失败（上游 fullCompactionService.beforeStep：shouldBlock → 等待压缩）；
      // 2026-10-14 压缩验收取证：事件顺序为 started → blocked → completed。此前把它当失败，时间线会提示律师“拆小任务”且丢掉触发方式
      case "compaction.blocked":
        this.p.compaction.running = true;
        this.p.compaction.blocked = true;
        return { changed: true };
      // 整理失败不是事件，而是回合错误（错误码 compaction.failed / compaction.unable），经任务错误如实提示
      case "compaction.cancelled":
        this.p.compaction.running = false;
        this.p.compaction.blocked = false;
        this.compactionTrigger = null;
        return { changed: true, milestone: { type: "run.compaction", payload: { event: "cancelled", count: this.p.compaction.count } } };
      case "task.started":
      case "background.task.started":
      case "task.terminated":
      case "background.task.terminated": {
        const info = (payload.info ?? {}) as { taskId?: unknown; kind?: unknown; description?: unknown; status?: unknown };
        const id = str(info.taskId, 80);
        if (!id || info.kind === "question") return { changed: false };
        const status: TaskStatus = info.status === "running" ? "running" : info.status === "completed" ? "done" : info.status === "killed" ? "stopped" : "failed";
        const kind = info.kind === "process" ? "bash" : "other";
        const existing = this.p.tasks.find((t) => t.id === id);
        if (existing) existing.status = status;
        else if (this.p.tasks.length < PROGRESS_LIMITS.tasks) this.p.tasks.push({ id, kind, description: str(info.description, PROGRESS_LIMITS.description), status });
        else return { changed: false };
        return { changed: true };
      }
      case "turn.step.retrying": {
        this.p.retry = {
          attempt: typeof payload.nextAttempt === "number" ? payload.nextAttempt : 0,
          max: typeof payload.maxAttempts === "number" ? payload.maxAttempts : 0,
          status_code: typeof payload.statusCode === "number" ? payload.statusCode : null,
          at,
          ...(payload.errorName === "APIEmptyResponseError" ? { empty: true } : {}),
        };
        return { changed: true };
      }
      case "turn.step.completed":
        if (this.p.retry === null) return { changed: false };
        this.p.retry = null;
        return { changed: true };
      default:
        return { changed: false };
    }
  }
}

/**
 * 工具行上的一小段细节（V56 D-540，同原厂“Read foo.docx”）：读的哪份文件、查的哪一条、检索的词。只认下面这几个工具与字段，
 * 都是给律师看的短词；路径只留文件名，方法目录里的不给；联网检索的词不给（改写前的检索式可能带当事人名称，实际发出的内容见数据去向）。
 */
export function toolArg(tool: string, args: unknown, materials: readonly string[] = []): string | null {
  if (!args || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  const word = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim() : "");
  const file = (v: unknown): string => {
    const path = word(v);
    const base = path.split(/[\\/]/).pop() ?? "";
    // 材料在盘上叫 001.txt：换回律师认得的文件名
    const at = /[\\/]materials[\\/](\d{3})\.txt$/.exec(path);
    return /[\\/](?:skills|kap-trusted)[\\/]/.test(path) ? "" : at ? (materials[Number(at[1]) - 1] ?? "") : base;
  };
  const name = tool.replace(/^mcp__legal__/, "").replaceAll("_", ".");
  const out =
    name === "Read" || name === "Write" || name === "Edit" ? file(a.path ?? a.file_path)
    : name === "Grep" ? word(a.pattern).replace(/\\[bsdw][+*]?|[()[\]{}^$\\]/g, "").replaceAll("|", "、")
    : name === "law.get.article" ? `${word(a.law).replace(/^《|》$/g, "")} ${/^\d+$/.test(word(a.article)) ? `第${word(a.article)}条` : word(a.article)}`.trim()
    : name === "materials.read.excerpt" ? word(a.parse_version_id)
    : name === "law.search" ? word(a.query)
    : name === "law.get.version" ? word(a.law).replace(/^《|》$/g, "")
    : "";
  return out ? out.slice(0, 80) : null;
}
