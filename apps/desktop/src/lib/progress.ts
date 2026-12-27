/**
 * 执行态的过程信息（Kimi Code 增量核查 K7-P）：把内核交来的过程快照变成律师看得懂的几行字。纯函数，可单测。
 * 文字是令牌形态，由调用方渲染时还原代号。
 */
import type { RunEvent, RunProgress } from "../api.ts";
import { lawyerWords } from "./lawyer-words.ts";

export interface ProgressViewModel {
  /** 模型重试中（取代“正在处理…”的说明）。 */
  retry: string | null;
  /** 第几次重试（界面据此在第 3 次起显示“停止，稍后再试”）。 */
  retryAttempt?: number;
  todo: { title: string; done: number; total: number; /** 做出来的东西和清单对不上：不写几分之几 */ stale?: true; items: { mark: string; text: string; state: "done" | "doing" | "todo" }[] } | null;
  tasks: { title: string; items: string[] } | null;
  /** 进展通知（最近 5 条，Markdown 文字）。 */
  notes: { text: string }[];
  compaction: string | null;
}

/** “下面提交审批”“计划写好了，请批准”：计划批过以后这句就是旧话，挂在“等你确认论点”上面会让人以为又要批一次（V56 第九轮界面评审 T13）。 */
const WAITS_PLAN = /提交(?:计划)?(?:审批|批准)|批准(?:后|之后|以后)|供(?:你|您|律师)?(?:批准|审批)|(?:等|待|请)(?:你|您|律师)?(?:批准|审批)/;

const NOTE_MS = 120_000;
export function progressView(p: RunProgress | null | undefined, o: { /** 现在有没有等批的计划；不知道就不传 */ planPending?: boolean; now?: number; /** 已经交出来的文件数 */ files?: number } = {}): ProgressViewModel {
  const empty: ProgressViewModel = { retry: null, todo: null, tasks: null, notes: [], compaction: null };
  if (!p) return empty;
  const vm = { ...empty };
  if (p.retry) {
    const of = p.retry.max > 0 ? `（第 ${p.retry.attempt}/${p.retry.max} 次）` : "";
    // v9.4（U1 §3.5 #9）：短句；第 3 次起界面另给“停止，稍后再试”按钮（retryStoppable）
    vm.retry = p.retry.empty ? `这一步想得太长、没写出结果，正在换简短的想法重来${of}。已完成的部分不会丢。` : `AI 服务暂时没有回应，正在重试${of}。已完成的部分不会丢。`;
    vm.retryAttempt = p.retry.attempt;
  }
  if (p.todo.length > 0) {
    // 后面的步骤已经做完了，前面没勾的照进度算数（助手常常只勾最后动的那一步，V57 第五轮界面评审该改 4），
    // 但不替它打勾：“核对法条原文”没做就不能显示成做过（架构第十一轮）
    // 后一步也在做的，前一步就是做完了没勾（一次只做一步）；单独在做的那一步，哪怕后面有做完的，也是真在做
    const doing = p.todo.reduce((k, t, i) => (t.status === "in_progress" ? i : k), -1);
    const todo = p.todo.map((t, i) => (t.status === "in_progress" && i < doing ? { ...t, status: "done" as const } : t));
    const last = todo.reduce((k, t, i) => (t.status !== "pending" ? i : k), -1);
    const done = todo.filter((t, i) => t.status === "done" || (t.status === "pending" && i < last)).length;
    // 表都交出来了，清单还停在第一步：助手没有更新它，写“0/7”只会让人以为没在动
    const stale = done === 0 && (o.files ?? 0) > 0;
    vm.todo = {
      title: stale ? "助手的工作清单" : `助手的工作清单（${done}/${todo.length}）`,
      done,
      total: todo.length,
      ...(stale ? { stale: true as const } : {}),
      items: todo.map((t) => ({ mark: t.status === "done" ? "✓" : t.status === "in_progress" ? "●" : "○", text: lawyerWords(t.title), state: t.status === "done" ? "done" : t.status === "in_progress" ? "doing" : "todo" })),
    };
  }
  const bg = p.tasks.filter((t) => t.status === "running");
  if (bg.length > 0) vm.tasks = { title: `正在计算（${bg.length}）`, items: bg.map((t) => (t.description && lawyerWords(t.description)) || (t.kind === "bash" ? "本机计算" : "计算")) };
  // 只留最新一条，过了两分钟收起：第 3 分钟说的话挂在“正在思考”后面，读起来像刚发生（V57 第四轮界面评审该改 4）
  vm.notes = p.notes.slice(-1).filter((n) => (o.planPending !== false || !WAITS_PLAN.test(n.text)) && !((o.now ?? Date.now()) - Date.parse(n.at) > NOTE_MS)).map((n) => ({ text: lawyerWords(n.text) }));
  if (p.compaction.blocked) vm.compaction = "对话较长，助手先把前面的内容整理成摘要，整理完自动继续…";
  else if (p.compaction.running) vm.compaction = "对话较长，助手正在把前面的内容整理成摘要…";
  else if (p.compaction.count > 0) vm.compaction = `对话较长，助手已把前面的内容整理成摘要继续工作（第 ${p.compaction.count} 次）。材料原文仍在，结论请以引用的原文为准。`;
  return vm;
}

/** 有没有值得显示的过程信息（空快照不渲染面板）。 */
/** 过程面板有没有内容可放（v9.4：重试提示只在时间线里显示，不再单独撑起一个空面板——U1 截图 u1-46 的“空白长条”）。 */
export function hasProgress(vm: ProgressViewModel): boolean {
  return Boolean(vm.todo || vm.tasks || vm.notes.length || vm.compaction);
}

/** 重试到第 3 次起，给律师一个“停止，稍后再试”的出口。纯函数。 */
export function retryStoppable(vm: ProgressViewModel): boolean {
  return !!vm.retry && (vm.retryAttempt ?? 0) >= 3;
}

/** 过程快照里需要还原代号的文字（面板渲染的每一段模型文字都必须在其中——复核 B4-B03 用例核对）。 */
export function progressTexts(p: RunProgress | null | undefined): string[] {
  if (!p) return [];
  return [
    ...p.todo.map((t) => t.title),
    ...p.tasks.map((t) => t.description),
    ...p.notes.map((n) => n.text),
    ...(p.thought ? [p.thought.text] : []),
  ];
}

/**
 * 过程快照的“活动键”（复核 B4-B20）：内容相同的两份快照得到相同的键。界面每秒轮询都会反序列化出新对象，
 * 静默看门狗按引用判断“有进展”会被每秒重置；按内容取键才只在过程真的变化时计为活动。
 */
export function progressActivityKey(p: RunProgress | null | undefined): string {
  if (!p) return "";
  // 心跳单独计（engineHeartbeatMs）：它表示“引擎还活着”，不等于“有了律师能看到的新进展”
  const { activity, thought, ...rest } = p;
  return JSON.stringify({ ...rest, thought: thought ? [thought.started_at, thought.chars] : null, phase: activity?.phase ?? null, since: activity?.since ?? null, tool: activity?.tool ?? null });
}

/**
 * 合并一次轮询得到的过程快照（复核 S6B-01）：内容不变时保留原对象（避免每秒重渲染），但心跳一律取新快照的——
 * 曾经连心跳一起丢掉，长时间思考时看门狗读到的永远是旧心跳。
 */
export function mergeProgress(prev: RunProgress | null, next: RunProgress | null): { progress: RunProgress | null; heartbeatMs: number } {
  return { progress: progressActivityKey(prev) === progressActivityKey(next) ? prev : next, heartbeatMs: engineHeartbeatMs(next) };
}

/**
 * 何时提示“已经有一阵子没有新进展”（复核 S6B-03）：一般 90 秒；正在执行工具（运行代码、读大文件）时工具本身不发事件，
 * 而执行域另有硬时限，放宽到 10 分钟，期间显示阶段行与已用时间。
 */
export function stallThresholdMs(p: RunProgress | null | undefined): number {
  return p?.activity?.phase === "tool" ? 600_000 : 90_000;
}

/**
 * 本来就长、中间又不出字的两步：独立复核、按意见改稿。写清已经多久、一般多久；曾在复核到第 11 分钟时提示“可以取消后重新运行”，
 * 两分钟后它就交回了意见（V57 第六轮界面评审该改 8）。时长按 2026-12 的 84 次真实复核、79 次改稿量：中位都是 4.7 分钟，九成在 11 分钟以内。
 * 超过 LONG_STEP_MAX 才算可能真断了，回到一般的提示。
 */
const LONG_STEP_MAX = 20 * 60_000;
const LONG_STEPS: readonly { from: string; to: readonly string[]; name: string; usual?: string }[] = [
  { from: "review.fix_started", to: ["review.fix_outcome"], name: "正在按复核意见改稿" },
  { from: "review.started", to: ["review.completed", "review.skipped"], name: "正在独立复核" },
  // 改完到回看结论之间没有别的事件（真实一单隔了 2 分 44 秒），曾在这时劝人“取消后重新运行”（V57 产品负责人评审）
  { from: "review.fix_outcome", to: ["review.followup", "review.fix_started", "review.started"], name: "复核人在回看改得对不对", usual: "一般两三分钟" },
];
export function longStep(events: readonly (Pick<RunEvent, "type" | "created_at"> & { payload?: unknown })[], now: number): string | null {
  for (const s of LONG_STEPS) {
    const at = events.filter((e) => e.type === s.from).at(-1);
    if (!at) continue;
    const from = Date.parse(at.created_at);
    if (events.some((e) => s.to.includes(e.type) && Date.parse(e.created_at) >= from)) continue;
    // 复核完又改、改完又核的，说的是这一趟：写明是第几次，免得看着像时间倒回去了
    const nth = events.filter((e) => e.type === s.from).length;
    const min = Math.floor((now - from) / 60_000);
    if (!Number.isFinite(min) || now - from > LONG_STEP_MAX) return null;
    // 只改了几处的一轮：只核这几处，几秒到半分钟
    if (s.from === "review.started" && (at.payload as { small?: unknown } | undefined)?.small === true) return min > 0 ? null : "正在核对改过的这几处（一般不到一分钟）";
    return `${s.name}${nth > 1 ? `（第 ${nth} 次）` : ""}${min > 0 ? `，已经 ${min} 分钟` : ""}（${s.usual ?? "一般 5 分钟左右，文件多的要十来分钟"}）`;
  }
  return null;
}

/** 除去等人回答，做了多久（与内核算“预计多久”同一口径）。 */
export function workedMs(events: readonly Pick<RunEvent, "type" | "created_at">[], now: number): number {
  let ms = 0;
  events.forEach((e, i) => {
    if (/^(?!.*(answered|resolved|decided|confirmed|expired|_auto)).*(question|approval|waiting|outline)/i.test(e.type)) return;
    const next = events[i + 1];
    ms += Math.max(0, (next ? Date.parse(next.created_at) : now) - Date.parse(e.created_at));
  });
  return ms;
}
/** 过了开始前说的上限：说明还差什么、大约多久。没有过、或已经在复核改稿（那一行自己会说）时不说。 */
export function overdueText(events: readonly Pick<RunEvent, "type" | "created_at">[], now: number, expect: { low: number; high: number } | null): string | null {
  if (!expect || workedMs(events, now) < expect.high * 60_000) return null;
  if (events.some((e) => e.type === "review.started")) return `比预计的 ${expect.high} 分钟久：正在按复核意见收尾。已写好的在右边“成果”里，可以先看。`;
  return `比预计的 ${expect.high} 分钟久：写完以后还有核对和独立复核，一般再要 10 到 20 分钟。已写好的在右边“成果”里，可以先看。`;
}

/** 静默时长：界面进展与引擎心跳中较新者到现在的间隔。 */
export function silenceMs(now: number, lastActivity: number, heartbeatMs: number): number {
  return now - Math.max(lastActivity, heartbeatMs);
}

/** 引擎最近一次心跳的时刻（毫秒）；没有心跳返回 0。 */
export function engineHeartbeatMs(p: RunProgress | null | undefined): number {
  const t = p?.activity?.heartbeat_at ? Date.parse(p.activity.heartbeat_at) : NaN;
  return Number.isFinite(t) ? t : 0;
}

function elapsedText(ms: number): string {
  const sec = Math.floor(ms / 1000);
  return sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${String(sec % 60).padStart(2, "0")} 秒`;
}

/**
 * 阶段行（UIUX 增量评审 P0-D）：取代笼统的“正在处理…”。同一阶段超过 30 秒时带上已用时间，让律师知道它还在做、做了多久。
 * 重试另有提示（progressView.retry），这里返回 null；没有阶段信息（旧内核）也返回 null。
 */
export function phaseLine(p: RunProgress | null | undefined, now: number, label: (tool: string) => string): string | null {
  const a = p?.activity;
  if (!a?.phase || a.phase === "retrying") return null;
  // 没登记律师用语的工具不显示英文原名（复核 S6B-10）
  const named = a.tool ? label(a.tool) : "";
  const what = a.phase === "thinking" ? "正在思考下一步" : a.phase === "writing" ? "正在写" : `正在执行：${named && !/^[\x00-\x7f]+$/.test(named) ? named : "一个步骤"}`;
  const since = a.since ? Date.parse(a.since) : NaN;
  return Number.isFinite(since) && now - since >= 30_000 ? `${what}（已 ${elapsedText(now - since)}）` : `${what}…`;
}
