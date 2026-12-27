/**
 * 开通与成员入组的内核接口（第 13 批；docs/design/开通与成员入组设计-v1.md）。V56 从内核组装里搬出，行为不变。
 */
import { readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DomainError } from "@zr-legal/domain";
import { verifyBytes, verifyDeviceCertificate } from "@zr-legal/keys";
import { slog } from "@zr-legal/safe-log";
import type { KernelGate } from "../egress/kernel-gate.ts";
import { appendAuditEvent } from "../ledger-signer.ts";
import { allocateWorkspace, type ProfileHandoff } from "../profiles.ts";
import { restoreFromBackup } from "../services/backup.ts";
import { activationInfo, clearJoinConfirm, OnboardingService, writePendingActivation } from "../services/onboarding.ts";
import { openRecoveryPackage } from "../services/recovery-package.ts";
import type { ApiTable, KernelCore } from "./core.ts";

export interface OnboardingDeps {
  relay: KernelGate["cp"];
  broadcast: (msg: Record<string, unknown>) => void;
  /** 从别的账号档案切换过来时带来的登录答复。 */
  handoff: ProfileHandoff | null;
}

/** 待激活时装 onboarding.* 与 account.*（注册、登录）并返回服务；已激活时只装核对用的几个，返回 null。 */
export function installOnboarding(core: KernelCore, api: ApiTable, deps: OnboardingDeps): OnboardingService | null {
  const { db, config, env, identity, device, firm, signer } = core;
  const { relay, broadcast, handoff } = deps;
  // 待激活模式：只开放 onboarding.*（见 invoke 的门禁）；激活完成后请主进程按 activation.json 重启内核
  const onboarding = config.onboarding
    ? new OnboardingService({ config, relay, requestRestart: () => broadcast({ type: "kernel.restart_for_identity" }), requestSwitch: (h) => broadcast({ type: "kernel.switch_profile", handoff: h }) })
    : null;
  // 第 76 批第三轮评分 9-4：开机时的陈旧检查先于交接（只看开机那一刻数据根下已有的申请；交接里取回的本人申请不受它影响）
  onboarding?.checkStaleAtBoot();
  // 第 68 批：上一个档案里登录了一个这台电脑上还没有档案的账号——按那次登录的答复继续登记（结果经 onboarding.status 给激活页）
  if (onboarding && handoff?.kind === "auth") void onboarding.resumeHandoff(handoff);
  // 第 64 批：开通页首屏要用注册 / 登录策略——内核一启动就预取（顺带拉起出站闸门），界面第一次调用接上这个请求
  if (onboarding && env.ZR_PREFETCH_META !== "0") onboarding.prefetchRegistrationMeta();
  if (onboarding) {
    onboarding.start();
    api["onboarding.status"] = () => onboarding.status();
    api["onboarding.redeem"] = (p) => onboarding.redeem((p ?? {}) as { code?: unknown });
    api["onboarding.check"] = () => onboarding.check();
    api["onboarding.reset"] = () => onboarding.reset();
    // 第 66 批（V40，D-292）：个人账号新电脑自动登记被风控暂停后，用短信验证码确认再登记
    api["onboarding.device_confirm"] = (p) => onboarding.deviceConfirm((p ?? {}) as { phone?: unknown; sms_code?: unknown; on_device?: unknown });
    // 第 68 批（V42，D-295）：电脑数已满时就地移除一台再继续
    api["onboarding.unbind_device"] = (p) => onboarding.unbindForLogin((p ?? {}) as { device_id?: unknown });
    // 第 71 批（V45，D-298）：同时登录已满时就地让一台退出登录（可逆）再继续；等批准期间改用另一个账号（放弃那个申请）
    api["onboarding.signout_device"] = (p) => onboarding.signoutForLogin((p ?? {}) as { device_id?: unknown });
    api["onboarding.abandon_pending"] = () => onboarding.abandonPendingAndContinue();
    // 第 44 批：账号注册与登录（这台电脑还没有身份）；找回密码两种模式都可用
    api["account.register"] = (p) => onboarding.accountRegister((p ?? {}) as Record<string, unknown>);
    api["account.login"] = (p) => onboarding.accountLogin((p ?? {}) as Record<string, unknown>);
    api["account.reset_request"] = (p) => onboarding.resetRequest((p ?? {}) as Record<string, unknown>);
    api["account.reset_confirm"] = (p) => onboarding.resetConfirm((p ?? {}) as Record<string, unknown>);
    // 第 62 批：注册策略（按云端能力字段决定注册页显示手机号与邀请码；旧云端回 legacy）与短信验证码
    api["account.registration_meta"] = () => onboarding.registrationMeta();
    api["account.sms_send"] = (p) => onboarding.smsSend((p ?? {}) as Record<string, unknown>);
    // 从备份恢复（第 14 批；设计 docs/design/恢复与备份设计-v1.md §3.4）：恢复包 + 恢复码 + 备份位置 → 与原机相同的身份与数据
    api["onboarding.restore"] = async (p) => {
      const done = onboarding.exclusive();
      try {
        const file = String(p?.file ?? "");
        const dir = String(p?.dir ?? "");
        if (!file || !dir) throw new DomainError("validation", "请选择恢复包文件和备份位置", 400);
        if (statSync(file).size > 1024 * 1024) throw new DomainError("validation", "选的不是恢复包（文件太大）", 400);
        const c = openRecoveryPackage(readFileSync(file), String(p?.code ?? ""));
        const cert = c.device.cert;
        // 证书按当前时刻核验（复核 R2A-17）：过期的证书恢复后也登记不上控制面
        const vr = verifyDeviceCertificate(cert, c.root_public_key_pem, new Date());
        if (!vr.ok || cert.signPublicKeyPem !== c.device.keys.signPublicKeyPem || cert.encPublicKeyPem !== c.device.keys.encPublicKeyPem) {
          throw new DomainError("validation", "恢复包里的设备身份核对不通过（证书可能已过期）：请联系律所管理员重新办理入组", 400);
        }
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(c.firm_slug) || c.firm_slug === "pending-activation") throw new DomainError("validation", "恢复包里的律所标识不合法", 400);
        if (!c.db_master_key) throw new DomainError("validation", "这份恢复包不含数据库主密钥（旧格式），不能用来从备份恢复：请在原电脑上重新生成恢复包", 400);
        // 本机已有以前留下的数据（复核 R2A-05）：恢复会换掉本机主密钥，那些数据此后在本应用里打不开——须律师确认
        // 第 68 批（D-294）：这台电脑上已有别的账号档案时，待激活用的是另起的一把密钥（keySlot = pending）——恢复只换这一把，别的数据不受影响
        const legacy = config.keySlot === "pending" ? [] : ((onboarding.status() as { legacy_workspaces?: string[] }).legacy_workspaces ?? []).filter((w) => w !== c.firm_slug);
        if (legacy.length > 0 && p?.legacy_ack !== true) {
          throw new DomainError("conflict", `这台电脑上还有以前留下的数据（${legacy.join("、")}）。从备份恢复后它们在本应用里将打不开（不会删除）。若确认，请勾选后再恢复；要保留它们，请先联系所内 IT`, 409, { code: "legacy_present", legacy_workspaces: legacy });
        }
        const roleOf: Record<string, "admin" | "partner" | "lawyer" | "assistant"> = { admin: "admin", partner: "partner", assistant: "assistant" };
        const role = roleOf[cert.role] ?? "lawyer";
        // 激活记录与恢复包、证书逐项一致（复核 R2A-17）；角色以证书为准
        if (c.activation && (c.activation.tid !== c.tid || c.activation.firm_slug !== c.firm_slug || c.activation.member_slug !== c.member_slug)) {
          throw new DomainError("validation", "恢复包里的激活记录与设备身份不一致", 400);
        }
        // 第 68 批：恢复到这个账号自己的工作区目录（同一律所已有别的成员档案时为 <律所>.<成员>），并记下密钥格
        const restoreWs = allocateWorkspace(config.dataRoot, c.tid, c.firm_slug, c.member_slug);
        const act = {
          v: 1 as const,
          ...(restoreWs !== c.firm_slug ? { workspace: restoreWs } : {}),
          ...(config.keySlot === "pending" ? { key_slot: restoreWs } : {}),
          tid: c.tid,
          firm_slug: c.firm_slug,
          firm_name: c.activation?.firm_name ?? c.firm_slug,
          member_slug: c.member_slug,
          member_name: c.activation?.member_name ?? null,
          role,
          kind: c.firm_root ? ("founder" as const) : ("member" as const),
          activated_at: new Date().toISOString(),
          // 第 44 批：同一账号的第 2～9 台按证书上的编号恢复
          ...(cert.deviceId !== `dev_${c.firm_slug}_${c.member_slug}` ? { device_id: cert.deviceId } : {}),
        };
        rmSync(join(config.dataRoot, "onboarding-failed.json"), { force: true }); // 复核 R2B-08：残留的失败记录不让这次恢复误报
        const r = await restoreFromBackup({
          backupDir: dir,
          dbKey: c.db_master_key,
          tenantId: c.tid,
          deviceId: c.device.device_id,
          dataRoot: config.dataRoot,
          firmSlug: restoreWs,
          verifySig: (bytes, sig) => verifyBytes(cert.signPublicKeyPem, bytes, sig),
          minSeq: c.backup?.seq ?? null,
          olderAck: p?.older_ack === true,
          // 激活记录先写成“待生效”：主进程采用主密钥、内核重启后试开账本成功才生效（复核 R2A-15）
          beforeCommit: () => writePendingActivation(config.dataRoot, act),
        });
        slog.event("KERNEL_RESTORED_FROM_BACKUP", { files: r.files });
        onboarding.markRestarting();
        // 恢复的账本与密钥文件都由旧电脑的数据库主密钥保护：请主进程用本机 DPAPI 重新包裹它（只在待激活模式下接受），再按新身份重启
        const key = c.db_master_key;
        setTimeout(() => broadcast({ type: "kernel.adopt_master_key", key }), 300).unref();
        return { ok: true, firm: { name: act.firm_name }, member: { name: act.member_name, role: act.role }, backup_at: r.manifest.at, files: r.files, skipped_newer: r.skipped_newer, next: "restart" };
      } finally {
        done();
      }
    };
  } else {
    api["onboarding.status"] = () => ({ mode: "activated", activation: activationInfo(config, firm, identity) });
    // 第 76 批第四轮评分 9-10：账号新电脑入组后，律师在核对页比对团队识别码一致、点“一致，打开”
    api["onboarding.confirm_join"] = () => {
      const cleared = clearJoinConfirm(config);
      if (cleared) appendAuditEvent(db, signer, { tenantId: identity.tenantId, actorId: identity.userId, action: "device.join_firm_code_confirmed", kind: "device", objectId: device.deviceId, matterId: null });
      return { ok: true, cleared };
    };
    // 待批准页的轮询与内核自动取回会赛跑：自动取回先拿到批准、内核已按新身份重启时，界面的这次查询照样得到“已批准”并刷新
    api["onboarding.check"] = () => ({ mode: "activated", last_check: "approved" });
  }
  return onboarding;
}
