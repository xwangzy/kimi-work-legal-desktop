/**
 * 打开这台电脑上的工作区：账本（含迁移与升级前留底）、法规库与方法模板、律所身份、本机设备与签名链。
 * V56 从内核组装里搬出，行为不变。任何一步不成立都抛错、不降级启动。
 */
import { DomainError } from "@zr-legal/domain";
import type { DeviceCertificate } from "@zr-legal/keys";
import { errFields, slog } from "@zr-legal/safe-log";
import { createHash } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { dropLoginRequired, writeAccountSession } from "../account-session.ts";
import { BUNDLED } from "../build-flags.ts";
import { activationFilePath, type KernelConfig, type KernelOptions } from "../config.ts";
import { KernelDb } from "../db.ts";
import { recordOwnDevice } from "../device-directory.ts";
import { applyStagedJoin, applyStagedRecovery, configureSecretSealing, ensureDevice, ensureFirmIdentity, keysDirOf, renewOwnDeviceCertificate } from "../devices.ts";
import { resolveIdentity } from "../identity.ts";
import { appendAuditEvent, createLedgerSigner, rowPayloadHash } from "../ledger-signer.ts";
import { type ProfileHandoff, validHandoff, writeProfile } from "../profiles.ts";
import { type ActivityContext, loadOrCreateActivityKey, pruneActivity } from "../services/activity-outbox.ts";
import { loadOrCreateImproveKey } from "../services/improve-feedback.ts";
import { RESTORED_MARKER } from "../services/backup.ts";
import { contentKeysFromEnv, contentKeyTable, LawdbHolder, markProblem, selectLawdb, selectSkills } from "../services/content-updates.ts";
import { governanceBody } from "../services/firm-governance.ts";
import { removePendingWorkspace, writeJoinFailure } from "../services/onboarding.ts";
import { dropPreUpgradeCopies, migrateWithCopy } from "../services/pre-upgrade.ts";
import { materializeSkillsBundle } from "../skills-bundle.ts";
import type { KernelCore } from "./core.ts";

export type BootPhase = "db_open_migrate" | "lawdb" | "skills" | "identity_device" | "endpoints" | "ready";

export function openWorkspace(config: KernelConfig, rawHandoff: KernelOptions["handoff"], bootPhase: (phase: BootPhase) => void) {
  const env = config.env;
  const db = new KernelDb(config.dbFile, { key: config.dbKey });
  // 有没跑过的迁移时先留一份升级前的账本；迁移失败即放回原样（services/pre-upgrade.ts）
  const upgraded = migrateWithCopy(db, config.dbFile);
  const copyMissing = upgraded.skipped === "no_space" || upgraded.skipped === "copy_failed" ? upgraded.skipped : null;
  if (upgraded.copied || copyMissing) slog.event("KERNEL_PRE_UPGRADE_COPY", { result: copyMissing ?? "kept", bytes: upgraded.copied?.bytes ?? 0 });
  else dropPreUpgradeCopies(config.dbFile);
  bootPhase("db_open_migrate");
  const identity = resolveIdentity(db, config.firmSlug, config.userSlug);
  // 经开通码激活（第 13 批）：成员角色以开通码 / 邀请码为准；占位工作区已无用
  if (config.activation) {
    // 角色只在创始设备首次按真实身份启动时取自 activation.json（复核 A-08 / B13-K05：之后改 activation.json 不再生效）；
    // 成员设备的角色由管理员签发的证书决定（applyStagedJoin）
    const firstBoot = !db.get(`SELECT 1 AS x FROM firm_identity WHERE tenant_id = ?`, [identity.tenantId]);
    if (firstBoot && config.activation.kind === "founder") {
      db.run(`UPDATE memberships SET role = 'firm_admin' WHERE tenant_id = ? AND user_id = ?`, [identity.tenantId, identity.userId]);
    }
    removePendingWorkspace(config.dataRoot);
  }

  // 法规库包（§9：签名只读 SQLite 包；验签/哈希不符即拒绝加载，不静默降级到任何种子）
  if (config.contentKeyRefused) {
    slog.event("KERNEL_CONTENT_KEY_DEV_REFUSED", {});
    throw new DomainError("lawdb_invalid", "这个安装包带的是测试用的内容签名公钥，正式安装包不能使用：请向中软索取正式安装包", 422);
  }
  if (!config.lawdbSignerPub) {
    throw new DomainError("lawdb_invalid", "未找到内容签名公钥：请先运行 npm run build:lawdb 生成法规库包与签名公钥（或设置 ZR_LAWDB_SIGNER_PUB）", 422);
  }
  if (config.contentKeysRefused > 0) slog.event("KERNEL_CONTENT_KEYS_DEV_DROPPED", { n: config.contentKeysRefused });
  // 内容签名公钥表（随包公钥 + release.json 的 content_keys〔正式安装包已剔除开发公钥〕；kid 由公钥算出）与分发通道（第 8 批 S6/S7）
  const contentKeys = contentKeyTable([config.lawdbSignerPub, ...config.contentKeysExtra], contentKeysFromEnv(env.ZR_CONTENT_KEYS_REVOKED));
  const distChannel: "beta" | "stable" = env.ZR_DIST_CHANNEL === "beta" ? "beta" : "stable";
  // 选用法规库：在线已装（账本登记、seq 高于随包）且本机核验通过才用，否则随包（只核验一次，返回已打开实例）；之后在线更新经 LawdbHolder 换用
  const lawdbChoice = selectLawdb({ db, workspaceDir: config.workspaceDir, channel: distChannel, keys: contentKeys, bundledFile: config.lawdbFile, bundledReleaseFile: join(dirname(config.lawdbFile), "lawdb.release.json"), ...(config.lawdbAllowTestFixture ? { allowTestFixture: true } : {}) });
  const lawdbHolder = new LawdbHolder(lawdbChoice.lawdb);
  bootPhase("lawdb");

  // 密钥体系引导（§5.3）：律所身份（只存公钥）+ 本机设备证书 + 签名事件链
  const keysDir = keysDirOf(config.workspaceDir);
  // 方法模板包（核查 P0-5）：用法规库同一把内容签名公钥验签，物化为只读可信区
  const skillsChoice = selectSkills({
    db,
    workspaceDir: config.workspaceDir,
    channel: distChannel,
    keys: contentKeys,
    bundledManifest: config.skillsManifestFile,
    bundledReleaseFile: config.skillsManifestFile ? join(dirname(config.skillsManifestFile), "skills.release.json") : null,
  });
  let skillsBundle = materializeSkillsBundle(skillsChoice.active?.file ?? null, contentKeys, config.workspaceDir);
  // 在线已装的方法模板物化失败（选用之后被改动、磁盘满）：标记问题、回到随包（复核 S8A-08）
  if (!skillsBundle.ok && skillsChoice.active?.source === "installed") {
    markProblem(db, "skills", distChannel, skillsChoice.active.seq, "物化失败");
    skillsChoice.active = skillsChoice.bundled;
    skillsBundle = materializeSkillsBundle(skillsChoice.bundled?.file ?? null, contentKeys, config.workspaceDir);
  }
  if (!skillsBundle.ok) slog.event("KERNEL_SKILLS_UNAVAILABLE", {});
  bootPhase("skills");
  // 密钥文件按数据库主密钥派生的密钥封装（隐私安全审查 P0-1）；开发与测试形态无主密钥时为明文
  configureSecretSealing(keysDir, config.dbKey);
  // 第 68 批（D-294）：已激活档案补一份 profile.json（升级前的工作区没有；同一台电脑多个账号时据此找回这个档案）
  if (config.activation && !config.onboarding) {
    try {
      writeProfile(config.dataRoot, config.activation);
    } catch (e) {
      slog.event("KERNEL_PROFILE_WRITE_FAILED", errFields(e));
    }
  }
  // 第 68 批：从别的档案切换过来、这次登录的会话随交接到达——只认属于本档案（同一律所编号、同一成员）的会话，写进本档案（本档案密钥封装）
  const handoff: ProfileHandoff | null = validHandoff(rawHandoff);
  if (handoff?.kind === "session" && config.activation && !config.onboarding) {
    if (handoff.tid === config.activation.tid && handoff.member_slug === config.activation.member_slug && handoff.session.tid === config.activation.tid) {
      try {
        writeAccountSession(keysDir, { ...handoff.session, device_pending: "device_binding_pending" });
        dropLoginRequired(keysDir);
        slog.event("KERNEL_PROFILE_SESSION_HANDOFF", {});
      } catch (e) {
        slog.event("KERNEL_PROFILE_SESSION_HANDOFF_FAILED", errFields(e));
      }
    } else slog.event("KERNEL_PROFILE_SESSION_HANDOFF_FAILED", { reason: "mismatch" });
  }
  // 成员设备（第 13 批）：律所身份来自管理员批准时送达的证书与律所公钥包，本机不生成律所根
  if (config.activation?.kind === "member") {
    let sj: { applied: boolean; rejected?: string };
    try {
      sj = applyStagedJoin(db, keysDir, identity, { firmSlug: config.firmSlug, userSlug: config.userSlug, ...(config.activation?.device_id ? { deviceId: config.activation.device_id } : {}) });
    } catch {
      // 暂存文件损坏或解封不了（复核 B13-K02）：按“被拒”处理，不让未捕获异常把内核卡在每次启动都失败
      sj = { applied: false, rejected: "unreadable" };
    }
    if (sj.rejected) slog.event("KERNEL_JOIN_STAGED_REJECTED", {});
    if (!db.get(`SELECT 1 AS x FROM firm_identity WHERE tenant_id = ?`, [identity.tenantId])) {
      // 入组没有生效（复核 A-09 / B13-K02）：清掉暂存与激活记录，下次启动回到待激活页面重新输入邀请码（主进程会自动重启内核）
      rmSync(join(keysDir, "join-approved.json"), { force: true });
      rmSync(activationFilePath(config.dataRoot), { force: true });
      writeJoinFailure(config.dataRoot, sj.rejected ?? "missing");
      db.close();
      // 这次启动新建的工作区一并删除（复核 R2B-26）：它没有律所身份（只有本次建的空账本），留着会被当成“以前留下的数据”、也挡住对同一律所的“从备份恢复”
      try {
        rmSync(config.workspaceDir, { recursive: true, force: true });
      } catch {
        // 日志文件还开着（Windows）：留到下次，内容只有空账本
      }
      throw new DomainError("conflict", "入组没有完成：管理员批准的结果核对不通过。请重新打开应用，用邀请码再申请一次", 409);
    }
  }
  // V55 G0⑤：随客户端分发的制品恒为严格；直接跑源码时（开发、用例）可用 ZR_ESCROW_GATE=on 打开，环境变量只能收紧、不能放宽
  const escrowStrict = BUNDLED || env.ZR_ESCROW_GATE === "on";
  const firm = ensureFirmIdentity(db, keysDir, identity.tenantId, escrowStrict);
  // 暂存的设备恢复在任何组件装载设备密钥之前生效（复核 B4-R09）
  const recovery = applyStagedRecovery(db, keysDir, { firmSlug: config.firmSlug, userSlug: config.userSlug, ...(config.activation?.device_id ? { deviceId: config.activation.device_id } : {}) }, firm.rootPublicKeyPem);
  if (recovery.rejected) slog.event("KERNEL_RECOVERY_REJECTED", {});
  const loadedDevice = ensureDevice(db, keysDir, identity, { firmSlug: config.firmSlug, userSlug: config.userSlug, ...(config.activation?.device_id ? { deviceId: config.activation.device_id } : {}) }, { promoteSole: !config.activation });
  // 第 76 批（D-362）：持有律所根的电脑在证书到期前 30 天内自己续发（同一编号与密钥），不再等到被云端拒、走短信恢复换成账号签发的证书
  let renewedCert: DeviceCertificate | null = null;
  try {
    renewedCert = renewOwnDeviceCertificate(db, keysDir, loadedDevice);
  } catch {
    slog.event("KERNEL_DEVICE_CERT", { action: "renew_failed" });
  }
  if (renewedCert) slog.event("KERNEL_DEVICE_CERT", { action: "renewed" });
  const device = renewedCert ? { ...loadedDevice, cert: renewedCert } : loadedDevice;
  // V55 G0⑧：本机自己那一行目录记录（目录摄取按定义跳过本机；自签、续期、恢复、换证之后都以此刻的证书为准）
  recordOwnDevice(db, identity.tenantId, device.cert);
  const signer = createLedgerSigner({ db, deviceId: device.deviceId, signer: device.signer, tenantId: identity.tenantId });
  const core: KernelCore = { db, config, env, identity, device, firm, signer, keysDir };
  bootPhase("identity_device");
  // 第 75 批（V49）：使用统计（4 种事件，services/activity-outbox.ts）。每个账号档案一把本机随机钥（keys/activity-key.json，封装、不进备份）；
  // 所内节点（证书角色 node：代跑的任务由发起成员的电脑记）与待激活形态不记。本批缺省开启（待拍板是否给律所管理员关闭开关）
  let activity: ActivityContext | null = null;
  if (device.cert.role !== "node" && !config.onboarding) {
    try {
      activity = { key: loadOrCreateActivityKey(keysDir), selfDeviceId: device.deviceId, off: () => governanceBody(db, identity.tenantId)?.usage_stats === "off" };
      pruneActivity(db);
    } catch (e) {
      slog.event("KERNEL_ACTIVITY_UNAVAILABLE", errFields(e));
    }
  }
  // V57 共性问题反馈：编号用的本机随机钥（keys/improve-key.json，封装、不进备份）。开没开都备好，用不用由两道授权决定
  let improveKey: Buffer | null = null;
  if (device.cert.role !== "node" && !config.onboarding) {
    try {
      improveKey = loadOrCreateImproveKey(keysDir);
    } catch (e) {
      slog.event("KERNEL_IMPROVE_UNAVAILABLE", errFields(e));
    }
  }
  // 从备份恢复后的第一次正常启动（复核 R2A-14）：在恢复出的账本里记一条审计（本设备何时从备份恢复），界面据此提醒“原电脑丢失请联系管理员”
  {
    const marker = join(config.workspaceDir, RESTORED_MARKER);
    if (existsSync(marker)) {
      appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action: "device.restored_from_backup", kind: "device", objectId: device.deviceId, matterId: null });
      // 第 75 批（V49）：恢复出的账本里的使用统计发件箱是原电脑记的（原电脑的随机钥），不由这台电脑代发，清空
      db.run(`DELETE FROM activity_outbox`);
      // 没发的共性问题也一样；换了随机钥，编号对不上，再收集会把发过的再发一遍，所以本人要重新开一次
      db.run(`DELETE FROM improve_outbox WHERE sent_at IS NULL`);
      db.run(`UPDATE improve_consent SET on_at = NULL`);
      rmSync(marker, { force: true });
    }
  }
  if (recovery.applied || recovery.rejected) {
    // 恢复生效或被拒：记审计（只记结果与计数）
    const action = recovery.applied ? "recovery.applied" : "recovery.rejected";
    const detail = createHash("sha256").update(JSON.stringify({ rewrapped: recovery.rewrapped, unreadable: recovery.unreadable, rejected: recovery.rejected ?? null })).digest("hex");
    db.tx(() => {
      const r = db.run(`INSERT INTO audit_events (tenant_id, actor_id, action, object_kind, object_id, detail_hash) VALUES (?,?,?,?,?,?)`, [identity.tenantId, identity.userId, action, "device", device.deviceId, detail]);
      const row = db.get<Record<string, unknown>>(`SELECT * FROM audit_events WHERE audit_event_id = ?`, [Number(r.lastInsertRowid)]);
      signer.append({ kind: "audit_event", refId: String(r.lastInsertRowid), matterId: null, type: action, payloadHash: rowPayloadHash(row ?? {}) });
    });
  }

  return { core, copyMissing, contentKeys, distChannel, lawdbChoice, lawdbHolder, skillsChoice, skillsBundle, handoff, escrowStrict, activity, improveKey };
}
