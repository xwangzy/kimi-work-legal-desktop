/**
 * 宿主策略（v9 第 02 篇 §9.2 强制点①、§9.3 运行模式、§9.4 工具分级、§9.5 跨边界；第 04 篇 ZP-4/14）。
 *
 * - 由 ZP-4 补丁插在引擎策略链首位，对**每一次**工具调用给出 approve / ask / deny；
 *   永不弃权——上游的 auto/yolo/默认放行/git 写入放行策略永远不被触达；
 * - 裁决依据：运行（事项、运行模式、渠道、数据级别、依据状态）× 工具分级 × 路径区域 × 跨边界动作 × 预算；
 * - 未知会话、未知工具、实验开关锁死的工具、X1–X4（对外发送、签发、删改原件、改权限）一律拒绝；
 * - 不派子任务：派子任务的工具（Agent、AgentSwarm）、不是主助手（agentId 不是 main）的请求，一律拒绝，不看档位与预算；
 * - 每次裁决写入决策日志（事项内容审计的来源之一；不含明文参数，只有参数摘要）。
 */
import { articleLookupOnly } from "@zr-legal/research-contract";
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import type { FileBroker } from "@zr-legal/file-broker";
import { argsHash, authorizeToolCall, type ManifestRegistry, type RunMode } from "@zr-legal/host-policy";
import { BUILTIN_TOOLS, CROSS_BOUNDARY, LOCKED_OFF_TOOLS, TOOL_ZONES, type ToolGrade } from "./tool-table.ts";

/** 主助手在引擎里的编号（上游 MAIN_AGENT_ID）。 */
export const MAIN_AGENT = "main";

export type DataLevel = "L0" | "L1" | "L2" | "L3a" | "L3b";

/** 渠道（第 02 篇 §9.6）：远程渠道的运行模式上限更低。 */
export type Channel = "desktop" | "office" | "mobile" | "im" | "schedule" | "executor";

const CHANNEL_MODE_CAP: Record<Channel, RunMode> = {
  desktop: "auto",
  office: "default",
  mobile: "default",
  im: "manual",
  schedule: "default",
  executor: "default",
};
/** 问答档拒绝时告诉助手的话：说清怎么算，不让它把内部限制讲给律师听（V56 第七轮界面评审 R7）。 */
const CHAT_READ_ONLY = "这一次律师只要一个回答：不写文件、不运行命令。金额、利息、违约金、期限用计算工具算，或把算式逐步列在答复里；读材料、查法条照常。答复里不要提到这条限制，也不要写“无法生成”“被拒绝”。";
const MODE_RANK: Record<RunMode, number> = { chat: 0, manual: 1, default: 2, auto: 3 };

/** 实际运行模式 = min(请求, 律所策略上限, 渠道上限)。 */
export function effectiveMode(requested: RunMode, firmMax: RunMode, channel: Channel): RunMode {
  const candidates = [requested, firmMax, CHANNEL_MODE_CAP[channel]];
  return candidates.reduce((a, b) => (MODE_RANK[a] <= MODE_RANK[b] ? a : b));
}

/** “自动”档在任务开始时预授权的跨边界范围（第 02 篇 §9.3）。 */
export type Preauthorization = "search_generalized" | "fetch_allowlisted" | "connector_readonly";

export interface RunPolicyContext {
  runId: string;
  matterId: string;
  mode: RunMode;
  channel: Channel;
  purpose: string;
  dataLevel: DataLevel;
  /** 四项依据是否齐备（任一“待确认”时只运行不出站的本机能力）。 */
  basisComplete: boolean;
  preauthorized: ReadonlySet<Preauthorization>;
  /** 抓取白名单域名（公开官方站点基线 + 律所策略）。 */
  fetchAllowlist: readonly string[];
  budget: { maxToolCalls: number };
  /** “先出计划”开关：开启时计划一律经业务审批卡由律师批准。 */
  planFirst: boolean;
  /**
   * 是否接着原会话继续的一轮（追问、独立复核后的修改轮）。这一轮没开“先出计划”时，模型仍调用了计划确认（ExitPlanMode）的，
   * 宿主代为批准、不弹计划卡（V16 第 41 批真实任务：修改轮以“不出计划”启动，却弹出计划确认卡等律师点，白占时限）。
   */
  continued?: boolean;
}

export interface PolicyDecisionRecord {
  at: string;
  runId: string | null;
  sessionId: string;
  agentId: string;
  toolCallId: string;
  toolName: string;
  grade: ToolGrade | "mcp" | "unknown";
  decision: "approve" | "ask" | "deny";
  reason: string;
  crossBoundary: string | null;
  argsHash: string;
  /** 联网检索与网页抓取：出站内容的摘要（查询或 URL）。宿主出口据此把闸门请求对到这一次裁决（第 04 篇 §5.1）。 */
  egressDigest?: string;
}

/** 出站内容摘要：WebSearch 的查询、FetchURL 的 URL（与宿主出口从请求体算出的摘要比对）。 */
export function egressDigest(tool: "WebSearch" | "FetchURL", value: string): string {
  return createHash("sha256").update(`${tool}\u0000${value}`).digest("hex");
}

export interface HostPolicyRequest {
  sessionId: string;
  agentId: string;
  turnId: number;
  toolCallId: string;
  toolName: string;
  args: unknown;
  description: string | undefined;
  display: unknown;
}

/** 引擎侧 PermissionPolicyResult 的形状（ZP-4 补丁接受的返回值）。 */
export type PolicyResult =
  | { kind: "approve"; reason?: Record<string, string | number | boolean | null> }
  | { kind: "deny"; message: string; reason?: Record<string, string | number | boolean | null> }
  | { kind: "ask"; reason?: Record<string, string | number | boolean | null> };

interface RunState {
  ctx: RunPolicyContext;
  toolCalls: number;
  /** “本任务内允许”的范围键（不跨任务、不跨事项）。 */
  taskAllowances: Set<string>;
  /** 捆在一起的提问只退一次。 */
  askedToSplit?: true;
}

export interface HostPolicyDeps {
  broker: FileBroker;
  /** 工作区根（相对路径的解析基准，= kap-server workspace cwd）。 */
  workDir: string;
  manifests: ManifestRegistry;
  /** 执行域是否可用（第 02 篇 §9.10：不可用时代码执行关闭）。 */
  execDomainAvailable: () => boolean;
  onDecision?: (r: PolicyDecisionRecord) => void;
  /**
   * 检索式预筛（W1，收敛偏离 D-16）：由内核按事项令牌化器与当事人词典计算（与闸门同一份筛查代码），只回答“是否须律师确认”。
   * 须确认 → 宿主策略询问（确认卡）；律师批准后内核签发出站凭据，闸门独立核验。未提供或失败 → 交闸门逐条筛查（含实体即拒绝并提示改写）。
   */
  screenSearch?: (run: { runId: string; matterId: string }, query: string) => Promise<{ needsConfirmation: boolean }>;
}

/** 宿主策略的异步前置信息（只来自可信方：内核）。 */
export interface PolicyPreScreen {
  searchNeedsConfirmation?: boolean;
}

/**
 * 一问里捆了两件事（V57 第六轮律师评审，D-894）：“2026 年 11 月工资及 2023—2025 年年休假是否追加？”律师答“两项均不追加”，
 * 几乎没有争议的那 11,000 元工资跟着一起丢了。选项里有“两项均……”“都不……”的退回一次，请助手拆开；可以多选的不算，同一任务只退一次。
 */
const ALL_OR_NONE = /^(?:[一二两三四五几各上述以]{1,3}(?:项|笔|件|个|处|条|者)?(?:都|均|全部|全)|(?:都|均|全部|全都)(?:不|要|写|追加|主张|保留|放弃))/;
const TWO_THINGS = /[及和与、]|以及/;
export function tiedQuestion(args: unknown): string | null {
  const qs = (args as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(qs)) return null;
  for (const [i, q] of qs.entries()) {
    const x = q as { question?: unknown; options?: unknown; multi_select?: unknown } | null;
    if (!x || x.multi_select === true || typeof x.question !== "string" || !Array.isArray(x.options) || !TWO_THINGS.test(x.question)) continue;
    const hit = x.options.map((o) => String((o as { label?: unknown } | null)?.label ?? "").trim()).find((l) => ALL_OR_NONE.test(l));
    if (hit)
      return `第 ${i + 1} 问把几件事捆在一起问了（有个选项是“${hit.slice(0, 20)}”）。律师选了它，几乎没有争议的那一件也跟着没了。请拆成一问一件事，或者设成可多选、一件事一个选项；每一件写上三样：材料里怎么写的（原话、日期）、多少钱、你建议哪个。改好后把全部问题重新提一次。`;
  }
  return null;
}

export class HostPolicy {
  private readonly runsBySession = new Map<string, RunState>();
  readonly decisions: PolicyDecisionRecord[] = [];
  private readonly deps: HostPolicyDeps;

  constructor(deps: HostPolicyDeps) {
    this.deps = deps;
  }

  /** 把引擎会话绑定到一次业务运行（未绑定的会话一律拒绝）。 */
  bindSession(sessionId: string, ctx: RunPolicyContext): void {
    this.runsBySession.set(sessionId, { ctx, toolCalls: 0, taskAllowances: new Set() });
  }

  unbindSession(sessionId: string): void {
    this.runsBySession.delete(sessionId);
  }

  /** 记录“本任务内允许”（跨任务、跨事项无效；随会话解绑失效）。 */
  allowForTask(sessionId: string, key: string): void {
    this.runsBySession.get(sessionId)?.taskAllowances.add(key);
  }

  runContext(sessionId: string): RunPolicyContext | undefined {
    return this.runsBySession.get(sessionId)?.ctx;
  }

  /**
   * “本任务内允许”的范围键（审查 S2-02）：裁决原因 + 工具 + 去向类别（不含具体参数）。
   * 律师对某张卡选“本任务内允许”，只放行**同一原因**的同类调用——不会顺带放行超预算等别的原因的询问。
   */
  static allowanceKey(toolName: string, args: unknown, reason: string): string {
    if (toolName === "FetchURL") {
      const host = hostOf((args as { url?: unknown })?.url);
      return `${reason}|FetchURL|${host ?? "?"}`;
    }
    // 专业数据库检索：任务内放行只覆盖“只取法条原文”的查询；带企业、检索词、案号的键不同，仍逐次问（D-694）
    if (toolName === RESEARCH_START) return `${reason}|${toolName}|${articleLookupOnly(args) ? "articles" : "each"}`;
    return `${reason}|${toolName}`;
  }

  /**
   * 引擎实际调用的入口：WebSearch 在默认/自动档先经内核预筛（异步），其余同步裁决。
   * 预筛只能让裁决更严（放行 → 询问），不能放宽。
   */
  async evaluateAsync(req: HostPolicyRequest): Promise<PolicyResult> {
    let pre: PolicyPreScreen | undefined;
    const state = this.runsBySession.get(req.sessionId);
    const query = (req.args as { query?: unknown } | null)?.query;
    if (
      req.toolName === "WebSearch" &&
      this.deps.screenSearch &&
      state &&
      typeof query === "string" &&
      (state.ctx.mode === "default" || (state.ctx.mode === "auto" && !state.ctx.preauthorized.has("search_generalized"))) &&
      state.ctx.basisComplete &&
      (state.ctx.dataLevel === "L0" || state.ctx.dataLevel === "L1" || state.ctx.dataLevel === "L2")
    ) {
      try {
        const r = await this.deps.screenSearch({ runId: state.ctx.runId, matterId: state.ctx.matterId }, query);
        pre = { searchNeedsConfirmation: r.needsConfirmation === true };
      } catch {
        pre = undefined; // 预筛不可用：交闸门逐条筛查（含实体即拒绝）
      }
    }
    return this.evaluate(req, pre);
  }

  evaluate(req: HostPolicyRequest, pre?: PolicyPreScreen): PolicyResult {
    const hash = argsHash(req.args ?? {});
    const state = this.runsBySession.get(req.sessionId);
    const record = (
      decision: PolicyDecisionRecord["decision"],
      reason: string,
      grade: PolicyDecisionRecord["grade"],
      crossBoundary: string | null = null,
    ): void => {
      const r: PolicyDecisionRecord = {
        at: new Date().toISOString(),
        runId: state?.ctx.runId ?? null,
        sessionId: req.sessionId,
        agentId: req.agentId,
        toolCallId: req.toolCallId,
        toolName: req.toolName,
        grade,
        decision,
        reason,
        crossBoundary,
        argsHash: hash,
        ...(req.toolName === "WebSearch" && typeof (req.args as { query?: unknown } | null)?.query === "string"
          ? { egressDigest: egressDigest("WebSearch", (req.args as { query: string }).query) }
          : req.toolName === "FetchURL" && typeof (req.args as { url?: unknown } | null)?.url === "string"
            ? { egressDigest: egressDigest("FetchURL", (req.args as { url: string }).url) }
            : {}),
      };
      this.decisions.push(r);
      if (this.decisions.length > 5000) this.decisions.splice(0, 1000);
      this.deps.onDecision?.(r);
    };
    const deny = (reason: string, grade: PolicyDecisionRecord["grade"], message?: string): PolicyResult => {
      record("deny", reason, grade);
      return { kind: "deny", message: message ?? (reason === "chat_read_only" ? CHAT_READ_ONLY : `宿主策略拒绝：${reason}`), reason: { host_policy: reason } };
    };
    const approve = (reason: string, grade: PolicyDecisionRecord["grade"]): PolicyResult => {
      record("approve", reason, grade);
      return { kind: "approve", reason: { host_policy: reason } };
    };
    const ask = (reason: string, grade: PolicyDecisionRecord["grade"], crossBoundary: string | null): PolicyResult => {
      // 每次都须确认的原因（超预算、停止任务、定时、图像直送、L3a 检索）永不按任务放行（审查 S2-02）
      if (state && !ONCE_ONLY_REASONS.has(reason) && state.taskAllowances.has(HostPolicy.allowanceKey(req.toolName, req.args, reason))) {
        return approve(`task_allowance:${reason}`, grade);
      }
      record("ask", reason, grade, crossBoundary);
      return { kind: "ask", reason: { host_policy: reason, cross_boundary: crossBoundary } };
    };

    if (!state) return deny("unbound_session", "unknown");
    const { ctx } = state;
    // 不派子任务（V55 A3）：引擎配置里已不给这两个工具（engine-config.ts），这里是独立的一道，不看档位、预算与“本任务内允许”。
    // 不会误伤引擎自己：上下文整理在主助手名下发请求、不执行工具，会话标题不起助手；会另起助手的几处（派子任务与集群、旁问、/init、
    // 工作树编排）都没有从宿主进得去的入口——embed-drift 用例盯着上游有没有新增
    if (req.agentId !== MAIN_AGENT || req.toolName === "Agent" || req.toolName === "AgentSwarm") {
      return deny("subagents_off", "unknown", "宿主策略拒绝：这个任务不派子任务，请自己完成；材料多时用 materials.digest 批量取要点");
    }

    // MCP 工具：清单式授权（工具 ID + 副作用 + 资源 + 用途 + schema hash）
    if (req.toolName.startsWith("mcp__")) {
      const d = authorizeToolCall(
        this.deps.manifests,
        {
          toolId: req.toolName,
          boundMatterId: ctx.matterId,
          purpose: ctx.purpose,
          mode: ctx.mode,
          execDomainAvailable: this.deps.execDomainAvailable(),
          ...(ctx.preauthorized.has("connector_readonly")
            ? { preauthorized: new Set(this.deps.manifests.list().filter((m) => m.sideEffect === "read").map((m) => m.id)) }
            : {}),
        },
        req.args,
      );
      if (d.decision === "deny") return deny(d.reason, "mcp");
      if (!this.consumeBudget(state)) return this.overBudget(state, ask, deny, "mcp");
      if (d.decision === "ask") return ask(d.reason, "mcp", d.manifest?.sideEffect === "network" ? CROSS_BOUNDARY.connectorWrite : null);
      return approve(d.reason, "mcp");
    }

    if (LOCKED_OFF_TOOLS.has(req.toolName)) return deny("locked_off_experimental", "unknown");
    // G0 未开放的能力（能力账本“目标模式”“定时”为 G1）：目标须设预算与时限、运行生命周期按目标状态判定；
    // 定时任务触发的回合落在运行之外——在相应语义落地前失败关闭（审查 S2-01）
    const g0Off = G0_DISABLED_TOOLS[req.toolName];
    if (g0Off) return deny(g0Off, "unknown", `宿主策略拒绝：${req.toolName} 在当前版本未开放（${g0Off}）`);
    const spec = BUILTIN_TOOLS[req.toolName];
    if (!spec) return deny("unknown_tool", "unknown");

    // 路径区域检查（纵深：broker 是最终强制点，这里提前拒绝并给出可读原因）
    for (const field of spec.pathArgs ?? []) {
      const raw = (req.args as Record<string, unknown> | null)?.[field];
      if (typeof raw !== "string" || raw.length === 0 || raw.startsWith("kimi-file://")) continue;
      const abs = isAbsolute(raw) ? raw : resolve(this.deps.workDir, raw);
      const loc = this.deps.broker.locate(abs);
      // 计划模式：本会话自己的计划文件（引擎内部状态区中唯一对工具开放的路径；上游计划模式要求 Agent 把计划写到这里）
      const ownPlan =
        !!loc &&
        loc.zone.name === "engine" &&
        (req.toolName === "Read" || req.toolName === "Write" || req.toolName === "Edit") &&
        isOwnPlanFile(loc.rel, req.sessionId);
      if (!loc || (!TOOL_ZONES.has(loc.zone.name) && !ownPlan)) return deny("path_outside_matter", spec.grade, `宿主策略拒绝：路径不在本事项的材料区或工作区内（${field}）`);
      if (ownPlan) continue;
      if (spec.writes && loc.zone.name !== "work") return deny("write_outside_workspace", spec.grade, "宿主策略拒绝：只能写入本事项工作区；原件区只读、交付区只由人发布");
      if (req.toolName === "Bash" && loc.zone.name !== "work") return deny("bash_cwd_outside_workspace", spec.grade);
    }

    const mode = ctx.mode;
    switch (spec.grade) {
      case "UI": {
        const tied = req.toolName === "AskUserQuestion" && !state.askedToSplit ? tiedQuestion(req.args) : null;
        if (tied) {
          state.askedToSplit = true;
          return deny("question_ties_two_things", spec.grade, tied);
        }
        return approve("interaction", spec.grade);
      }
      case "plan":
        // 权限层放行；计划本身的确认由工具自己的交互发起（引擎侧权限模式固定 manual），业务层呈现为审批卡。
        // “自动”档且未开“先出计划”时，宿主按自动档语义代为批准该确认（runtime.ts，记 run.approval_auto）
        if (mode === "chat") return deny("chat_read_only", spec.grade);
        // 接着原会话、未开“先出计划”的一轮（默认档、自动档）同样代批：续接的会话可能仍在计划模式，或模型照着前一轮的习惯又出计划。
        // V18 首轮 A3：默认档的主任务律师没选“先看计划”（选了“直接做”）时，模型自发出的计划同样代批——原先只有自动档与续接代批，
        // 律师选了“直接做”仍会被计划卡拦住（与上游 Kimi Code 2.4.0 起“计划模式只能由用户打开”同向）。
        // 手动档（每一步都要律师确认）照旧出卡；开了“先出计划”的照旧出卡；问答档在上面已拒绝
        return approve(mode !== "manual" && !ctx.planFirst ? "plan_auto_approved" : "plan_review_by_card", spec.grade);
      case "T0":
        if (!this.consumeBudget(state)) return this.overBudget(state, ask, deny, spec.grade);
        return mode === "manual" ? ask("manual_mode", spec.grade, null) : approve("read_within_matter", spec.grade);
      case "T0'":
        if (mode === "chat") return deny("chat_read_only", spec.grade);
        if (ctx.dataLevel === "L3a" || ctx.dataLevel === "L3b") return deny("image_to_model_forbidden_l3", spec.grade);
        if (!ctx.basisComplete) return deny("basis_pending_no_egress", spec.grade);
        return ask("image_to_model", spec.grade, CROSS_BOUNDARY.imageToModel);
      case "T1":
      case "T2":
      case "T3":
        if (mode === "chat") return deny("chat_read_only", spec.grade);
        // 不可降级：执行域不可用时代码执行关闭，只运行可信工具（第 02 篇 §9.10；审查 R-10）
        if (spec.grade === "T2" && !this.deps.execDomainAvailable()) return deny("execution_domain_unavailable", spec.grade, "宿主策略拒绝：本机执行域不可用，代码执行已关闭（不会在执行域之外运行代码）");
        if (req.toolName === "Bash") {
          // 超时档位收紧（第 04 篇 §4.1：前台 ≤ 5 分钟、后台 ≤ 60 分钟、禁止 disable_timeout；执行域另有同值硬上限）
          const a = (req.args ?? {}) as { run_in_background?: unknown; timeout?: unknown; disable_timeout?: unknown };
          if (a.disable_timeout === true) return deny("bash_disable_timeout_forbidden", spec.grade, "宿主策略拒绝：不支持 disable_timeout（后台命令最长 60 分钟）");
          if (a.run_in_background === true && typeof a.timeout === "number" && a.timeout > 3600) {
            return deny("bash_background_timeout_cap", spec.grade, "宿主策略拒绝：后台命令最长 60 分钟（timeout ≤ 3600）");
          }
        }
        if (!this.consumeBudget(state)) return this.overBudget(state, ask, deny, spec.grade);
        if (mode === "manual") return ask("manual_mode", spec.grade, null);
        return approve(spec.grade === "T1" ? "draft_within_workspace" : spec.grade === "T2" ? "exec_within_domain" : "orchestration_within_budget", spec.grade);
      case "T2-stop":
        if (mode === "chat") return deny("chat_read_only", spec.grade);
        return ask("stop_task_requires_confirmation", spec.grade, CROSS_BOUNDARY.stopTask);
      case "T4": {
        if (mode === "chat" && !ctx.basisComplete) return deny("basis_pending_no_egress", spec.grade);
        if (ctx.dataLevel === "L3b") return deny("search_forbidden_l3b", spec.grade);
        if (!ctx.basisComplete) return deny("basis_pending_no_egress", spec.grade);
        if (!this.consumeBudget(state)) return this.overBudget(state, ask, deny, spec.grade);
        if (ctx.dataLevel === "L3a") return ask("search_l3a_each_query", spec.grade, CROSS_BOUNDARY.searchEntity);
        if (mode === "manual") return ask("manual_mode", spec.grade, null);
        // 默认/自动档：出站闸门逐条去标识；预授权“泛化后放行”时由闸门泛化
        if (mode === "auto" && ctx.preauthorized.has("search_generalized")) return approve("preauthorized_generalized_search", spec.grade);
        // 含当事人实体（内核预筛）：确认卡——原文放行 / 本任务内允许 / 改写后允许 / 拒绝；批准后内核签发凭据、闸门独立核验（第 02 篇 §9.5①、§11.2；W1 收敛 D-16）
        if (pre?.searchNeedsConfirmation) return ask("search_entity_requires_confirmation", spec.grade, CROSS_BOUNDARY.searchEntity);
        return approve("search_screened_by_gate", spec.grade);
      }
      case "T5": {
        if (mode === "chat") return deny("chat_read_only", spec.grade);
        // 四项依据任一“待确认”：只运行不出站的本机能力（第 02 篇 §8.1）
        if (!ctx.basisComplete && ctx.dataLevel !== "L0" && ctx.dataLevel !== "L1") return deny("basis_pending_no_egress", spec.grade);
        const url = (req.args as { url?: unknown } | null)?.url;
        const host = hostOf(url);
        if (!host) return deny("fetch_url_invalid", spec.grade);
        if (!this.consumeBudget(state)) return this.overBudget(state, ask, deny, spec.grade);
        const allowlisted = ctx.fetchAllowlist.some((d) => host === d || host.endsWith(`.${d}`));
        // 白名单域名：默认档与自动档都自动（第 02 篇 §9.4 T5“白名单域名自动”；自动档不比默认档更严——复核 S5-A07）；手动档每一步都问
        if (allowlisted) return mode === "manual" ? ask("manual_mode", spec.grade, null) : approve("fetch_allowlisted_domain", spec.grade);
        return ask("fetch_new_domain", spec.grade, CROSS_BOUNDARY.fetchNewDomain);
      }
      case "T8":
        if (mode === "chat") return deny("chat_read_only", spec.grade);
        return ask("schedule_requires_confirmation", spec.grade, CROSS_BOUNDARY.schedule);
      default:
        return deny("unhandled_grade", spec.grade);
    }
  }

  /** 工具调用次数的预算。到了上限就不再加：律师批准的那一次照做，下一次仍会问。 */
  private consumeBudget(state: RunState): boolean {
    if (state.toolCalls >= state.ctx.budget.maxToolCalls) return false;
    state.toolCalls += 1;
    return true;
  }

  private overBudget(
    state: RunState,
    ask: (reason: string, grade: PolicyDecisionRecord["grade"], cb: string | null) => PolicyResult,
    deny: (reason: string, grade: PolicyDecisionRecord["grade"], message?: string) => PolicyResult,
    grade: PolicyDecisionRecord["grade"],
  ): PolicyResult {
    // 自动档：预算硬上限；默认/手动档：超出预算是跨边界动作，每次都问律师
    if (state.ctx.mode === "auto") return deny("budget_hard_cap", grade, "宿主策略拒绝：已达本任务预算硬上限（自动档）");
    return ask("over_budget", grade, CROSS_BOUNDARY.budget);
  }
}

/** `<home>/sessions/<wd>/<session_id>/agents/main/plans/<file>.md`（engine 区内相对分量），且必须是本会话自己的计划目录。 */
function isOwnPlanFile(rel: readonly string[], sessionId: string): boolean {
  return (
    rel.length === 6 && rel[1] === sessionId && rel[2] === "agents" && rel[3] === MAIN_AGENT && rel[4] === "plans" && /^[A-Za-z0-9._-]+\.md$/.test(rel[5] ?? "")
  );
}

export const RESEARCH_START = "mcp__legal__research_start";
/** 每次都须确认、永不按任务放行的裁决原因（审查 S2-02；第 02 篇 §9.5⑥ 超预算等跨边界动作逐次确认）。 */
export const ONCE_ONLY_REASONS: ReadonlySet<string> = new Set([
  "over_budget",
  "stop_task_requires_confirmation",
  "schedule_requires_confirmation",
  "image_to_model",
  "search_l3a_each_query",
]);

/** G0 未开放的工具 → 拒绝原因（能力账本“目标模式”“定时”为 G1）。 */
const G0_DISABLED_TOOLS: Readonly<Record<string, string>> = Object.freeze({
  CreateGoal: "goal_mode_not_enabled_g0",
  SetGoalBudget: "goal_mode_not_enabled_g0",
  UpdateGoal: "goal_mode_not_enabled_g0",
  CronCreate: "schedule_not_enabled_g0",
  CronDelete: "schedule_not_enabled_g0",
});

function hostOf(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}
