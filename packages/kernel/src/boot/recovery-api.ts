/**
 * 恢复包、备份与恢复份额的内核接口（第 14 批；设计 docs/design/恢复与备份设计-v1.md）。V56 从内核组装里搬出，行为不变。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { DomainError } from "@zr-legal/domain";
import { signSyncWith, SoftwareSigner } from "@zr-legal/keys";
import { firmRootHeldBytes } from "@zr-legal/firm-trust";
import { errFields, slog } from "@zr-legal/safe-log";
import { BUNDLED } from "../build-flags.ts";
import type { ControlPlaneClient } from "../control-plane/client.ts";
import type { FirmGovernance } from "../control-plane/governance.ts";
import { getFirmRootPrivateKey } from "../devices.ts";
import { appendAuditEvent } from "../ledger-signer.ts";
import { configureBackup, markPrunePending, readBackupState, runBackup, type BackupDeps } from "../services/backup.ts";
import { createEscrowApi, rewrapForEscrow } from "../services/escrow-api.ts";
import { EscrowService } from "../services/escrow.ts";
import { writeExportFile } from "../services/export-file.ts";
import { enqueueOutbox } from "../services/firm-governance.ts";
import { dropPreUpgradeCopies, preUpgradeCopies } from "../services/pre-upgrade.ts";
import { collectRecoveryContent, openRecoveryPackage, peekRecoveryPackage, sealRecoveryPackage } from "../services/recovery-package.ts";
import type { Timers } from "../timers.ts";
import type { ApiTable, KernelCore } from "./core.ts";

export interface RecoveryDeps {
  governance: FirmGovernance;
  controlPlane: ControlPlaneClient | null;
  timers: Timers;
  /** 这个团队空间已锁定（成员离开团队后）：不再备份。 */
  departed: () => boolean;
  onShutdown: (fn: () => void) => void;
  /** 升级前那份账本没留成的原因（磁盘不够、复制失败）；留成了为 null。 */
  copyMissing: "no_space" | "copy_failed" | null;
}

export interface RecoveryInstalled {
  escrow: EscrowService;
  /** 持根上报（第 75 批 S-4）：不持有律所根的电脑回 null。 */
  firmRootReport: () => { packaged: number; sig: string } | null;
}

/** 往内核接口表里装：恢复包（recovery.*）、备份（backup.*）、恢复份额（escrow.*），并给开通同步、删除事项加上各自的前后动作。 */
export function installRecovery(core: KernelCore, api: ApiTable, deps: RecoveryDeps): RecoveryInstalled {
  const { db, config, env, identity, device, firm, signer, keysDir } = core;
  const { governance, controlPlane, timers, departed, onShutdown, copyMissing } = deps;
  // 数据根按原样与解析链接后的真实路径各比一次（复核 R2A-11：备份位置经链接指进数据根也算）
  const dataRoots = [config.dataRoot, ...(() => {
    try {
      return [realpathSync(config.dataRoot)];
    } catch {
      return [];
    }
  })()];
  const insideDataRoot = (p: string) => {
    const a = (x: string) => x.replace(/[\\/]+$/, "").toLowerCase();
    return dataRoots.some((root) => a(p) === a(root) || a(p).startsWith(`${a(root)}/`) || a(p).startsWith(`${a(root)}\\`));
  };
  const backupDeps: BackupDeps = {
    db,
    workspaceDir: config.workspaceDir,
    dbFile: config.dbFile,
    dbKey: config.dbKey,
    tenantId: identity.tenantId,
    deviceId: device.deviceId,
    sign: (bytes) => signSyncWith(device.signer, bytes),
    stateFile: join(config.workspaceDir, "backup.json"),
    indexFile: join(config.workspaceDir, "backup-index.json"),
    insideDataRoot,
  };
  // 被吊销的设备不再备份、不再生成恢复包（复核 R2A-16：否则吊销后仍能把律所事项复制出任意多份可离线恢复的副本）
  const revoked = () => governance.exitMode()?.code === "device_revoked";
  const notRevoked = () => {
    if (revoked()) throw new DomainError("conflict", "本设备已被吊销：不能再备份或生成恢复包", 409);
  };
  const auditLocal = (action: string, objectId: string, detailHash?: string) => {
    appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: "device", objectId, matterId: null, detailHash });
    if (action.startsWith("recovery.")) pkgStats = null;
  };
  // 恢复包生成与试解的次数、最近几次生成的时刻：只在启动后第一次与每次生成/试解之后数一遍审计表（复核 R2B-23：界面每次换页都查
  // backup.status，原先每次对 audit_events 做三次按动作的扫描）。最近几次的时刻供律师对照手里的纸销毁不用的那份（R2A-01）
  // 审计里记恢复包的套号摘要（不记套号本身）：开通向导的“试一下”要对上最新生成的那一份（复核 R15B-25：重新生成后要再试一次）
  const packageMark = (setId: string) => createHash("sha256").update(`kwl-recovery-set:${setId}`).digest("hex");
  let pkgStats: { created: number; verified: number; latestVerified: boolean; recent: string[] } | null = null;
  const packageStats = () =>
    (pkgStats ??= (() => {
      const last = db.get<{ id: number; h: string | null }>(
        `SELECT audit_event_id AS id, detail_hash AS h FROM audit_events WHERE action = 'recovery.package_created' AND tenant_id = ? ORDER BY audit_event_id DESC LIMIT 1`,
        [identity.tenantId],
      );
      // 升级前生成的恢复包没有摘要：退回按先后判断（最近一次生成之后试过）
      const latestVerified = !last
        ? false
        : !!db.get(
            last.h
              ? `SELECT 1 FROM audit_events WHERE action = 'recovery.package_verified' AND tenant_id = ? AND detail_hash = ?`
              : `SELECT 1 FROM audit_events WHERE action = 'recovery.package_verified' AND tenant_id = ? AND audit_event_id > ?`,
            [identity.tenantId, last.h ?? last.id],
          );
      return {
        created: db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_events WHERE action = 'recovery.package_created' AND tenant_id = ?`, [identity.tenantId])!.n,
        verified: db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_events WHERE action = 'recovery.package_verified' AND tenant_id = ?`, [identity.tenantId])!.n,
        latestVerified,
        recent: db.all<{ at: string }>(`SELECT created_at AS at FROM audit_events WHERE action = 'recovery.package_created' AND tenant_id = ? ORDER BY audit_event_id DESC LIMIT 5`, [identity.tenantId]).map((r) => r.at),
      };
    })());
  /**
   * 第 74 批 FX9（M2，10a F-9）：这台电脑是否持有律所根（能确认新电脑、签续期规则的那把钥匙）、最近一次把它导出进恢复包的时刻（本机记录）。
   * 记录按根公钥摘要对上才算；更早的版本没有这条记录——持根电脑上生成的恢复包都带律所根，退回按最近一次生成恢复包算。
   */
  const firmRootMark = (pem: string) => createHash("sha256").update(`kwl-firm-root-packaged:${pem}`).digest("hex");
  const firmRootBackup = (): { held: boolean; packaged_at: string | null } => {
    let pem: string;
    try {
      pem = getFirmRootPrivateKey(keysDir).publicKeyPem;
    } catch {
      return { held: false, packaged_at: null };
    }
    const mine = db.get<{ at: string }>(
      `SELECT created_at AS at FROM audit_events WHERE action = 'recovery.firm_root_packaged' AND tenant_id = ? AND detail_hash = ? ORDER BY audit_event_id DESC LIMIT 1`,
      [identity.tenantId, firmRootMark(pem)],
    );
    if (mine) return { held: true, packaged_at: mine.at };
    const anyMark = db.get(`SELECT 1 AS x FROM audit_events WHERE action = 'recovery.firm_root_packaged' AND tenant_id = ? LIMIT 1`, [identity.tenantId]);
    return { held: true, packaged_at: anyMark ? null : (packageStats().recent[0] ?? null) };
  };
  /** 第 75 批（S-4）：这台电脑导出过几份带当前律所根的恢复包（与 firmRootBackup 同一口径：没有任何标记的旧记录按生成过的恢复包份数算）。 */
  const firmRootPackagedCount = (pem: string): number => {
    const mine = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_events WHERE action = 'recovery.firm_root_packaged' AND tenant_id = ? AND detail_hash = ?`, [identity.tenantId, firmRootMark(pem)])!.n;
    if (mine > 0) return mine;
    const anyMark = db.get(`SELECT 1 AS x FROM audit_events WHERE action = 'recovery.firm_root_packaged' AND tenant_id = ? LIMIT 1`, [identity.tenantId]);
    return anyMark ? 0 : packageStats().created;
  };
  // 第 75 批（V49，S-4）：持根上报——律所根签名证明“这台电脑握着律所根” + 导出份数（只有计数，不含内容）。不持有律所根的电脑不报
  const firmRootReport = (): { packaged: number; sig: string } | null => {
    let r: { publicKeyPem: string; privateKeyPem: string };
    try {
      r = getFirmRootPrivateKey(keysDir);
    } catch {
      return null;
    }
    const packaged = Math.min(999, firmRootPackagedCount(r.publicKeyPem));
    return { packaged, sig: new SoftwareSigner(r.privateKeyPem).signSync(firmRootHeldBytes(identity.tenantId, device.deviceId, packaged)) };
  };
  /**
   * 第 75 批（V49，S-3 方案 A）：开通“同事之间同步”前，持有律所根的这台电脑必须先导出过一份带律所根的整机恢复包——
   * 同步一旦开通，续期要管理员签名、新电脑要律所根确认；律所根只在这台电脑上，丢了只能请中软“重置开通”。
   * 只拦“开通”（含第二位管理员在持根电脑上确认开通）；续期不拦（拦了会让同步暂停）；不持根的管理员电脑查不到持根电脑的备份，不拦（运营控制台按持根上报提示）。
   */
  {
    const enable = api["firm_policy.share_relay_enable"];
    const status = api["firm_policy.share_relay_status"];
    if (enable && status)
      api["firm_policy.share_relay_enable"] = async (p, id) => {
        const fr = firmRootBackup();
        if (fr.held && !fr.packaged_at) {
          // 不是管理员、中软还没部署共享通道、已开通：交给原流程如实回（别让“先导出”盖过真正的原因）
          const st = (await status(p, id)) as { state?: string; can_manage?: boolean; relay_configured?: boolean } | null;
          if (st?.state !== "allowed" && st?.can_manage !== false && st?.relay_configured !== false)
            throw new DomainError("conflict", "开通同事之间同步前，请先在这台电脑上导出整机恢复包：律所根只在这台电脑上，这台电脑丢失或损坏后，全所将无法续期规则、无法确认新电脑。", 409, { reason: "firm_root_backup_required" });
        }
        return enable(p, id);
      };
  }
  api["recovery.create_package"] = (p) => {
    notRevoked();
    const target = String(p?.path ?? "");
    if (!target) throw new DomainError("validation", "请选择恢复包的保存位置", 400);
    const content = collectRecoveryContent({
      keysDir,
      activation: config.activation,
      tenantId: identity.tenantId,
      firmSlug: config.firmSlug,
      userSlug: config.userSlug,
      dbKey: config.dbKey,
      device: { deviceId: device.deviceId, cert: device.cert },
      firm,
      backup: (() => {
        const b = readBackupState(backupDeps.stateFile);
        return b.seq > 0 ? { seq: b.seq, at: b.last_ok_at } : null;
      })(),
    });
    const sealed = sealRecoveryPackage(content, config.activation?.firm_name ?? config.firmSlug);
    const w = writeExportFile(target, sealed.bytes, config.dataRoot);
    auditLocal("recovery.package_created", device.deviceId, packageMark(sealed.setId));
    // 第 74 批 FX9（M2）：这份恢复包带着律所根——记下导出时刻（本机审计，不上传；摘要绑定根公钥，换过根的旧记录不算）
    if (content.firm_root) auditLocal("recovery.firm_root_packaged", device.deviceId, firmRootMark(content.firm_root.publicKeyPem));
    return { file_name: w.name, code_text: sealed.codeText, set_id: sealed.setId, includes_firm_root: !!content.firm_root, created_at: content.created_at, firm_name: config.activation?.firm_name ?? config.firmSlug };
  };
  api["recovery.verify_package"] = (p) => {
    const file = String(p?.file ?? "");
    if (!file) throw new DomainError("validation", "请选择恢复包文件", 400);
    if (statSync(file).size > 1024 * 1024) throw new DomainError("validation", "选的不是恢复包（文件太大）", 400);
    const bytes = readFileSync(file);
    const outer = peekRecoveryPackage(bytes);
    const c = openRecoveryPackage(bytes, String(p?.code ?? ""));
    const sameDevice = c.device.device_id === device.deviceId && c.device.keys.signPublicKeyPem === device.cert.signPublicKeyPem;
    auditLocal("recovery.package_verified", device.deviceId, packageMark(outer.set_id));
    return { ok: true, same_device: sameDevice, created_at: outer.created_at, includes_db_key: !!c.db_master_key, includes_firm_root: !!c.firm_root };
  };
  // 同一时刻只跑一次备份（定时器、“立即备份”、删除事项后的补备份共用）；退出时取消（复核 R2B-04）
  let backupRun: Promise<Awaited<ReturnType<typeof runBackup>>> | null = null;
  let backupProgress: { done: number; total: number } | null = null;
  const backupAbort = new AbortController();
  const startBackup = () => {
    if (!backupRun) {
      backupProgress = { done: 0, total: 0 };
      backupRun = runBackup({ ...backupDeps, signal: backupAbort.signal, onProgress: (x) => (backupProgress = x) }).finally(() => {
        backupRun = null;
        backupProgress = null;
      });
    }
    return backupRun;
  };
  const backgroundBackup = () => {
    void startBackup().catch((e) => slog.event("KERNEL_BACKUP_FAILED", errFields(e)));
  };
  api["backup.status"] = () => {
    const st = readBackupState(backupDeps.stateFile);
    const { created: pk, verified: pv, latestVerified, recent } = packageStats();
    const staleDays = st.last_ok_at ? Math.floor((Date.now() - Date.parse(st.last_ok_at)) / 86400_000) : null;
    return { configured: !!st.dir, last_ok_at: st.last_ok_at, last_error: st.last_error, stale_days: staleDays, running: backupProgress, files: st.last_files, bytes: st.last_bytes, packages_created: pk, packages_verified: pv, latest_package_verified: latestVerified, recent_packages: recent, revoked: revoked(), firm_root: firmRootBackup(), pre_upgrade_at: preUpgradeCopies(config.dbFile)[0]?.at ?? null, pre_upgrade_missing: copyMissing };
  };
  api["backup.configure"] = (p) => {
    notRevoked();
    const st = configureBackup(backupDeps, String(p?.dir ?? ""));
    auditLocal("backup.configured", device.deviceId);
    return { configured: !!st.dir };
  };
  api["backup.run"] = async () => {
    notRevoked();
    const r = await startBackup();
    slog.event("KERNEL_BACKUP_DONE", { files: r.last_files, copied: r.copied });
    return { ok: true, last_ok_at: r.last_ok_at, files: r.last_files, copied: r.copied };
  };
  // 每天自动一次：启动后 5～15 分钟先看一次（复核 R2B-05：每次只开一会儿的律师也能备份上），之后每小时看一次——
  // 配置了位置且上次成功已超过 24 小时即备份；失败只记事件码，界面看 backup.status
  const backupDue = () => {
    const st = readBackupState(backupDeps.stateFile);
    if (revoked() || departed() || !st.dir || (st.last_ok_at && Date.now() - Date.parse(st.last_ok_at) < 24 * 3600_000)) return;
    backgroundBackup();
  };
  if (env.ZR_BACKUP_TIMER !== "off")
    timers.after("backup.first", (5 + Math.random() * 10) * 60_000, () => {
      backupDue();
      timers.every("backup", 3600_000, backupDue);
    });
  // 删除事项后（复核 R2A-10）：记“待清旧代”并立即再备份一次——这次成功后备份位置上只留新的一代，旧几代账本快照（仍有该事项的密钥包裹）
  // 与该事项的块随之删除；正有一次备份在跑（它的账本快照是删除之前的），等它结束再备份一次；备份位置不可用时标记留到下次成功
  // 第 73 批：被移出的成员删除本机副本（matters.remove_local_copy）同样记“待清旧代”并再备份一次
  for (const name of ["matters.purge", "matters.remove_local_copy"]) {
    const purge = api[name];
    if (!purge) continue;
    api[name] = async (p, id) => {
      const r = await purge(p, id);
      // 升级前留的那一份账本里还有这个事项的密钥包裹：一并删掉
      dropPreUpgradeCopies(config.dbFile, { all: true });
      if (markPrunePending(backupDeps.stateFile) && !revoked()) {
        const inFlight = backupRun;
        if (inFlight) void inFlight.catch(() => {}).finally(backgroundBackup);
        else backgroundBackup();
      }
      return r;
    };
  }
  // V55 G0⑤：恢复份额的分发、删除回执与使用（services/escrow.ts；命令行工具经 escrow.tool_open 的一次性连接码接入）
  const escrow = new EscrowService({
    db,
    tenantId: identity.tenantId,
    keysDir,
    firmName: config.activation?.firm_name ?? config.firmSlug,
    firm,
    insideDataRoot,
    backup: {
      dir: () => readBackupState(backupDeps.stateFile).dir,
      pending: () => readBackupState(backupDeps.stateFile).prune_pending === true,
      lastOkAt: () => readBackupState(backupDeps.stateFile).last_ok_at,
      markPrune: () => void markPrunePending(backupDeps.stateFile),
      // 正在跑的那次是删除份额之前开始的，等它结束再备份一次
      run: async () => {
        if (backupRun) await backupRun.catch(() => undefined);
        await startBackup();
      },
    },
    packagesCreated: () => db.all<{ at: string }>(`SELECT created_at AS at FROM audit_events WHERE action = 'recovery.package_created' AND tenant_id = ? ORDER BY audit_event_id DESC`, [identity.tenantId]).map((r) => r.at),
    rewrap: (pub) => rewrapForEscrow(db, identity.tenantId, device.deviceId, device.keys.encPrivateKeyPem, pub),
    audit: (action, objectId, detail) => {
      const matter = objectId.startsWith("mat_");
      appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action, kind: matter ? "matter" : "device", objectId: matter ? objectId : device.deviceId, matterId: matter ? objectId : null, ...(detail === undefined ? {} : { detailHash: createHash("sha256").update(JSON.stringify(detail)).digest("hex") }) });
    },
    notifyUse: (useId, body) => {
      if (controlPlane) enqueueOutbox(db, identity.tenantId, { kind: "escrow_use", ref: useId, path: "/v1/escrow-uses", body });
    },
    requireHolder: () => {
      notRevoked();
      if (!existsSync(join(keysDir, "firm-root.json"))) throw new DomainError("forbidden", "恢复份额只能在律所开通时的那台电脑上分发", 403, { reason: "not_root_device" });
      if (!isFirmAdmin()) throw new DomainError("forbidden", "需要律所管理员或合伙人角色", 403);
    },
    externalOnly: BUNDLED,
  });
  const isFirmAdmin = () => ["firm_admin", "partner"].includes(db.get<{ role: string }>(`SELECT role FROM memberships WHERE tenant_id = ? AND user_id = ?`, [identity.tenantId, identity.userId])?.role ?? "");
  const escrowApi = createEscrowApi({ escrow, isAdmin: isFirmAdmin, invoke: async (m, p) => await api[m]!(p as never, identity) });
  Object.assign(api, escrowApi.api);
  onShutdown(() => escrowApi.host.close());
  onShutdown(() => {
    timers.stop("backup.first");
    timers.stop("backup");
    // 退出、安装更新：取消进行中的备份（不写新清单，上一代不受影响）
    backupAbort.abort();
  });
  return { escrow, firmRootReport };
}
