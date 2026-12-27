/**
 * 本机法律内核（方案 v5.0 第 4 篇 §1：律所侧单一内核——桌面内嵌 / 所内节点无界面同一代码）。
 *
 * 组装：加密 SQLite 事项账本（页级加密已接线：主密钥经 safeStorage 解封一次性交付，§5.1）+
 * 本地持久任务队列 + 签名事件 hash 链（§5.2/§6.4）+ 密钥体系（§5.3：律所根密钥/设备证书/
 * 事项密钥分发/恢复托管分持）+ 法律工具（内核内模块）+ 本机模型代理 + 出站闸门 +
 * 内核 API（§15.2）+ 本机端点（MCP / OpenAI 兼容，供 Agent 宿主）。
 */
import { ocrModelPathsIn } from "@zr-legal/parse-ocr/client";
import { lookupRefused } from "./services/interaction-cards.ts";
import { matterSide } from "./services/route-context.ts";
import { modelFailureText, qaErrorMessage } from "./services/qa-chat.ts";
import { mainCacheTtlOf } from "./services/run-ledger.ts";
import { excludeFromContentIndex } from "./services/not-indexed.ts";
import { purgeWsKeys } from "./ws-keys.ts";
import { Timers } from "./timers.ts";
import { zoneKeysFor } from "./ws-keys.ts";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { SoftwareSigner } from "@zr-legal/keys";
import { cleanupRestoreStaging, readBackupState } from "./services/backup.ts";
import { ActivityOutbox, runAttemptNo } from "./services/activity-outbox.ts";
import { ImproveService } from "./services/improve-feedback.ts";

import { EgressGate, type DestinationKind } from "@zr-legal/egress";
import { ModelBroker } from "@zr-legal/model-broker";
import { DomainError, LEGAL_MCP_TOOLS } from "@zr-legal/domain";
import { loadConfig, defaultGatePath, defaultPipePath, validActivation, type KernelConfig, type KernelOptions } from "./config.ts";
import { KernelDb } from "./db.ts";
import { BlobStore } from "./blobs.ts";
import { TaskQueue } from "./queue.ts";
import { localRunSql, purgeForeignEventsOnLocalRuns, runIsLocal } from "./services/run-ownership.ts";
import { createApi } from "./api/index.ts";
import { createAccountState } from "./boot/account-state.ts";
import { createLocalCopies } from "./boot/local-copies.ts";
import { startBackground, startCloudTimers } from "./boot/background.ts";
import { startJobs } from "./boot/jobs.ts";
import { openWorkspace, type BootPhase } from "./boot/open-workspace.ts";
import { createQa } from "./boot/qa.ts";
import { classifiedAudit } from "./boot/core.ts";
import { reconcileSources } from "./services/library.ts";
import { refuseTypedMarks } from "./services/classified-typed.ts";
import { extendStatus } from "./boot/status.ts";
import { installOnboarding } from "./boot/onboarding-api.ts";
import { installRecovery } from "./boot/recovery-api.ts";
import { parseWithPipeline } from "./services/parse-pipeline.ts";
import { runChildSelftest, type ChildSelftestResult } from "./services/child-selftest.ts";
import { taskTokenKey, type Identity } from "./identity.ts";
import { startEarlyDigest } from "./egress/runtime-digest.ts";
import { getFirmRootPrivateKey } from "./devices.ts";
import { accountErrorText } from "./account-session.ts";
import { DeviceShareConfirm } from "./services/device-share.ts";
import { lockTextOf } from "./services/departed-lock.ts";
import { dropActivationClaim, membersApi, ONBOARDING_METHODS, readActivationClaim, reconcilePendingRestore } from "./services/onboarding.ts";
import { FirmGovernance, localDevPolicyBody, firmPolicyInputOf, type FirmPolicyInput } from "./control-plane/governance.ts";
import { ControlPlaneClient } from "./control-plane/client.ts";
import { searchBlocked, firmBundleBytes, parsePublicKeyMap } from "@zr-legal/firm-trust";
import { appendAuditEvent, createLedgerSigner, rowPayloadHash } from "./ledger-signer.ts";
import { AsyncMutex, Semaphore } from "./mutex.ts";
import { ContentUpdater } from "./services/content-updates.ts";
import { totalmem } from "node:os";
import { createBlobCipher } from "./blob-cipher.ts";
import { liveKeysOf, reevaluateChains, type SyncDeps } from "./sync-engine.ts";
import { chainEncryptEpoch, hasChain } from "./member-log.ts";
import { createLegalWorkflow, expireOrphanedAgentWaits, systemFailureOf } from "./executor/executor.ts";
import { createKapAgentClient, type KapAgentClient, type KapMatterPolicy } from "./executor/kap-agent-client.ts";
import { materialTextOf } from "./services/material-text.ts";
import { recordBlock } from "./services/matter-record.ts";
import { listRecords } from "./services/work-records.ts";
import { servedFacts, servedPromptBlock } from "./services/served-dates.ts";
import { createOtherMatterGuard } from "./services/other-matters.ts";
import { matterWords, snapshotWords } from "./services/prompt-words.ts";
import { recordReviewerRequests, settledReviewItems } from "./services/reviewer-requests.ts";
import type { WorkDeps } from "./tools/tools/issues.ts";
import type { Reader } from "./services/analysis.ts";
import { startLocalServer, localServerPort, type LocalServers } from "./local-server.ts";
import { ResearchJobs } from "./services/research-jobs.ts";
import type { HostRequest, HostResponse } from "@zr-legal/office";
import { OfficeEngine } from "./services/office-engine.ts";
import { docxPages } from "./services/page-limit.ts";
import { styledForExport } from "./services/doc-style.ts";
import type { OfficeRooms } from "./services/office-rooms.ts";
import { OfficeJobs } from "./services/office-jobs.ts";
import { ProdbService, socketProdbPort } from "./services/prodb.ts";
import type { ProdbSource } from "@zr-legal/research-contract/prodb";
import { legalToolManifests, setLegalToolLock } from "./tools/registry.ts";
import { MatterTokenStore } from "./egress/matter-tokens.ts";
import { createHash } from "node:crypto";
import { ReviewNotices } from "./services/review-notices.ts";
import { readRosterCache } from "./services/team-roster.ts";
import { EscrowService, escrowSettled } from "./services/escrow.ts";
import { confirmationAt, FirmGovernanceService, governanceBody, riskMembers } from "./services/firm-governance.ts";
import { noteDailyCounts, noteEscrowCustody, noteTrustReports, queueRefund } from "./services/firm-duties.ts";
import { enqueueRemovals, everOwnersOf, ownersOf, relayRemovalOf, secondPersonNeeded } from "./services/firm-governance-api.ts";
import { gateRuntimePath, KernelGate } from "./egress/kernel-gate.ts";
import { aiAuthorizedOf, dataLevelOf, GATE_KNOWN_ONLY_SCOPE } from "./egress/gate-host.ts";
import { EgressApprovalStore } from "./services/egress-approvals.ts";
import { screenSearchQuery } from "@zr-legal/egress-gate";
import { ModelCatalogService } from "./services/model-catalog.ts";
import { ReminderService } from "./services/reminders.ts";
import { ShareRelaySync } from "./services/share-relay.ts";
import { reissueReceiptRelayCopy, relayCopyOf } from "./services/matter-lifecycle.ts";
import { mintTaskToken } from "./identity.ts";
import { FileSink, errFields, loadOrCreateSalt, slog } from "@zr-legal/safe-log";

export interface Kernel {
  invoke(method: string, params?: unknown): Promise<unknown>;
  identity: Identity;
  config: KernelConfig;
  localPort: number;
  pipePath: string;
  /** 内部（测试与本进程内模块用）：账本与块存储句柄；UI/加载项不得使用。 */
  db: KernelDb;
  blobs: BlobStore;
  /** 内部（本进程内模块用，如 firm-node 定时任务上链）：签名事件链签名器。 */
  signer: ReturnType<typeof createLedgerSigner>;
  /** 内部（测试用）：Agent 宿主客户端（kap-host；任务状态与宿主进程号）。 */
  agentClient: KapAgentClient;
  /** 内部（测试用）：任务队列（退出模式下的暂停与恢复，复核 S6-C14）。 */
  queue: TaskQueue;
  /** 内部（测试与设备页用）：出站闸门的内核侧（拉起、授权、去向记录）。 */
  gate: KernelGate;
  /** 内部（测试用）：是否挂了在线内容更新的定时检查（复核 B13-K04：待激活模式不挂）。 */
  contentCheckScheduled: boolean;
  /** 撤权擦除（审计 S3 1-4）：清理本机律师已不是成员的事项的 Agent 数据与工作区密钥；返回处理的事项。同步后与启动时自动执行。 */
  purgeRevokedAgentData(): Promise<string[]>;
  /** 同步引擎的依赖（测试直接驱动引擎用）。 */
  syncDeps(): SyncDeps;
  /**
   * 随包子进程自检（第 52 批，安装冒烟用；偏离 D-215 的验证缺口）：经产品同一代码路径逐个真拉起出站闸门、隔离解析进程、Agent 宿主与 W 执行域，
   * 只回结果码。不发网络请求、不调用模型。主进程经专用消息 kernel.child_selftest 调用，不在内核方法表里。
   */
  /** 内部（测试用）：本机签名记录的依赖（争点、复核意见入稿）。 */
  workDeps(tenantId: string): WorkDeps;
  childSelftest(): Promise<ChildSelftestResult>;
  /** 编辑器网页的请求。不是界面能调的方法：只由主进程的 kwl-office 协议（开发时是本机端口）转进来。 */
  editorRequest(r: HostRequest): Promise<HostResponse>;
  onBroadcast(cb: (msg: Record<string, unknown>) => void): void;
  close(): Promise<void>;
}

/**
 * 关闭本机 HTTP 端点而不被长连接拖住（第 72 批，A1 S7）：先断空闲连接，500 毫秒后仍没关完就断开全部连接，2 秒封顶。
 * 关闭时 Agent 宿主、闸门已先关掉，剩下的只可能是空闲的 keep-alive 连接或已无人等待的请求。
 */
export function closeServerPromptly(s: import("node:http").Server, graceMs = 500, capMs = 2_000): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const timers: NodeJS.Timeout[] = [];
    const finish = () => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      resolve();
    };
    try {
      s.close(() => finish());
    } catch {
      finish();
      return;
    }
    s.closeIdleConnections?.();
    timers.push(setTimeout(() => s.closeAllConnections?.(), graceMs));
    timers.push(setTimeout(finish, capMs));
    for (const t of timers) t.unref?.();
  });
}

/** 用当前主密钥试开账本（从备份恢复后确认主进程已采用旧主密钥；复核 R2A-15）。 */
function canOpenLedger(file: string, key: string | undefined): boolean {
  if (!existsSync(file)) return false;
  try {
    const d = new KernelDb(file, { key });
    try {
      d.get(`SELECT COUNT(*) AS n FROM sqlite_master`, []);
    } finally {
      d.close();
    }
    return true;
  } catch {
    return false;
  }
}

/** 第 74 批（D-325）：团队空间锁定期间仍可调用的方法（重新登录页、状态、诊断、取签名目录）。 */
export const LOCKED_METHODS = (m: string): boolean => m.startsWith("account.") || m.startsWith("diagnostics.") || m === "kernel.status" || m === "kernel.capabilities" || m === "control_plane.sync" || m === "control_plane.status";

const PROFILE_MUTATION_METHODS = new Set(["workspaces.switch", "teams.join", "teams.leave"]);
const SESSION_MUTATION_METHODS = new Set(["account.login", "account.logout", "account.signout_for_login", "account.unbind_for_login", ...PROFILE_MUTATION_METHODS]);

const SESSION_ENTRY_METHODS = new Set([
  "account.status", "account.login", "account.logout", "account.registration_meta",
  "account.sms_send", "account.reset_request", "account.reset_confirm",
  "account.signout_for_login", "account.unbind_for_login", "kernel.status", "kernel.capabilities",
  "connection.diagnose", "control_plane.status", "control_plane.sync", "models.list",
]);

export async function createKernel(opts: KernelOptions = {}): Promise<Kernel> {
  // 第 72 批（A1 §2.4 T1）：启动各阶段耗时（毫秒）。进程启动到这里（装载 bundle + 等 kernel.init）记为 init_wait
  const bootSinceProc = Math.round(process.uptime() * 1000);
  const bootStartedAt = Date.now();
  let bootMarkAt = bootStartedAt;
  let config = loadConfig(opts);
  // 从备份恢复的收尾（第 14 批第二轮复核 R2A-15）：清掉复制中途留下的暂存；待生效的激活记录在主密钥已被采用时生效，否则回滚
  cleanupRestoreStaging(config.dataRoot);
  if (config.onboarding && reconcilePendingRestore(config.dataRoot, (f) => canOpenLedger(f, config.dbKey), validActivation) === "promoted") config = loadConfig(opts);
  const env = config.env;
  // 第 72 批（A1 S3，安全审查 09 P2-6）：闸门 Node 的摘要在内核启动一开始就在工作线程里开始算（与下面开库、迁移、法规库、方法模板这些主线程同步工作并行），
  // 第一次拉起闸门时只等这份结果；每次拉起照旧完整核验（kernel-gate.ts startInner）
  const gateRuntime: string | undefined = env.KWL_GATE_NODE ? env.KWL_GATE_NODE : (process as any).versions?.electron ? "node" : undefined;
  const gateDigestEarly = env.KWL_GATE_NODE_SHA256 ? startEarlyDigest(gateRuntimePath(gateRuntime)) : null;
  // 统一脱敏日志（v9.2 §3.6）：内核单写数据根下 logs/；记录编号按本机盐 hash（盐与日志分开存放）
  const logSink = new FileSink({ dir: join(config.workspaceDir, "logs"), salt: loadOrCreateSalt(join(config.workspaceDir, ".log-salt")) });
  slog.setSink(logSink);
  const bootOnboarding = config.onboarding === true;
  const bootPhase = (phase: BootPhase): void => {
    const now = Date.now();
    slog.event("KERNEL_BOOT_PHASE", { phase, ms: now - bootMarkAt, onboarding: bootOnboarding });
    bootMarkAt = now;
  };
  slog.event("KERNEL_BOOT_PHASE", { phase: "init_wait", ms: bootSinceProc, onboarding: bootOnboarding });

  const workspace = openWorkspace(config, opts.handoff, bootPhase);
  const { core, copyMissing, contentKeys, distChannel, lawdbChoice, lawdbHolder, skillsChoice, skillsBundle, handoff, escrowStrict, activity, improveKey } = workspace;
  const { db, identity, device, firm, signer, keysDir } = core;
  const lawdb = lawdbHolder.proxy;
  const escrowRef: { current: EscrowService | null } = { current: null };

  // 律所治理（v9 阶段 6：控制面最小集的本机一侧）。控制面地址与控制面公钥随客户端构建固定（G0 开发形态经本机配置给出）；
  // 未配置控制面 = 开发形态：律所策略沿用本机配置项（D-17），不检查许可
  const governance = new FirmGovernance({
    db,
    tenantId: identity.tenantId,
    userId: identity.userId,
    deviceId: device.deviceId,
    rootPublicKeyPem: firm.rootPublicKeyPem,
    signer,
    env,
    controlPlaneBase: env.ZR_CONTROL_PLANE_BASE || null,
    cpKeys: parsePublicKeyMap(env.ZR_CONTROL_PLANE_KEYS),
    seatKeys: parsePublicKeyMap(env.ZR_SEAT_KEYS),
  });
  /** 生效的律所策略（每次读取：控制面下发、过期回退与签名人吊销即时生效）。 */
  const firmPolicy = (): FirmPolicyInput => firmPolicyInputOf(governance.effectivePolicy().body);
  /** 负责人关掉了这个事项的外部检索（与闸门同一判定）。 */
  const searchOff = (run: { matter_id: string; tenant_id: string }): boolean => searchBlocked(governanceBody(db, run.tenant_id), governance.anonIdOf(run.matter_id));
  const lookupBlockOf = (matterId: string): string | null => matterSide(db, matterId, searchOff({ matter_id: matterId, tenant_id: identity.tenantId })).lookupBlock ?? null;

  // 材料块按事项密钥加密（§5.1 收尾：hash 按明文寻址、落盘密文、读路径透明解密）
  // 链模式按链上已声明的纪元（第 12 批复核 S12B-31/32）：keyctx 在后面才建好，这里延迟取
  const chainEpochRef: { fn: ((mid: string) => number | null | undefined) | null } = { fn: null };
  const blobs = new BlobStore(
    config.blobDir,
    createBlobCipher({ db, deviceId: device.deviceId, encPrivateKeyPem: device.keys.encPrivateKeyPem, chainEpoch: (mid) => chainEpochRef.fn?.(mid) }),
  );

  // 法规库加载留痕（§6.4 审计只记元数据：版本与签名状态，不记正文）
  {
    const st = lawdb.status();
    db.tx(() => {
      const r = db.run(`INSERT INTO audit_events (tenant_id, actor_id, action, object_kind, object_id, detail_hash) VALUES (?,?,?,?,?,?)`, [
        identity.tenantId,
        identity.userId,
        "lawdb.load",
        "lawdb",
        st.package_version,
        null,
      ]);
      const row = db.get<Record<string, unknown>>(`SELECT * FROM audit_events WHERE audit_event_id = ?`, [Number(r.lastInsertRowid)]);
      signer.append({ kind: "audit_event", refId: String(r.lastInsertRowid), matterId: null, type: "lawdb.load", payloadHash: rowPayloadHash(row ?? {}) });
    });
  }

  const store = {
    run: (sql: string, params: unknown[]) => void db.run(sql, params),
    all: <T,>(sql: string, params: unknown[]) => db.all<T>(sql, params),
    tx: <T,>(fn: () => T): T => db.tx(fn),
    // 去向记录落库后同事务上链（§5.2/§6.4）
    onRecord: (rec: { recordId: string; matterId: string; payloadHash: string }) =>
      signer.append({ kind: "egress_record", refId: rec.recordId, matterId: rec.matterId, type: "egress.record", payloadHash: rec.payloadHash }),
  };

  // 内核本身不发起任何外连（v9 第 04 篇 §1.2 第 3 条：模型、检索、抓取一律经出站闸门进程；上游地址与凭据只经 IPC 到闸门）。
  // v5 进程内闸门库只保留事项策略裁决、mock 链路与 IM 收发的去向记录：主机白名单一律为空（任何直连都会被拒绝）
  const allowedHosts: Record<DestinationKind, readonly string[]> = {
    maas_model: [],
    byok_model: [],
    private_model: [],
    moonshot_verify: [],
    law_source: [],
    timestamp: [],
    content_update: [],
    support_upload: [],
    im_inbound: [],
    im_outbound: [],
    mock_local: [],
  };
  const egress = new EgressGate(store, {
    allowedHosts,
    pseudonymPolicy: (env.ZR_PSEUDONYM_POLICY ?? "block") as "block" | "replace",
  });

  // 工具清单锁文件（审查 R-08）：验签失败或缺失 → 法律工具一律不暴露（失败关闭）
  setLegalToolLock(config.toolManifestFile, config.lawdbSignerPub);

  // 令牌化工作区（v9 第 02 篇 §8.3–§8.4）：事项令牌密钥与令牌表在本机事项账本
  const tokens = new MatterTokenStore(db);

  // 出站闸门（v9 第 04 篇 §1.1、§5.1：独立进程、唯一出口；按需拉起）。模型代理与 Agent 宿主的模型、检索、抓取都只经闸门
  let gateEntry = "packages/egress-gate/src/main.ts";
  try {
    gateEntry = fileURLToPath(new URL("../../egress-gate/src/main.ts", import.meta.url));
  } catch {
    // CJS 制品：由 ZR_EGRESS_GATE_ENTRY 指定（产品形态为独立签名二进制）
  }
  // 撤销集在闸门授权里使用（声明在前，下面填充）
  const revokedRids = new Set<string>(
    db.all<{ run_id: string }>(`SELECT run_id FROM runs WHERE status = 'cancelled'`, []).map((r) => r.run_id),
  );
  const revokedJtis = new Set<string>();
  let resolveRouteForGate: (alias: string) => ReturnType<ModelBroker["resolveRoute"]> | null = () => null;
  // 出站批准凭据（W1，收敛偏离 D-16）：本机设备签名密钥签发，闸门按设备公钥独立核验
  const approvals = new EgressApprovalStore(db, { deviceId: device.deviceId, signer: device.signer });
  const gate = new KernelGate({
    db,
    deviceId: device.deviceId,
    env,
    socketPath: defaultGatePath(config),
    entryPath: env.ZR_EGRESS_GATE_ENTRY ?? gateEntry,
    ...(gateRuntime ? { runtime: gateRuntime } : {}),
    ...(env.KWL_GATE_NODE_SHA256 ? { runtimeSha256: env.KWL_GATE_NODE_SHA256, runtimeDigestEarly: gateDigestEarly } : {}),
    secret: taskTokenKey(),
    revoked: { rids: revokedRids, jtis: revokedJtis },
    tokens,
    signer,
    resolveRoute: (alias) => resolveRouteForGate(alias),
    approvals,
    deviceSigner: device.signer,
    // 自动档开始时的预授权（经事项策略钳制）：泛化后的检索；图像原样送模型不能预授权（逐次确认）
    preauth: (rid) => ({ searchGeneralized: runOptionsOf(db, rid, firmPolicy()).preauthorized.includes("search_generalized"), images: false }),
    governance,
    // V55 §4.1“快一点”：只在所选模型支持低强度时压低
    mainCacheTtl: mainCacheTtlOf(config.env),
    fastPace: (rid) => {
      const r = db.get<{ model: string | null; pace: string | null }>(`SELECT model, json_extract(input_snapshot,'$.pace') AS pace FROM runs WHERE run_id = ?`, [rid]);
      return r?.pace === "fast" && (resolveRouteForGate(r.model ?? "legal/k3")?.allowedEfforts ?? []).includes("low");
    },
  });
  /** 第 66 批：云端模型目录（下面建好后填入；登录成功、网关按模型拒绝时据此刷新）。 */
  const modelCatalogRef: { current: ModelCatalogService | null } = { current: null };
  /** 第 72 批（F5）：上一次控制面同步是否成功（null = 还没同步过）；由失败转为成功时通知界面重取。 */
  let lastSyncOk: boolean | null = null;
  /** 第 71 批：控制面客户端的引用（会话核对在客户端建好之前就要定义）。 */
  const improveRef: { current: ImproveService | null } = { current: null };
  const controlPlaneRef: { current: ControlPlaneClient | null } = { current: null };
  const keyWipeRef: { current: (() => Promise<unknown>) | null } = { current: null };
  // 第 72 批（U-2）：成员电脑“接收团队共享事项”的事后确认（控制面客户端建好之后再建；同步发现证书已被换发时据此取回）
  const deviceShareRef: { current: DeviceShareConfirm | null } = { current: null };
  const broadcastRef: { current: ((msg: Record<string, unknown>) => void) | null } = { current: null };
  const account = createAccountState(core, {
    governance,
    cloud: () => controlPlaneRef.current,
    broadcast: (msg) => broadcastRef.current?.(msg),
    refreshCatalog: (reason, o) => modelCatalogRef.current?.refresh(reason, o),
  });
  const onModelRejection = account.onModelRejection;
  // 第 75 批（V49，S-4）：持根上报（这台电脑握着律所根、导出过几份带律所根的恢复包）——函数在下面恢复包一节定义后赋值
  let firmRootReportRef: (() => { packaged: number; sig: string } | null) | null = null;
  // 控制面客户端（只在配置了控制面时）：请求经闸门代发，内核本身不联网
  const controlPlane =
    governance.mode === "control_plane" && !config.onboarding
      ? new ControlPlaneClient({
          gov: governance,
          relay: (req) => gate.cp(req),
          tenantId: identity.tenantId,
          device: { deviceId: device.deviceId, cert: device.cert, signer: device.signer },
          cloudCredential: {
            keys: parsePublicKeyMap(env.ZR_CONTROL_PLANE_KEYS),
            signPublicKeyPem: device.keys.signPublicKeyPem,
            encPublicKeyPem: device.keys.encPublicKeyPem,
            ...account.recoveryCert,
          },
          // G0 开发形态：创始工作区持律所根私钥（devices.ts 文件头声明）；开通时登记根公钥用
          firmRoot: () => {
            try {
              const r = getFirmRootPrivateKey(keysDir);
              return { publicKeyPem: r.publicKeyPem, privateKeyPem: r.privateKeyPem };
            } catch {
              return null;
            }
          },
          // 第 66 批（V40，D-292）：创始设备的律所公钥包（公开数据）随登记上传——控制面据此给个人账号的新电脑直接登记（存量律所由此回填）
          firmBundle: () => {
            if (!firm.recoveryPublicKeyPem) return null;
            try {
              const r = getFirmRootPrivateKey(keysDir);
              return { recovery_public_key_pem: firm.recoveryPublicKeyPem, sig: new SoftwareSigner(r.privateKeyPem).signSync(firmBundleBytes(identity.tenantId, r.publicKeyPem, firm.recoveryPublicKeyPem)) };
            } catch {
              return null;
            }
          },
          firmRootReport: () => firmRootReportRef?.() ?? null,
          keyWipe: () => keyWipeRef.current?.() ?? Promise.resolve(),
          governanceSync: () => {
            // 经中继得知自己被移出的，随同步报给中软（不等律师来删本机副本）
            for (const r of db.all<{ k: string }>(`SELECT k FROM relay_kv WHERE k LIKE 'removed:%'`)) {
              const e = relayRemovalOf({ db, keyctx, tenantId: identity.tenantId }, r.k.slice("removed:".length), identity.userId);
              if (e) enqueueRemovals(db, identity.tenantId, [e]);
            }
            return firmGov.sync().then(() => settleOffboardedRef.current?.());
          },
          // 客户端版本（主进程从安装包取，经 ZR_APP_VERSION 给内核）：随登记请求上报，控制面只做版本分布统计
          clientVersion: env.ZR_APP_VERSION ?? null,
          // 第 75 批（V49）：使用统计发件箱——设备登记成功后随同步发出（POST /v1/devices/activity，同一设备签名通道），不另开定时器与连接
          activity: activity ? new ActivityOutbox(db) : null,
          // V57：共性问题反馈（两道授权都开了才有东西可发）
          improve: { sync: async (call) => (improveRef.current ? await improveRef.current.sync(call) : "off") },
          // 第 13 批：经开通码激活的创始设备首次登记根公钥时出示认领凭据，登记成功即删除暂存
          activationClaim: () => readActivationClaim(keysDir),
          onEnrolled: () => dropActivationClaim(keysDir),
          // 第 44 批：控制面请求附账号会话；控制面说要重新登录 → 记原因、清掉本机席位令牌（AI 停用）、通知界面出登录框
          sessionToken: () => account.session && !account.session.device_pending ? account.session.token : null,
          // 第 72 批（A1 H2）：首次同步没成的退避重试间隔（缺省 2/4/8/16/30 秒；ZR_CP_FIRST_RETRY_MS="50,100" 供用例调短，"off" 关）
          ...(env.ZR_CP_FIRST_RETRY_MS ? { firstSyncRetryMs: env.ZR_CP_FIRST_RETRY_MS === "off" ? [] : env.ZR_CP_FIRST_RETRY_MS.split(",").map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x >= 10 && x <= 600_000) } : {}),
          // 第 64 批：只认“这次请求带的会话就是现在的会话”——退出登录时发出的同步，答复在重新登录之后才回来，不能把刚登录的人再踢回登录页
          onSessionProblem: (code, sent) => {
            if ((account.session?.token ?? null) !== sent) return;
            account.markProblem(code, "sync");
          },
          // 第 75 批（V49，A1）：这台电脑的设备签名在云端持续无效（云端目录里同一编号挂着别的公钥、或本机证书链不上云端）——
          // 不再静默重试、静默用旧目录：转入“这台电脑需要重新验证”（持久化，界面出重新登录页；用验证码登录后内核带新会话重新登记本机证书）
          onDeviceAuthBroken: (code) => {
            if (account.problem || account.session?.device_pending || account.switching) return;
            slog.event("KERNEL_DEVICE_REVERIFY", { action: "required", reason: /^[a-z][a-z0-9_]{0,47}$/.test(code) ? code : "other" });
            account.markProblem("device_reverify_required", "sync");
          },
          // 退出模式下启动时暂停的任务：退出模式解除后（同步取得许可）入队（复核 S6-B34）
          onSynced: (report) => {
            // 第 72 批（F5 故障注入）：同步由失败转为成功（含首次同步重试后才成功）时，重取模型目录并通知界面重取账号与额度——
            // 原来注册阶段失败过的那段时间里界面取套餐 / 模型目录都失败了，恢复后不会再取，侧栏“试用”标识与模型列表停在旧状态
            if (report.ok && lastSyncOk !== true) {
              if (lastSyncOk === false) {
                void modelCatalogRef.current?.refresh("sync_recovered", { minIntervalMs: 5_000 });
                broadcast({ type: "cloud.synced" });
              }
            }
            lastSyncOk = report.ok;
            account.noteSignedDeparture();
            // 第 72 批（U-2）：管理员已在律所根电脑上确认这台电脑，云端设备记录换成了律所根证书、本机还没取回——立即取回并换证（随后重启）
            if (report.steps.register === "device_cert_superseded") void deviceShareRef.current?.status().catch(() => undefined);
            if (governance.exitMode()) return;
            const n = queue.resumeParked();
            if (n > 0) slog.event("KERNEL_EXIT_MODE_LIFTED", { resumed: n });
          },
        })
      : null;
  controlPlaneRef.current = controlPlane;
  // V57 共性问题反馈（services/improve-feedback.ts）：没连云端的开发形态没有
  const improve =
    improveKey && controlPlane
      ? new ImproveService({
          db,
          tenantId: identity.tenantId,
          userId: identity.userId,
          deviceId: device.deviceId,
          key: improveKey,
          appVersion: env.ZR_APP_VERSION ?? null,
          now: () => Date.now(),
          personal: () => account.personal,
          request: (m, p, b) => controlPlane.request(m, p, b),
          openSigned: (e, kind) => governance.openSigned(e, kind),
          audit: (action, detail) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: "improve", objectId: identity.userId, matterId: null, ...(detail === undefined ? {} : { detail }) }),
          notify: () => broadcastRef.current?.({ type: "improve.updated" }),
        })
      : null;
  improveRef.current = improve;
  // V55 G0⑤～⑧、G1a、G1c：本所治理文件、确认记录、上报发件箱与每日链头（services/firm-governance.ts）
  const settleOffboardedRef: { current: (() => Promise<void>) | null } = { current: null };
  const firmGov: FirmGovernanceService = new FirmGovernanceService({
    db,
    tenantId: identity.tenantId,
    userId: identity.userId,
    call: controlPlane ? (m, p, b) => controlPlane.request(m, p, b) : null,
    openSigned: (env, kind) => governance.openSigned(env, kind),
    alert: (area, code, subject, detail) => governance.alert(area, code, subject, detail),
    audit: (action, kind, objectId, detail) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind, objectId, matterId: kind === "matter" ? objectId : null, ...(detail === undefined ? {} : { detailHash: createHash("sha256").update(JSON.stringify(detail)).digest("hex") }) }),
    everOwnersOf: (mid) => everOwnersOf({ db, keyctx, tenantId: identity.tenantId }, mid),
    beforeFlush: () => {
      if (!governanceBody(db, identity.tenantId)?.team) return;
      noteDailyCounts(db, identity.tenantId, identity.userId);
      noteTrustReports(db, identity.tenantId);
      if (escrowStrict && existsSync(join(keysDir, "firm-root.json"))) noteEscrowCustody(db, identity.tenantId, escrowSettled(db, identity.tenantId, keysDir), () => new SoftwareSigner((JSON.parse(readFileSync(join(keysDir, "firm-root.json"), "utf8")) as { privateKeyPem: string }).privateKeyPem));
    },
    onChanged: (body) => {
      // 关闭使用统计：不再采集，待发的也清掉
      if (body.usage_stats === "off") db.run(`DELETE FROM activity_outbox WHERE sent_at IS NULL AND dropped_at IS NULL`, []);
      improveRef.current?.firmChanged();
      broadcastRef.current?.({ type: "governance.updated" });
    },
    onSent: (kind, ref) => {
      if (kind === "device_receipt") db.run(`UPDATE own_device_notices SET reported_at = ? WHERE tenant_id = ? AND device_id = ? AND reported_at IS NULL`, [new Date().toISOString(), identity.tenantId, ref.slice(0, ref.lastIndexOf(":"))]);
      // 移出的计数送到了：这台电脑上等着的擦除现在可以做
      if (kind === "member_removal") wipeAfterReportRef.current?.();
    },
  });
  const wipeAfterReportRef: { current: (() => void) | null } = { current: null };
  /** 团队事项的删除要不要第二人确认（个人工作室、开发形态不要）。 */
  const needsSecondPerson = (collabScope: string): boolean =>
    secondPersonNeeded(db, { tenantId: identity.tenantId, collabScope, controlPlane: !!controlPlane, personal: account.personal });
  // 只有目标档案的内核持有目标设备密钥。跨档案登录必须在此完成云端设备登记校验和会话绑定。
  if (controlPlane && account.session?.device_pending === "device_binding_pending") {
    const pending = account.session;
    try {
      const registered = await controlPlane.registerWithSession(pending.token);
      if (registered.ok) {
        const confirmed = await controlPlane.confirmSessionBinding(pending.token);
        if ((confirmed.onboarding as { state?: unknown } | undefined)?.state === "ready") {
          const { device_pending: _pending, ...session } = pending;
          account.ops.save(session);
          account.ops.clearProblem();
          account.ops.noteMeta(confirmed);
        }
      }
    } catch (e) {
      slog.event("KERNEL_PROFILE_SESSION_HANDOFF_FAILED", errFields(e));
    }
  }
  /** 确定性工作流经闸门的任务令牌：绑定当前执行中的尝试与纪元（尝试已结束 → 令牌不绑定纪元 → 闸门拒绝）。 */
  // 内核自己发起的独立复核（knownOnly）另带 model:known_only：闸门整段只替换已知名单（V16 第 41 批）。这个函数只在内核进程里由 broker 调用，
  // 交给助手宿主的运行令牌另由 kap-agent-client 按固定 scope 签发，宿主拿不到带这一项的令牌
  const gateTokenFor = (task: { tid: string; uid: string; mid: string; rid?: string | undefined; aid?: string | undefined; knownOnly?: boolean | undefined }): string => {
    const a = task.rid && task.aid ? db.get<{ fence_token: number }>(`SELECT fence_token FROM attempts WHERE attempt_id = ? AND run_id = ? AND status = 'running'`, [task.aid, task.rid]) : undefined;
    return mintTaskToken(
      { tid: task.tid, uid: task.uid, mid: task.mid, ...(task.rid ? { rid: task.rid } : {}), ...(task.aid ? { aid: task.aid } : {}), ...(a ? { fen: a.fence_token } : {}), scope: task.knownOnly ? ["model:chat", GATE_KNOWN_ONLY_SCOPE] : ["model:chat"] },
      600,
    );
  };
  const broker = new ModelBroker(store, egress, env, { gate: { socket: async () => (await gate.ensure()).socketPath, token: gateTokenFor, onRejection: (r) => onModelRejection(r.code) } });
  resolveRouteForGate = (alias) => {
    try {
      return broker.resolveRoute(alias);
    } catch {
      return null;
    }
  };
  // 第 66 批（V40）：云端模型目录——经控制面通道拉取、验签、只进不退、缓存；没有控制面（开发形态、试用版、待激活）只用内置两项。
  // 采用新目录即更新本机模型路由（broker 只认目录里可用的与内置两项）
  const modelCatalog = new ModelCatalogService({
    pull: controlPlane ? () => controlPlane.modelCatalogEnvelope() : null,
    open: (envelope) => governance.openSigned(envelope, "kwl-model-catalog"),
    tenantId: identity.tenantId,
    cacheFile: controlPlane ? join(config.workspaceDir, "model-catalog.json") : null,
    onChange: (doc) => broker.setCatalog(doc?.models ?? []),
    log: (event, fields) => {
      const outcome = event.endsWith("FETCH_FAILED") ? "fetch_failed" : event.endsWith("INVALID") ? "invalid" : event.endsWith("STALE") ? "stale" : "cache_failed";
      // 第 75 批（V49，A1）：带上失败代码（原来只记“失败了”，Mac 上 3 天的失败看不出是签名无效）
      slog.event("KERNEL_MODEL_CATALOG", { outcome, trigger: typeof fields.reason === "string" && /^[a-z_]{1,40}$/.test(fields.reason) ? fields.reason : "other", ...(typeof fields.code === "string" && /^[a-z][a-z0-9_]{0,47}$/.test(fields.code) ? { code: fields.code } : {}) });
    },
  });
  broker.setCatalog(modelCatalog.models());
  modelCatalogRef.current = modelCatalog;
  // 第 74 批 FX4（P0-1）：只执行、恢复这台电脑发起的任务（同事电脑上发起、经同步收到的任务只读）
  const queue = new TaskQueue(db, { concurrency: Number(env.ZR_KERNEL_CONCURRENCY ?? 2), isLocalRun: (runId) => runIsLocal(db, runId, device.deviceId) });
  const ioMutex = new AsyncMutex(); // §4.5：材料解析与 OCR 批次排队（8 GB 笔记本内存预算；Agent 运行另有独立槽位）
  const localStats = { rejectedPathRequests: 0, rejectedPaths: [] as string[], rejectedToolCalls: 0 }; // 探针 2：管道非白名单请求/工具调用取证

  // 急停撤销集（§15.2 runs.cancel：立即撤销任务令牌 → 工具端点与模型代理立即拒绝）
  // 令牌撤销（v9 第 04 篇 §8；阶段 1 审查 R-01/R-06）：
  // - 取消的任务按 rid 撤销（用户急停即时生效）；宿主退出、超时、取消按 jti（Agent 任务 ID）撤销；
  // - 此外端点每次调用都按 attempts 行复核“尝试仍在执行且纪元一致”——任何终态、被新尝试取代、重启中断都使令牌立即失效，
  //   不依赖内存撤销集（重启后内存集为空也不影响）。
  // 撤销即中止在途请求（复审 N-01）：本机端点启动后接上 sweepNow；之前的撤销由 200 ms 周期复核兜底；闸门在途请求同时中止
  let sweepInflight: () => void = () => {};
  const revokeRun = (rid: string) => {
    revokedRids.add(rid);
    sweepInflight();
    gate.revoke(rid);
  };
  const revokeToken = (jti: string) => {
    revokedJtis.add(jti);
    sweepInflight();
  };

  // 内核本机端点的命名管道（法律 MCP 与模型代理；Agent 宿主只经它与内核的 IPC 通信，§4.2 网络层）
  const pipePath = defaultPipePath(config);
  const readerRef: { current: Reader | null } = { current: null };
  const researchRef: { current: ResearchJobs | null } = { current: null };
  const officeRef: { current: OfficeJobs | null } = { current: null };
  // 第 78 批（D-378）：律所自有订阅的专业数据库（北大法宝、威科先行官方 MCP）——授权经闸门 IPC、查询经闸门 /m/<事项>/prodb；
  // 令牌只在本档案的工作区数据库。本所允许哪些库由控制面用量视图 research.prodb 下发（旧云端没有这一段 = 缺省允许）
  const prodb = new ProdbService({
    db,
    gate: (req) => gate.prodb(req),
    query: socketProdbPort({
      socket: async () => (await gate.ensure()).socketPath,
      token: (task) => {
        const a = task.aid ? db.get<{ fence_token: number }>(`SELECT fence_token FROM attempts WHERE attempt_id = ? AND run_id = ? AND status = 'running'`, [task.aid, task.rid]) : undefined;
        return mintTaskToken({ tid: task.tid, uid: task.uid, mid: task.mid, rid: task.rid, ...(task.aid ? { aid: task.aid } : {}), ...(a ? { fen: a.fence_token } : {}), scope: ["egress:prodb"] }, 300);
      },
    }),
    allowedSources: () => {
      const r = (controlPlaneRef.current?.cachedQuota()?.view as { research?: { prodb?: unknown } } | undefined)?.research;
      return Array.isArray(r?.prodb) ? r.prodb.filter((x): x is ProdbSource => x === "pkulaw" || x === "wkinfo") : null;
    },
    onChange: (source) => broadcastRef.current?.({ type: "prodb.changed", source }),
  });
  // v9：开放任务由 kap-host（Kimi Code kap-server 私有嵌入）承载——唯一引擎（K9-1：v5 SDK 宿主已退役，ZR_AGENT_ENGINE 不再有效）
  let kapEntry = "packages/kap-host/src/main.ts";
  try {
    kapEntry = fileURLToPath(new URL("../../kap-host/src/main.ts", import.meta.url));
  } catch {
    // CJS 制品：由 ZR_KAP_HOST_ENTRY 指定
  }
  // K9-1：v5 SDK 宿主曾把材料快照以明文写进 <工作区>/agent-tasks（只在开发形态出现过）——退役后启动即删除遗留目录
  // 删除失败（文件被占用等）不阻断启动：下次启动再删（复核 S7A-01）
  try {
    rmSync(join(config.workspaceDir, "agent-tasks"), { recursive: true, force: true });
  } catch {
    // 下次启动重试
  }
  // 数据根不进 Windows 搜索的内容索引（Y5 P1-7）：后台进行，不阻塞启动
  void excludeFromContentIndex(config.workspaceDir).then((outcome) => slog.event("KERNEL_INDEX_EXCLUDE", { outcome }));
  slog.event("KERNEL_STARTED", {
    engine: "kap",
    at_rest: env.ZR_AT_REST === "required" ? "required" : env.ZR_AT_REST === "off" ? "off" : "on",
    control_plane: env.ZR_CONTROL_PLANE_BASE ? "configured" : "dev",
  });
  const kapAgentClient = createKapAgentClient({
    entryPath: env.ZR_KAP_HOST_ENTRY ?? kapEntry,
    dataRoot: join(config.workspaceDir, "kap"),
    kernelSocket: pipePath,
    gate: { socket: async () => (await gate.ensure()).socketPath, routes: gate.routes() },
    // Grep/Glob 由 kap-host 宿主内检索完成（审计 S3 第 2 步：工作区是密文，不再使用原生 rg）；字段只为兼容旧宿主
    trustedRgPath: null,
    // 方法模板（Kimi Code Skills）：验签物化后的可信区；校验失败即不加载任何技能（不降级加载部分）
    trustedDir: skillsBundle.ok ? skillsBundle.dir : null,
    // 只供测试（上下文压缩验收 K7-3）：ZR_KAP_TEST_CONTEXT 缩小引擎上下文窗口；安装包形态（落盘加密 required、控制面必需）不传
    ...(env.ZR_KAP_TEST_CONTEXT && env.ZR_AT_REST !== "required" && env.ZR_REQUIRE_CONTROL_PLANE !== "1" ? { testMaxContextSize: Number(env.ZR_KAP_TEST_CONTEXT) } : {}),
    // 安装包形态：主进程按随包运行时清单给出（apps/desktop/electron/runtime-paths.cjs）
    ...(env.KWL_W_RUNTIME_DIR || env.KWL_RUNTIME_NODE_SHA256 || env.KWL_RUNTIME_NODE_VERSION
      ? {
          wRuntime: {
            ...(env.KWL_W_RUNTIME_DIR ? { dir: env.KWL_W_RUNTIME_DIR } : {}),
            ...(env.KWL_RUNTIME_NODE_SHA256 ? { nodeSha256: env.KWL_RUNTIME_NODE_SHA256 } : {}),
            ...(env.KWL_RUNTIME_NODE_VERSION ? { nodeVersion: env.KWL_RUNTIME_NODE_VERSION } : {}),
          },
        }
      : {}),
    manifests: () => legalToolManifests().list(),
    legalMcpTools: [...LEGAL_MCP_TOOLS],
    // 落盘加密（审计 S3 第 1 步）：每次运行下发本事项的区密钥；安装包形态（ZR_AT_REST=required）宿主缺密钥即拒绝运行
    // ZR_AT_REST=off 只供开发对照（安装包形态由主进程固定为 required，环境变量不可覆盖）
    ...(env.ZR_AT_REST === "off" && env.ZR_REQUIRE_CONTROL_PLANE !== "1"
      ? {}
      : {
          atRest: {
            mode: env.ZR_AT_REST === "required" ? ("required" as const) : ("optional" as const),
            keys: (mid: string) => zoneKeysFor({ db, deviceId: device.deviceId, encPublicKeyPem: device.keys.encPublicKeyPem, encPrivateKeyPem: device.keys.encPrivateKeyPem }, mid),
          },
        }),
    matterPolicy: (mid) => kapMatterPolicy(db, mid, firmPolicy()),
    // 不与材料导入/OCR 共用 ioMutex（核查 P0-3）：独立的运行槽位，≤ 8 GB 设备 1 个、其余 2 个（每事项另限 1 个）
    ioMutex: new Semaphore(Number(env.ZR_KAP_CONCURRENCY ?? (totalmem() <= 8 * 1024 ** 3 ? 1 : 2))),
    revokeToken,
    // Electron 内核（utilityProcess）里 process.execPath 是 Electron：宿主用随包/系统 Node（与 SDK 宿主同一口径）
    ...(env.KWL_AGENT_HOST_NODE ? {} : (process as any).versions?.electron ? { runtime: "node" } : {}),
    // W1：运行模式与先出计划（界面请求经事项策略钳制）、检索式预筛、等待律师的状态
    runOptions: (rid) => runOptionsOf(db, rid, firmPolicy()),
    screenSearch: ({ runId, matterId, query }) => {
      const run = db.get<{ matter_id: string }>(`SELECT matter_id FROM runs WHERE run_id = ?`, [runId]);
      if (!run || run.matter_id !== matterId) throw new Error("运行与事项不符");
      const pol = kapMatterPolicy(db, matterId, firmPolicy());
      const v = screenSearchQuery(query, { dataLevel: pol.dataLevel, basisComplete: pol.basisComplete, preauthorizedGeneralize: false, tokenizer: tokens.tokenizer(matterId) });
      return { needsConfirmation: v.decision === "deny" && (v.reason === "search_entity_requires_confirmation" || v.reason === "search_l3a_each_query") };
    },
    refuse: (mid, tool) => lookupRefused(tool, lookupBlockOf(mid)),
    onWaiting: (rid, kind) => {
      setWaiting(db, rid, kind);
      broadcastRef.current?.({ type: "run.updated", run_id: rid, waiting: kind });
    },
    ...(env.KWL_AGENT_HOST_NODE ? { runtime: env.KWL_AGENT_HOST_NODE } : {}),
  });
  const agentClient = kapAgentClient;
  // A1 工作时限（不含等待律师的时间；W1）：第 78 批起缺省不设（原 40 分钟，第 35 批 D-159），只有本机配置才有
  const workLimit = Number(env.ZR_AGENT_WORK_LIMIT_MS);
  const agentWorkLimitMs = Number.isFinite(workLimit) && workLimit >= 1000 ? workLimit : undefined;
  // 第 78 批：停滞判定（缺省 20 分钟，不在等律师、连续没有任何进展才判卡住），取代固定 40 分钟工作时限
  const stall = Number(env.ZR_AGENT_STALL_MS);
  const agentStallMs = Number.isFinite(stall) && stall >= 1000 ? stall : undefined;
  // 总时长上限（含等待律师）：缺省 8 小时，本机配置可调（测试与律所策略）
  const wall = Number(env.ZR_AGENT_WALL_MS);
  const agentWallMs = Number.isFinite(wall) && wall >= 2000 ? wall : undefined;
  // 主交付物（第 34 批）：读当时生效的方法模板包（内容更新后 skillsBundle 会换）
  const skillVersionOf = (skill: string) => (skillsBundle.ok ? (skillsBundle.skills.find((x) => x.id === skill)?.version ?? null) : null);
  const skillPrimaryOf = (skill: string) => (skillsBundle.ok ? (skillsBundle.skills.find((x) => x.id === skill)?.primary_output ?? null) : null);
  // 独立复核（V13 第 38 批）：缺省开；ZR_INDEPENDENT_REVIEW=off 关闭；复核与交回修改各自的时限可调（毫秒）
  const independentReview = !/^(off|0|false)$/i.test(String(env.ZR_INDEPENDENT_REVIEW ?? ""));
  const msEnv = (v: string | undefined) => (Number.isFinite(Number(v)) && Number(v) >= 1000 ? Number(v) : undefined);
  const reviewLimitMs = msEnv(env.ZR_REVIEW_LIMIT_MS);
  const reviewFixLimitMs = msEnv(env.ZR_REVIEW_FIX_LIMIT_MS);
  const reviewRetryWaitMs = env.ZR_REVIEW_RETRY_WAIT_MS !== undefined && /^\d+$/.test(env.ZR_REVIEW_RETRY_WAIT_MS) ? Number(env.ZR_REVIEW_RETRY_WAIT_MS) : undefined;
  const redlineLimitMs = msEnv(env.ZR_REDLINE_LIMIT_MS);
  // 第 58 批（D-235）：独立复核与回看缺省高强度推理（第 57 批两卡对照：high 都抓到评分认定的头号问题，low 都漏了；每单多约 1.5～5.5 分钟、0.1～0.15 元）。
  // ZR_REVIEW_EFFORT=low 可调回低强度（例如额度紧张时）
  const argumentBrief = independentReview && !/^(off|0|false)$/i.test(String(env.ZR_ARGUMENT_BRIEF ?? ""));
  const reviewEffort = env.ZR_REVIEW_EFFORT === "low" ? ("low" as const) : ("high" as const);
  // 第 77 批：本所开通了哪些专业数据库（用量视图缓存；过时 10 分钟在后台再取一次，本次照缓存）——写进任务提示词【专业数据库】一行
  const researchSources = (): readonly string[] | null => {
    const cp = controlPlaneRef.current;
    if (!cp) return null;
    cp.refreshQuotaIfStale(10 * 60_000);
    const r = (cp.cachedQuota()?.view as { research?: { sources?: unknown } } | undefined)?.research;
    return Array.isArray(r?.sources) ? r.sources.filter((x): x is string => typeof x === "string") : null;
  };
  // V55：争点、段落对应、复核意见要写本机签名的记录；keyctx 在后面才建好，这里延迟取
  const workDepsRef: { fn: ((tenantId: string) => WorkDeps) | null } = { fn: null };
  const workDeps = (tenantId: string): WorkDeps => {
    if (!workDepsRef.fn) throw new DomainError("provider_unavailable", "内核还没有准备好，请稍后重试", 503);
    return workDepsRef.fn(tenantId);
  };
  const otherMatters = createOtherMatterGuard(db, tokens);
  const guardPrompt = (run: { matter_id: string; tenant_id: string; created_by: string }, snapshot: unknown): void => otherMatters.prompt(run.matter_id, [...matterWords(workDeps(run.tenant_id), run.matter_id), ...snapshotWords(snapshot)], { tenantId: run.tenant_id, userId: run.created_by });
  // 排版引擎在后面才建好，这里延迟取
  const pagesRef: { fn: ((docx: Buffer, filename: string, tenantId: string) => Promise<number | null>) | null } = { fn: null };
  const workflowDeps = { docPages: async (docx: Buffer, filename: string, tenantId: string) => (await pagesRef.fn?.(docx, filename, tenantId)) ?? null, guardPrompt, recordBlock: (run: { matter_id: string; tenant_id: string; run_id: string }) => recordBlock(workDeps(run.tenant_id), run.matter_id, run.run_id), workRecords: (run: { matter_id: string; tenant_id: string }, kinds: readonly string[]) => listRecords(workDeps(run.tenant_id), run.matter_id, kinds), servedBlock: (run: { matter_id: string; tenant_id: string }) => servedPromptBlock(workDeps(run.tenant_id), run.matter_id), servedFacts: (matterId: string, tenantId: string) => servedFacts(workDeps(tenantId), matterId), settledReview: (runId: string, matterId: string) => { const t = db.get<{ t: string }>(`SELECT tenant_id AS t FROM runs WHERE run_id = ?`, [runId])?.t; return t ? settledReviewItems(workDeps(t), { run_id: runId, matter_id: matterId }) : []; }, onReviewed: (run: { run_id: string; matter_id: string; created_by: string; tenant_id: string }) => void db.tx(() => recordReviewerRequests(workDeps(run.tenant_id), run)), db, blobs, selfDeviceId: device.deviceId, activity, broker, agentClient, lawdb, signer, tokens, agentWorkLimitMs, agentStallMs, agentWallMs, skillPrimaryOf, skillVersionOf, independentReview, argumentBrief, researchSources, prodbSources: () => prodb.connectedSources(), searchOff, reviewLimitMs, reviewRetryWaitMs, reviewFixLimitMs, redlineLimitMs, reviewEffort, vouchKnownOnly: (rid: string, text: string) => gate.vouchKnownOnly(rid, text), onAgentFailure: (error: string | null) => onModelRejection(error), modelSpecOf: (id: string) => { const m = modelCatalog.find(id); return m ? { capabilities: [...m.capabilities], max_context: m.max_context, thinking: m.thinking } : null; } };
  queue.register("legalRun", createLegalWorkflow(workflowDeps));

  const ocrModelPaths = ocrModelPathsIn(config.ocrModelDir);
  const keyctx = { signer, device, firm, keysDir };
  workDepsRef.fn = (tenantId) => ({
    db,
    keyctx,
    tenantId,
    blobs,
    restore: (mid, text) => tokens.restore(mid, text),
    memberName: () => null,
    learn: (mid, texts) => void tokens.tokenizeAll(mid, [...texts]),
    materialText: (mid, doc) => materialTextOf(db, mid, doc),
    ...(readerRef.current ? { reader: readerRef.current } : {}),
  });
  chainEpochRef.fn = (mid) => (config.legacyMemberRows || !hasChain(db, mid) ? undefined : chainEncryptEpoch({ db, keyctx, tenantId: identity.tenantId }, mid));
  // 通用办公与问答的附件共用：PDF 取字（含本机 OCR），数出没认出的页
  const readAttachmentPdf = async (buf: Buffer, filename: string) => {
      const r = await parseWithPipeline(buf, filename, "application/pdf", { ocrModelPaths, worker: { execPath: env.KWL_PARSE_NODE || undefined, entry: env.KWL_PARSE_WORKER_ENTRY || undefined } });
      return { text: r.text, pageCount: r.pageCount, unreadablePages: r.pages.filter((p) => p.quality === "unreadable" || (p.kind !== "text" && p.charCount === 0)).length };
  };
  const qa = createQa(core, { tokens, lawdb, broker, gate, governance, controlPlane, modelCatalog, onModelRejection, broadcast: (m) => broadcastRef.current?.(m), readPdf: readAttachmentPdf });

  /** 清理一个事项的本机 Agent 数据（关闭引擎、删除会话、事件日志、工作区与材料快照），再删除本机的事项工作区密钥。有进行中任务时抛错。 */
  const purgeAgentDataFor = async (matterId: string): Promise<void> => {
    await kapAgentClient.purgeMatter(matterId);
    purgeWsKeys(db, matterId);
  };

  // 在线内容更新（第 8 批 S6/S7）：经闸门分发通道取签名清单与包；未配置分发地址即不检查
  const contentUpdater = new ContentUpdater({
    db,
    workspaceDir: config.workspaceDir,
    channel: distChannel,
    keys: contentKeys,
    deviceId: device.deviceId,
    fetch: (path) => gate.dist(path),
    configured: () => gate.distConfigured,
    suspended: () => governance.exitMode() !== null,
    busy: () => {
      const st = queue.stats();
      return st.running + st.pending > 0;
    },
    bundledStamped: { lawdb: lawdbChoice.bundledStamped, skills: skillsChoice.bundledStamped },
    lawdb: lawdbHolder,
    active: { lawdb: lawdbChoice.active, skills: skillsChoice.active },
    bundled: { lawdb: lawdbChoice.bundled, skills: skillsChoice.bundled },
    audit: (action, objectId) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: "content", objectId, matterId: null }),
  });
  /** 本进程的定时器：都登记在这里，关闭时一次停完（timers.ts）。 */
  const timers = new Timers();
  // 定时检查：启动 2～12 分钟内随机一次（复核 S8A-19），之后每天；ZR_CONTENT_CHECK_MS=off 只在“检查更新”时检查（测试）
  // 待激活模式不检查内容更新（复核 B13-K04：此时没有席位，也没有律所）
  if (gate.distConfigured && env.ZR_CONTENT_CHECK_MS !== "off" && !config.onboarding) {
    const every = Math.min(Math.max(Number(env.ZR_CONTENT_CHECK_MS ?? 86_400_000) || 86_400_000, 600_000), 7 * 86_400_000);
    const tick = () => {
      void contentUpdater.check("lawdb").then(() => contentUpdater.check("skills"));
    };
    timers.after("content.first", ContentUpdater.firstDelayMs(), tick);
    timers.every("content", every, tick);
  }

  // 期限提醒（第 10 批 S9）：本机到时即提醒；配置了通知服务与控制面时另交中软通知服务调度（只见触发时刻、设备编号与密文）
  const realignReminders: { current: (() => void) | null } = { current: null };
  // 事项的客户授权变了（本机改的、同事改了同步来的、关着电脑时变的）：本人交给团队的条目跟着停用或恢复
  // 启动时查出来的过一会儿再说：这时界面还没接上，当场说没有人收到（第四轮 E5）
  const checkSources = (wait = 0): void => {
    try {
      const count = reconcileSources({ db, keyctx, tenantId: identity.tenantId }, identity.userId);
      const say = (): void => broadcastRef.current?.({ type: "library.source_stopped", count });
      if (count > 0 && wait > 0) timers.after("library.source_stopped", wait, say);
      else if (count > 0) say();
    } catch (e) {
      slog.event("KERNEL_SOURCE_CHECK_FAILED", errFields(e));
    }
  };
  const reminders = new ReminderService({
    db,
    realign: () => realignReminders.current?.(),
    tenantId: identity.tenantId,
    userId: identity.userId,
    deviceId: device.deviceId,
    encPrivateKeyPem: device.keys.encPrivateKeyPem,
    signer: device.signer,
    cloudConfigured: () => gate.notifyConfigured && !!controlPlane,
    suspended: () => governance.exitMode() !== null,
    credential: () => {
      if (!controlPlane) return Promise.reject(new Error("control_plane_not_configured"));
      return controlPlane.notifyToken();
    },
    relay: (req) => gate.notify(req),
    onDue: (count) => broadcastRef.current?.({ type: "reminder.due", count }),
    audit: (action, objectId, matterId) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: "reminder", objectId, matterId }),
  });
  // 巡检：缺省每分钟（本机到时 + 云端登记与取回）；ZR_NOTIFY_POLL_MS=off 只在显式调用 reminders.sync 时巡检（测试）
  if (env.ZR_NOTIFY_POLL_MS !== "off") {
    const every = Math.min(Math.max(Number(env.ZR_NOTIFY_POLL_MS ?? 60_000) || 60_000, 15_000), 600_000);
    timers.every("reminders", every, () => void reminders.tick().catch((e) => slog.event("KERNEL_REMINDER_TICK_FAILED", errFields(e))));
  }

  /** 第 74 批（D-316）：中继收到同事改动后的交接计数检查（api 建好后接上）。 */
  const handoverAfterSync: { current: (() => void) | null } = { current: null };
  // 第 74 批 FX9（M6）：同步收下同事的复核记录后，“交给我复核 / 我提交的被退回”有新的就广播 review.notice（主进程发系统通知；设置里可关）
  const reviewNotices = new ReviewNotices({
    db,
    tenantId: identity.tenantId,
    userId: identity.userId,
    nameOf: (u) => {
      const fromRoster = readRosterCache(keysDir, identity.tenantId)?.members.find((m) => m.user_id === u)?.name;
      if (fromRoster) return fromRoster;
      const n = db.get<{ display_name: string }>(`SELECT display_name FROM users WHERE user_id = ?`, [u])?.display_name ?? null;
      return n && n !== u && n !== u.split("_").slice(2).join("_") ? n : null;
    },
    // 与首页同一来源取对方姓名（pending.list 先按需取团队名单）；api 建好后才有
    namesByArtifact: async () => {
      const r = (await apiRef.current?.["pending.list"]?.({}, identity)) as { pending?: { artifact_version_id: string; submitted_by_name: string | null }[]; returned?: { artifact_version_id: string; returned_by_name: string | null }[] } | undefined;
      return new Map([...(r?.pending ?? []).map((x) => [x.artifact_version_id, x.submitted_by_name] as const), ...(r?.returned ?? []).map((x) => [x.artifact_version_id, x.returned_by_name] as const)]);
    },
    emit: (m) => broadcastRef.current?.({ ...m }),
  });
  const apiRef: { current: Record<string, ((p: any, id: any) => unknown) | undefined> | null } = { current: null };
  // 团队事项经中软共享中继同步（第 11 批 S11）：只在律所策略允许、中继已配置且接入控制面时收发；段与块都是密文
  /** V57：和同事一起编辑的房间（接口建好后才有） */
  const roomsRef: { current: OfficeRooms | null } = { current: null };
  const shareRelay = new ShareRelaySync({
    db,
    blobs,
    keyctx,
    tenantId: identity.tenantId,
    legacyMemberRows: config.legacyMemberRows,
    root: join(config.workspaceDir, "relay"),
    configured: () => gate.relayConfigured && !!controlPlane,
    allowed: () => governance.shareRelayAllowed(),
    relayExplicitlyOff: () => governance.effectivePolicy().source !== "strictest_fallback" && !governance.shareRelayAllowed(),
    policyFallbackReason: () => governance.effectivePolicy().fallback_reason,
    exitMode: () => governance.exitMode() !== null,
    credential: () => {
      if (!controlPlane) return Promise.reject(new Error("control_plane_not_configured"));
      return controlPlane.relayToken();
    },
    relay: (req) => gate.relay(req),
    chainSupported: async () => ((await account.ops.features?.().catch(() => null)) ?? []).includes("member_chain"),
    deleteConfirmed: (mid, st) =>
      !needsSecondPerson("team") || !!confirmationAt(db, identity.tenantId, { matterId: mid, action: "delete", at: st.at, author: st.member, chainOwners: ownersOf({ db, keyctx, tenantId: identity.tenantId }, mid) }),
    onApplied: (n) => {
      // 同事更正或撤销了送达：本机的期限提醒马上跟着改，不等下一轮巡检
      try {
        realignReminders.current?.();
      } catch (e) {
        slog.event("KERNEL_REMINDER_TICK_FAILED", errFields(e));
      }
      broadcastRef.current?.({ type: "sync.applied", segments: n });
      checkSources();
      roomsRef.current?.arrived();
      void reviewNotices.check().catch((e) => slog.event("KERNEL_REVIEW_NOTICE_FAILED", errFields(e)));
      // 第 74 批（D-316）：收到同事的改动（可能是成员变更、同步管理移交）：30 秒后看一眼交接计数，变了才报
      handoverAfterSync.current?.();
      // V55 G1c：收到的改动里可能有“本人被移出”——先报后擦（启用设备目录的律所不走共享文件夹，原先只有那个定时器会触发擦除，等于要到下次启动）
      wipeAfterReportRef.current?.();
    },
    // 第 74 批（D-320）：中软上的副本有了删除结果——补发删除回执（只改中软那一项；本机设备签名）；界面据广播重读
    onRemoteDelete: (mid, r) => {
      try {
        const name = r.outcome === "not_controller" && r.controller ? (db.get<{ display_name: string }>(`SELECT display_name FROM users WHERE user_id = ?`, [r.controller])?.display_name ?? null) : null;
        const copy = r.outcome === "not_controller" ? relayCopyOf({ outcome: "not_controller", name: name && name !== r.controller ? name : null }) : relayCopyOf(r);
        if (reissueReceiptRelayCopy({ db, signer: keyctx.device.signer, deviceId: keyctx.device.deviceId }, mid, copy)) broadcastRef.current?.({ type: "matter.receipt_updated", matter_id: mid });
        slog.event("KERNEL_RELAY_REMOTE_DELETE", { outcome: r.outcome });
      } catch (e) {
        slog.event("KERNEL_RELAY_REMOTE_DELETE_RECEIPT_FAILED", errFields(e));
      }
    },
    // 开发与测试：小值验证大段拆分（下限 4 KiB）
    ...(env.ZR_RELAY_PART_BYTES ? { partBytes: Math.max(4096, Number(env.ZR_RELAY_PART_BYTES) || 0) } : {}),
    ...(env.ZR_RELAY_PROBE_MS !== undefined && Number.isFinite(Number(env.ZR_RELAY_PROBE_MS)) ? { probeMinMs: Math.min(600_000, Math.max(0, Number(env.ZR_RELAY_PROBE_MS))) } : {}),
    ...(env.ZR_RELAY_PART_BLOB_BYTES ? { partBlobBytes: Math.max(1024, Number(env.ZR_RELAY_PART_BLOB_BYTES) || 0) } : {}),
  });
  // 第 73 批（P2-1）：席位令牌变了（例如管理员刚分配了席位）：放下中继凭据的申领退避（原来要等 5 分钟才再申领）
  governance.onSeatChange(() => shareRelay.clearCredentialBackoff());
  // V55 G0⑧：目录更新之后，待定的成员事件按新目录重算（同事的新电脑先写了事件、目录后到，是常态）
  governance.onDirectoryApplied(() => reevaluateChains({ db, blobs, keyctx, tenantId: identity.tenantId, legacyMemberRows: config.legacyMemberRows }));
  // 发件每 5 秒（导出没有新内容时不出段）；收件长轮询（有新段即返回，约 5 秒内可见）；出错或不能收发时 30 秒后再试。
  // ZR_RELAY_SYNC_MS=off 只在显式调用 relay.sync 时收发（测试）
  let relayClosed = false;
  let relayPause: { timer: NodeJS.Timeout; done: () => void } | null = null;
  if (env.ZR_RELAY_SYNC_MS !== "off") {
    const every = Math.min(Math.max(Number(env.ZR_RELAY_SYNC_MS ?? 5_000) || 5_000, 2_000), 600_000);
    timers.every("relay.push", every, () => {
      if (!shareRelay.blocked() && !account.lock) void shareRelay.push().catch((e) => slog.event("KERNEL_RELAY_PUSH_FAILED", errFields(e)));
    });
    void (async () => {
      while (!relayClosed) {
        const r = shareRelay.blocked() || account.lock ? null : await shareRelay.pull(true).catch(() => null);
        if (relayClosed) break;
        const wait = !r || r.errors.length > 0 ? 30_000 : r.reason === "idle_fast" ? 5_000 : 200;
        await new Promise<void>((done) => {
          const timer = setTimeout(done, wait);
          timer.unref();
          relayPause = { timer, done };
        });
        relayPause = null;
      }
    })();
  }

  const shutdownHooks: (() => void)[] = [];
  const deviceShare = controlPlane
    ? new DeviceShareConfirm({
        db,
        tenantId: identity.tenantId,
        userId: identity.userId,
        device,
        firm,
        workspaceDir: config.workspaceDir,
        call: (m, path, body) => controlPlane.request(m, path, body),
        requestRestart: () => broadcastRef.current?.({ type: "kernel.restart_for_identity" }),
        dropRecoveryCertificate: account.recoveryCert.clear,
        audit: (action, objectId) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: "device", objectId, matterId: null }),
      })
    : null;
  deviceShareRef.current = deviceShare;
  if (deviceShare) {
    deviceShare.start();
    shutdownHooks.push(() => deviceShare.stop());
  }
  const documentEngine = new OfficeEngine({ dir: config.officeDir, workDir: join(config.workspaceDir, "office"), embedder: env.KWL_OFFICE_EMBEDDER ?? "kwl://app" });
  // 按导出时的样子数：写稿时与下载时字号、行距不同，页数会差一倍。数页只有这一处，写稿工具与复核都走它（架构第十二轮 H8：两处各写一份，只改了一处）
  pagesRef.fn = (docx, filename, tenantId) => docxPages(documentEngine, styledForExport(db, tenantId, config.activation?.firm_name ?? null, filename, docx).bytes);
  let pullAt = 0;
  const api = createApi({
    documentEngine,
    roomsRef,
    liveDocs: {
      live: (mid, room) => shareRelay.liveRoom(mid, room),
      keys: (mid) => liveKeysOf({ db, keyctx }, mid),
      // 等同事刚存的那一版：长轮询本来就在收，这里只是关掉后台收发（用例）或刚断过网时催一下
      pull: () => {
        if (Date.now() - pullAt < 1500 || shareRelay.blocked()) return;
        pullAt = Date.now();
        void shareRelay.pull().catch(() => undefined);
      },
      push: () => {
        if (!shareRelay.blocked()) void shareRelay.push().catch(() => undefined);
      },
    },
    broadcast: (m) => broadcastRef.current?.(m),
    readerRef,
    research: () => researchRef.current,
    prodb: () => prodb,
    office: () => officeRef.current,
    purgeAgentData: purgeAgentDataFor,
    backupConfigured: () => !!readBackupState(join(config.workspaceDir, "backup.json")).dir,
    onShutdown: (fn) => shutdownHooks.push(fn),
    skills: skillsBundle,
    content: contentUpdater,
    db,
    blobs,
    broker,
    egress,
    queue,
    config,
    lawdb,
    keyctx,
    ioMutex,
    ocrModelPaths,
    // W6：安装包里解析进程用随包 Node 运行（runtime-paths.cjs 给出），不借 Electron 自身 fork
    parseWorker: { execPath: env.KWL_PARSE_NODE || undefined, entry: env.KWL_PARSE_WORKER_ENTRY || undefined },
    localStats,
    revokeRun,
    tokens,
    gate,
    approvals,
    qa,
    modelCatalog,
    kap: kapAgentClient,
    matterPolicy: (mid) => kapMatterPolicy(db, mid, firmPolicy()),
    lookupBlockOf,
    governance,
    controlPlane,
    activity,
    improve,
    ...(controlPlane ? { account: account.ops } : {}),
    reminders,
    shareRelay,
    deviceShare,
    firmGov,
    needsSecondPerson,
    sourcesChanged: checkSources,
    escrow: { service: () => escrowRef.current, gate: escrowStrict },
  });
  // 第 74 批 FX9（M6）：“等你复核 / 被退回”通知按首页同一来源取对方姓名
  apiRef.current = api as unknown as Record<string, ((p: any, id: any) => unknown) | undefined>;

  // 被移出、离开团队、这台电脑被吊销时收回本机副本（boot/local-copies.ts）
  const localCopies = createLocalCopies(core, api, { blobs, governance, controlPlane, firmGov, activity, broadcast: (m) => broadcastRef.current?.(m), revokeRun, purgeAgentData: purgeAgentDataFor });
  keyWipeRef.current = localCopies.keyWipe;
  wipeAfterReportRef.current = localCopies.wipeAfterReport;
  settleOffboardedRef.current = localCopies.settleOffboarded;

  const listeners = new Set<(msg: Record<string, unknown>) => void>();
  const broadcast = (msg: Record<string, unknown>) => {
    for (const cb of listeners) {
      try {
        cb(msg);
      } catch {
        // 忽略监听器异常
      }
    }
  };
  queue.setOnSettle((runId) => {
    approvals.revokeRun(runId);
    const done = db.get<{ status: string; terminal_reason: string | null }>(`SELECT status, terminal_reason FROM runs WHERE run_id = ?`, [runId]);
    const system = done ? systemFailureOf(done.status, done.terminal_reason) : null;
    if (system && runIsLocal(db, runId, device.deviceId) && governance.mode === "control_plane" && queueRefund(db, identity.tenantId, runId, runAttemptNo(db, runId), system)) void firmGov.flush("refund").catch(() => undefined);
    broadcast({ type: "run.settled", run_id: runId });
  });
  broadcastRef.current = broadcast;

  // 退出模式下启动（复核 S6-B34）：中断与排队的任务不重新拉起（暂停）；退出模式解除后由同步回调恢复。本设备已被吊销则终止它们
  // 运行中进入退出模式时，排队的任务同样暂停、不拉起（复核 S6-C12）
  queue.setStartGate(() => !governance.exitMode());
  // 第 74 批 FX4（P0-1 已写坏的数据）：修前同事电脑写进本机任务、经同步收下的运行事件删除，任务过程以本机写的为准（口径见 services/run-ownership.ts）
  try {
    const removed = purgeForeignEventsOnLocalRuns(db, device.deviceId, (runId, matterId, n) =>
      appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action: "run.foreign_events_removed", kind: "run", objectId: runId, matterId, detailHash: createHash("sha256").update(`foreign_run_events:${n}`).digest("hex") }),
    );
    if (removed > 0) slog.event("KERNEL_FOREIGN_RUN_EVENTS_REMOVED", { count: removed });
  } catch (e) {
    slog.event("KERNEL_FOREIGN_RUN_EVENTS_PURGE_FAILED", errFields(e));
  }
  const exitAtStart = governance.exitMode();
  const recovered = queue.recover({ start: !exitAtStart });
  // 第 74 批 FX4：本机库里未结束、但是同事电脑上发起的任务（不恢复；只记条数）
  const foreignOpen =
    db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM runs r WHERE r.status IN ('queued','running','recovering','waiting_approval','waiting_input') AND NOT (${localRunSql("r")})`, [device.deviceId])?.n ?? 0;
  const foreignField = foreignOpen > 0 ? { foreign: foreignOpen } : {};
  if (exitAtStart) {
    if (exitAtStart.code === "device_revoked") localCopies.cancelOpenRuns();
    if (recovered > 0 || foreignOpen > 0) slog.event("KERNEL_RUNS_RECOVERED", { count: recovered, parked: true, ...foreignField });
  } else if (recovered > 0 || foreignOpen > 0) slog.event("KERNEL_RUNS_RECOVERED", { count: recovered, parked: false, ...foreignField });
  // 等待律师中的开放任务：待决项只在宿主内存，重启后按“过期”收尾并作废其批准（复核 S5-B03）
  for (const rid of await expireOrphanedAgentWaits(workflowDeps)) approvals.revokeRun(rid);

  startBackground(core, api, { timers, blobs, governance, shareRelay, broadcast, purgeLocalCopies: () => localCopies.purge(false) });

  const jobs = startJobs(core, { blobs, gate, tokens, controlPlane, account, broadcast, readPdf: readAttachmentPdf });
  researchRef.current = jobs.research;
  officeRef.current = jobs.office;
  shutdownHooks.push(() => jobs.office.stop());
  // 本机端点：回环 TCP（开发/桥接；ZR_KERNEL_TCP=off 关闭以验证纯管道模式）+ 命名管道（Agent 宿主通道）
  const tcpOff = env.ZR_KERNEL_TCP === "off";
  const servers: LocalServers = await startLocalServer(
    { db, blobs, selfDeviceId: device.deviceId, broker, lawdb, secret: taskTokenKey(), revoked: { rids: revokedRids, jtis: revokedJtis }, stats: localStats, mcpToolsAllowlist: LEGAL_MCP_TOOLS, tokens, firmName: config.activation?.firm_name ?? null, research: jobs.research, prodb, work: workDeps, pages: async (docx, filename, tenantId) => (await pagesRef.fn?.(docx, filename, tenantId)) ?? null },
    { port: tcpOff ? -1 : Number(env.ZR_KERNEL_LOCAL_PORT ?? 0), pipePath },
  );
  const localPort = localServerPort(servers.tcp);
  sweepInflight = servers.sweepNow;
  bootPhase("endpoints");

  // 控制面同步（阶段 6）：启动即同步一次，之后定时（缺省 10 分钟，钳在 10 秒～1 小时——复核 S6-A21）；
  // ZR_CONTROL_PLANE_SYNC_MS=off 时只在显式调用 control_plane.sync 时同步（测试）
  let authenticationInFlight = false;
  // 开通与成员入组（boot/onboarding-api.ts）
  const onboarding = installOnboarding(core, api, { relay: (req) => gate.cp(req), broadcast, handoff });
  const members = membersApi({
    db,
    identity,
    config,
    firm,
    keysDir,
    call: controlPlane ? (m, p, b) => controlPlane.request(m, p, b) : null,
    audit: (action, kind, objectId) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind, objectId, matterId: null }),
    ...(controlPlane ? { afterApprove: () => controlPlane.sync() } : {}),
    riskNames: () => {
      const roster = readRosterCache(keysDir, identity.tenantId)?.members ?? [];
      const names = riskMembers(db, identity.tenantId).map((r) => roster.find((m) => m.user_id === r.uid)?.name ?? db.get<{ display_name: string }>(`SELECT display_name FROM users WHERE user_id = ?`, [r.uid])?.display_name ?? null).filter((n): n is string => !!n && !n.startsWith("usr_"));
      return names.length ? names.join("、") : null;
    },
  });
  api["members.invite"] = (p) => members.invite(p ?? {});
  api["members.list"] = () => members.list();
  api["members.attention"] = () => members.attention();
  api["members.approve"] = (p) => members.approve(p ?? {});
  api["members.reject"] = (p) => members.reject(p ?? {});
  api["members.revoke_invitation"] = (p) => members.revokeInvitation(p ?? {});

  // 恢复包、备份与恢复份额（boot/recovery-api.ts）
  if (!config.onboarding) {
    const installed = installRecovery(core, api, { governance, controlPlane, timers, departed: () => account.lock !== null, onShutdown: (fn) => shutdownHooks.push(fn), copyMissing });
    escrowRef.current = installed.escrow;
    firmRootReportRef = installed.firmRootReport;
  }
  extendStatus(core, api, { onboarding, account, deviceShare });

  if (controlPlane && env.ZR_CONTROL_PLANE_SYNC_MS !== "off") controlPlane.start(Number(env.ZR_CONTROL_PLANE_SYNC_MS ?? 600_000) || 600_000);
  startCloudTimers(core, api, {
    timers,
    cloud: controlPlane !== null,
    account,
    onRealign: (fn) => (realignReminders.current = fn),
    onHandover: (fn) => (handoverAfterSync.current = fn),
  });
  // 第 66 批：模型目录每 10 分钟取一次（启动即取；ZR_MODEL_CATALOG_MS=off 关，开发联调可调短）
  if (controlPlane && env.ZR_MODEL_CATALOG_MS !== "off" && (env.ZR_CONTROL_PLANE_SYNC_MS !== "off" || env.ZR_MODEL_CATALOG_MS)) modelCatalog.start(Number(env.ZR_MODEL_CATALOG_MS ?? 600_000) || 600_000);
  checkSources(20_000);
  bootPhase("ready");

  return {
    identity,
    config,
    localPort,
    pipePath,
    db,
    blobs,
    agentClient,
    queue,
    signer,
    gate,
    contentCheckScheduled: timers.has("content"),
    /** 同步引擎的依赖（测试直接驱动引擎用；接口与定时器都不经它）。 */
    syncDeps: () => ({
      db,
      blobs,
      keyctx,
      tenantId: identity.tenantId,
      legacyMemberRows: config.legacyMemberRows,
      relayControl: { foreign: (mid: string) => shareRelay.foreignController(mid), controller: (mid: string) => shareRelay.controllerOf(mid) },
    }),
    purgeRevokedAgentData: () => localCopies.purge(false),
    workDeps,
    childSelftest: () =>
      runChildSelftest({
        gate,
        kap: kapAgentClient,
        toPdf: async (docx) => (await documentEngine.convert({ from: docx, fromExt: "docx", to: "pdf" })).bytes,
        // 与材料导入同一入口与同一解析进程配置（KWL_PARSE_NODE / KWL_PARSE_WORKER_ENTRY：安装包为随包运行时）
        parse: (pdf, filename) =>
          parseWithPipeline(pdf, filename, "application/pdf", {
            ocrModelPaths,
            worker: { execPath: env.KWL_PARSE_NODE || undefined, entry: env.KWL_PARSE_WORKER_ENTRY || undefined },
          }),
      }),
    async invoke(method: string, params: unknown = {}): Promise<unknown> {
      if (config.onboarding && !ONBOARDING_METHODS.has(method)) throw new DomainError("not_activated", "这台电脑还没有激活：请先输入中软给的开通码或律所发的邀请码", 409);
      // 第 74 批（D-325）：已锁定的团队空间只回登录、状态、诊断与控制面同步（取签名目录）——事项、材料、成果、问答、导出一律打不开
      if (account.lock && !LOCKED_METHODS(method)) throw new DomainError("forbidden", `${lockTextOf(account.lock)}。`, 403, { reason: "departed_locked" });
      if (account.switching && method !== "kernel.status") throw new DomainError("conflict", "正在切换账号，请稍候", 409);
      const protectWorkspace = controlPlane !== null && !SESSION_ENTRY_METHODS.has(method) && !method.startsWith("diagnostics.");
      const checkWorkspaceAccess = () => {
        if (!protectWorkspace) return;
        const reason = account.problem ?? (account.session?.device_pending ? "device_credential_pending" : null);
        if (reason) throw new DomainError("forbidden", accountErrorText(reason), 403, { reason });
      };
      checkWorkspaceAccess();
      const handler = api[method];
      if (!handler) throw new DomainError("not_found", `未知内核方法 ${method}`, 404);
      // 打进来的字带国家秘密标志的，从哪个接口来都不收（V57 隐私复评第二轮 C1）
      refuseTypedMarks(method, params, (level, mentioned) => classifiedAudit(core, "typed", mentioned ? "ai.classified_mentioned" : "ai.classified_refused")(identity.tenantId, identity.userId, level, method));
      const authMutation = SESSION_MUTATION_METHODS.has(method);
      if (authMutation && authenticationInFlight) throw new DomainError("conflict", "正在处理登录，请稍候", 409);
      if (authMutation) authenticationInFlight = true;
      const epoch = account.epoch;
      try {
        const result = await (async () => handler(params, identity))().catch((e: unknown) => {
          // 小的 AI 调用没成：给人看的是怎么办，不是通道的原文（V56 第十轮界面评审 U8）
          if (e instanceof DomainError && e.code === "provider_unavailable" && modelFailureText(qaErrorMessage(e)) !== e.message) throw new DomainError(e.code, modelFailureText(qaErrorMessage(e)), e.httpStatus, e.detail);
          throw e;
        });
        const outcome = result as { switched?: unknown; left?: unknown } | null;
        const transitionCompleted = (PROFILE_MUTATION_METHODS.has(method) && outcome?.switched === true) || (method === "teams.leave" && outcome?.left === true);
        if (protectWorkspace && epoch !== account.epoch && !transitionCompleted) {
          const reason = account.problem ?? (account.lock ? "departed_locked" : "session_required");
          throw new DomainError("forbidden", account.problem ? accountErrorText(account.problem) : "工作区已锁定，请重新登录", 403, { reason });
        }
        return result;
      } finally {
        if (authMutation) authenticationInFlight = false;
      }
    },
    editorRequest: (r) => (account.lock || account.problem ? Promise.resolve({ status: 403, headers: {}, body: "" }) : documentEngine.handle(r)),
    onBroadcast(cb) {
      listeners.add(cb);
    },
    async close() {
      const closeStartedAt = Date.now();
      queue.stop();
      // 关闭前冲刷（未到期的还原审计窗口等）：数据库还开着
      for (const fn of shutdownHooks.splice(0)) {
        try {
          fn();
        } catch {
          // 冲刷失败不阻断关闭
        }
      }
      // 开着的文书先存进工作副本（数据库还开着）
      await roomsRef.current?.close().catch((e) => slog.event("KERNEL_LIVE_DOC_FAILED", errFields(e)));
      await documentEngine.close();
      controlPlane?.stop();
      prodb.close();
      modelCatalog.stop();
      onboarding?.stop();
      relayClosed = true;
      timers.stopAll();
      // 等进行中的收发结束（至多 5 秒；复核 S11B-07），之后才关闭闸门与数据库
      await shareRelay.close(5_000).catch(() => {});
      if (relayPause) {
        clearTimeout((relayPause as { timer: NodeJS.Timeout }).timer);
        (relayPause as { done: () => void }).done();
      }
      await kapAgentClient.close().catch(() => {});
      await gate.close().catch(() => {});
      handoverAfterSync.current = null;
      realignReminders.current = null;
      await contentUpdater.close();
      await queue.shutdown();
      // 第 72 批（A1 S7）：server.close() 要等现存连接全部断开——空闲的长连接（keep-alive）先断，半秒后仍没关完就断开全部连接，
      // 2 秒封顶；此前偶发等满主进程的 8 秒才被强杀（换账号、激活后的重启都要经过这里）
      for (const s of [servers.tcp, servers.pipe]) {
        if (s) await closeServerPromptly(s);
      }
      lawdbHolder.current.close();
      db.close();
      slog.event("KERNEL_CLOSED", { ms: Date.now() - closeStartedAt });
      if (slog.getSink() === logSink) slog.setSink(null);
    },
  };
}

export * from "./config.ts";
export { KernelDb } from "./db.ts";
export { BlobStore } from "./blobs.ts";
export { TaskQueue } from "./queue.ts";
export * from "./devices.ts";
export * from "./ledger-signer.ts";
export { EgressGate } from "@zr-legal/egress";
export { ModelBroker } from "@zr-legal/model-broker";
export { AI_SUBPROCESSORS, AI_NOTICE_VERSION } from "./services/ai-authorization.ts";
export { FirmGovernance, localDevPolicyBody, firmPolicyInputOf, type FirmPolicyInput, type EffectiveFirmPolicy } from "./control-plane/governance.ts";
export { ControlPlaneClient } from "./control-plane/client.ts";

/**
 * 事项运行策略（kap-host 的策略输入由内核按事项记录派生，不来自请求方——阶段 2 审查 S2-04）：
 * 保密级别 → 数据级别；同意状态与模型端点 → 四项依据是否齐备；A1 开放任务的模式上限为默认档，不给预授权。
 */
export function kapMatterPolicy(db: KernelDb, matterId: string, firm: FirmPolicyInput = firmPolicyInputOf(localDevPolicyBody(process.env))): KapMatterPolicy {
  const m = db.get<{ confidentiality: string; consent_status: string; basis: string | null; basis_source: string | null; basis_ref: string | null; basis_notice_version: string | null; model_endpoint: string; collab_scope: string }>(
    `SELECT confidentiality, consent_status, basis, basis_source, basis_ref, basis_notice_version, model_endpoint, collab_scope FROM matters WHERE matter_id = ?`,
    [matterId],
  );
  // 数据级别与闸门同一口径（dataLevelOf：拒绝云端处理的记录按当事人限制 L3b——复核 S5-A15）；事项不存在按最严
  const lv = m ? dataLevelOf(m.confidentiality, m.consent_status) : "L3b";
  const dataLevel = lv === "L4" ? "L3b" : lv;
  // 四项依据（W1，收敛偏离 D-21）：记录了四项时按四项判定，旧事项按 consent_status
  // 第 51 批（D-216）、D-225：授权有效须有出处与当前次处理者清单版本（与闸门、内核前置检查、网关摘要同一函数）
  const basisComplete = !!m && aiAuthorizedOf(m);
  // 律所策略的档位上限（阶段 6：控制面下发、放宽须管理员设备签名、过期回退最严模板；开发形态为本机配置项 ZR_FIRM_MAX_MODE，D-17）；
  // L3a/L3b 最高“默认”且不得预授权；自动档的预授权只取律所策略允许的范围
  const firmMax = firm.maxMode;
  const sensitive = dataLevel === "L3a" || dataLevel === "L3b";
  const maxMode = sensitive && firmMax === "auto" ? "default" : firmMax;
  const allowedPreauthorizations: KapMatterPolicy["allowedPreauthorizations"] =
    sensitive || maxMode !== "auto" ? [] : firm.autoPreauthorizations.filter((p): p is "search_generalized" => p === "search_generalized");
  // 抓取白名单 = 公开官方站点基线 + 律所策略（与闸门同一份；闸门逐跳独立强制）
  return { dataLevel, basisComplete, fetchAllowlist: [...firm.fetchAllowlist], allowedPreauthorizations, budget: runBudgetFor(m ? materialCountOf(db, matterId) : 0), maxMode, purpose: "legal_analysis" };
}

/** 事项里在用的材料份数（不含已隔离的）。 */
function materialCountOf(db: KernelDb, matterId: string): number {
  return db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL`, [matterId])?.n ?? 0;
}

/**
 * 单次运行的工具调用预算（第 78 批）：尽调一单 89 份材料，光逐份读就要上百次调用，按材料份数放宽：每份多给 4 次，上限 1,000 次。
 * 预算是失控兜底（超了出确认卡），不是工作量配额。纯函数。
 */
export function runBudgetFor(materials: number): { maxToolCalls: number } {
  const n = Math.max(0, Math.floor(materials));
  return { maxToolCalls: Math.min(1_000, 200 + 4 * n) };
}

const MODE_RANK = { chat: 0, manual: 1, default: 2, auto: 3 } as const;

/**
 * 运行选项（W1）：界面请求的运行模式、先出计划与预授权（存于任务输入快照 run_options），按事项策略钳制——
 * 模式取 min(请求, 事项上限)，预授权只在“自动”档且与事项允许范围取交集。宿主再按渠道上限钳制一次（第 02 篇 §9.6）。
 */
export function runOptionsOf(db: KernelDb, runId: string, firm: FirmPolicyInput = firmPolicyInputOf(localDevPolicyBody(process.env))): { scheduled?: true; mode: KapMatterPolicy["maxMode"]; plan_first: boolean; preauthorized: KapMatterPolicy["allowedPreauthorizations"] } {
  const run = db.get<{ matter_id: string; input_snapshot: string }>(`SELECT matter_id, input_snapshot FROM runs WHERE run_id = ?`, [runId]);
  const pol = run ? kapMatterPolicy(db, run.matter_id, firm) : null;
  let ro: { mode?: unknown; plan_first?: unknown; preauthorized?: unknown; trigger?: unknown } = {};
  try {
    ro = (JSON.parse(run?.input_snapshot ?? "{}") as { run_options?: typeof ro }).run_options ?? {};
  } catch {
    ro = {};
  }
  const max = pol?.maxMode ?? "manual";
  // 未带选项的调用（测试、所内节点等非界面渠道）：默认档、不先出计划；桌面界面总是显式给出（“先出计划”在界面上默认开启）
  const req = (["chat", "manual", "default", "auto"] as const).find((x) => x === ro.mode) ?? "default";
  const mode = MODE_RANK[req] <= MODE_RANK[max] ? req : max;
  const preauthorized = mode === "auto" && Array.isArray(ro.preauthorized) ? (pol?.allowedPreauthorizations ?? []).filter((x) => (ro.preauthorized as unknown[]).includes(x)) : [];
  return { mode, plan_first: mode === "chat" ? false : ro.plan_first === true, preauthorized, ...(ro.trigger === "schedule" ? { scheduled: true as const } : {}) };
}

/** 运行进入或离开“等待律师”（审批 > 提问 > 无）：按状态机迁移（waiting_* 之间经 running），版本号递增。 */
function setWaiting(db: KernelDb, runId: string, kind: "approval" | "input" | null): void {
  const to = kind === "approval" ? "waiting_approval" : kind === "input" ? "waiting_input" : "running";
  const cur = db.get<{ status: string }>(`SELECT status FROM runs WHERE run_id = ?`, [runId])?.status;
  if (!cur || cur === to || !["running", "waiting_approval", "waiting_input"].includes(cur)) return;
  const now = new Date().toISOString();
  if (cur !== "running" && to !== "running") {
    db.run(`UPDATE runs SET status = 'running', status_version = status_version + 1, updated_at = ? WHERE run_id = ? AND status = ?`, [now, runId, cur]);
  }
  db.run(`UPDATE runs SET status = ?, status_version = status_version + 1, updated_at = ? WHERE run_id = ? AND status IN ('running','waiting_approval','waiting_input')`, [to, now, runId]);
}
