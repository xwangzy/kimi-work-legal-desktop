/**
 * kernel.status 里由组装层补的部分：开通与激活、账号档案、锁定、设备证书的来源、何时从备份恢复。V56 从内核组装里搬出，行为不变。
 */
import { profileScopeId } from "../profiles.ts";
import { purgeAfterOf } from "../services/departed-lock.ts";
import { DeviceShareConfirm } from "../services/device-share.ts";
import { activationInfo, joinConfirmInfo, OnboardingService } from "../services/onboarding.ts";
import type { AccountState } from "./account-state.ts";
import type { ApiTable, KernelCore } from "./core.ts";

export interface StatusDeps {
  onboarding: OnboardingService | null;
  account: AccountState;
  deviceShare: DeviceShareConfirm | null;
}

export function extendStatus(core: KernelCore, api: ApiTable, deps: StatusDeps): void {
  const { db, config, identity, device, firm } = core;
  const { onboarding, account, deviceShare } = deps;
  const baseStatus = api["kernel.status"]!;
  api["kernel.status"] = async (p, id) => ({
    ...((await baseStatus(p, id)) as Record<string, unknown>),
    onboarding: onboarding ? onboarding.status() : null,
    // 内容签名公钥来源（第 13 批，评审 Z4 P0-3）：dev = 开发公钥（测试构建），release = 正式公钥
    content_key: config.contentKeyDev ? "dev" : "release",
    // 正式安装包从 content_keys 剔除的开发公钥把数（复核 A-14 余项）
    ...(config.contentKeysRefused > 0 ? { content_keys_refused: config.contentKeysRefused } : {}),
    activation: config.onboarding ? null : activationInfo(config, firm, identity),
    // 第 76 批第四轮评分 9-10：账号新电脑入组后还没比对团队识别码（界面先显示核对页）
    join_confirm: joinConfirmInfo(config, firm, identity),
    // 第 68 批：当前账号档案的标识（摘要，不含身份）：界面按它分开本机偏好、切换账号后据此确认已换到新档案
    profile: config.onboarding || !config.activation ? null : { id: profileScopeId(config.activation) },
    // 第 72 批（契约 §7）：当前工作空间是个人还是团队（取自登录 / me 应答；还没取到为 null，界面按旧推断）；
    // 这台电脑的证书是谁签的：firm_root = 律所根（能接收团队共享事项），account_ca = 云端账号签发钥（D-304：能登录、用 AI、处理自己的事项，
    // 还不能接收团队共享事项——团队共享处提示“请管理员确认这台电脑”）
    workspace_kind: config.onboarding ? null : (account.meta?.workspace_kind ?? null),
    // 第 74 批（D-325）：这个团队空间已锁定（成员离开团队后）；purge_after = 按签名目录所记离开时刻算出的最早清除时刻（没有签名确认为 null）
    departed_lock: account.lock ? { reason: account.lock.reason, purge_after: purgeAfterOf(account.lock) } : null,
    // 第 72 批（U-2）：事后确认取回律所根证书之后、重启之前即报 firm_root
    device_issuer: config.onboarding ? null : (deviceShare?.issuer() ?? ((device.cert as { issuer?: unknown }).issuer === "account_ca" ? "account_ca" : "firm_root")),
    // 这台电脑何时从备份恢复（复核 R2A-14 / R2B-22：界面据此提醒“原电脑丢了请找管理员”）
    restored_from_backup_at: config.onboarding ? null : (db.get<{ at: string }>(`SELECT created_at AS at FROM audit_events WHERE action = 'device.restored_from_backup' AND tenant_id = ? ORDER BY audit_event_id DESC LIMIT 1`, [identity.tenantId])?.at ?? null),
  });
}
