/**
 * 业务运行时 API（v9 第 04 篇 §3.3：界面、App、IM 只见这一层；kap-server 只由宿主经 KapClient 访问）。
 *
 *   POST /runtime/runs                 startRun   {matter_id, goal, mode, plan_first, preauthorized}   + 网关注入的来源
 *   GET  /runtime/runs/{id}/events     events     断线续读（after=seq）
 *   POST /runtime/runs/{id}/answers    answer     {question_id, answers, expected_state_version}         + 网关注入的来源
 *   POST /runtime/approvals/{id}       approve    {decision, object_hash, nonce, scope: once|task}       + 网关注入的批准人
 *   POST /runtime/runs/{id}/cancel     cancel     {reason, expected_state_version}                       + 网关注入的来源
 *   GET  /runtime/runs/{id}/artifacts  artifacts  文件历史（映射 ArtifactVersion 由内核负责）
 *   POST /runtime/runs/{id}/rollback   rollback   （G1：引擎 undo 映射为业务版本回滚——未开放）
 *   GET  /runtime/capabilities         capabilities 本设备执行域与已开放能力（能力账本视图）
 *
 * 信任边界（审查 S2-04/S2-05）：
 * - 运行的策略输入（数据级别、四项依据、抓取白名单、可预授权范围、预算上限、律所模式上限、用途）由内核按事项与策略版本提供
 *   （`matterPolicy`），**不取自请求体**；缺失时按最严处理（L3b、依据未齐、无白名单、无预授权、手动档）；
 * - 渠道与批准人由业务网关依据传输层身份注入（`RequestOrigin`），不取自请求体；
 * - 实际模式 = min(界面请求, 律所上限, 渠道上限)；引擎侧权限模式固定 manual（engine-config.ts）。
 *
 * 运行生命周期（审查 S2-01）：主 Agent 回合结束后，只有当会话空闲、没有运行中的后台任务、没有活动的目标时才判终态；
 * 终态之后若引擎再起回合（后台通知等），宿主立即中止它（会话已解绑，不允许再出站）。
 * 运行记录在宿主内存中；持久化与“重启后不丢问题”由内核侧任务记录承担（引擎内审批与提问队列是进程级内存）。
 */
import { articleLookupOnly } from "@zr-legal/research-contract";
import type { MatterKeyRing } from "@zr-legal/at-rest";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveAgentOutcome, sleptBetween } from "@zr-legal/domain";
import { FileBroker } from "@zr-legal/file-broker";
import { argsHash, type ManifestRegistry, type RunMode } from "@zr-legal/host-policy";
import type { EngineTaskInfo, EventEnvelope } from "../vendor/kap-embed/kap-embed.mjs";
import { capabilityLedger, type CapabilityRow, type DeviceFacts } from "./capabilities.ts";
import { MAIN_CONTEXT, MAIN_MODEL, MODEL_ID_RE, sanitizeTaskModel, type TaskModelSpec } from "./engine-config.ts";
import { UNAVAILABLE_DOMAIN, type ExecDomainFactory, type ExecutionDomain } from "./exec-router.ts";
import type { EgressAuthority, ModelBinding } from "./host-egress.ts";
import { continuePrompt, cutShort, joinCut } from "./cut-answer.ts";
import { invalidRequest } from "./invalid-request.ts";
import { KapError, type KapAnswer } from "./kap-client.ts";
import { MatterEngine } from "./matter-engine.ts";
import type { PathNames } from "./path-names.ts";
import { HostPolicy, MAIN_AGENT, RESEARCH_START, ONCE_ONLY_REASONS, effectiveMode, type Channel, type DataLevel, type PolicyDecisionRecord, type Preauthorization } from "./policy.ts";
import { toolArg, ProgressTracker, type RunProgress } from "./progress.ts";

export class RuntimeError extends Error {
  readonly code: "validation" | "not_found" | "conflict" | "forbidden" | "unavailable";
  constructor(code: RuntimeError["code"], message: string) {
    super(message);
    this.name = "RuntimeError";
    this.code = code;
  }
}

export interface MatterLayout {
  homeDir: string;
  materialsDir: string;
  workDir: string;
  trustedDir?: string | undefined;
  legalMcpTools?: readonly string[];
  /** 落盘加密的事项密钥环（审计 S3 第 1 步；开发形态可缺省）。 */
  keyring?: MatterKeyRing | undefined;
}

/** 内核按事项记录与律所策略版本给出的运行策略输入（不来自请求方）。 */
export interface MatterPolicy {
  dataLevel: DataLevel;
  basisComplete: boolean;
  fetchAllowlist: readonly string[];
  /** 律所策略允许律师在“自动”档开始时预授权的范围。 */
  allowedPreauthorizations: readonly Preauthorization[];
  budget: { maxToolCalls: number };
  maxMode: RunMode;
  /** 运行用途（由方法包/任务意图决定）。 */
  purpose: string;
}

/** 缺少事项策略时的最严默认（失败关闭）。 */
export const STRICTEST_MATTER_POLICY: MatterPolicy = Object.freeze({
  dataLevel: "L3b",
  basisComplete: false,
  fetchAllowlist: [],
  allowedPreauthorizations: [],
  budget: { maxToolCalls: 50 },
  maxMode: "manual",
  purpose: "legal_analysis",
});

/** 业务网关依据传输层身份注入的请求来源（不取自请求体）。 */
export interface RequestOrigin {
  channel: Channel;
  userId: string;
  deviceId?: string | undefined;
  /** 远程渠道批准时的设备签名（对审批载荷签名）。 */
  deviceSignature?: string | undefined;
}

export interface RuntimeDeps {
  /** 落盘加密（审计 S3）：宿主是否按事项下发的密钥加密引擎会话与事件日志（能力账本如实显示）。 */
  atRestActive?: () => boolean;
  /** 事项目录（内核给定；宿主不自行决定路径）。 */
  matterLayout(matterId: string): MatterLayout;
  /** 事项的运行策略输入（内核按事项与策略版本给出）；null = 最严默认。 */
  matterPolicy?(matterId: string): MatterPolicy | null;
  /** 为运行签发模型令牌（绑定任务、尝试与纪元；闸门/内核逐次复核）。 */
  modelToken(run: { runId: string; matterId: string; sessionId: string }): string;
  /** 事项工具令牌；null = 本事项不提供法律 MCP。 */
  toolsToken(matterId: string): string | null;
  /** 远程渠道批准的设备签名验证（G2 设备中继接入）；未提供 = 远程渠道一律不能批准。 */
  verifyDeviceApproval?(
    approver: RequestOrigin,
    payload: { approvalId: string; objectHash: string; nonce: string; decision: "approve" | "reject"; scope: "once" | "task" },
  ): boolean;
  manifests: ManifestRegistry;
  trustedRgPath: string | null;
  /** 固定执行域（测试用）；与 execDomainFactory 二选一。 */
  execDomain?: ExecutionDomain | undefined;
  /** 设备执行域自检失败后的重试基数（毫秒，指数退避至 10 分钟；缺省 30 秒）。 */
  deviceSelftestRetryMs?: number;
  /** 按事项创建执行域（W-core 默认）。 */
  execDomainFactory?: ExecDomainFactory | undefined;
  egressLevel?: DeviceFacts["egress"];
  searchConfigured?: boolean;
  /** 只供测试（上下文压缩验收）：缩小引擎上下文窗口（宿主入口在安装包形态不传）。 */
  testMaxContextSize?: number;
  fetchConfigured?: boolean;
  /** 运行事件出口（内核落库、界面推送）；宿主内另保留内存副本供断线续读。 */
  onRunEvent?: (runId: string, e: RuntimeEvent) => void;
  /**
   * 正在生成的回复（流式，Kimi Code 集成核查 P1-3 / UIUX P0-3）：主 Agent 当前一步的文字尾部（≤ 4,000 字，令牌形态），
   * 至多每 300 ms 一次。只给可信界面实时显示，不进运行事件与事项账本（最终答复另以终态事件交付）。
   */
  onRunText?: (runId: string, text: string) => void;
  /**
   * 过程快照（Kimi Code 增量核查 K7-P）：至多每 300 ms 一次，交内核内存（与流式文字同一口径，不落账本）；里程碑另作运行事件。
   */
  onRunProgress?: (runId: string, progress: RunProgress) => void;
  /**
   * 单次运行的工作时限（含主回合结束后等待会话空闲；**不含**等待律师确认或回答的时间——W1）；内核在 startRun 中下发时以下发值为准。
   * 第 78 批起缺省**不设**固定工作时限（只有总时长 maxWallMs 与停滞判定）：长程任务（尽调材料梳理）按真实进展跑，不被固定 40 分钟截断。
   */
  maxRunMs?: number;
  /** 停滞判定（第 78 批）：不在等律师、引擎与执行域连续这么久没有任何事件即判“卡住”；缺省 20 分钟（内核在 startRun 中下发时以下发值为准）。 */
  stallMs?: number;
  /** 单次运行的总时长上限（含等待律师）；缺省 8 小时 5 分钟（内核在 8 小时判“过期”，宿主为兜底）。 */
  maxWallMs?: number;
  /** 审批卡有效期；缺省 30 分钟。 */
  approvalTtlMs?: number;
  /** 检索式预筛（内核按事项令牌化器与当事人词典计算；W1）。 */
  screenSearch?: (run: { runId: string; matterId: string }, query: string) => Promise<{ needsConfirmation: boolean }>;
  logLevel?: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
}

export interface StartRunRequest {
  run_id?: string;
  matter_id: string;
  goal: string;
  /** 界面请求的运行模式（实际模式取 min(请求, 律所上限, 渠道上限)）。 */
  mode: RunMode;
  /** 材料的文件名（令牌形态，与盘上的 001.txt… 同序）：过程里写“阅读材料 买卖合同.docx”用。 */
  material_names?: readonly string[];
  /** “先出计划”（第 02 篇 §9.3：新用户与开放任务默认开启）；缺省为开启：会话以计划模式开始，计划经业务审批卡确认。 */
  plan_first?: boolean;
  /** 律师在“自动”档开始时选择的预授权范围（与律所允许范围取交集）。 */
  preauthorized?: Preauthorization[];
  /** 本次运行的工作时限（毫秒，不含等待律师；由内核按任务给出，宿主以下发值为准、不超过总时长 maxWallMs；未下发时用 maxRunMs）。 */
  time_limit_ms?: number;
  /** 本次运行的总时长上限（毫秒，含等待律师；由内核按任务给出——宿主另加 5 分钟宽限，让内核先判“过期”）。 */
  wall_limit_ms?: number;
  /** 停滞判定（毫秒，第 78 批）：不在等律师、连续这么久没有任何引擎或执行域事件即判“卡住”收尾（有工具调用在执行时至少 30 分钟）。 */
  stall_ms?: number;
  /**
   * 追问（Kimi Code 集成核查 P1-1）：在本事项引擎里已有的会话上继续（上下文连续），不新建会话。
   * 会话须属于本事项的引擎、当前没有进行中的运行；缺省不进入计划模式。会话编号由内核按上一次运行的记录给出。
   */
  continue_session_id?: string;
  /**
   * 第 66 批（V40）：这次任务用的模型别名（内核按云端目录核过：可用、入口含 task、能力含 tool_use）；缺省 legal/k3。
   * 追问、修改轮由内核按任务记录沿用同一个。
   */
  model?: string;
  /** 所选模型的能力与上下文窗口（取自目录；只用于生成引擎配置的 models 段）。 */
  model_spec?: { capabilities?: string[]; max_context?: number | null; thinking?: "effort" | "toggle" | "none" };
}

export type RuntimeRunStatus = "running" | "waiting_approval" | "waiting_input" | "succeeded" | "partial" | "failed" | "cancelled";
const TERMINAL: ReadonlySet<RuntimeRunStatus> = new Set(["succeeded", "partial", "failed", "cancelled"]);
/**
 * 停滞判定缺省 20 分钟（第 78 批，取代固定 40 分钟工作时限）：出站闸门对单次模型调用另有看门狗（180 秒无响应头、流式 120 秒无数据即断开重发），
 * 引擎遇 429 / 上游故障会重试并发出重试事件——正常在跑的任务至少每几分钟就有事件；20 分钟一条都没有，就是卡住了。
 */
export const DEFAULT_STALL_MS = 20 * 60_000;
/** 有工具调用在执行时（执行域长命令、专业数据库检索）停滞判定至少放宽到 30 分钟。 */
export const TOOL_STALL_MS = 30 * 60_000;
function stallLimitOf(run: { stallMs: number; toolsInFlight: number }): number {
  return run.toolsInFlight > 0 ? Math.max(run.stallMs, TOOL_STALL_MS) : run.stallMs;
}

/** 电脑合盖睡过去的那段时间不算进时限、总时长、等律师答复的期限和“没有动静”：醒来先往后顺延，再判。 */
function wake(run: RunRecord, now: number): void {
  const slept = sleptBetween(run.lastWatchAt, now);
  run.lastWatchAt = now;
  if (slept === 0) return;
  run.deadline += slept;
  run.wallDeadline += slept;
  run.lastActivityAt = Math.min(now, run.lastActivityAt + slept);
  if (run.waitingSince != null) run.waitingSince = Math.min(now, run.waitingSince + slept);
  for (const p of run.approvals.values()) p.expiresAt += slept;
}

export interface RuntimeEvent {
  seq: number;
  at: string;
  type: string;
  payload: Record<string, unknown>;
}

interface PendingApproval {
  approvalId: string;
  runId: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  toolInput: unknown;
  objectHash: string;
  nonce: string;
  expiresAt: number;
  reason: string | null;
  crossBoundary: string | null;
  /** 宿主策略给出的工具分级（渠道确认范围按分级判定：手机只能确认 T4/T5 类）。 */
  grade: string | null;
  taskAllowable: boolean;
  /** 该调用的宿主策略裁决（律师批准后据此放行闸门请求）。 */
  decision: PolicyDecisionRecord | null;
  /** 计划确认：这一次提交的计划全文。 */
  plan?: string;
}

/**
 * 后台命令的完成通知还没开回合（复核 B13-C03 的竞态；v9.3 合并后全量在负载下复现）：引擎先把任务记为完成，
 * 再在几次异步之后把通知送进会话、开一个新的主回合——两者之间会话不忙、也没有在跑的任务，不能在这个空档里落定终态
 * （否则运行按第一个回合的文字收尾，通知回合落在运行之外被中止）。
 * - 后台任务在最近一个主回合结束之后才完成：通知回合必然要来，最多等 15 秒；
 * - 在回合进行中完成：通知多半已并进那个回合，只给回合结束后 1 秒的余量（防两者几乎同时）。
 * 快照不带“通知被压下”的标记，所以都设了上限；被停止的任务不等（取消多由宿主发起，运行已有终态）。
 */
export function backgroundNoticeDue(tasks: readonly Pick<EngineTaskInfo, "status" | "detached" | "endedAt">[], turnStartedAt: number, turnEndedAt: number, now: number): boolean {
  return tasks.some((t) => {
    if (t.detached === false || (t.status !== "completed" && t.status !== "failed" && t.status !== "timed_out") || t.endedAt === null || t.endedAt < turnStartedAt) return false;
    const endedAt = t.endedAt;
    return endedAt > turnEndedAt ? now < endedAt + 15_000 : now < turnEndedAt + 1_000;
  });
}

const WRONG_BY_SYSTEM = "系统自动退回：律师没有看到这一条，也没有拒绝。";
/** 退回这么多次，叫助手不要再发；到上限还在发的，按没有进展停下，不一直花用量。 */
const WRONG_ENOUGH = 5;
const WRONG_STOP = 20;

/**
 * 改过的计划是不是超出了律师定的那几处：逐句比（“需要你决定的事”那一节除外）——多出一句原计划和律师的话里都没有的，或者原来的一句没了、律师又没提到它，就重新出卡。
 * 换个说法不算（六成以上的相邻两字对得上就当是同一句）；同一句里换了数字、立场（承认与否认、提出与不提）、哪一方，律师的话里又没有的，算。
 * “需要你决定的事”那一节本来就要改写，只看有没有塞进别的长句。
 */
const PLAN_DECIDE = /^#{1,3}\s*[^\n]*(?:需要你决定|需要律师决定|待你决定|请你决定|由你决定)[^\n]*\n(?:(?!#{1,3}\s)[^\n]*(?:\n|$))*/gm;
/** 改完计划顺口说的话：“已按你定的改好，下面是改后的计划”“其余照原计划” */
const PLAN_TALK = /^(?:其余|其他|以下|下面|已按|已经按|按你|按律师|根据你)[^，。；\n]{0,16}(?:[，,：:]?(?:其余|其他|以下|下面)[^，。；\n]{0,14})?[：:]?$/;
/** “（律师已定）”“已定：”是在交代结果，不是新内容 */
const PLAN_SETTLED = /[（(【]?(?:律师|你)?已(?:决定|定下|确定|定)[）)】]?[：:]?/g;
const PLAN_FIGURE = /\d[\d,]*(?:\.\d+)?(?:-\d{1,2}-\d{1,2})?\s*(?:万元|元|天|日|个月|[%％])?|[百千万]分之[一二三四五六七八九十]+/g;
const PLAN_STANCE = /不承认|不认可|不同意|不提出|不主张|不起诉|不上诉|不认|不提|不留|不写|承认|认可|否认|同意|放弃|提出|主张|和解|认|提|原告|被告|申请人|被申请人|我方|对方/g;

export function planStrayed(before: string, words: string, after: string): boolean {
  if (!after.trim()) return false;
  const pairs = (t: string): string[] => {
    const f = t.replace(/[\s\p{P}\p{S}]/gu, "");
    return Array.from({ length: Math.max(0, f.length - 1) }, (_, i) => f.slice(i, i + 2));
  };
  const cut = (t: string): string[] => t.split(/[\n。；]/).map((x) => x.replace(/^[\s\d.、)）\-*#|]+/, "").trim()).filter((x) => x && !PLAN_TALK.test(x));
  const has = (...from: string[]): Set<string> => new Set(from.flatMap(pairs));
  const strange = (list: string[], from: Set<string>, least: number, held = 0.6): boolean => list.map(pairs).some((x) => x.length >= least && x.filter((y) => from.has(y)).length < x.length * (x.length < 6 ? held + 0.2 : held));
  const body = (t: string): string => t.replace(PLAN_DECIDE, "");
  const [olds, news] = [cut(body(before)), cut(body(after))];
  const known = has(before, words);
  if (strange(news, known, 3) || strange(cut((after.match(PLAN_DECIDE) ?? []).join("\n").replace(PLAN_SETTLED, "")), known, 3, 0.4) || strange(olds, has(after, words), 6)) return true;
  const figures = (t: string): string[] => (t.match(PLAN_FIGURE) ?? []).map((x) => x.replace(/[,\s]/g, ""));
  const bare = (x: string): string => x.replace(/[^\d.分之百千万一二三四五六七八九十-]/g, "");
  const said = new Set(figures(words).map(bare));
  const wrote = new Set(figures(before).map(bare));
  if (figures(body(after)).map(bare).some((x) => Number(x) > 31 && !wrote.has(x) && !said.has(x))) return true;
  const count = (list: string[]): Map<string, number> => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  for (const now of news) {
    const g = pairs(now);
    const near = olds.map((o) => ({ o, n: shareOf(g, pairs(o)) })).sort((x, y) => y.n - x.n)[0];
    if (!near || near.n < 0.6) continue;
    // 数字只看多出来的；立场和哪一方，多了少了都看
    const [f0, f1] = [count(figures(near.o).map(bare)), count(figures(now).map(bare))];
    if ([...f1].some(([x, n]) => n > (f0.get(x) ?? 0) && !said.has(x))) return true;
    const [s0, s1] = [count(near.o.match(PLAN_STANCE) ?? []), count(now.match(PLAN_STANCE) ?? [])];
    if ([...new Set([...s0.keys(), ...s1.keys()])].some((k) => (s0.get(k) ?? 0) !== (s1.get(k) ?? 0) && !words.includes(k))) return true;
  }
  return false;
}
/** 两句有多像（相邻两字，占长的那一句的几成）。 */
function shareOf(a: readonly string[], b: readonly string[]): number {
  const have = new Set(b);
  return a.length && b.length ? a.filter((x) => have.has(x)).length / Math.max(a.length, b.length) : 0;
}

/** 律师同意计划、又定下了几处时，送回给模型的话。 */
const planDecided = (words: string): string =>
  `律师同意按这个计划做，并定下了下面几处，以此为准：\n${words}\n把这几处改进计划（别的不动），随即再提交一次计划：会直接批准，不用等，也不要再就这几处提问。`;

interface RunRecord {
  /** 律师在计划卡上同意了计划、又定下了几处（V56 第八轮界面评审 S9）：改进计划后再提交的那一次直接批准，不再出卡 */
  planAgreed?: { plan: string; words: string } | undefined;
  runId: string;
  matterId: string;
  sessionId: string;
  promptId: string;
  userId: string;
  status: RuntimeRunStatus;
  stateVersion: number;
  mode: RunMode;
  channel: Channel;
  events: RuntimeEvent[];
  approvals: Map<string, PendingApproval>;
  questions: Set<string>;
  turnId: number | null;
  mainTurnOpen: boolean;
  /** 最近一个主回合开始、结束的时刻（宿主时钟；判断后台命令的完成通知是否还没开回合）。 */
  lastTurnStartedAt: number;
  lastTurnEndedAt: number;
  /** 最近一个主回合结束时裁定的结果（会话空闲后才落定为终态）。 */
  pendingOutcome: { status: RuntimeRunStatus; payload: Record<string, unknown> } | null;
  /** 停在半句话处的那次答复：正在让它补完（只补一次）。 */
  cut: { status: RuntimeRunStatus; payload: Record<string, unknown> } | null;
  modelId: string;
  settling: boolean;
  /** 工作时限：进入等待律师时冻结，离开等待时顺延等待时长（W1）。 */
  /** 写得不合格、被系统退回的检索请求次数。 */
  wrongRequests: number;
  deadline: number;
  /** 进入等待律师（确认或回答）的时刻；不在等待时为 null。 */
  waitingSince: number | null;
  /** 最近一次有任何引擎事件或执行域事件的时刻（第 78 批停滞判定；离开等待时也记一次）。 */
  lastActivityAt: number;
  /** 上一次看门狗检查的时刻：隔得太久就是电脑睡过去了 */
  lastWatchAt: number;
  /** 已开始、尚未返回结果的工具调用数（停滞判定在有工具执行时放宽）。 */
  toolsInFlight: number;
  /** 停滞判定阈值（毫秒）。 */
  stallMs: number;
  /** 总时长上限（含等待）。 */
  wallDeadline: number;
  finishReason: string | undefined;
  providerFinishReason: string | undefined;
  assistantText: string;
  /** 当前步骤的文本与最近一个有文本的步骤（最终答复取后者：工具调用前的过程性文字不算作答复；W1 界面联调发现）。 */
  stepText: string;
  /** 这一步里已经随 run.said 交出的字数（V56 D-540：调用工具之前写给律师的话）。 */
  saidChars: number;
  materialNames: readonly string[];
  lastStepText: string;
  modelToken: string;
  watchdog: NodeJS.Timeout | null;
  /** 流式文字的节流定时器（onRunText）。 */
  textTimer: NodeJS.Timeout | null;
  /** 过程快照（K7-P：工作清单、后台任务、上下文整理、方法模板、模型重试）与其节流定时器（onRunProgress）。 */
  progress: ProgressTracker;
  progressTimer: NodeJS.Timeout | null;
  /** 执行域提交中“被整体拒绝或写入失败”的次数（审查 S3-06：有则运行不得判 succeeded）。 */
  commitFailures: number;
}

/**
 * 渠道权限（第 02 篇 §9.6 渠道权限表）：桌面可确认本人事项内全部；Word/WPS 加载项只确认当前文档相关（G0：由加载项发起的运行）；
 * 手机（G2）可回答提问、对跨边界动作作答、确认 T4/T5 类、查看进度与只读预览，且确认须附已登记设备签名；
 * IM、定时、执行器、云端：不能确认、不能作答（转 App 或电脑）。
 */
const CAN_ANSWER: ReadonlySet<Channel> = new Set(["desktop", "office", "mobile"]);
const CAN_VIEW_ARTIFACTS: ReadonlySet<Channel> = new Set(["desktop", "office", "mobile"]);
const CAN_CANCEL: ReadonlySet<Channel> = new Set(["desktop", "office"]);
const MOBILE_CONFIRMABLE_GRADES: ReadonlySet<string> = new Set(["T4", "T5"]);

const decisionKey = (sessionId: string, agentId: string, toolCallId: string) => `${sessionId}\u0000${agentId}\u0000${toolCallId}`;

export class KapRuntime {
  private readonly deps: RuntimeDeps;
  private readonly engines = new Map<string, Promise<MatterEngine>>();
  /** 事项 → 目录短名（引擎打开时定下）。 */
  private readonly names = new Map<string, PathNames>();
  private readonly runs = new Map<string, RunRecord>();
  private readonly runBySession = new Map<string, string>();
  private readonly approvalIndex = new Map<string, string>();
  /** 宿主策略裁决：按（会话, Agent, 调用 ID）存取（审查 S2-03：不按模型给出的调用 ID 全局查）。 */
  private readonly decisions = new Map<string, PolicyDecisionRecord>();
  private readonly unsubscribers: (() => void)[] = [];
  /** 会话 → 当前订阅（追问在同一会话上开新运行时，先摘掉上一运行的订阅：其终态保护会中止新回合）。 */
  private readonly sessionSubs = new Map<string, () => void>();
  /** 正在启动运行的事项（启动过程中有异步步骤：预占防止两个并发启动都通过“一事项一运行”检查）。 */
  private readonly starting = new Set<string>();
  /** 律师已批准的“询问”裁决（检索与抓取经闸门时按此放行）。 */
  private readonly grantedAsks = new WeakSet<PolicyDecisionRecord>();
  /** 已换取过闸门令牌的检索/抓取裁决（每次裁决只换一次）。 */
  private readonly egressConsumed = new WeakSet<PolicyDecisionRecord>();

  constructor(deps: RuntimeDeps) {
    this.deps = deps;
  }

  /** 宿主 HTTP 出口的授权来源（host-egress.ts）：会话 → 运行令牌；事项 → 工具令牌。 */
  readonly authority: EgressAuthority = {
    modelBinding: (sessionId: string): ModelBinding | null => {
      const runId = this.runBySession.get(sessionId);
      const run = runId ? this.runs.get(runId) : undefined;
      if (!run || TERMINAL.has(run.status)) return null;
      const names = this.names.get(run.matterId);
      // 引擎开着才会有模型请求；没有短名就不发，免得把真实路径带出去
      if (!names) return null;
      return { matterId: run.matterId, runId: run.runId, token: run.modelToken, names };
    },
    toolsToken: (matterId: string): string | null => this.deps.toolsToken(matterId),
    /**
     * 检索/抓取（第 04 篇 §5.1）：本事项活动运行中、宿主策略已放行（或律师已批准）、工具调用 ID 与参数摘要都一致、尚未用过的那一次裁决
     * → 该运行的令牌；跨运行歧义即拒绝。模型给出的调用 ID 可能跨回合重复（例如 `functions.WebSearch:0`），所以必须连同参数摘要一起核对。
     */
    toolEgressBinding: (matterId, tool, toolCallId, digest): ModelBinding | null => {
      let pick: { rec: PolicyDecisionRecord; run: RunRecord } | null = null;
      for (const rec of this.decisions.values()) {
        if (rec.toolCallId !== toolCallId || rec.toolName !== tool || rec.egressDigest !== digest || this.egressConsumed.has(rec)) continue;
        if (!(rec.decision === "approve" || (rec.decision === "ask" && this.grantedAsks.has(rec)))) continue;
        const runId = this.runBySession.get(rec.sessionId);
        const run = runId ? this.runs.get(runId) : undefined;
        if (!run || TERMINAL.has(run.status) || run.matterId !== matterId) continue;
        if (pick && pick.run.runId !== run.runId) return null; // 跨运行歧义
        pick ??= { rec, run };
      }
      if (!pick) return null;
      this.egressConsumed.add(pick.rec);
      const decision = `${pick.rec.decision === "ask" ? "ask+approved" : "approve"}:${pick.rec.reason}`;
      return { matterId: pick.run.matterId, runId: pick.run.runId, token: pick.run.modelToken, decision };
    },
  };

  /** 第 66 批：各事项引擎配置里另加的任务模型（内置两项之外）；换了模型时关掉重开引擎（见 engineWithModel）。 */
  private readonly taskModels = new Map<string, TaskModelSpec>();
  /** 云端目录里的 K3（上下文窗口以它为准）；没收到过为 null。 */
  private mainModel: TaskModelSpec | null = null;

  /**
   * 取本事项引擎，并保证可信配置的 models 段里有所选模型：没有（运营新增的别名第一次在本事项用）且本事项没有进行中的运行时，
   * 关掉引擎按新配置重开（会话在盘上，追问照常恢复）。调用方（startRun）已保证同一事项同时只发起一个运行。
   */
  private async engineWithModel(matterId: string, model: TaskModelSpec): Promise<MatterEngine> {
    const engine = await this.engine(matterId);
    const models = (engine.config.config.models ?? {}) as Record<string, { max_context_size?: number }>;
    if (model.id === MAIN_MODEL) {
      // K3：云端目录写的上下文窗口与引擎现用的不同（例如律所网关后面是窗口更小的型号）时，按目录重开；目录没写的用缺省
      const want = model.max_context ?? MAIN_CONTEXT;
      if (this.deps.testMaxContextSize || models[MAIN_MODEL]?.max_context_size === want) return engine;
      this.mainModel = model;
    } else {
      if (model.id in models) return engine;
      this.taskModels.set(matterId, model);
    }
    await this.closeMatterEngine(matterId);
    return this.engine(matterId);
  }

  private engine(matterId: string): Promise<MatterEngine> {
    let e = this.engines.get(matterId);
    if (!e) {
      const layout = this.deps.matterLayout(matterId);
      e = MatterEngine.open({
        matterId,
        homeDir: layout.homeDir,
        materialsDir: layout.materialsDir,
        workDir: layout.workDir,
        trustedDir: layout.trustedDir,
        ...(layout.keyring ? { keyring: layout.keyring } : {}),
        manifests: this.deps.manifests,
        legalMcpTools: layout.legalMcpTools ?? [],
        trustedRgPath: this.deps.trustedRgPath,
        execDomain: this.deps.execDomain,
        execDomainFactory: this.deps.execDomainFactory,
        onExecEvent: (e) => this.onExecEvent(matterId, e),
        execAllowed: () => (this.hasLiveRun(matterId) ? null : "no_live_run"),
        searchConfigured: this.deps.searchConfigured ?? false,
        fetchConfigured: this.deps.fetchConfigured ?? false,
        ...(this.deps.testMaxContextSize ? { testMaxContextSize: this.deps.testMaxContextSize } : {}),
        taskModels: [...(this.mainModel ? [this.mainModel] : []), ...(this.taskModels.has(matterId) ? [this.taskModels.get(matterId)!] : [])],
        onDecision: (r) => this.decisions.set(decisionKey(r.sessionId, r.agentId, r.toolCallId), r),
        ...(this.deps.screenSearch ? { screenSearch: this.deps.screenSearch } : {}),
        ...(this.deps.logLevel ? { logLevel: this.deps.logLevel } : {}),
      });
      this.engines.set(matterId, e);
      e.then((x) => this.names.set(matterId, x.names), () => this.engines.delete(matterId));
    }
    return e;
  }

  /** 本事项是否有进行中的运行（执行域路由的 fencing：审查 S3-07）。 */
  private hasLiveRun(matterId: string): boolean {
    for (const run of this.runs.values()) if (run.matterId === matterId && !TERMINAL.has(run.status)) return true;
    return false;
  }

  /** 执行域事件（排队位置、结束与提交摘要）→ 本事项活动运行的事件流（界面显示排队；G0 同一事项只有一个活动运行）。 */
  private onExecEvent(matterId: string, e: { type: string } & Record<string, unknown>): void {
    if (e.type !== "exec.queued" && e.type !== "exec.finished") return;
    for (const run of this.runs.values()) {
      if (run.matterId !== matterId || TERMINAL.has(run.status)) continue;
      run.lastActivityAt = Date.now();
      const { type, ...payload } = e;
      const commit = (payload as { commit?: { rejected?: number; failed?: number } }).commit;
      if (type === "exec.finished" && commit && ((commit.rejected ?? 0) > 0 || (commit.failed ?? 0) > 0)) run.commitFailures += 1;
      this.push(run, type, payload);
      return;
    }
  }

  private push(run: RunRecord, type: string, payload: Record<string, unknown> = {}): void {
    const e: RuntimeEvent = { seq: run.events.length + 1, at: new Date().toISOString(), type, payload };
    run.events.push(e);
    this.deps.onRunEvent?.(run.runId, e);
  }

  private setStatus(run: RunRecord, status: RuntimeRunStatus): void {
    if (run.status === status || TERMINAL.has(run.status)) return;
    // 等待律师确认或回答的时间不计入工作时限（W1）：进入等待时记下时刻，离开等待时把工作时限顺延等待时长
    const now = Date.now();
    const waiting = status === "waiting_approval" || status === "waiting_input";
    if (waiting && run.waitingSince === null) run.waitingSince = now;
    if (!waiting && run.waitingSince !== null) {
      run.deadline += now - run.waitingSince;
      run.waitingSince = null;
      run.lastActivityAt = now;
    }
    run.status = status;
    run.stateVersion += 1;
  }

  /**
   * 超时判定：总时长上限（含等待）、工作时限（只在内核明确下发时；等待期间冻结），以及停滞（第 78 批）——
   * 不在等律师、引擎与执行域连续 stallMs 没有任何事件（有工具调用在执行时至少 30 分钟）。正常在跑的长任务不会因为“跑得久”被截断。
   */
  private overdue(run: RunRecord, now: number): "run_deadline_exceeded" | "run_wall_deadline_exceeded" | "run_stalled" | null {
    if (now > run.wallDeadline) return "run_wall_deadline_exceeded";
    const active = run.waitingSince == null ? run.deadline : run.deadline + (now - run.waitingSince);
    if (now > active) return "run_deadline_exceeded";
    if (run.waitingSince == null && now - run.lastActivityAt > stallLimitOf(run)) return "run_stalled";
    return null;
  }

  async startRun(
    req: StartRunRequest,
    origin: RequestOrigin,
  ): Promise<{ run_id: string; session_id: string; status: RuntimeRunStatus; mode: RunMode; state_version: number }> {
    if (!req.matter_id || typeof req.goal !== "string" || req.goal.trim().length === 0) throw new RuntimeError("validation", "需要 matter_id 与 goal");
    if (!origin?.channel || !origin.userId) throw new RuntimeError("forbidden", "缺少网关注入的请求来源");
    const policy = this.deps.matterPolicy?.(req.matter_id) ?? STRICTEST_MATTER_POLICY;
    const runId = req.run_id ?? `krun_${randomUUID()}`;
    const prev = this.runs.get(runId);
    if (prev) {
      // 内核重试同一任务（runs.retry 沿用任务编号）：上一次运行已终结（finish 已解绑会话、清理审批与裁决）即换下旧记录；
      // 仍在进行或正在收尾的照旧拒绝（第 4 批复核 B 范围外发现：此前宿主不重启就无法重试失败的任务）
      if (!TERMINAL.has(prev.status) || prev.settling) throw new RuntimeError("conflict", "运行已存在");
      if (prev.textTimer) clearTimeout(prev.textTimer);
      if (prev.progressTimer) clearTimeout(prev.progressTimer);
      this.runs.delete(runId);
    }
    // 审查 S3-16：G0 同一事项同时只运行一个任务——执行域的取消范围、路由 fencing 与事件归属都按事项，入口必须强制
    if (this.hasLiveRun(req.matter_id) || this.starting.has(req.matter_id)) throw new RuntimeError("conflict", "这个事项里还有一个任务在进行，请等它完成或取消后再开始（同一事项同时只运行一个任务）");
    this.starting.add(req.matter_id);
    try {
      return await this.startRunReserved(req, origin, policy, runId);
    } finally {
      this.starting.delete(req.matter_id);
    }
  }

  private async startRunReserved(
    req: StartRunRequest,
    origin: RequestOrigin,
    policy: MatterPolicy,
    runId: string,
  ): Promise<{ run_id: string; session_id: string; status: RuntimeRunStatus; mode: RunMode; state_version: number }> {
    // 第 66 批：所选模型（缺省 K3）；别名格式不对直接拒绝，不静默改用 K3
    const modelId = req.model ?? MAIN_MODEL;
    if (typeof modelId !== "string" || !MODEL_ID_RE.test(modelId)) throw new RuntimeError("validation", "所选模型的编号不合法");
    const engine = await this.engineWithModel(req.matter_id, sanitizeTaskModel(modelId, req.model_spec)!);
    const mode = effectiveMode(req.mode, policy.maxMode, origin.channel);
    const allowed = new Set(policy.allowedPreauthorizations);
    const preauthorized = new Set((req.preauthorized ?? []).filter((p) => allowed.has(p)));
    let session: { id: string };
    if (req.continue_session_id) {
      const sid = req.continue_session_id;
      if (this.runBySession.has(sid)) throw new RuntimeError("conflict", "该会话还有进行中的运行，请等它结束后再追问");
      // 会话只在本事项的引擎里查找（每事项一个引擎与数据根：别的事项的会话在这里不存在）。
      // 接续前一律先恢复（V13 第 38 批真实走查 W7）：宿主重启后会话只在磁盘上，查询（getSession）照样成功，但没有加载进引擎，
      // 随后订阅事件报“session … not found”，律师对重启前的任务追问直接失败。恢复对已在线的会话是幂等的（直接返回在线会话）。
      const found = await engine.kap
        .restoreSession(sid)
        .then(() => engine.kap.getSession(sid))
        .catch(() => null);
      if (!found) throw new RuntimeError("not_found", "上一次的对话记录不存在（可能已清理），请新建任务");
      session = { id: sid };
    } else session = await engine.kap.createSession(engine.workDir, `任务 ${runId.replace(/^[a-z]+_/, "").slice(0, 8)}`); // 会话标题不含任务内容（审计 S3 1-10：标题落盘）
    const run: RunRecord = {
      runId,
      matterId: req.matter_id,
      sessionId: session.id,
      promptId: `p_${randomUUID().replace(/-/g, "")}`,
      userId: origin.userId,
      status: "running",
      stateVersion: 1,
      mode,
      channel: origin.channel,
      events: [],
      approvals: new Map(),
      questions: new Set(),
      turnId: null,
      mainTurnOpen: false,
      lastTurnStartedAt: 0,
      lastTurnEndedAt: 0,
      pendingOutcome: null,
      cut: null,
      modelId,
      settling: false,
      // 工作时限以内核下发为准（复核 S5-B08：内核可调的时限不被宿主缺省值截短）；未下发时用宿主配置，都没有即不设（第 78 批：只看总时长与停滞）
      wrongRequests: 0,
      deadline: Date.now() + (typeof req.time_limit_ms === "number" && req.time_limit_ms > 0 ? Math.min(req.time_limit_ms, this.deps.maxWallMs ?? 8 * 60 * 60_000) : (this.deps.maxRunMs ?? Number.MAX_SAFE_INTEGER / 2)),
      waitingSince: null,
      lastActivityAt: Date.now(),
      lastWatchAt: Date.now(),
      toolsInFlight: 0,
      stallMs: typeof req.stall_ms === "number" && req.stall_ms >= 1_000 ? req.stall_ms : (this.deps.stallMs ?? DEFAULT_STALL_MS),
      wallDeadline: Date.now() + (typeof req.wall_limit_ms === "number" && req.wall_limit_ms > 0 ? req.wall_limit_ms + 5 * 60_000 : (this.deps.maxWallMs ?? 8 * 60 * 60_000 + 5 * 60_000)),
      finishReason: undefined,
      providerFinishReason: undefined,
      assistantText: "",
      stepText: "",
      saidChars: 0,
      materialNames: req.material_names ?? [],
      lastStepText: "",
      modelToken: this.deps.modelToken({ runId, matterId: req.matter_id, sessionId: session.id }),
      watchdog: null,
      textTimer: null,
      progress: new ProgressTracker(engine.skillNames),
      progressTimer: null,
      commitFailures: 0,
    };
    const planFirst = req.plan_first ?? !req.continue_session_id;
    // 先绑定（宿主策略与出口都按会话识别运行），再订阅事件，最后提交提示——不漏事件、不出现未绑定的工具调用
    engine.policy.bindSession(session.id, {
      runId,
      matterId: req.matter_id,
      mode,
      channel: origin.channel,
      purpose: policy.purpose,
      dataLevel: policy.dataLevel,
      basisComplete: policy.basisComplete,
      preauthorized,
      fetchAllowlist: policy.fetchAllowlist,
      budget: { maxToolCalls: policy.budget.maxToolCalls },
      planFirst,
      continued: Boolean(req.continue_session_id),
    });
    this.runs.set(runId, run);
    this.runBySession.set(session.id, runId);
    this.sessionSubs.get(session.id)?.();
    const rawUnsub = await engine.subscribe(session.id, (e) => this.onEngineEvent(run, engine, e));
    let unsubscribed = false;
    const unsub = () => {
      if (unsubscribed) return;
      unsubscribed = true;
      rawUnsub();
    };
    this.sessionSubs.set(session.id, unsub);
    this.unsubscribers.push(unsub);
    this.push(run, "run.started", { session_id: session.id, mode, requested_mode: req.mode, channel: origin.channel, model: modelId, data_level: policy.dataLevel, plan_first: planFirst });
    // 看门狗（审查 S2-15）：总时限与审批有效期主动执行，不依赖主回合结束或有人调用审批接口
    run.watchdog = setInterval(() => void this.watch(run, engine), 1_000);
    run.watchdog.unref();
    // 法律工具没连上就不开工：没有材料、没有法条的回答标成“已完成”，律师会当成查过了（V56 第七轮界面评审 R1，D-598）
    if (engine.hasLegalTools) {
      const t = await engine.kap.ensureTools(session.id, "legal").catch((e: unknown) => ({ status: "failed", reconnected: true, error: (e as Error).message }));
      if (t.status !== "connected") {
        this.finish(run, engine, "failed", { reason: "tools_unavailable", error: t.error ?? t.status });
        throw new RuntimeError("unavailable", "读材料、查法条的工具没有连上，这一次没有开始。请再试一次；还是不行，重新打开应用。");
      }
    }
    try {
      if (planFirst) await engine.kap.enterPlanMode(session.id);
      await engine.kap.prompt(session.id, { text: req.goal, model: modelId, promptId: run.promptId });
    } catch (e) {
      this.finish(run, engine, "failed", { reason: "prompt_rejected", error: (e as Error).message });
      throw e instanceof KapError ? new RuntimeError("unavailable", e.message) : e;
    }
    return { run_id: runId, session_id: session.id, status: run.status, mode, state_version: run.stateVersion };
  }

  private onEngineEvent(run: RunRecord, engine: MatterEngine, e: EventEnvelope): void {
    const p = (e.payload ?? {}) as Record<string, any>;
    // 停滞判定（第 78 批）：任何引擎事件（含思考、上下文整理、模型重试）都算有进展
    run.lastActivityAt = Date.now();
    if (e.type === "tool.call.started") run.toolsInFlight += 1;
    else if (e.type === "tool.result") run.toolsInFlight = Math.max(0, run.toolsInFlight - 1);
    // 终态之后：引擎若再起回合（后台任务通知、目标续跑、定时触发等），立即中止——会话已解绑，不再出站（审查 S2-01）
    if (TERMINAL.has(run.status)) {
      if (e.type === "turn.started") void engine.kap.cancelSession(run.sessionId).catch(() => {});
      return;
    }
    // 不派子任务：不是主助手的动静（它的工具调用宿主策略一律拒绝）不进运行状态、过程和确认卡
    if (typeof p.agentId === "string" && p.agentId !== MAIN_AGENT) return;
    // 过程快照（K7-P）：工作清单、后台任务、上下文整理、方法模板、模型重试；里程碑进时间线
    const progressed = run.progress.apply(e.type, p);
    if (progressed.thought) this.push(run, "run.thought", { ...progressed.thought });
    if (progressed.milestone) this.push(run, progressed.milestone.type, progressed.milestone.payload);
    // 调用工具之前写的话（“先核对管辖，再算违约金”）：和思考、工具一起按先后留在过程里（V56 D-540）；最后一步的正文是答复，不走这里
    if (e.type === "tool.call.started" && run.stepText.length > run.saidChars) {
      const said = run.stepText.slice(run.saidChars).trim();
      run.saidChars = run.stepText.length;
      if (said) this.push(run, "run.said", { text: said.slice(0, 8_000) });
    }
    if ((progressed.changed || progressed.beat) && this.deps.onRunProgress && !run.progressTimer) {
      run.progressTimer = setTimeout(() => {
        run.progressTimer = null;
        if (TERMINAL.has(run.status)) return;
        this.deps.onRunProgress?.(run.runId, run.progress.snapshot());
      }, 300);
      run.progressTimer.unref();
    }
    switch (e.type) {
      case "turn.started":
        run.mainTurnOpen = true;
        run.lastTurnStartedAt = Date.now();
        if (run.turnId === null && typeof p.turnId === "number") run.turnId = p.turnId;
        this.push(run, "run.turn_started", { turn_id: p.turnId });
        break;
      case "assistant.delta":
        if (typeof p.delta === "string") {
          run.assistantText += p.delta;
          run.stepText += p.delta;
          if (this.deps.onRunText && !run.textTimer) {
            run.textTimer = setTimeout(() => {
              run.textTimer = null;
              if (TERMINAL.has(run.status)) return;
              const text = run.stepText.trim() ? run.stepText : run.lastStepText;
              this.deps.onRunText?.(run.runId, text.slice(-4_000));
            }, 300);
            run.textTimer.unref();
          }
        }
        break;
      case "tool.call.started":
        this.push(run, "run.tool_started", { tool_call_id: p.toolCallId, tool: p.name, description: p.description ?? null, arg: toolArg(String(p.name ?? ""), p.args, run.materialNames) });
        break;
      case "tool.result":
        this.push(run, "run.tool_result", { tool_call_id: p.toolCallId, is_error: p.isError === true || p.output?.isError === true });
        break;
      case "permission.approval.requested":
        this.onApprovalRequested(run, engine, p);
        break;
      case "permission.approval.resolved": {
        const id = p.id ?? p.approvalId;
        if (run.approvals.delete(id)) this.approvalIndex.delete(id);
        this.push(run, "run.approval_resolved", { approval_id: id, decision: p.decision ?? null });
        if (run.approvals.size === 0 && run.questions.size === 0) this.setStatus(run, "running");
        break;
      }
      case "event.question.requested":
        run.questions.add(p.question_id);
        this.setStatus(run, "waiting_input");
        this.push(run, "run.question", { question_id: p.question_id, questions: p.questions ?? [] });
        break;
      case "event.question.answered":
        run.questions.delete(p.question_id);
        this.push(run, "run.question_answered", { question_id: p.question_id });
        if (run.approvals.size === 0 && run.questions.size === 0) this.setStatus(run, "running");
        break;
      // 没有作答就结束的提问（例如引擎因回合中止撤回）：解除等待，内核据此清掉待答卡
      case "event.question.dismissed":
        run.questions.delete(p.question_id);
        this.push(run, "run.question_answered", { question_id: p.question_id, dismissed: true });
        if (run.approvals.size === 0 && run.questions.size === 0) this.setStatus(run, "running");
        break;
      case "turn.step.completed":
        if (run.stepText.trim()) run.lastStepText = run.stepText;
        run.stepText = "";
        run.saidChars = 0;
        run.finishReason = typeof p.finishReason === "string" ? p.finishReason : undefined;
        run.providerFinishReason = typeof p.providerFinishReason === "string" ? p.providerFinishReason : undefined;
        break;
      case "error":
        this.push(run, "run.error", { code: p.code ?? null, message: String(p.message ?? "").slice(0, 500), retryable: p.retryable ?? null });
        break;
      case "turn.ended": {
        run.mainTurnOpen = false;
        run.lastTurnEndedAt = Date.now();
        // 一轮停在半路（被取消、断了）时，正在跑的工具不会再有结果
        run.toolsInFlight = 0;
        const reason = String(p.reason ?? "");
        const decision = resolveAgentOutcome({
          hostStatus: reason === "completed" ? "succeeded" : reason === "cancelled" ? "cancelled" : "failed",
          exitCode: 0,
          turnEndReason: reason,
          finishReason: run.finishReason,
          providerFinishReason: run.providerFinishReason,
          verifiedArtifacts: run.assistantText.trim().length > 0 ? 1 : 0,
          invalidArtifacts: 0,
        });
        const status: RuntimeRunStatus = decision.outcome === "timed_out" || decision.outcome === "expired" ? "failed" : decision.outcome;
        run.pendingOutcome = {
          status,
          payload: {
            reason: decision.reason,
            turn_end_reason: reason,
            finish_reason: run.finishReason ?? null,
            provider_finish_reason: run.providerFinishReason ?? null,
            error: p.error ?? null,
            final_text: (run.stepText.trim() ? run.stepText : run.lastStepText.trim() ? run.lastStepText : run.cut ? "" : run.assistantText).slice(-20_000),
          },
        };
        // 补写断掉的答复之后：接上；补写没成的，保留原来那半篇与原来的结论
        if (run.cut) {
          const more = status === "succeeded" ? String(run.pendingOutcome.payload.final_text ?? "") : "";
          run.pendingOutcome = { status: run.cut.status, payload: { ...run.cut.payload, final_text: joinCut(String(run.cut.payload.final_text ?? ""), more).slice(-20_000) } };
        }
        this.push(run, "run.turn_ended", { turn_id: p.turnId ?? null, reason });
        void this.settleWhenIdle(run, engine);
        break;
      }
      default:
        break;
    }
  }

  private onApprovalRequested(run: RunRecord, engine: MatterEngine, p: Record<string, any>): void {
    const objectHash = argsHash(p.toolInput ?? {});
    // 审查 S2-03：只认同一会话、主助手、同一调用的裁决，且工具名与参数摘要一致；否则视为无裁决（必须由律师确认）
    const raw = this.decisions.get(decisionKey(run.sessionId, MAIN_AGENT, String(p.toolCallId)));
    const d = raw && raw.toolName === p.toolName && raw.argsHash === objectHash ? raw : undefined;
    // 宿主策略已批准、却仍有审批请求 = 工具自身发起的确认（计划确认、目标确认）。
    // 只有“未开先出计划”（默认档、自动档，V18 首轮 A3）的 ExitPlanMode 计划确认由宿主代为批准；其余工具确认一律呈现给律师
    const invalid = invalidRequest(String(p.toolName), p.toolInput);
    if (invalid) {
      run.wrongRequests += 1;
      // 引擎转给助手的原话是“用户拒绝了”：写明律师没有看到，免得它在成果里写成“律师没有同意检索”；连着写错的到此为止（第十二轮技术评审）
      const wrong = `${WRONG_BY_SYSTEM}${invalid}${run.wrongRequests >= WRONG_ENOUGH ? `这次任务里已经退回 ${run.wrongRequests} 次，不要再发检索请求了：接着做别的，这一处写明“没有检索到，待核实”。` : ""}`;
      this.push(run, "run.approval_auto", { approval_id: p.id, tool: p.toolName, reason: "invalid_request", object_hash: objectHash });
      // 到上限当场停：等定时检查的话，模型回得快时已经又发了几十次
      if (run.wrongRequests >= WRONG_STOP) {
        this.finish(run, engine, "failed", { reason: "run_stalled" });
        void engine.kap.cancelSession(run.sessionId).catch(() => {});
        return;
      }
      void engine.kap.resolveApproval(run.sessionId, p.id, "rejected", wrong).catch(() => {});
      return;
    }
    const plan = p.toolName === "ExitPlanMode" && typeof p.display?.plan === "string" ? (p.display.plan as string) : undefined;
    const owed = d?.reason === "plan_review_by_card" ? run.planAgreed : undefined;
    if (owed) run.planAgreed = undefined;
    // 改好的计划超出律师定的那几处（换了做法、添了别的事）：不替律师批准，重新出卡（第十一轮技术评审）
    const agreed = !!owed && !planStrayed(owed.plan, owed.words, plan ?? "");
    if (d?.decision === "approve" && (d.reason === "plan_auto_approved" || agreed) && p.toolName === "ExitPlanMode" && d.toolName === "ExitPlanMode") {
      // 改好的计划随事件带上：正文只留在本机，律师在过程里看得到
      this.push(run, "run.approval_auto", { approval_id: p.id, tool: p.toolName, reason: agreed ? "plan_agreed" : d.reason, object_hash: objectHash, ...(agreed && plan ? { text: plan.slice(0, 20_000) } : {}) });
      void engine.kap.resolveApproval(run.sessionId, p.id, "approved").catch(() => {});
      return;
    }
    const reason = owed ? "tool_confirmation:plan_strayed" : d ? (d.decision === "approve" ? `tool_confirmation:${d.reason}` : d.reason) : "unattributed";
    const pending: PendingApproval = {
      approvalId: p.id,
      runId: run.runId,
      sessionId: run.sessionId,
      toolCallId: String(p.toolCallId),
      toolName: String(p.toolName),
      toolInput: p.toolInput,
      objectHash,
      nonce: randomBytes(16).toString("hex"),
      expiresAt: Date.now() + (this.deps.approvalTtlMs ?? 30 * 60_000),
      reason,
      crossBoundary: d?.crossBoundary ?? null,
      grade: d?.grade ?? null,
      // 工具自身的确认、无裁决归属的请求、每次都须确认的原因：都只能逐次批准；手动档“每一步确认、逐项确认”，不提供“本任务内允许”（第 02 篇 §9.3；复核 S5-B11）
      taskAllowable: d?.decision === "ask" && !ONCE_ONLY_REASONS.has(d.reason) && run.mode !== "manual" && (String(p.toolName) !== RESEARCH_START || articleLookupOnly(p.toolInput)),
      decision: d ?? null,
      ...(plan !== undefined ? { plan } : {}),
    };
    run.approvals.set(pending.approvalId, pending);
    this.approvalIndex.set(pending.approvalId, run.runId);
    this.setStatus(run, "waiting_approval");
    this.push(run, "run.approval_requested", {
      approval_id: pending.approvalId,
      tool: pending.toolName,
      action: p.action ?? null,
      display: p.display ?? null,
      // 确认卡所需的参数摘要（W1）：检索式、URL、文件路径、命令开头——内核据此重算卡片内容与出站摘要；令牌形态，只在本机
      input: approvalInputSummary(pending.toolName, p.toolInput),
      object_hash: pending.objectHash,
      nonce: pending.nonce,
      expires_at: new Date(pending.expiresAt).toISOString(),
      reason: pending.reason,
      cross_boundary: pending.crossBoundary,
      scope_options: pending.taskAllowable ? ["once", "task"] : ["once"],
      // Agent 在这一步给出的说明（模型自述，令牌形态；确认卡标注“仅供参考”——第 03 篇 §8.2“为什么”；复核 S5-A06）
      agent_note: ((run.stepText ?? "").trim() || (run.lastStepText ?? "").trim()).slice(-300) || null,
    });
  }

  /**
   * 主回合结束后等待会话真正空闲再落定终态（审查 S2-01）：会话不忙、没有运行中的后台任务、没有活动的目标。
   * 期间若主 Agent 又起新回合，交给新回合结束时再判；超过运行总时限即失败收尾并中止会话。
   */
  private async settleWhenIdle(run: RunRecord, engine: MatterEngine): Promise<void> {
    if (run.settling) return;
    run.settling = true;
    try {
      for (;;) {
        if (TERMINAL.has(run.status) || run.mainTurnOpen) return;
        wake(run, Date.now());
        const late = this.overdue(run, Date.now());
        if (late) {
          this.finish(run, engine, "failed", { reason: late });
          await engine.kap.cancelSession(run.sessionId).catch(() => {});
          return;
        }
        const state = await engine.kap.state(run.sessionId).catch(() => null);
        if (TERMINAL.has(run.status) || run.mainTurnOpen) return;
        const idle =
          state !== null &&
          !state.busy &&
          state.goal?.status !== "active" &&
          !state.tasks.some((t) => t.status === "running") &&
          !backgroundNoticeDue(state.tasks, run.lastTurnStartedAt, run.lastTurnEndedAt, Date.now());
        if (idle && run.pendingOutcome) {
          // 答复停在半句话处：让它把缺的补完，只补一次（D-579）
          if (!run.cut && run.pendingOutcome.status === "succeeded" && cutShort(String(run.pendingOutcome.payload.final_text ?? ""))) {
            run.cut = run.pendingOutcome;
            run.pendingOutcome = null;
            run.stepText = "";
            run.lastStepText = "";
            run.mainTurnOpen = true;
            this.push(run, "run.answer_continued", { chars: String(run.cut.payload.final_text ?? "").length });
            const asked = await engine.kap.prompt(run.sessionId, { text: continuePrompt(String(run.cut.payload.final_text ?? "")), model: run.modelId, promptId: `p_${randomUUID().replace(/-/g, "")}` }).then(() => true, () => false);
            if (asked) return;
            run.mainTurnOpen = false;
            run.pendingOutcome = run.cut;
          }
          this.finish(run, engine, run.pendingOutcome.status, run.pendingOutcome.payload);
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    } finally {
      run.settling = false;
    }
  }

  /** 看门狗：超过工作时限（等待律师的时间不计）或总时长上限即失败收尾并中止会话；审批卡过期即按拒绝处理（解除引擎等待）。 */
  private async watch(run: RunRecord, engine: MatterEngine): Promise<void> {
    if (TERMINAL.has(run.status)) return;
    const now = Date.now();
    wake(run, now);
    const late = this.overdue(run, now);
    if (late) {
      this.finish(run, engine, "failed", { reason: late });
      await engine.kap.cancelSession(run.sessionId).catch(() => {});
      return;
    }
    for (const p of [...run.approvals.values()]) {
      if (now <= p.expiresAt) continue;
      run.approvals.delete(p.approvalId);
      this.approvalIndex.delete(p.approvalId);
      this.push(run, "run.approval_expired", { approval_id: p.approvalId, tool: p.toolName });
      await engine.kap.resolveApproval(run.sessionId, p.approvalId, "rejected", "审批已过期").catch(() => {});
    }
  }

  private finish(run: RunRecord, engine: MatterEngine, status: RuntimeRunStatus, payload: Record<string, unknown>): void {
    if (TERMINAL.has(run.status)) return;
    // 审查 S3-06：本运行中有执行域提交被整体拒绝或写入失败，不得判成功（第 04 篇 §8：缺成果不能成功）
    if (status === "succeeded" && run.commitFailures > 0) {
      payload = { ...payload, reason: "workspace_commit_incomplete", original_reason: payload.reason ?? null, commit_failures: run.commitFailures };
      status = "partial";
    }
    if (run.watchdog) clearInterval(run.watchdog);
    run.watchdog = null;
    run.status = status;
    run.stateVersion += 1;
    // 终态：宿主策略与出口立即解绑（之后同一会话的工具调用与模型请求一律拒绝）；清理本会话的裁决与审批
    engine.policy.unbindSession(run.sessionId);
    this.runBySession.delete(run.sessionId);
    for (const id of run.approvals.keys()) this.approvalIndex.delete(id);
    run.approvals.clear();
    run.questions.clear();
    for (const k of this.decisions.keys()) if (k.startsWith(`${run.sessionId}\u0000`)) this.decisions.delete(k);
    // 取消传播到执行域（审查 S3-07）：任何终态都终止本事项在途与排队中的 Bash（含后台任务；内存层改动丢弃、不提交）；
    // 成功收尾时按理已无在途命令（会话空闲、无后台任务才落定），这里兜底排队中与晚到的调用
    engine.router?.currentDomain().abortAll?.(`run_${status}`);
    this.push(run, `run.${status}`, payload);
  }

  private runOrThrow(runId: string): RunRecord {
    const r = this.runs.get(runId);
    if (!r) throw new RuntimeError("not_found", "运行不存在");
    return r;
  }

  private requireOwner(run: RunRecord, origin: RequestOrigin): void {
    if (!origin?.userId || origin.userId !== run.userId) throw new RuntimeError("forbidden", "只有发起该运行的律师可以操作");
  }

  /** 断线续读（审查 S2-17：只有运行发起人可读；各渠道都可查进度）。 */
  events(runId: string, after: number, origin: RequestOrigin): { events: RuntimeEvent[]; next_seq: number; status: RuntimeRunStatus; state_version: number } {
    const run = this.runOrThrow(runId);
    this.requireOwner(run, origin);
    const events = run.events.filter((e) => e.seq > after);
    return { events, next_seq: run.events.length, status: run.status, state_version: run.stateVersion };
  }

  async answer(runId: string, req: { question_id: string; answers: Record<string, KapAnswer>; expected_state_version: number }, origin: RequestOrigin): Promise<{ ok: true }> {
    const run = this.runOrThrow(runId);
    this.requireOwner(run, origin);
    if (!CAN_ANSWER.has(origin.channel)) throw new RuntimeError("forbidden", `渠道 ${origin.channel} 不能作答（转 App 或电脑）`);
    if (req.expected_state_version !== run.stateVersion) throw new RuntimeError("conflict", `状态已变化（当前 v${run.stateVersion}），请刷新后重试`);
    if (!run.questions.has(req.question_id)) throw new RuntimeError("not_found", "问题不存在或已处理");
    const engine = await this.engine(run.matterId);
    await engine.kap.answerQuestion(run.sessionId, req.question_id, req.answers);
    return { ok: true };
  }

  /**
   * 任务进行中律师补的一句（D-690）：插进当前回合。不停任务、不换会话——已读的材料、想过的都在，前缀缓存也不断。
   * 主回合已经结束（在收尾、或交给内核复核）就如实说没插进去，由律师决定等做完再说。
   */
  async say(runId: string, req: { text: string }, origin: RequestOrigin): Promise<{ ok: true }> {
    const run = this.runOrThrow(runId);
    this.requireOwner(run, origin);
    if (!CAN_ANSWER.has(origin.channel)) throw new RuntimeError("forbidden", `渠道 ${origin.channel} 不能插话（转 App 或电脑）`);
    if (TERMINAL.has(run.status) || !run.mainTurnOpen) throw new RuntimeError("conflict", "助手已经写到收尾");
    const engine = await this.engine(run.matterId);
    await engine.kap.say(run.sessionId, req.text);
    this.push(run, "run.user_said", { text: req.text });
    return { ok: true };
  }

  /**
   * 审批（审查 S2-05）：批准人由网关注入——按**批准人所在渠道**判定，不按运行的发起渠道。
   * 桌面（可信界面认证）可以批准；远程渠道须附已登记设备签名并经验证（G2 设备中继接入前一律不能批准，失败关闭）。
   * 审批卡带 nonce 与有效期，一次性消费；批准对象以参数摘要绑定。
   */
  async approve(
    approvalId: string,
    req: { decision: "approve" | "reject"; object_hash: string; nonce: string; scope?: "once" | "task"; feedback?: string },
    approver: RequestOrigin,
  ): Promise<{ ok: true; scope: "once" | "task" }> {
    const runId = this.approvalIndex.get(approvalId);
    const run = runId ? this.runs.get(runId) : undefined;
    const pending = run?.approvals.get(approvalId);
    if (!run || !pending) throw new RuntimeError("not_found", "审批不存在或已处理");
    this.requireOwner(run, approver);
    if (req.nonce !== pending.nonce) throw new RuntimeError("conflict", "审批卡已失效（nonce 不符），请刷新后重新确认");
    if (req.object_hash !== pending.objectHash) throw new RuntimeError("conflict", "批准对象与待执行的调用不一致（参数已变化），请刷新后重新确认");
    const engine = await this.engine(run.matterId);
    if (Date.now() > pending.expiresAt) {
      // 过期：按拒绝处理，解除引擎等待
      run.approvals.delete(approvalId);
      this.approvalIndex.delete(approvalId);
      await engine.kap.resolveApproval(run.sessionId, approvalId, "rejected", "审批已过期").catch(() => {});
      throw new RuntimeError("conflict", "审批已过期，已按拒绝处理");
    }
    const scope = req.scope ?? "once";
    // 渠道确认范围（第 02 篇 §9.6）：桌面全部；加载项只确认由加载项发起的运行；手机只确认 T4/T5 类且须设备签名；其余渠道不能确认
    if (approver.channel === "office" && run.channel !== "office") throw new RuntimeError("forbidden", "加载项只能确认当前文档相关的运行");
    if (approver.channel === "mobile") {
      if (req.decision === "approve" && !MOBILE_CONFIRMABLE_GRADES.has(pending.grade ?? "")) throw new RuntimeError("forbidden", "手机只能确认检索与抓取类跨边界动作（T4/T5）");
      const ok =
        this.deps.verifyDeviceApproval?.(approver, { approvalId, objectHash: pending.objectHash, nonce: pending.nonce, decision: req.decision, scope }) ?? false;
      if (!ok) throw new RuntimeError("forbidden", "远程渠道的作答须附已登记设备签名并验证通过（设备中继接入前不开放）");
    }
    if (approver.channel !== "desktop" && approver.channel !== "office" && approver.channel !== "mobile") {
      throw new RuntimeError("forbidden", `渠道 ${approver.channel} 不能确认（转 App 或电脑）`);
    }
    if (scope === "task" && !pending.taskAllowable) throw new RuntimeError("validation", "该动作每次都须确认，不能“本任务内允许”");
    // 一次性消费
    run.approvals.delete(approvalId);
    this.approvalIndex.delete(approvalId);
    if (req.decision === "approve" && scope === "task" && pending.reason) {
      engine.policy.allowForTask(run.sessionId, HostPolicy.allowanceKey(pending.toolName, pending.toolInput, pending.reason));
    }
    // 律师批准了宿主策略“询问”的那次调用：检索与抓取经闸门时据此换取运行令牌（仍须工具调用 ID 与参数摘要一致）
    if (req.decision === "approve" && pending.decision?.decision === "ask") this.grantedAsks.add(pending.decision);
    this.push(run, "run.approval_decided", { approval_id: approvalId, decision: req.decision, scope, approver_channel: approver.channel });
    // 同意计划时一并定下的几处：引擎批准计划时不带话，按“带意见退回”送回去，让计划先改对，再提交的那一次由宿主直接批准
    const decided = req.decision === "approve" && pending.toolName === "ExitPlanMode" ? (req.feedback ?? "").trim() : "";
    if (decided) run.planAgreed = { plan: pending.plan ?? "", words: decided };
    await engine.kap.resolveApproval(run.sessionId, approvalId, req.decision === "approve" && !decided ? "approved" : "rejected", decided ? planDecided(decided) : req.feedback);
    return { ok: true, scope };
  }

  async cancel(runId: string, req: { reason?: string; expected_state_version: number }, origin: RequestOrigin): Promise<{ status: RuntimeRunStatus }> {
    const run = this.runOrThrow(runId);
    this.requireOwner(run, origin);
    if (!CAN_CANCEL.has(origin.channel)) throw new RuntimeError("forbidden", `渠道 ${origin.channel} 不能停止任务（在电脑上操作）`);
    if (TERMINAL.has(run.status)) throw new RuntimeError("conflict", `运行已结束（${run.status}）`);
    if (req.expected_state_version !== run.stateVersion) throw new RuntimeError("conflict", `状态已变化（当前 v${run.stateVersion}），请刷新后重试`);
    const engine = await this.engine(run.matterId);
    // 先解绑（模型请求与工具调用立即失败），再通知引擎中止当前回合
    this.finish(run, engine, "cancelled", { reason: req.reason ?? "用户取消", by_channel: origin.channel });
    await engine.kap.cancelSession(run.sessionId).catch(() => {});
    return { status: run.status };
  }

  /**
   * 内核强制取消（N-1）：内核按状态版本取消、遇版本冲突重试仍失败时调用；不校验状态版本与渠道（方法只在内核 IPC 方法表中，
   * 远程渠道经内核 API 到不了这里；内核 API 已按律师看到的版本校验过）。已结束的运行原样返回。
   */
  async forceCancel(runId: string, reason: string): Promise<{ status: RuntimeRunStatus }> {
    const run = this.runOrThrow(runId);
    if (TERMINAL.has(run.status)) return { status: run.status };
    const engine = await this.engine(run.matterId);
    this.finish(run, engine, "cancelled", { reason, by_channel: "kernel" });
    await engine.kap.cancelSession(run.sessionId).catch(() => {});
    return { status: run.status };
  }

  async artifacts(
    runId: string,
    origin: RequestOrigin,
  ): Promise<{ turn_id: number | null; changes: { path: string; status: string; additions: number; deletions: number; binary?: boolean }[] }> {
    const run = this.runOrThrow(runId);
    this.requireOwner(run, origin);
    if (!CAN_VIEW_ARTIFACTS.has(origin.channel)) throw new RuntimeError("forbidden", `渠道 ${origin.channel} 不能查看成果`);
    if (run.turnId === null) return { turn_id: null, changes: [] };
    const engine = await this.engine(run.matterId);
    const r = await engine.kap.fileChanges(run.sessionId, run.turnId);
    return { turn_id: run.turnId, changes: r.changes };
  }

  async rollback(): Promise<never> {
    throw new RuntimeError("unavailable", "回滚（引擎 undo 映射为业务版本回滚）在 G1 开放");
  }

  private deviceExecCheck: Promise<{ ok: boolean; error: string | null }> | null = null;
  /** 自检失败的结果只缓存一段时间（复核 S3-23：冷启动、杀软首次扫描造成的偶发失败可以恢复）；退避到最长 10 分钟。 */
  private deviceExecRetryAt = 0;
  private deviceExecFailures = 0;

  /**
   * 设备执行域自检（审查 S3-08）：用工厂在临时目录建一次执行域（含真实 worker 往返），结果缓存。不通过即“未隔离：不运行代码”。
   * 事项引擎各自的创建失败另行汇总（execDomainError）。
   */
  deviceExecStatus(): Promise<{ ok: boolean; error: string | null }> {
    if (this.deps.execDomain) return Promise.resolve({ ok: this.deps.execDomain.id !== "none", error: this.deps.execDomain.id === "none" ? "执行域未配置" : null });
    const factory = this.deps.execDomainFactory;
    if (!factory) return Promise.resolve({ ok: false, error: "执行域未配置" });
    if (this.deviceExecCheck && this.deviceExecRetryAt > 0 && Date.now() >= this.deviceExecRetryAt) {
      // 失败结果过期：发起新一轮自检；在途期间清零重试时刻，避免每次查询再起一轮（第二轮复核 S3-28）
      this.deviceExecCheck = null;
      this.deviceExecRetryAt = 0;
    }
    this.deviceExecCheck ??= (async () => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), "kwl-w-selftest-")));
      try {
        const work = join(base, "work");
        const materials = join(base, "materials");
        mkdirSync(work, { recursive: true });
        mkdirSync(materials, { recursive: true });
        const broker = new FileBroker([
          { name: "materials", root: materials, access: "ro" },
          { name: "work", root: work, access: "rw" },
        ]);
        const d = await factory.create({
          matterId: "_device_selftest",
          broker,
          workZone: "work",
          workDir: work,
          readOnlyRoots: [materials],
          homeDir: base,
          pathClass: process.platform === "win32" ? "win32" : "posix",
        });
        await d.close?.().catch(() => {});
        this.deviceExecFailures = 0;
        this.deviceExecRetryAt = 0;
        return { ok: true, error: null };
      } catch (e) {
        this.deviceExecFailures += 1;
        const baseMs = this.deps.deviceSelftestRetryMs ?? 30_000;
        this.deviceExecRetryAt = Date.now() + Math.min(600_000, baseMs * 2 ** (this.deviceExecFailures - 1));
        return { ok: false, error: (e as Error)?.message ?? String(e) };
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    })();
    return this.deviceExecCheck;
  }

  async capabilities(): Promise<CapabilityRow[]> {
    const domain = this.deps.execDomain ?? this.deps.execDomainFactory;
    const dev = await this.deviceExecStatus();
    const matterErrors: string[] = [];
    for (const r of await Promise.allSettled([...this.engines.values()])) {
      if (r.status === "fulfilled" && r.value.execDomainError) matterErrors.push(`${r.value.matterId}：${r.value.execDomainError}`);
    }
    return capabilityLedger({
      execDomain: dev.ok ? (domain?.id ?? "none") : "none",
      execDomainLabel: dev.ok && domain ? domain.label : UNAVAILABLE_DOMAIN.label,
      execDomainError: dev.ok ? (matterErrors.length > 0 ? `部分事项的执行域不可用（这些事项代码运行关闭）：${matterErrors.join("；")}` : null) : dev.error,
      hostSearch: this.deps.trustedRgPath !== null,
      egress: this.deps.egressLevel ?? "app_level",
      searchConfigured: this.deps.searchConfigured ?? false,
      fetchConfigured: this.deps.fetchConfigured ?? false,
      legalMcp: false,
      encryptedStorage: this.deps.atRestActive?.() ?? false,
    });
  }

  /**
   * 取证与测试专用（审查 S2-13）：返回可直接操作策略与引擎的内部对象。宿主进程入口（main.ts）只经 IPC 暴露列明的业务方法，
   * 本方法不在其中——业务网关与远端渠道够不到它。
   */
  matterEngine(matterId: string): Promise<MatterEngine> {
    return this.engine(matterId);
  }

  /** 关闭某事项的引擎（撤权擦除前；有进行中的运行即拒绝）。 */
  async closeMatterEngine(matterId: string): Promise<void> {
    if (this.hasLiveRun(matterId)) throw new RuntimeError("conflict", "该事项有进行中的任务，结束后再清理");
    const e = this.engines.get(matterId);
    if (!e) return;
    this.engines.delete(matterId);
    const engine = await e.catch(() => null);
    await engine?.close().catch(() => {});
  }

  async close(): Promise<void> {
    for (const run of this.runs.values()) if (run.watchdog) clearInterval(run.watchdog);
    for (const u of this.unsubscribers.splice(0)) {
      try {
        u();
      } catch {
        // 已关闭
      }
    }
    const engines = await Promise.allSettled([...this.engines.values()]);
    for (const e of engines) if (e.status === "fulfilled") await e.value.close().catch(() => {});
    this.engines.clear();
  }
}

/** 确认卡的参数摘要：只取卡片需要的字段（不含写入内容等大字段）。 */
function approvalInputSummary(tool: string, input: unknown): Record<string, string> | null {
  if (!input || typeof input !== "object") return null;
  const a = input as Record<string, unknown>;
  const pick = (k: string, max = 2000): Record<string, string> => (typeof a[k] === "string" ? { [k]: (a[k] as string).slice(0, max) } : {});
  switch (tool) {
    case "WebSearch":
      return pick("query");
    case "FetchURL":
      return pick("url");
    case "ReadMediaFile":
    case "Read":
    case "Write":
    case "Edit":
      return { ...pick("path"), ...pick("file_path") };
    case "Bash":
      return pick("command", 400);
    case "Glob":
    case "Grep":
      return { ...pick("pattern", 200), ...pick("path") };
    // 专业数据库检索（第 77 批）：确认卡要写明查谁、查什么——参数整体是小对象（主体至多 3 个、检索词至多 5 条），原样摘要
    case "mcp__legal__research_start":
      return { research: JSON.stringify(a).slice(0, 4000) };
    // 第 78 批：本所订阅的专业数据库查询——确认卡写明查哪个库、查什么、约多少积分
    case "mcp__legal__prodb_query":
      return { prodb: JSON.stringify(a).slice(0, 4000) };
    default:
      return null;
  }
}
