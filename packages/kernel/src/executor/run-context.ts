/** 任务执行的公共部分：任务行、事件、工具调用记账、成果登记、用哪个模型（V56 从 executor.ts 拆出）。 */
import { USE_TEXT } from "../services/material-use.ts";
import type { ServedFact } from "../services/served-dates.ts";
import type { WorkRecord } from "../services/work-records.ts";
import { slimAgentPayload } from "./run-progress.ts";
import { saveThought, THOUGHT_EVENTS } from "../services/run-thoughts.ts";
import type { KernelDb } from "../db.ts";
import { slog } from "@zr-legal/safe-log";
import { DomainError, sha256Hex, newId, canTransitionRun, RunStatus } from "@zr-legal/domain";
import { MODEL_GONE_TEXT, verifyOfficeArtifact } from "./outcome-text.ts";
import type { BlobStore } from "../blobs.ts";
import type { ModelBroker } from "@zr-legal/model-broker";
import type { AgentClient } from "./agent-client.ts";
import type { Lawdb } from "@zr-legal/lawdb";
import { type LedgerSigner, runEventPayloadHash } from "../ledger-signer.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import type { ActivityContext } from "../services/activity-outbox.ts";
import type { WorkflowContext } from "../queue.ts";
import { runIsLocal } from "../services/run-ownership.ts";
import type { ToolIdentity } from "./deliverables.ts";
import { localToday } from "../services/local-date.ts";
import { matterFactsLine } from "../services/matter-facts.ts";
import { reviveSuperseded } from "../services/attempt-supersede.ts";
import { parentVersionOf, runLineage } from "../services/artifact-lineage.ts";

/** 第 66 批之前的任务（runs.model 为空）一律用的模型。 */
const LEGACY_TASK_MODEL = "legal/k3";

/** 这次任务用的模型（runs.model，发起时按云端目录核过；第 66 批之前的任务为 legal/k3）。 */
export function runModelId(db: KernelDb, runId: string): string {
  try {
    return db.get<{ model: string | null }>(`SELECT model FROM runs WHERE run_id = ?`, [runId])?.model || LEGACY_TASK_MODEL;
  } catch {
    return LEGACY_TASK_MODEL;
  }
}

/** 内核自发调用时所选模型已不可用（第 72 批 D-299 第 4 条：不再静默改用 K3）。detail.reason = "model_unavailable"。 */
export function isModelGone(err: unknown): boolean {
  return (err as { detail?: { reason?: unknown } } | null)?.detail?.reason === "model_unavailable";
}

/**
 * 内核自己发起的模型调用（合同审查分析、独立复核、复核追问）跟随任务所选模型（第 66 批）。
 * 第 72 批（D-299 第 4 条，A1 M3）：本机路由已不认这个别名（任务进行中被停用、套餐撤掉、目录已更新）时**明确失败**——
 * 原来悄悄退回 legal/k3，律师选的是 X、复核却用了 K3，交付件与运行记录都看不出来。现在写一条运行记录
 * （tool_operations：model / route_unavailable，带所选别名与哪一步）并抛出律师话“所选模型已停用，请重新发起”。
 * 推理强度只在该模型支持时才带（effortIfSupported）。
 */
export function kernelRouteOf(deps: Pick<ExecutorDeps, "db" | "broker">, runId: string, attemptId: string | null, step: "review_analysis" | "independent_review" | "review_followup" | "argument_brief" | "premise_sweep" | "question_check" | "second_look"): string {
  const id = runModelId(deps.db, runId);
  try {
    deps.broker.resolveRoute(id);
    return id;
  } catch {
    try {
      if (attemptId) recordToolOperation(deps.db, runId, attemptId, "model", "route_unavailable", { route: id, step }, "failed");
    } catch {
      // 记录失败不改变结论：照样明确失败
    }
    slog.event("EXECUTOR_MODEL_UNAVAILABLE", { step });
    throw new DomainError("conflict", `这一步没有完成：${MODEL_GONE_TEXT}`, 409, { reason: "model_unavailable", model: id, step, retryable: false });
  }
}

export function effortIfSupported<E extends string>(deps: Pick<ExecutorDeps, "broker">, route: string, effort: E | undefined): E | undefined {
  if (!effort) return undefined;
  try {
    return (deps.broker.resolveRoute(route).allowedEfforts as readonly string[]).includes(effort) ? effort : undefined;
  } catch {
    return undefined;
  }
}

/** 交给助手宿主的模型参数（第 66 批）：所选别名与目录里的能力。 */
export function taskModelArgs(deps: Pick<ExecutorDeps, "db" | "modelSpecOf">, runId: string): { model: string; model_spec?: { capabilities: string[]; max_context: number | null; thinking: "effort" | "toggle" | "none" } } {
  const model = runModelId(deps.db, runId);
  const spec = deps.modelSpecOf?.(model) ?? null;
  return { model, ...(spec ? { model_spec: spec } : {}) };
}

export interface ExecutorDeps {
  db: KernelDb;
  blobs: BlobStore;
  /**
   * 第 74 批 FX4（P0-1）：本机设备编号。给出时执行器只执行、只改写这台电脑发起的任务——同事电脑上发起、经同步收到的任务
   * 不执行、不写运行事件、不改状态（纵深防御：队列已不拉起它们）。未给出 = 不经同步的单机用例，全部按本机。
   */
  selfDeviceId?: string | undefined;
  broker: ModelBroker;
  agentClient: AgentClient;
  /** 第 66 批：任务所选模型的能力与上下文窗口（取自云端模型目录；随 startRun 下发给助手宿主生成引擎配置）。 */
  /** 起草诉讼文书前先想说理（services/argument-brief.ts；index.ts 打开，ZR_ARGUMENT_BRIEF=off 关掉）。 */
  argumentBrief?: boolean | undefined;
  modelSpecOf?: ((id: string) => { capabilities: string[]; max_context: number | null; thinking: "effort" | "toggle" | "none" } | null) | undefined;
  lawdb: Lawdb;
  /** 签名事件链（§5.2）：存在时 run_events 插入与签名见证同事务追加（OR IGNORE 去重时不签）。 */
  signer?: LedgerSigner | undefined;
  /** 事项令牌存储（v9 第 02 篇 §8.3–§8.4：送模型与 Agent 工作区的文本一律是事项令牌形态；缺省时退回 v5 规则遮蔽）。 */
  tokens?: MatterTokenStore | undefined;
  /**
   * A1 任务的工作时限（毫秒，不含等待律师确认或回答的时间；本机配置 ZR_AGENT_WORK_LIMIT_MS）。第 78 批起缺省**不设**：
   * 固定 40 分钟把尽调材料梳理这类正常在跑的长任务截断；改由停滞判定（agentStallMs）与总时长（agentWallMs）兜住失控。
   */
  agentWorkLimitMs?: number | undefined;
  /** A1 停滞判定（毫秒；缺省 AGENT_STALL_MS = 20 分钟；本机配置 ZR_AGENT_STALL_MS）：不在等律师、连续这么久没有任何进展即判“卡住”。 */
  agentStallMs?: number | undefined;
  /** A1 任务的总时长上限（毫秒，含等待律师；缺省 8 小时；本机配置 ZR_AGENT_WALL_MS）。 */
  agentWallMs?: number | undefined;
  /** 方法模板的主交付物（前言 outputs 第一项；第 34 批）：自由描述的任务按助手实际加载的方法核对主交付物。读当时生效的模板包。 */
  skillPrimaryOf?: ((skill: string) => string | null | undefined) | undefined;
  /** 随包技能现在的版本：助手自己选技能的任务，把版本一起记下（V57，共性问题按版本归因） */
  skillVersionOf?: ((skill: string) => string | null | undefined) | undefined;
  /**
   * 独立复核（V13 第 38 批）：起草、修改、意见与诉讼文书类任务交出 Word 文书后，内核另起一次不带起草上下文的模型调用复核，
   * 意见交回原会话逐条处理。缺省开；本机配置 ZR_INDEPENDENT_REVIEW=off 关闭（测试与故障排查）。
   */
  independentReview?: boolean | undefined;
  /** 一轮任务列出来的复核意见，哪几条律师已经处置过（文书页、签发页、任务页标的）。 */
  settledReview?: ((runId: string, matterId: string) => number[]) | undefined;
  /** V55 B1a：复核与修改轮收尾后，把意见落到文书段落上（成果页意见栏、签发页第一区）。 */
  /** V55 §4.2：诉讼文书链路的任务首条消息里带的事项记录摘要（争点与决定、已采用的依据）。 */
  recordBlock?: ((run: { matter_id: string; tenant_id: string; run_id: string }) => string) | undefined;
  /** 本事项里作数的几类工作记录（按成员资格与序号核过的，services/work-records.ts 的 listRecords）。 */
  workRecords?: ((run: { matter_id: string; tenant_id: string }, kinds: readonly string[]) => WorkRecord[]) | undefined;
  /** 律师登记的收到日期与期限（V56）：首轮和追问都带，更正之后接着写的稿子不再用旧日期。 */
  servedFacts?: ((matterId: string, tenantId: string) => ServedFact[]) | undefined;
  servedBlock?: ((run: { matter_id: string; tenant_id: string }) => string) | undefined;
  /** 拼好提示词、交给助手之前：律师写的话里有没有不上云客户的名字（D-541）。发起之后别的客户才改的、排队很久的，在这里拦住。 */
  guardPrompt?: ((run: { matter_id: string; tenant_id: string; created_by: string }, snapshot: unknown) => void) | undefined;
  onReviewed?: ((run: { run_id: string; matter_id: string; created_by: string; tenant_id: string }) => void) | undefined;
  /**
   * 第 77 批：本所已开通的专业数据库（控制面用量视图 research.sources 的缓存）：null = 不知道（没有控制面、还没取到、旧云端），
   * [] = 没开通。写进任务提示词的【专业数据库】一行，没开通时 Agent 不发起 research.start（免得律师确认后才被云端拒绝）。
   */
  researchSources?: (() => readonly string[] | null) | undefined;
  /** 第 78 批：本机已连接、本所允许的自有订阅库（北大法宝 pkulaw、威科先行 wkinfo）：写进任务提示词，空 = 不写。 */
  prodbSources?: (() => readonly string[]) | undefined;
  /** 负责人关掉了这个事项的外部检索（与闸门同一判定） */
  searchOff?: ((run: { matter_id: string; tenant_id: string }) => boolean) | undefined;
  /** 复核调用时限（毫秒，缺省 15 分钟）与交回修改的工作时限（缺省 15 分钟）：超时只少了这一步，已交出的文书照常结算。 */
  reviewLimitMs?: number | undefined;
  /** 把一份 Word 排一遍，数实际几页（律师定了页数上限时用）；排版引擎不在返回 null。 */
  docPages?: ((docx: Buffer, filename: string, tenantId: string) => Promise<number | null>) | undefined;
  /** 复核调用失败后重试前等多久（缺省 15 秒；用例里设 0）。 */
  reviewRetryWaitMs?: number | undefined;
  reviewFixLimitMs?: number | undefined;
  /** “审查＋出建议修订稿”分两段时，出修订稿那一段的工作时限（毫秒，缺省 25 分钟，见 REDLINE_LIMIT_MS；本机配置 ZR_REDLINE_LIMIT_MS）。 */
  redlineLimitMs?: number | undefined;
  /**
   * 复核调用的推理强度（缺省 low）。V13 实验（V15 股权转让协议，约 3 万字）：不传时厂商缺省 max，1,210 秒用尽 32,000 个输出 token 仍无正文；
   * low 346 秒给出 8 条意见，与评分律师指出的核心缺陷（资金缺口、诚意金冲突、业绩补偿时间错位、法定代表人笔误）重合。
   */
  reviewEffort?: "low" | "high" | undefined;
  /**
   * 担保一段内核写好的文字（V16 第 41 批；index.ts 接到出站闸门）：交回修改那一轮的提示经助手宿主的会话出站，
   * 闸门对逐字出现的这一段只替换已知名单。未配置时闸门照常识别（偏向多遮）。
   */
  vouchKnownOnly?: ((runId: string, text: string) => void) | undefined;
  /**
   * 助手任务失败时把原始错误交给内核（第 47 批；index.ts 接到账号状态）：助手宿主的模型请求被网关按身份拒绝
   * （“[kwl:account_disabled]”“[kwl:seat_session_inactive]”）时内核立即切到“要重新登录”，不等下一次控制面同步。只读通知。
   */
  onAgentFailure?: ((error: string | null) => void) | undefined;
  /**
   * 第 75 批（V49）：使用统计（services/activity-outbox.ts）的写入上下文。任务进入终态的同一事务里记 task.finished
   * （结算 succeeded / partial、终态迁移 failed / cancelled / timed_out / expired）；为空不记（所内节点、用例）。
   */
  activity?: ActivityContext | null | undefined;
}

export interface RunRow {
  run_id: string;
  tenant_id: string;
  matter_id: string;
  scenario: string;
  workflow_version: string;
  status: string;
  status_version: number;
  input_snapshot: string;
  budget_points: number;
  points_reserved: number;
  created_by: string;
}

export class RunCancelled extends Error {
  constructor() {
    super("run cancelled");
    this.name = "RunCancelled";
  }
}

export type Ctx = WorkflowContext & { deps: ExecutorDeps };

/** 任务用到的材料（发起时指定的加追问时补勾的都在 document_version_ids 里）。 */
export const runDocIds = (run: Parameters<typeof inputSnapshot>[0]): string[] => {
  const ids = inputSnapshot(run)?.document_version_ids;
  return Array.isArray(ids) ? ids.map(String) : [];
};

export function inputSnapshot(run: RunRow): any {
  try {
    return JSON.parse(run.input_snapshot);
  } catch {
    return {};
  }
}

export function getRun(db: KernelDb, runId: string): RunRow {
  const run = db.get<RunRow>(`SELECT * FROM runs WHERE run_id = ?`, [runId]);
  if (!run) throw new DomainError("not_found", `任务 ${runId} 不存在`, 404);
  return run;
}

/**
 * 同一任务第二次及以后的尝试（失败后“重新运行”、崩溃恢复），事件序号整体后移一段（V16 第 41 批真实回归的根因）：
 * 事件按（任务，序号）去重，而每次尝试都从同样的固定序号、同样的宿主事件序号写起——重新运行那一次的“开始”“助手会话已启动”
 * 和前若干条助手事件因此全部被当成重复丢掉。后果：①任务过程缺了重新运行这一段；②独立复核后的修改轮按“最后一条助手会话已启动”
 * 找原会话，找到的是失败那一次的空会话，助手在里面看不到自己刚写的文书，只好问律师要文件、整份重写并改了文件名。
 * 第一次尝试的序号不变；同一次尝试内重放仍按序号去重。
 */
const ATTEMPT_SEQ_SPAN = 1_000_000;
function attemptSeqOffset(db: KernelDb, runId: string, attemptId: string | null): number {
  // 不挂在某次尝试上的收尾事件（终态迁移、转人工对账）按本任务最近一次尝试后移——否则重新运行后再失败，第二条“失败”同样被当成重复丢掉
  const n = attemptId
    ? (db.get<{ seq: number }>(`SELECT seq FROM attempts WHERE attempt_id = ?`, [attemptId])?.seq ?? 1)
    : (db.get<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM attempts WHERE run_id = ?`, [runId])?.seq ?? 1);
  return Math.max(0, n - 1) * ATTEMPT_SEQ_SPAN;
}

/** 第 74 批 FX4：这个任务是不是这台电脑发起的（未给本机设备编号时按本机）。 */
export function ownsRun(deps: ExecutorDeps, runId: string): boolean {
  return !deps.selfDeviceId || runIsLocal(deps.db, runId, deps.selfDeviceId);
}

export function appendEvent(deps: ExecutorDeps, runId: string, attemptId: string | null, seq0: number, type: string, payload: Record<string, unknown>): void {
  const { db, signer } = deps;
  // 同事电脑上发起的任务：运行事件只由发起它的电脑写（写了也会被同事电脑拒收；第 74 批 FX4）
  if (!ownsRun(deps, runId)) {
    slog.event("QUEUE_FOREIGN_RUN_SKIPPED", { run: runId, at: "event" });
    return;
  }
  const seq = seq0 + attemptSeqOffset(db, runId, attemptId);
  if (!signer) {
    db.run(`INSERT OR IGNORE INTO run_events (run_id, attempt_id, seq, type, payload) VALUES (?,?,?,?,?)`, [
      runId,
      attemptId,
      seq,
      type,
      JSON.stringify(payload),
    ]);
    return;
  }
  db.tx(() => {
    const r = db.run(`INSERT OR IGNORE INTO run_events (run_id, attempt_id, seq, type, payload) VALUES (?,?,?,?,?)`, [
      runId,
      attemptId,
      seq,
      type,
      JSON.stringify(payload),
    ]);
    if (r.changes > 0) {
      const run = db.get<{ matter_id: string }>(`SELECT matter_id FROM runs WHERE run_id = ?`, [runId]);
      signer.append({ kind: "run_event", refId: String(r.lastInsertRowid), matterId: run?.matter_id ?? null, type, payloadHash: runEventPayloadHash(runId, attemptId, seq, type, payload) });
    }
  });
}

/** 工具操作账本（§6.1 幂等：以「任务 + 工具 + 操作 + 输入 hash」为键去重——重放不产生重复行）。 */
export function recordToolOperation(
  db: KernelDb,
  runId: string,
  attemptId: string,
  tool: string,
  operation: string,
  params: unknown,
  status: "succeeded" | "failed",
  resultUri: string | null = null,
  /** 没做成的原因（程序的话、上游的错误码，不含案情）：光记“失败”查不出是超时还是被拒 */
  why: string | null = null,
): void {
  const paramsHash = sha256Hex(JSON.stringify(params ?? {}));
  const dup = db.get(
    `SELECT tool_operation_id FROM tool_operations WHERE run_id = ? AND tool = ? AND operation = ? AND params_hash = ? AND status = ?`,
    [runId, tool, operation, paramsHash, status],
  );
  if (dup) return;
  db.run(
    `INSERT INTO tool_operations (tool_operation_id, run_id, attempt_id, tool, operation, params_hash, status, result_uri, result_summary)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [newId("toolOperation"), runId, attemptId, tool, operation, paramsHash, status, resultUri, why === null ? null : JSON.stringify({ why: why.slice(0, 200) })],
  );
}

export function setStatus(db: KernelDb, runId: string, from: string, to: string): void {
  if (!canTransitionRun(from as any, to as any)) throw new DomainError("conflict", `非法状态迁移 ${from}→${to}`, 409);
  const r = db.run(`UPDATE runs SET status = ?, status_version = status_version + 1, updated_at = ? WHERE run_id = ? AND status = ?`, [
    to,
    new Date().toISOString(),
    runId,
    from,
  ]);
  if (r.changes === 0) throw new DomainError("conflict", `状态已变化（${from}→${to} 未生效）`, 409);
}

export function assertNotCancelled(db: KernelDb, runId: string): void {
  const run = getRun(db, runId);
  if (run.status === RunStatus.cancelled) throw new RunCancelled();
}

/**
 * 提交点纪元检查（v9 第 04 篇 §8“提交点检查纪元”；复审 R-06/N-01）：成果登记与结算只在本尝试仍持有租约
 * （尝试行仍为 running，未被新尝试取代或被终态迁移收尾）时进行；须在提交事务内调用。
 */
export function assertAttemptHolds(db: KernelDb, runId: string, attemptId: string): void {
  const a = db.get<{ status: string }>(`SELECT status FROM attempts WHERE attempt_id = ? AND run_id = ?`, [attemptId, runId]);
  if (!a || a.status !== "running") {
    throw new DomainError("conflict", `尝试已失去租约（${a?.status ?? "unknown"}）：不登记成果、不结算`, 409);
  }
}

export function toolCtx(run: RunRow, runId: string, attemptId: string): { claims: any & ToolIdentity } {
  const claims = { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId, scope: ["tool:internal"], exp: 0 };
  return { claims };
}

/** 材料快照清单里的文件名带上用途（见 services/material-use.ts）。 */
export function withRole(db: KernelDb, documentVersionId: string, filename: string): string {
  const r = db.get<{ role: string }>(`SELECT role FROM document_roles WHERE document_version_id = ?`, [documentVersionId]);
  const t = r ? USE_TEXT[r.role] : undefined;
  return t ? `${filename} · ${t}` : filename;
}

export function loadMatter(db: KernelDb, matterId: string): any {
  const m = db.get(`SELECT * FROM matters WHERE matter_id = ?`, [matterId]);
  if (!m) throw new DomainError("not_found", "事项不存在", 404);
  return { ...m, key_dates: typeof (m as any).key_dates === "string" ? JSON.parse((m as any).key_dates) : ((m as any).key_dates ?? {}) };
}

export function matterCtxOf(matter: any): { stance: string; jurisdiction: string; asOf: string; asOfDefaulted: boolean; facts: string } {
  return {
    stance: matter.stance ?? "未指定",
    jurisdiction: matter.jurisdiction ?? "内地民商事",
    asOf: matter.key_dates?.analysis_as_of ?? localToday(),
    // 第 58 批（D-237）：事项没设分析截止日、按今天缺省的，提示里多一句（委托说的“将来”已经过去时先问律师）
    asOfDefaulted: !matter.key_dates?.analysis_as_of,
    // 程序阶段、事件时点、地域（v9.4 S-08）：没填的不写
    facts: matterFactsLine(matter),
  };
}

/** §2.2 manifest 公共段：材料清单及 hash、研究时点、模型端点与路由版本、规则包版本、来源及许可标识。 */
function manifestBase(db: KernelDb, run: RunRow, lawdbPackageVersion: string): Record<string, unknown> {
  const snap = inputSnapshot(run);
  const docIds: string[] = Array.isArray(snap?.document_version_ids) ? snap.document_version_ids : [];
  const materials = docIds
    .map((id) => db.get<{ document_version_id: string; filename: string; sha256: string }>(`SELECT document_version_id, filename, sha256 FROM document_versions WHERE document_version_id = ? AND quarantined_at IS NULL`, [id]))
    .filter(Boolean);
  const matter = loadMatter(db, run.matter_id);
  const ctxM = matterCtxOf(matter);
  return {
    materials: materials.map((m) => ({ document_version_id: m!.document_version_id, filename: m!.filename, sha256: m!.sha256 })),
    as_of: ctxM.asOf,
    jurisdiction: ctxM.jurisdiction,
    stance: ctxM.stance,
    model_endpoint: matter.model_endpoint,
    workflow_version: run.workflow_version,
    rule_pack: "v0-CITE-RENUMBER",
    source_license: `lawdb:${lawdbPackageVersion}（签名法规库包；Source Registry 随包分发）`,
  };
}

/** 成果登记（版本按 事项+kind+audience 递增；草稿状态；manifest 完整含数据去向记录 ID，§2.2）。 */
export function registerArtifact(
  ctx: Ctx,
  run: RunRow,
  runId: string,
  attemptId: string,
  art: { kind: string; filename: string; sha256: string; storage_uri: string; manifest: Record<string, unknown>; open_items?: unknown[] },
  seq: number,
): string {
  const { db } = ctx.deps;
  verifyOfficeArtifact(art.filename, () => ctx.deps.blobs.read(art.storage_uri));
  // §6.1 幂等：成果写入以内容 hash 去重（重放/同内容复跑不产生重复版本；v5 第 4 篇，v9 未改写）。
  // 复审 N-08：命中别的任务已登记的同内容成果时，在本任务事件里记一条 artifact.reused（任务与成果的关联可追溯）；
  // A1 恢复核对按“同事项、同 hash”比对成果行，不要求成果行属于本任务
  const existing = db.get<{ artifact_version_id: string; run_id: string }>(
    `SELECT artifact_version_id, run_id FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = 'internal' AND sha256 = ?`,
    [run.matter_id, art.kind, art.sha256],
  );
  // 助手把答复改回更早那一版的原样（V57：改稿时丢了逐条回答，补改时照原样加回来）：中间那一版才是最新的，不能当成重复丢掉，另记一版
  const newer =
    existing?.run_id === runId && art.kind === "a1_agent_draft"
      ? db.get<{ artifact_version_id: string }>(`SELECT artifact_version_id FROM artifact_versions WHERE run_id = ? AND kind = ? AND status <> 'superseded' ORDER BY created_at DESC, version DESC LIMIT 1`, [runId, art.kind])
      : undefined;
  if (existing && (!newer || newer.artifact_version_id === existing.artifact_version_id)) {
    // 重新运行生成了与上一次字节相同的文件（第 44 批）：本任务上一次那一行已被取代，这一份就是这一次的成果，恢复成草稿。
    // 只恢复本任务的：命中的是别的任务被取代的行时不动它（否则那个任务的成果会被改回来）
    if (existing.run_id === runId) reviveSuperseded(db, existing.artifact_version_id);
    if (existing.run_id !== runId) {
      appendEvent(ctx.deps, runId, attemptId, seq, "artifact.reused", {
        artifact_version_id: existing.artifact_version_id,
        kind: art.kind,
        filename: art.filename,
        sha256: art.sha256,
        first_run_id: existing.run_id,
      });
    }
    return existing.artifact_version_id;
  }
  const artifactId = newId("artifactVersion");
  const v = db.get<{ next: number }>(
    `SELECT COALESCE(MAX(version), 0) + 1 AS next FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = 'internal'`,
    [run.matter_id, art.kind],
  )!;
  const lineage = runLineage(db, runId, art.kind, art.filename, { byInputs: true });
  // 交付记录（§2.2 manifest）：材料清单及 hash、研究时点、端点与路由版本、规则包版本、来源许可、数据去向记录 ID
  const egressIds = db.all<{ record_id: string }>(`SELECT record_id FROM egress_records WHERE run_id = ? ORDER BY created_at`, [runId]).map((r) => r.record_id);
  const manifest = { ...manifestBase(db, run, ctx.deps.lawdb.packageVersion), ...art.manifest, egress_record_ids: egressIds };
  db.run(
    `INSERT INTO artifact_versions
      (artifact_version_id, tenant_id, matter_id, run_id, kind, version, baseline_id, audience, status,
       filename, sha256, storage_uri, open_items, manifest, created_by, lineage)
     VALUES (?,?,?,?,?,?,?,'internal','draft',?,?,?,?,?,?,?)`,
    [artifactId, run.tenant_id, run.matter_id, runId, art.kind, v.next, parentVersionOf(db, { matter_id: run.matter_id, kind: art.kind, audience: "internal", lineage }), art.filename, art.sha256, art.storage_uri, JSON.stringify(art.open_items ?? []), JSON.stringify(manifest), run.created_by, lineage],
  );
  appendEvent(ctx.deps, runId, attemptId, seq, "artifact.drafted", { artifact_version_id: artifactId, kind: art.kind, filename: art.filename, sha256: art.sha256 });
  return artifactId;
}

/** 镜像到事项账本的 kap 宿主事件（执行态时间线）。 */
export const AGENT_TIMELINE_EVENTS: ReadonlySet<string> = new Set([
  "agent.started",
  "agent.workspace_skipped",
  "agent.tool_started",
  "agent.tool_result",
  "agent.approval_requested",
  "agent.approval_decided",
  "agent.approval_auto",
  "agent.approval_expired",
  "agent.question",
  "agent.question_answered",
  // 任务进行中律师补的话（D-690，代号形态）
  "agent.user_said",
  "agent.exec.queued",
  "agent.exec.finished",
  "agent.error",
  // 过程里程碑（K7-P）：上下文整理、方法模板加载——只含编号、状态与计数
  "agent.compaction",
  "agent.skill",
  // 思考过程与过程中写的话（V56 D-540）：账本只记时刻与字数
  "agent.thought",
  "agent.said",
]);

/** 宿主事件 → 事项账本的执行态时间线（三处轮询共用）；思考与过程中写的话另把正文存在本机（D-540）。 */
export function mirrorAgentEvent(deps: ExecutorDeps, runId: string, attemptId: string, seq0: number, ev: { type: string; payload: Record<string, any> }): boolean {
  if (!AGENT_TIMELINE_EVENTS.has(ev.type)) return false;
  const slim = slimAgentPayload(ev.type, ev.payload);
  const version = ev.type === "agent.skill" && typeof slim.skill === "string" ? deps.skillVersionOf?.(slim.skill) : null;
  appendEvent(deps, runId, attemptId, seq0, ev.type, version ? { ...slim, version } : slim);
  if (THOUGHT_EVENTS.has(ev.type) && ownsRun(deps, runId)) saveThought(deps.db, runId, attemptId, seq0 + attemptSeqOffset(deps.db, runId, attemptId), ev.payload?.text);
  return true;
}

/** 助手某一段的原始错误交给内核（第 47 批：身份拒绝即切“要重新登录”）；没有错误不通知，回调抛错不影响任务。 */
export function notifyAgentFailure(deps: ExecutorDeps, error: string | null | undefined): void {
  if (!error) return;
  try {
    deps.onAgentFailure?.(error);
  } catch {
    // 只读通知：不改变任务失败的处理
  }
}
