/**
 * 无事项问答的组装：模型按次选、问题经出站闸门的问答路由发出、取不到回答时照实说原因。V56 从内核组装里搬出，行为不变。
 */
import { createGateProvider, mockProvider, ModelBroker, thinkingControlOf, thinkingParams } from "@zr-legal/model-broker";
import { randomUUID } from "node:crypto";
import { seatQaReason } from "../account-session.ts";
import { ControlPlaneClient } from "../control-plane/client.ts";
import { FirmGovernance } from "../control-plane/governance.ts";
import { KernelGate } from "../egress/kernel-gate.ts";
import { MatterTokenStore } from "../egress/matter-tokens.ts";
import { mintTaskToken } from "../identity.ts";
import { LawdbHolder } from "../services/content-updates.ts";
import { catalogProblemText, ModelCatalogService } from "../services/model-catalog.ts";
import { selectedModelOf } from "../services/model-prefs.ts";
import { abortableChunks, collectStreamText, QaChatService } from "../services/qa-chat.ts";
import { classifiedAudit, type KernelCore } from "./core.ts";

export interface QaDeps {
  tokens: MatterTokenStore;
  lawdb: LawdbHolder["proxy"];
  broker: ModelBroker;
  gate: KernelGate;
  governance: FirmGovernance;
  controlPlane: ControlPlaneClient | null;
  modelCatalog: ModelCatalogService;
  onModelRejection: (codeOrMessage: string | null | undefined) => void;
  broadcast: (msg: Record<string, unknown>) => void;
  readPdf: (buf: Buffer, filename: string) => Promise<{ text: string; pageCount: number | null; unreadablePages: number }>;
}

export function createQa(core: KernelCore, deps: QaDeps): QaChatService {
  const { db, env } = core;
  const { tokens, lawdb, broker, gate, governance, controlPlane, modelCatalog, onModelRejection, broadcast, readPdf } = deps;
  // 无事项问答（第 04 篇 §5.3；W1）：当事人词典检查在本机；问题经出站闸门的问答路由（/q/<会话>）发往网关，不带事项编号；
  // 离线 mock 提供方时在本机模拟（不出站）；回答流式取回，部分内容经 chat.delta 广播给界面
  const qaGate = createGateProvider({
    socket: async () => (await gate.ensure()).socketPath,
    token: (task) => mintTaskToken({ tid: task.tid, uid: task.uid, mid: "qa", ...(task.rid ? { rid: task.rid } : {}), jti: `qa_${randomUUID()}`, scope: ["qa:chat"] }, 300),
    onRejection: (r) => onModelRejection(r.code),
  });
  return new QaChatService({
    readPdf,
    onClassified: classifiedAudit(core, "qa"),
    db,
    tokens,
    lawdb,
    // 第 47 批：律师按次选模型（K3 / K2.6）；QaChatService 已按可选列表核过，这里只按别名取路由
    routes: () => broker.routeAliases(),
    thinkingOf: (alias) => thinkingControlOf(broker.resolveRoute(alias)),
    // 第 66 批：可选模型、显示名与缺省读云端模型目录（ZR_QA_ROUTE 只作开发覆盖）；律师在问答里记住的模型按本人存在本机
    catalog: () => modelCatalog.models(),
    // 第 75 批（复评 #17）：从没取到过本所的目录时先取一次；仍取不到不发送，说明原因（取不到的代码见 catalogProblemText）
    catalogGate: async () => ((await modelCatalog.ensureVerified("qa_unverified")) ? null : catalogProblemText(modelCatalog.problem()?.code ?? "catalog_unverified", null, { unverified: true })),
    selectedRoute: (tid, uid) => selectedModelOf(db, tid, uid, "qa"),
    defaultRoute: () => env.ZR_QA_ROUTE ?? modelCatalog.defaultFor("qa"),
    ask: async (input) => {
      const route = broker.resolveRoute(input.route);
      // 深度思考开关 → 上游参数（第 49 批按官方参数表改）：K3 系列用 reasoning_effort（深度 max / 快速 low，K3 不支持 thinking 参数），
      // K2.6 用 thinking.type（enabled / disabled）；温度不发。映射在 model-broker thinkingParams，出口由 gateBody 再按路由能力过滤一遍
      const req = { model: route.alias, messages: input.messages, stream: true, ...thinkingParams(route, input.deep) };
      // 第 71 批第三轮：律师点“停止”时不再产出，并关闭上游连接（abortableChunks 调用源迭代器 return()）
      if (route.provider === "mock") return collectStreamText(abortableChunks((await mockProvider.chatStream(route, req)).chunks, input.signal), input.onDelta, input.onReasoning);
      // 第 74 批（QB-5）：本机没有席位令牌（还没分到名额、刚分到还没取）时先立即取一次（至多等 4 秒、节流 10 秒）——管理员刚分配了名额，律师一问即可用
      if (governance.mode === "control_plane" && !governance.seatToken() && !governance.exitMode()) await controlPlane?.seatHint({ wait: true, waitMs: 4_000 }).catch(() => false);
      const meta = { nonce: randomUUID(), clientIdempotencyId: `qa_${randomUUID()}`, task: { tid: input.tenantId, uid: input.userId, mid: "qa", rid: input.conversationId }, routePrefix: `/q/${encodeURIComponent(input.conversationId)}`, ...(input.signal ? { signal: input.signal } : {}) };
      // 第 75 批：停止信号也交给闸门请求本身（undici 中止即断开连接）——流正卡在等下一段时 return() 要等下一段到来才生效，信号不用等
      return collectStreamText(abortableChunks((await qaGate.chatStream(route, req, meta)).chunks, input.signal), input.onDelta, input.onReasoning);
    },
    onPartial: (streamId, text, conversationId) => broadcast({ type: "chat.delta", stream_id: streamId, text, ...(conversationId ? { conversation_id: conversationId } : {}) }),
    // 回答进度（第 48 批）：思考中 / 撰写中，界面显示等待状态用；带思考到目前为止的文字（V56 D-540）
    onProgress: (streamId, p, conversationId) => broadcast({ type: "chat.progress", stream_id: streamId, phase: p.phase, thought_chars: p.thought_chars, ...(p.thought ? { thought: p.thought } : {}), ...(conversationId ? { conversation_id: conversationId } : {}) }),
    // 不选时用不用深度思考：缺省快速回答；ZR_QA_THINKING=on 恢复为深度思考
    defaultDeep: env.ZR_QA_THINKING === "on",
    // 第 74 批（QB-5）：取不到回答时，本机没有席位令牌的原因（没有名额 / 被收回 / 被限流）照实说，不说成“登录已失效”
    seatReason: () => (governance.mode === "control_plane" && !governance.seatToken() ? seatQaReason(controlPlane?.lastSync?.steps.seat ?? null, controlPlane?.clientOutdated() ?? null) : null),
    // 第 74 批 FX9（QB-10）：没有 AI 额度的工作空间（离所工作室“无 AI 额度”）问答被拒时如实说
    noAllowance: () => controlPlane?.cachedQuota()?.view.firm?.no_allowance === true,
  });
}
