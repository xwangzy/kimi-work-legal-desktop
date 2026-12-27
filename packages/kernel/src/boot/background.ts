/**
 * 内核自己的定时巡检：链头检查点、空闲编辑会话成版、定时任务、主线程卡顿记录、共享文件夹同步；以及接了控制面之后的会话核对与交接计数。
 * V56 从内核组装里搬出，行为不变。定时器都登记在 Timers，关闭时一次停完。
 */
import { errFields, slog } from "@zr-legal/safe-log";
import { BlobStore } from "../blobs.ts";
import { FirmGovernance } from "../control-plane/governance.ts";
import { rowPayloadHash } from "../ledger-signer.ts";
import { garbledDocuments } from "../services/garbled-text.ts";
import { ShareRelaySync } from "../services/share-relay.ts";
import { syncExport, syncImport } from "../sync-engine.ts";
import { Timers } from "../timers.ts";
import type { AccountState } from "./account-state.ts";
import type { ApiTable, KernelCore } from "./core.ts";

export interface BackgroundDeps {
  timers: Timers;
  blobs: BlobStore;
  governance: FirmGovernance;
  shareRelay: ShareRelaySync;
  broadcast: (msg: Record<string, unknown>) => void;
  purgeLocalCopies: () => Promise<unknown>;
}

export function startBackground(core: KernelCore, api: ApiTable, deps: BackgroundDeps): void {
  const { db, config, env, identity, device, firm, signer, keysDir } = core;
  const { timers, blobs, governance, shareRelay, broadcast, purgeLocalCopies } = deps;
  const keyctx = { signer, device, firm, keysDir };
  // 每日链头检查点（§6.4）：启动时链非空且无当日检查点则补一个；之后每 24h（链头未变自动跳过）
  const checkpointDaily = (): void => {
    try {
      signer.checkpoint("daily");
    } catch (e) {
      slog.event("KERNEL_CHECKPOINT_FAILED", errFields(e));
    }
  };
  const today = new Date().toISOString().slice(0, 10);
  const hasEvents = db.get(`SELECT 1 AS x FROM signed_events LIMIT 1`, []);
  const hasTodayCheckpoint = db.get(`SELECT 1 AS x FROM chain_checkpoints WHERE kind = 'daily' AND created_at >= ? LIMIT 1`, [`${today}T00:00:00.000Z`]);
  if (hasEvents && !hasTodayCheckpoint) checkpointDaily();
  timers.every("checkpoint.daily", 24 * 3600 * 1000, checkpointDaily);
  // 成果页（V55 B1b）：空闲 10 分钟的编辑会话合成一个版本
  timers.every("drafts.idle", 60_000, () => {
    void Promise.resolve()
      .then(() => api["drafts.commit_idle"]!({}, identity))
      .catch((e) => slog.event("KERNEL_DRAFT_COMMIT_FAILED", errFields(e)));
  });
  // 早先读出乱码的材料，启动一分钟后各重读一次（V57）：一份接一份，读不了的（原件不在、不是本人能改的事项）跳过
  timers.after("materials.garbled", 60_000, () => {
    void (async () => {
      for (const id of garbledDocuments(db)) {
        try {
          await api["materials.reparse"]!({ document_version_id: id }, identity);
        } catch (e) {
          slog.event("KERNEL_REREAD_FAILED", errFields(e));
        }
      }
    })();
  });
  // 定时再做的任务（V56）：每分钟看一次有没有到点的；ZR_RECURRING_POLL_MS=off 只在显式调用 recurring.tick 时巡检（测试）
  if (env.ZR_RECURRING_POLL_MS !== "off")
    timers.every("recurring", Math.min(Math.max(Number(env.ZR_RECURRING_POLL_MS ?? 60_000) || 60_000, 5_000), 600_000), () => {
      void Promise.resolve()
        .then(() => api["recurring.tick"]!({}, identity))
        .then((r) => ((r as { handled: number }).handled > 0 ? broadcast({ type: "recurring.changed" }) : undefined))
        .catch((e) => slog.event("KERNEL_RECURRING_TICK_FAILED", errFields(e)));
    });
  // 主线程卡顿记录（第 79 批 D-399）：内核主线程忙约 40 秒时闸门授权超时、子进程心跳中断，进行中的任务失败却查不到原因；
  // 每秒一拍，晚到 5 秒以上记一条 KERNEL_LOOP_STALL（只有毫秒数），供诊断导出定位
  let loopTickAt = Date.now();
  timers.every("loop.stall", 1_000, () => {
    const now = Date.now();
    const lag = now - loopTickAt - 1_000;
    loopTickAt = now;
    if (lag >= 5_000) slog.event("KERNEL_LOOP_STALL", { ms: lag });
  });

  // 共享文件夹同步定时器（ZR_SYNC_SHARE_DIR 配置后启用；audit 只记异常、不记每次成功，避免事件膨胀）
  let lastSyncTickError = "";
  if (config.syncShareDir) {
    const shareDir = config.syncShareDir;
    const intervalMs = Math.max(5_000, Number(env.ZR_SYNC_INTERVAL_MS ?? 30_000));
    timers.every("sync.folder", intervalMs, () => {
      // 退出模式（许可到期或未取得、本设备被吊销；第 02 篇 §10）：同步不可用
      if (governance.exitMode()) return;
      // V55 G0⑧（d）：启用设备目录的律所不走共享文件夹同步
      if (governance.directoryGated()) return;
      try {
        const relayControl = { foreign: (mid: string) => shareRelay.foreignController(mid), controller: (mid: string) => shareRelay.controllerOf(mid) };
        const ex = syncExport({ db, blobs, keyctx, tenantId: identity.tenantId, relayControl, legacyMemberRows: config.legacyMemberRows }, { shareDir });
        // 成员链自动处置失败（第三轮复核 S12B-40）：记运行事件（只有事项编号与原因代码）
        if (ex.chainErrors.length > 0) slog.event("KERNEL_MEMBER_LOG_MAINTAIN_FAILED", { count: ex.chainErrors.length });
        syncImport({ db, blobs, keyctx, tenantId: identity.tenantId, relayControl, legacyMemberRows: config.legacyMemberRows }, { shareDir });
        void purgeLocalCopies().catch(() => {});
        lastSyncTickError = "";
      } catch (e) {
        const msg = (e as Error)?.message ?? String(e);
        if (msg !== lastSyncTickError) {
          lastSyncTickError = msg;
          slog.event("KERNEL_SYNC_TIMER_FAILED", errFields(e));
          try {
            db.tx(() => {
              const r = db.run(`INSERT INTO audit_events (tenant_id, actor_id, action, object_kind, object_id, detail_hash) VALUES (?,?,?,?,?,?)`, [
                identity.tenantId,
                identity.userId,
                "sync.tick_error",
                "tenant",
                identity.tenantId,
                msg.slice(0, 200),
              ]);
              const row = db.get<Record<string, unknown>>(`SELECT * FROM audit_events WHERE audit_event_id = ?`, [Number(r.lastInsertRowid)]);
              signer.append({ kind: "audit_event", refId: String(r.lastInsertRowid), matterId: null, type: "sync.tick_error", payloadHash: rowPayloadHash(row ?? {}) });
            });
          } catch {
            // 记账失败只告警
          }
        }
      }
    });
  }
}

export interface CloudTimersDeps {
  timers: Timers;
  /** 接了控制面。 */
  cloud: boolean;
  account: AccountState;
  onRealign: (fn: () => void) => void;
  onHandover: (fn: () => void) => void;
}

/** 接了控制面之后的几个：登录会话核对、交接计数上报；另把“重算期限提醒”交给提醒服务。 */
export function startCloudTimers(core: KernelCore, api: ApiTable, deps: CloudTimersDeps): void {
  const { config, env, identity } = core;
  const { timers, account } = deps;
  // 第 71 批（V45，D-298）：登录会话的轻量核对（缺省每 2 分钟一次，一个 GET /v1/auth/me）——本人在别的电脑上选了“让这台退出登录”、
  // 运营或管理员让它退出、账号被停用时，这台电脑约 2 分钟内转到重新登录页并写明原因；不等 10 分钟一次的同步，也不等下一次用 AI 才被网关挡下
  if (deps.cloud && env.ZR_SESSION_CHECK_MS !== "off") {
    const ms = Math.max(15_000, Number(env.ZR_SESSION_CHECK_MS ?? 120_000) || 120_000);
    timers.every("session.check", ms, () => {
      if (account.session && !account.problem) void account.checkSession();
    });
  }
  // 第 74 批（D-316）：交接计数上报——启动后 1 分钟一次、之后每 6 小时（ZR_HANDOVER_REPORT_MS 可调，off 关）；中继收到同事改动后 30 秒看一眼（变了才报）。
  // 只在账号团队空间、云端有 member_handover 时真的发（内核方法里判断）；只报两个计数
  deps.onRealign(() => {
    const r: unknown = api["deadlines.realign"]?.({}, identity);
    if (r instanceof Promise) r.catch((e: unknown) => slog.event("KERNEL_REMINDER_TICK_FAILED", errFields(e)));
  });
  if (deps.cloud && !config.onboarding && env.ZR_HANDOVER_REPORT_MS !== "off") {
    const every = Math.max(60_000, Number(env.ZR_HANDOVER_REPORT_MS ?? 6 * 3600_000) || 6 * 3600_000);
    const run = (reason: string) => void Promise.resolve(api["members.handover_report"]?.({ reason }, identity)).catch(() => undefined);
    timers.after("handover.first", Math.min(every, 60_000), () => run("startup"));
    timers.every("handover", every, () => run("timer"));
    deps.onHandover(() => {
      if (!timers.has("handover.sync")) timers.after("handover.sync", 30_000, () => run("sync"));
    });
  }
}
