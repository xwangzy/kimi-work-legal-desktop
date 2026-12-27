/**
 * kap-server 有限调用面（v9 第 04 篇 §3.2“路由白名单”：宿主只调用能力账本需要的约 20–30 条路由，其余在宿主侧拒绝，
 * 上游新增路由默认不可达）。
 *
 * - 本类是宿主访问嵌入 kap-server 的**唯一**通道，不提供任何通用透传：每个方法对应一条白名单路由，请求体由本类构造；
 * - 不调用：改会话 profile 的其余字段（可切 yolo/auto 权限模式、换模型、开 Tower/Swarm）、
 *   删除会话、生成标题、`:btw`/`:compact`（额外 Agent 与 token 消耗）、`prompts::steer` 与队列操作（律师中途补的话走 `/steer`，见 say）；
 * - 提示词只含文本部件与宿主选定的模型：不透传 permission_mode / profile / disabled_tools / agent_id；
 *   不接受按本机路径的附件（ZP-22 另在引擎侧拒绝）；
 * - 审批答复只带 decision 与 feedback：不带 scope（`scope:'session'` 会写入持久的会话级放行规则）；
 *   “本任务内允许”由宿主策略自己记录（policy.ts allowForTask）；
 * - 会话是否还忙、后台任务、目标：不走路由，经嵌入入口 `sessionState` 在进程内读取（新版引擎的任务与目标只随对话事件流给出）；
 * - 业务错误：kap-server 恒返回 HTTP 200，结果看信封 code（0 = 成功）。
 */
import type { EmbeddedServer, EmbeddedSessionState, EventEnvelope } from "../vendor/kap-embed/kap-embed.mjs";

export class KapError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data: unknown = null) {
    super(`kap ${code}: ${message}`);
    this.name = "KapError";
    this.code = code;
    this.data = data;
  }
}

/** 宿主可达的 kap-server 路由（方法 + 注册路径）。测试据此证明其余已注册路由不可达。 */
export const KAP_ROUTE_ALLOWLIST: readonly string[] = Object.freeze([
  "POST /api/v1/sessions",
  "GET /api/v1/sessions/:session_id",
  "POST /api/v1/sessions/:tail",
  // 只经 enterPlanMode 使用：请求体固定为 {agent_config:{plan_mode:true}}（“先出计划”）；不提供改模型、权限模式、Tower/Swarm 的入口
  "POST /api/v1/sessions/:session_id/profile",
  "POST /api/v1/sessions/:session_id/prompts",
  // 任务进行中律师补的一句（D-690）：插进当前回合，只含文本
  "POST /api/v1/sessions/:session_id/steer",
  "GET /api/v1/sessions/:session_id/interactions",
  "POST /api/v1/sessions/:session_id/interactions/:interaction_id",
  "GET /api/v1/sessions/:session_id/file-history/changes",
  "GET /api/v1/sessions/:session_id/file-history/content",
]);

/** `POST /sessions/:tail` 允许的会话动作（不含 :delete、:btw、:compact、:takeover、:reload、:undo）。 */
export const SESSION_ACTIONS: ReadonlySet<string> = new Set(["cancel", "restore"]);

const ID = /^[A-Za-z0-9_.-]{1,128}$/;

function id(v: string, what: string): string {
  if (!ID.test(v)) throw new KapError(40001, `invalid ${what}`);
  return v;
}

export interface KapSession {
  id: string;
  workspace_id: string;
  title: string;
  busy: boolean;
  metadata: { cwd: string; [k: string]: unknown };
  [k: string]: unknown;
}

interface KapInteractionBase {
  interaction_id: string;
  session_id: string;
  agent_id: string;
  created_at: string;
  tool_call_id?: string;
}

/** 等待律师处理的一项：确认（approval）或提问（question）。 */
export type KapInteraction =
  | (KapInteractionBase & { kind: "approval"; request: { tool_name: string; action: string; tool_input_display?: unknown; expires_at: string } })
  | (KapInteractionBase & {
      kind: "question";
      request: {
        questions: {
          id: string;
          question: string;
          header?: string;
          options: { id: string; label: string; description?: string }[];
          multi_select?: boolean;
        }[];
      };
    });

export type KapAnswer =
  | { kind: "single"; option_id: string }
  | { kind: "multi"; option_ids: string[] }
  | { kind: "other"; text: string }
  | { kind: "multi_with_other"; option_ids: string[]; other_text: string }
  | { kind: "skipped" };

export class KapClient {
  private readonly server: EmbeddedServer;

  constructor(server: EmbeddedServer) {
    this.server = server;
  }

  /** 唯一的调用出口：方法 + 具体路径，按白名单模板校验后才注入。 */
  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    if (!matchesAllowlist(method, path)) throw new KapError(40301, `route not in host allowlist: ${method} ${path.split("?")[0]}`);
    const r = await this.server.inject(method, path, body);
    const env = r.body as { code?: number; msg?: string; data?: unknown };
    if (!env || typeof env.code !== "number") throw new KapError(50001, `malformed envelope (${r.statusCode})`);
    if (env.code !== 0) throw new KapError(env.code, env.msg ?? "error", env.data ?? null);
    return env.data as T;
  }

  createSession(cwd: string, title?: string): Promise<KapSession> {
    return this.call("POST", "/api/v1/sessions", { metadata: { cwd }, ...(title ? { title } : {}) });
  }

  getSession(sessionId: string): Promise<KapSession> {
    return this.call("GET", `/api/v1/sessions/${id(sessionId, "session_id")}`);
  }

  /** 会话当前状态（是否还忙、后台任务、目标）：进程内读取，不经路由。 */
  state(sessionId: string): Promise<EmbeddedSessionState> {
    return this.server.sessionState(id(sessionId, "session_id"));
  }

  /**
   * 开工前看一眼法律工具连着没有，没连上就重连一次（V56 第七轮界面评审 R1，D-598）。引擎把工具服务记成“需要登录”之后不会自己再连，
   * 这个事项往后每件任务都看不到材料和法条。进程内调用，不经路由。
   */
  ensureTools(sessionId: string, name: string): Promise<{ status: string; reconnected: boolean; error?: string }> {
    return this.server.ensureToolServer(id(sessionId, "session_id"), name);
  }

  /** 提交提示词：只有文本部件；模型由宿主选定（上游 default_model 不生效，首个提示必须显式带模型）。 */
  prompt(sessionId: string, p: { text: string; model: string; promptId?: string }): Promise<{ prompt_id: string; status: string }> {
    if (typeof p.text !== "string" || p.text.length === 0) throw new KapError(40001, "prompt text required");
    return this.call("POST", `/api/v1/sessions/${id(sessionId, "session_id")}/prompts`, {
      content: [{ type: "text", text: p.text }],
      model: p.model,
      ...(p.promptId ? { prompt_id: id(p.promptId, "prompt_id") } : {}),
    });
  }

  /** 律师在任务进行中补的一句：插进当前回合，助手做完手上这一步就看到。只有文本，不换模型。 */
  say(sessionId: string, text: string): Promise<{ accepted_as: string }> {
    if (!text) throw new KapError(40001, "text required");
    return this.call("POST", `/api/v1/sessions/${id(sessionId, "session_id")}/steer`, { content: [{ type: "text", text }] });
  }

  /** 停止会话：当前回合与全部后台任务（Agent 与后台命令）一并停止。 */
  cancelSession(sessionId: string): Promise<{ cancelled: boolean }> {
    return this.sessionAction(sessionId, "cancel", { include_background: true });
  }

  /** 把磁盘上的会话装入引擎（已在线时直接返回在线会话）。 */
  restoreSession(sessionId: string): Promise<KapSession> {
    return this.sessionAction(sessionId, "restore");
  }

  private sessionAction<T>(sessionId: string, action: string, body?: unknown): Promise<T> {
    if (!SESSION_ACTIONS.has(action)) throw new KapError(40301, `session action not allowed: ${action}`);
    return this.call("POST", `/api/v1/sessions/${id(sessionId, "session_id")}:${action}`, body);
  }

  /**
   * 让会话以计划模式开始（v9 第 02 篇 §9.3“先出计划”）。profile 路由的唯一用途：请求体固定只含 plan_mode，
   * 不透传任何其他 agent_config 字段（permission_mode、model、tower_mode、swarm_mode、goal_* 均不可达）。
   */
  enterPlanMode(sessionId: string): Promise<unknown> {
    return this.call("POST", `/api/v1/sessions/${id(sessionId, "session_id")}/profile`, { agent_config: { plan_mode: true } });
  }

  async pendingInteractions(sessionId: string): Promise<KapInteraction[]> {
    const r = await this.call<{ items: KapInteraction[] }>("GET", `/api/v1/sessions/${id(sessionId, "session_id")}/interactions`);
    return r.items;
  }

  /** 审批答复：不带 scope（不写入会话级持久放行规则）。 */
  resolveApproval(sessionId: string, approvalId: string, decision: "approved" | "rejected" | "cancelled", feedback?: string): Promise<{ outcome: string }> {
    return this.respond(sessionId, approvalId, { kind: "approval", decision, ...(feedback ? { feedback: feedback.slice(0, 10_000) } : {}) });
  }

  answerQuestion(sessionId: string, questionId: string, answers: Record<string, KapAnswer>): Promise<{ outcome: string }> {
    return this.respond(sessionId, questionId, { kind: "question", answers });
  }

  private respond(sessionId: string, interactionId: string, body: Record<string, unknown>): Promise<{ outcome: string }> {
    return this.call("POST", `/api/v1/sessions/${id(sessionId, "session_id")}/interactions/${id(interactionId, "interaction_id")}`, body);
  }

  fileChanges(sessionId: string, turnId: number): Promise<{ changes: { path: string; status: string; additions: number; deletions: number; binary?: boolean }[]; recorded: boolean }> {
    if (!Number.isInteger(turnId) || turnId < 0) throw new KapError(40001, "invalid turn_id");
    return this.call("GET", `/api/v1/sessions/${id(sessionId, "session_id")}/file-history/changes?turn_number=${turnId}`);
  }

  fileContent(sessionId: string, turnId: number, path: string, phase: "start" | "end" = "end"): Promise<{ content: { version: number; content?: string; binary?: boolean } | null }> {
    if (!Number.isInteger(turnId) || turnId < 0) throw new KapError(40001, "invalid turn_id");
    const q = new URLSearchParams({ turn_number: String(turnId), path, phase });
    return this.call("GET", `/api/v1/sessions/${id(sessionId, "session_id")}/file-history/content?${q.toString()}`);
  }

  subscribe(sessionId: string, onEvent: (e: EventEnvelope) => void): Promise<() => void> {
    return this.server.subscribe(id(sessionId, "session_id"), onEvent);
  }
}

/** 具体路径是否匹配白名单模板（:tail 另核对会话动作）。 */
export function matchesAllowlist(method: string, fullPath: string): boolean {
  const path = fullPath.split("?")[0]!;
  const segs = path.split("/").filter(Boolean);
  for (const entry of KAP_ROUTE_ALLOWLIST) {
    const [m, tpl] = entry.split(" ") as [string, string];
    if (m !== method) continue;
    const t = tpl.split("/").filter(Boolean);
    if (t.length !== segs.length) continue;
    let ok = true;
    for (let i = 0; i < t.length && ok; i++) {
      const ts = t[i]!;
      const s = segs[i]!;
      if (ts === ":tail") {
        const k = s.lastIndexOf(":");
        ok = k > 0 && ID.test(s.slice(0, k)) && SESSION_ACTIONS.has(s.slice(k + 1));
      } else if (ts.startsWith(":")) {
        ok = ID.test(s);
      } else {
        ok = ts === s;
      }
    }
    if (ok) return true;
  }
  return false;
}
