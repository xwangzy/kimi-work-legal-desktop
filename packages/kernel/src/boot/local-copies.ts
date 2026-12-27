/**
 * 本机副本的收回：本机律师被移出事项、离开团队，或这台电脑被吊销时，先终止任务、再擦掉本机的 Agent 数据与事项密钥；
 * 另含“同事离职后把他移出团队事项”。V56 从内核组装里搬出，行为不变。擦除不可逆，判断只凭正向证据。
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CollabScope, type DomainError } from "@zr-legal/domain";
import type { BlobStore } from "../blobs.ts";
import type { ControlPlaneClient } from "../control-plane/client.ts";
import type { FirmGovernance } from "../control-plane/governance.ts";
import { wrappableDevices } from "../device-directory.ts";
import type { Identity } from "../identity.ts";
import { appendAuditEvent } from "../ledger-signer.ts";
import { noteTaskFinished, type ActivityContext } from "../services/activity-outbox.ts";
import { removedCopySealed, runKeyWipe } from "../services/firm-duties.ts";
import { enqueueRemovals, removalEventsOf } from "../services/firm-governance-api.ts";
import { governanceBody, outboxState, type FirmGovernanceService } from "../services/firm-governance.ts";
import { dropPreUpgradeCopies } from "../services/pre-upgrade.ts";
import { localRunSql } from "../services/run-ownership.ts";
import type { ApiTable, KernelCore } from "./core.ts";

export interface LocalCopiesDeps {
  blobs: BlobStore;
  governance: FirmGovernance;
  controlPlane: ControlPlaneClient | null;
  firmGov: FirmGovernanceService;
  activity: ActivityContext | null;
  broadcast: (msg: Record<string, unknown>) => void;
  revokeRun: (runId: string) => void;
  /** 清理一个事项的本机 Agent 数据与工作区密钥；有进行中任务时抛错。 */
  purgeAgentData: (matterId: string) => Promise<void>;
}

export function createLocalCopies(core: KernelCore, api: ApiTable, deps: LocalCopiesDeps) {
  const { db, config, identity, device, firm, signer, keysDir } = core;
  const { blobs, governance, controlPlane, firmGov, activity, broadcast, revokeRun, purgeAgentData } = deps;
  const keyctx = { signer, device, firm, keysDir };

  // 本设备被吊销（第 02 篇 §9.13；复核 S6-A02、S6-B01）：终止进行中的任务（闸门在退出模式下已拒绝一切出站）；
  // 取消失败的记告警（其本机步骤可能继续运行；复核 S6-B34）
  const cancelOpenRuns = (): void => {
    const failed = (runId: string, e: unknown) =>
      governance.alert("revocation", "run_cancel_failed", runId, `本设备被吊销后未能终止任务 ${runId}（${String((e as Error)?.message ?? e).slice(0, 120)}）：其本机步骤可能继续运行，出站已由闸门拒绝`);
    // 只终止这台电脑发起的任务（第 74 批 FX4：同事电脑上发起的任务不在这里运行，状态以发起电脑为准）
    for (const r of db.all<{ run_id: string; status_version: number }>(
      `SELECT r.run_id, r.status_version FROM runs r WHERE r.tenant_id = ? AND r.status NOT IN ('succeeded','partial','failed','cancelled','expired','timed_out','reconciling') AND ${localRunSql("r")}`,
      [identity.tenantId, device.deviceId],
    )) {
      try {
        void Promise.resolve(api["runs.cancel"]!({ run_id: r.run_id, expected_version: r.status_version, reason: "本设备已被吊销" }, identity)).catch((e) => failed(r.run_id, e));
      } catch (e) {
        failed(r.run_id, e);
      }
    }
  };
  governance.onSelfRevoked(cancelOpenRuns);

  /**
   * 撤权擦除（审计 S3 1-4；第 02 篇 §9.13“在线设备收到后终止任务并清理缓存”）：本机律师已不是某事项的成员（被移出，经同步收到墓碑）
   * 或本设备被吊销 → 关闭该事项的 Agent 引擎、删除其会话、事件日志、工作区与材料快照，再删除本机的事项工作区密钥（加密擦除）。
   * 有进行中任务的事项跳过、下次再试。启动时、每次同步后与吊销时执行。
   */
  const membershipAlerted = new Set<string>();
  /** 本人被移出这件事报到中软了没有（不需要报的返回 true）：没有控制面、云端没有这项能力、不是团队事项、没有成员链的照旧直接擦。 */
  const removalReported = (matterId: string): boolean => {
    if (!controlPlane || firmGov.supported === false) return true;
    if (db.get<{ s: string }>(`SELECT collab_scope AS s FROM matters WHERE matter_id = ?`, [matterId])?.s !== CollabScope.team) return true;
    if (db.get(`SELECT 1 AS x FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, identity.userId])) return true;
    const e = removalEventsOf({ db, keyctx, tenantId: identity.tenantId }, matterId, identity.userId)[0];
    if (!e) return true;
    db.run(`INSERT OR IGNORE INTO pending_wipes (matter_id, event_id, noted_at) VALUES (?,?,?)`, [matterId, e.event_id, new Date().toISOString()]);
    enqueueRemovals(db, identity.tenantId, [e]);
    return !!outboxState(db, identity.tenantId, "member_removal", e.event_id)?.sent_at;
  };
  const removalSealed = (matterId: string): boolean => {
    const e = db.get<{ e: string | null }>(`SELECT event_id AS e FROM pending_wipes WHERE matter_id = ? AND wiped_at IS NULL`, [matterId])?.e;
    return !!e && !!controlPlane && firmGov.supported !== false && removedCopySealed(db, identity.tenantId, matterId, identity.userId, [e]);
  };
  const stopLocalRuns = (matter_id: string, why: string): void => {
    // 先终止该事项进行中的任务（复核 B3-A20：被移出或被吊销后不能继续运行、继续写会话与工作区），再擦除；
    // 任务收尾需要片刻，本轮擦除若因“仍在运行”失败，下一次同步或启动时再试
    // 内核自身的终止（不经成员校验：被移出的律师已过不了 runs.cancel 的成员门禁）：标为已取消并立即撤销任务令牌
    // 只终止这台电脑发起的任务（第 74 批 FX4：同事电脑上发起的任务不在这里运行，本机副本随擦除一并处理）
    for (const r of db.all<{ run_id: string }>(
      `SELECT r.run_id FROM runs r WHERE r.matter_id = ? AND r.status NOT IN ('succeeded','partial','failed','cancelled','expired','timed_out','reconciling') AND ${localRunSql("r")}`,
      [matter_id, device.deviceId],
    )) {
      // 第 75 批（V49）：内核自身的终止也是进入终态——使用统计 task.finished（cancelled）与迁移同一事务
      const changed = db.tx(() => {
        const n = db.run(
          `UPDATE runs SET status = 'cancelled', cancel_reason = ?, status_version = status_version + 1, updated_at = ?
            WHERE run_id = ? AND status NOT IN ('succeeded','partial','failed','cancelled','expired','timed_out','reconciling')`,
          [why, new Date().toISOString(), r.run_id],
        ).changes;
        if (n > 0) noteTaskFinished(db, activity, r.run_id, "cancelled");
        return n;
      });
      revokeRun(r.run_id);
      // 内核自身的终止上签名链（复核 C-A20：不经状态机接口，也要留痕）
      if (changed > 0) {
        appendAuditEvent(db, keyctx.signer, { tenantId: identity.tenantId, actorId: identity.userId, action: "run.cancelled_by_kernel", kind: "run", objectId: r.run_id, matterId: matter_id, detailHash: createHash("sha256").update(why).digest("hex") });
      }
    }
  };
  const purgeLocalAgentData = async (all: boolean): Promise<string[]> => {
    // 只凭正向证据擦除（复核 B3-A19）：本人在该事项的成员行已墓碑（removed_at 非空）且没有有效行、事项已结案或删除、或本设备被吊销；
    // “本机根本没有本人的成员行”（同步未到、本机数据重建、换了登录律师）不擦除，只告警——擦除不可逆
    const rows = all
      ? db.all<{ matter_id: string }>(`SELECT DISTINCT matter_id FROM matter_ws_keys WHERE device_id = ?`, [device.deviceId])
      : db.all<{ matter_id: string }>(
          `SELECT DISTINCT k.matter_id FROM matter_ws_keys k
            WHERE k.device_id = ?
              AND ((EXISTS (SELECT 1 FROM matter_members m WHERE m.matter_id = k.matter_id AND m.user_id = ? AND m.removed_at IS NOT NULL)
                    AND NOT EXISTS (SELECT 1 FROM matter_members m WHERE m.matter_id = k.matter_id AND m.user_id = ? AND m.removed_at IS NULL))
                   OR EXISTS (SELECT 1 FROM matters x WHERE x.matter_id = k.matter_id AND x.lifecycle <> 'active'))`,
          [device.deviceId, identity.userId, identity.userId],
        );
    if (!all) {
      for (const { matter_id } of db.all<{ matter_id: string }>(
        `SELECT DISTINCT k.matter_id FROM matter_ws_keys k WHERE k.device_id = ? AND NOT EXISTS (SELECT 1 FROM matter_members m WHERE m.matter_id = k.matter_id AND m.user_id = ?)`,
        [device.deviceId, identity.userId],
      )) {
        if (membershipAlerted.has(matter_id)) continue;
        membershipAlerted.add(matter_id);
        governance.alert("membership", "member_row_missing", matter_id, `本机持有事项 ${matter_id} 的 Agent 工作区，但没有本人的成员记录（不是移出记录）：未擦除，请核对同步状态或登录身份`);
      }
    }
    const done: string[] = [];
    for (const { matter_id } of rows) {
      try {
        stopLocalRuns(matter_id, all ? "本设备已被吊销" : "你已被移出该事项");
        // V55 G1c：本人被移出的团队事项，擦除之前先把“谁在什么时候被移出、移出后还剩几人”报给中软（不含内容）；
        // 报到了才擦，报不上去就留着、下次再报（任务已终止、不能再写；只是副本还没擦）
        if (!all && !removalReported(matter_id)) {
          void firmGov.flush("member_removal").catch(() => undefined);
          continue;
        }
        // 报到了也只是封存：有风控负责人的所，风控允许后才清除（每次与中软同步后再看一次）
        if (!all && removalSealed(matter_id)) continue;
        await purgeAgentData(matter_id);
        db.run(`UPDATE pending_wipes SET wiped_at = ? WHERE matter_id = ?`, [new Date().toISOString(), matter_id]);
        appendAuditEvent(db, keyctx.signer, { tenantId: identity.tenantId, actorId: identity.userId, action: "matter.local_agent_data_purged", kind: "matter", objectId: matter_id, matterId: matter_id, detailHash: createHash("sha256").update(all ? "device_revoked" : "membership_removed").digest("hex") });
        done.push(matter_id);
      } catch {
        // 有进行中的任务等：下次再试
      }
    }
    return done;
  };
  governance.onSelfRevoked(() => void purgeLocalAgentData(true).catch(() => {}));
  // V55 恢复第 8 项：停用或移出团队后，下次联网时删掉本机的团队事项密钥
  const keyWipe = !controlPlane
    ? null
    : () =>
      runKeyWipe({
        db,
        tenantId: identity.tenantId,
        deviceId: device.deviceId,
        call: (m, p, b) => controlPlane.request(m, p, b),
        openSigned: (env, kind) => governance.openSigned(env, kind),
        purgeAgent: purgeAgentData,
        stopRuns: (mid) => stopLocalRuns(mid, "你已不在本所团队"),
        dropCopies: () => void dropPreUpgradeCopies(config.dbFile, { all: true }),
        audit: (action, objectId, detail) => appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: "device", objectId, matterId: null, detailHash: createHash("sha256").update(JSON.stringify(detail)).digest("hex") }),
      }).then((r) => {
        // 回执要在这一轮发出去：之后这台电脑可能再也不联网
        if (r) return firmGov.flush("key_wipe").then(() => broadcast({ type: "governance.updated" }));
      });
  // 几处都会触发（收到同事的改动、与中软同步之后、移出报到之后）：同时只跑一轮，跑着的时候又来了就再跑一轮
  let wiping = false;
  let wipeAgain = false;
  const wipeAfterReport = (): void => {
    if (wiping) {
      wipeAgain = true;
      return;
    }
    wiping = true;
    void purgeLocalAgentData(false)
      .catch(() => {})
      .finally(() => {
        wiping = false;
        if (wipeAgain) {
          wipeAgain = false;
          wipeAfterReport();
        }
      });
  };
  // 启动后每次与中软同步完再看一次：之前没报到、或因任务在跑没擦成的
  governance.onDirectoryApplied(() => wipeAfterReport());
  /**
   * V55 G1a：律所把某人离职停用后（治理文件 offboarded，他名下电脑已全部吊销），本机是在册负责人的团队事项把他移出并换新密钥——
   * 走现有的“移出已离开的同事”，不另写一套。他是负责人的不自动移出：凭离开名单放宽权限的事要负责人在自己电脑上确认（界面“已离开成员”里办）。做不成的（例如他还管着同步、没有别的在用负责人）记下原因，下次同步再试。
   */
  const settleOffboarded = async (): Promise<void> => {
    const body = governanceBody(db, identity.tenantId);
    if (!body?.team || governance.exitMode()) return;
    for (const g of body.offboarded) {
      // 重新入职（名下又有在用电脑）的不动
      if (g.uid === identity.userId || wrappableDevices(db, identity.tenantId, [g.uid]).length > 0) continue;
      for (const m of db.all<{ matter_id: string; role: string }>(
        `SELECT m.matter_id, x.matter_role AS role FROM matters m
           JOIN matter_members me ON me.matter_id = m.matter_id AND me.user_id = ? AND me.removed_at IS NULL AND me.matter_role = 'owner'
           JOIN matter_members x ON x.matter_id = m.matter_id AND x.user_id = ? AND x.removed_at IS NULL
          WHERE m.tenant_id = ? AND m.collab_scope = 'team' AND m.lifecycle <> 'purged'`,
        [identity.userId, g.uid, identity.tenantId],
      )) {
        const k = `offboard:${m.matter_id}:${g.uid}`;
        try {
          await (api["matters.members.remove"] as (p: unknown, id: Identity) => unknown)({ matter_id: m.matter_id, user_id: g.uid, confirm_departed: m.role !== "owner" }, identity);
          db.run(`DELETE FROM relay_kv WHERE k = ?`, [k]);
        } catch (e) {
          const reason = String(((e as DomainError)?.detail as { reason?: unknown } | undefined)?.reason ?? (e as DomainError)?.code ?? "failed");
          db.run(`INSERT INTO relay_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, [k, JSON.stringify({ at: new Date().toISOString(), reason, text: String((e as Error)?.message ?? "").slice(0, 200) })]);
        }
      }
    }
  };
  // 删除中途中断（复核 C-A09）：已删除事项残留的块目录在启动时补删（密钥早已删除，残留块本就不可解）
  for (const { matter_id } of db.all<{ matter_id: string }>(`SELECT matter_id FROM matters WHERE lifecycle = 'purged'`, [])) {
    try {
      if (existsSync(join(blobs.dir, matter_id))) blobs.purgeMatter(matter_id);
    } catch {
      // 下次启动再试
    }
  }
  // 启动时：上次运行期间经同步收到的移出（或本机库里已无成员资格的事项）
  void purgeLocalAgentData(false).catch(() => {});

  return { cancelOpenRuns, purge: purgeLocalAgentData, keyWipe, wipeAfterReport, settleOffboarded };
}
