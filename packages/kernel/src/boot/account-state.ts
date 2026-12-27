/**
 * 这台电脑上的账号状态：登录会话、“要重新登录”的原因、换账号档案、成员离开团队后的锁定。
 * V56 从内核组装里搬出，行为不变。状态只在这里改；外面经只读属性取，经方法触发。
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DomainError } from "@zr-legal/domain";
import type { DeviceCertificate } from "@zr-legal/keys";
import type { DepartedReason } from "@zr-legal/firm-trust";
import { errFields, slog } from "@zr-legal/safe-log";
import { accountErrorText, CREDENTIAL_ROTATED_RE, dropAccountSession, dropLoginRequired, maskedPhoneOrNull, modelRejectionProblem, onboardingStateText, readAccountSession, readLoginRequired, writeAccountSession, writeLoginRequired, type AccountSessionFile } from "../account-session.ts";
import { activationFilePath } from "../config.ts";
import type { ControlPlaneClient } from "../control-plane/client.ts";
import type { FirmGovernance } from "../control-plane/governance.ts";
import { readSecretFile, writeStagedSecret } from "../devices.ts";
import { findProfile, listProfiles, profileScopeId, writeProfile, type ProfileHandoff } from "../profiles.ts";
import { signedDepartedOf } from "../services/departed.ts";
import { dropLock, governedKindOf, noteLock, noteSealedKind, PURGE_AFTER_MS, PURGE_REASONS, purgeAfterOf, readEffectiveLock, readLock, sealedKindOf, type DepartedLock, type LockSource } from "../services/departed-lock.ts";
import { isModelRejection } from "../services/model-catalog.ts";
import { writeActivationFile } from "../services/onboarding.ts";
import { accountMetaOf, readAccountMeta, writeAccountMeta, type AccountMeta } from "../services/workspaces.ts";
import type { KernelCore } from "./core.ts";

export interface AccountStateDeps {
  governance: FirmGovernance;
  /** 控制面客户端：在账号状态之后才建好，用时再取；没接控制面为 null。 */
  cloud: () => ControlPlaneClient | null;
  broadcast: (msg: Record<string, unknown>) => void;
  refreshCatalog: (reason: string, opts?: { minIntervalMs?: number }) => Promise<unknown> | undefined;
}

export type AccountState = ReturnType<typeof createAccountState>;

export function createAccountState(core: KernelCore, deps: AccountStateDeps) {
  const { db, config, identity, device, keysDir } = core;
  const { governance, cloud, broadcast, refreshCatalog } = deps;
  // 第 44 批：账号会话（令牌在 keys/account-session.json，封装；只在内核与闸门之间流转）与“要重新登录”的原因
  let accountSession: AccountSessionFile | null = config.onboarding ? null : readAccountSession(keysDir);
  // 第 64 批：“要重新登录”落在本机（keys/account-login-required.json，封装、不含令牌）——重启应用、内核自动恢复、断网时都停在登录页，
  // 不再要等下一次同步撞上 session_required 才补上（此前这段时间里界面会把工作区露出来）
  // 会话文件比记录新（例如旧版本登录过、没删记录）：以会话为准，记录作废
  const persistedProblem = (() => {
    const p = config.onboarding ? null : readLoginRequired(keysDir);
    if (p && accountSession && Date.parse(accountSession.saved_at) > Date.parse(p.at)) {
      try {
        dropLoginRequired(keysDir);
      } catch {
        // 删不掉也不采用
      }
      return null;
    }
    return p;
  })();
  let accountProblem: string | null = persistedProblem?.reason ?? null;
  let profileSwitching = false;
  let workspaceAccessEpoch = 0;
  /**
   * 第 74 批（D-325）：这个团队空间是否已锁定（成员离开团队后）。锁定期间内核只回登录、状态与诊断类方法（invoke 门禁），
   * 不再备份、不再与同事之间同步；重新登录成功（团队重新启用了他）即解锁。到期清除由主进程拉起的核对进程做（services/departed-check.ts）。
   */
  // 个人工作室从不锁定（锁定记录被放进个人工作室也不认）。
  // 第 74 批 FX3（SR2-P2-4）：“是个人工作室”只认 keys/ 下的封装副本（取自云端应答，只往“团队”走）；明文 account-meta.json 只能把旧档案补记为团队——
  // 改明文的 workspace_kind（或再删掉封装副本）不再能让团队空间不锁
  const acct = config.activation && !config.onboarding ? { tid: config.activation.tid, member_slug: config.activation.member_slug } : null;
  if (acct && readAccountMeta(config.workspaceDir)?.workspace_kind === "team") noteSealedKind(keysDir, acct, "team");
  const lockOwner = acct && sealedKindOf(keysDir, acct) !== "personal" ? acct : null;
  // 锁定以封装副本为准（FX3）：明文被删、被改都照旧锁定；明文不在时按封装副本补回（主进程据明文安排核对）
  let departedLock: DepartedLock | null = lockOwner ? readEffectiveLock(config.workspaceDir, keysDir, lockOwner) : null;
  if (lockOwner && departedLock && !readLock(config.workspaceDir, lockOwner)) {
    try {
      departedLock = noteLock(config.workspaceDir, lockOwner, { source: departedLock.source }, keysDir);
    } catch {
      // 写不进去：这次运行期间仍在内存里锁定
    }
  }
  let departedDueSent = 0;
  const noteDeparted = (o: { source: LockSource; reason?: DepartedReason | null; signed?: { at: string; reason: DepartedReason } }): void => {
    if (!lockOwner) return;
    const was = departedLock;
    try {
      departedLock = noteLock(config.workspaceDir, lockOwner, o, keysDir);
    } catch {
      // 写不进去：这次运行期间仍在内存里锁定
      departedLock = { v: 1, tid: lockOwner.tid, member_slug: lockOwner.member_slug, reason: o.signed?.reason ?? o.reason ?? null, locked_at: was?.locked_at ?? new Date().toISOString(), signed_at: o.signed?.at ?? was?.signed_at ?? null, checked_at: was?.checked_at ?? null, source: o.source };
    }
    if (!was) {
      workspaceAccessEpoch++;
      slog.event("KERNEL_DEPARTED_LOCK", { action: "locked", source: o.source });
    }
  };
  // 升级前就已被移出（本机只记着“要重新登录：已被移出团队”）：启动即补上锁定
  if (!departedLock && (accountProblem === "session_team_removed" || accountProblem === "session_team_left")) noteDeparted({ source: "session", reason: accountProblem === "session_team_left" ? "left" : "removed" });
  /** 上次重新登录成功（清掉 accountProblem）的时刻：刚登录后网关可能还按旧的暂停名单拒绝（见 SESSION_REJECTION_GRACE_MS）。 */
  let accountClearedAt = Number.NEGATIVE_INFINITY;
  /** 退出登录后仍记住上次的邮箱与姓名（不含令牌）：重新登录页预填与称呼；第 64 批起重启后也记得（读本机记录）。 */
  // 第 71 批：另记打码手机号（重新登录页称呼本人、只填验证码的那一行显示用）
  let lastAccount: { email: string; name: string; role: string; phone?: string } | null = accountSession
    ? { email: accountSession.email, name: accountSession.name, role: accountSession.role, ...(maskedPhoneOrNull(accountSession.phone) ? { phone: accountSession.phone! } : {}) }
    : persistedProblem && persistedProblem.email
      ? { email: persistedProblem.email, name: persistedProblem.name, role: persistedProblem.role, ...(maskedPhoneOrNull(persistedProblem.phone) ? { phone: persistedProblem.phone! } : {}) }
      : null;
  /** 记下“要重新登录”（内存 + 本机记录）；写不进去只影响重启后的表现，不影响这次。 */
  const persistProblem = (code: string): void => {
    try {
      writeLoginRequired(keysDir, { reason: code, email: lastAccount?.email ?? accountSession?.email ?? null, name: lastAccount?.name ?? accountSession?.name ?? null, role: lastAccount?.role ?? accountSession?.role ?? null, phone: lastAccount?.phone ?? accountSession?.phone ?? null });
    } catch (e) {
      slog.event("KERNEL_ACCOUNT_MARK_FAILED", errFields(e));
    }
  };
  /** 第 72 批（复测 N8）：应答里当前工作空间（同一租户）的名称与本机激活记录不同 → 改写 activation.json 与本档案的 profile.json，内存里随即生效。 */
  const noteFirmName = (j: unknown): void => {
    const ws = (j as { workspace?: { tid?: unknown; name?: unknown } } | null)?.workspace;
    const act = config.activation;
    if (!act || !ws || ws.tid !== act.tid || typeof ws.name !== "string") return;
    const name = ws.name.replace(/\s+/g, " ").trim();
    // 云端没记名称时回的是租户编号的后半：不拿它覆盖本机记的名称
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name) || name === act.firm_name || name === act.tid.slice(4)) return;
    try {
      (act as { firm_name: string }).firm_name = name;
      writeActivationFile(config.dataRoot, act);
      writeProfile(config.dataRoot, act);
      slog.event("KERNEL_FIRM_NAME_SYNCED", {});
    } catch {
      slog.event("KERNEL_FIRM_NAME_SYNC_FAILED", {});
    }
  };
  /**
   * 第 74 批（D-325）：登录 / me / 工作空间列表的应答里，这台电脑上另有档案的团队工作空间已停用（被移出、退出、停用）——
   * 告诉主进程为那个档案安排一次签名核对（departed-purge.cjs 记下提示）。提示不是签名信号：只用来安排核对，不作锁定以外、更不作删除的依据。
   */
  const hinted = new Set<string>();
  const noteDepartedHints = (j: unknown): void => {
    const list = (j as { workspaces?: unknown } | null)?.workspaces;
    if (!Array.isArray(list)) return;
    for (const w of list.slice(0, 50) as Record<string, unknown>[]) {
      if (!w || w.status !== "disabled" || w.kind !== "team" || typeof w.tid !== "string" || typeof w.member_slug !== "string") continue;
      if (!/^ten_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(w.tid) || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(w.member_slug)) continue;
      const k = `${w.tid}\n${w.member_slug}`;
      if (hinted.has(k)) continue;
      try {
        if (!findProfile(config.dataRoot, w.tid, w.member_slug)) continue;
      } catch {
        continue;
      }
      hinted.add(k);
      broadcast({ type: "kernel.departed_hint", tid: w.tid, member_slug: w.member_slug });
    }
  };
  const recoveryCertPath = join(keysDir, "device-cloud-certificate.json");
  let recoveryCert: DeviceCertificate | null = null;
  try {
    if (existsSync(recoveryCertPath)) {
      const cert = readSecretFile<DeviceCertificate>(recoveryCertPath);
      if (cert.issuer === "account_ca" && cert.deviceId === device.deviceId && cert.memberId === device.memberId
        && cert.signPublicKeyPem === device.keys.signPublicKeyPem && cert.encPublicKeyPem === device.keys.encPublicKeyPem) recoveryCert = cert;
    }
  } catch {
    slog.event("KERNEL_DEVICE_REVERIFY", { action: "failed", reason: "credential_unreadable" });
  }
  const accountDeps = {
    session: () => accountSession,
    last: () => lastAccount,
    save: (x: Omit<AccountSessionFile, "v" | "saved_at">) => {
      writeAccountSession(keysDir, x);
      accountSession = readAccountSession(keysDir);
      lastAccount = { email: x.email, name: x.name, role: x.role, ...(maskedPhoneOrNull(x.phone) ? { phone: x.phone! } : {}) };
      // 第 66 批：登录成功后取一次模型目录（会话换了，套餐可能也不同）；不阻塞登录
      if (!x.device_pending) setTimeout(() => void refreshCatalog("login"), 0).unref?.();
    },
    drop: () => {
      dropAccountSession(keysDir);
      accountSession = null;
    },
    problem: () => accountProblem,
    clearProblem: (unlock = true) => {
      accountProblem = null;
      accountClearedAt = Date.now();
      // 删不掉（Windows 上文件被占用）不让登录报失败：下次启动时会话比记录新，记录作废
      try {
        dropLoginRequired(keysDir);
      } catch (e) {
        slog.event("KERNEL_ACCOUNT_MARK_FAILED", errFields(e));
      }
      // 第 74 批（D-325）：这个账号重新登录成功 = 团队重新启用了他：解锁、不删（FX3：连同封装副本）
      if (unlock && departedLock) {
        try {
          dropLock(config.workspaceDir, keysDir);
        } catch {
          // 删不掉：下次启动按会话再判断
        }
        departedLock = null;
        slog.event("KERNEL_DEPARTED_LOCK", { action: "unlocked", source: "login" });
      }
    },
    setProblem: (code: string) => {
      workspaceAccessEpoch++;
      accountProblem = code;
      persistProblem(code);
      // 退出登录也通知界面（此前只有同步与模型调用发现问题时才广播，界面要等 30 秒轮询）
      broadcast({ type: "account.login_required", reason: code, source: "logout", message: accountErrorText(code) });
    },
    // ─── 第 68 批（D-294）：同一台电脑上换账号 ───
    current: () => ({ tid: config.activation?.tid ?? identity.tenantId, member_slug: config.activation?.member_slug ?? config.userSlug }),
    signedLogin: async () => {
      const now = Date.now();
      if (cloudSwitch && now - cloudSwitch.at < 60_000) return cloudSwitch.ok;
      let m: Awaited<ReturnType<ControlPlaneClient["meta"]>> | null = null;
      try {
        m = (await cloud()?.meta()) ?? null;
      } catch {
        m = null;
      }
      // 安全复核 U-2：取不到 /v1/meta（网络抖动、云端 5xx）不当作旧云端——照常带签名登录、不记缓存；只有云端答了而没有 account_switch 才是旧云端
      if (!m || !m.ok) return true;
      const features = Array.isArray((m.json as { features?: unknown }).features) ? ((m.json as { features: unknown[] }).features.filter((x) => typeof x === "string") as string[]) : [];
      cloudSwitch = { at: now, ok: (m.json as { account_switch?: unknown }).account_switch === true, unbind: features.includes("device_limit_unbind"), signout: features.includes("device_signout"), features };
      return cloudSwitch.ok;
    },
    // ─── 第 72 批（契约 02 §7）：工作空间与团队 ───
    // 云端能力（/v1/meta.features，与 signedLogin 同一份 60 秒缓存）；取不到 = null（按旧云端降级，不抛错）
    features: async (): Promise<string[] | null> => {
      await accountDeps.signedLogin();
      return cloudSwitch && Date.now() - cloudSwitch.at < 120_000 ? cloudSwitch.features : null;
    },
    // 这台电脑上已有的账号档案（只给编号，界面据此标“切过去不用再登记这台电脑”）
    localProfiles: (): { tid: string; member_slug: string }[] => {
      try {
        return listProfiles(config.dataRoot).map((x) => ({ tid: x.tid, member_slug: x.member_slug }));
      } catch {
        return [];
      }
    },
    meta: () => accountMeta,
    departedLock: () => (departedLock ? { reason: departedLock.reason, purge_after: purgeAfterOf(departedLock) } : null),
    noteMeta: (j: unknown): void => {
      noteDepartedHints(j);
      const m = accountMetaOf(j);
      if (m) accountMeta = writeAccountMeta(config.workspaceDir, accountMeta, m);
      // 第 74 批 FX3（SR2-P2-4）：类型另记封装副本（只往“团队”走），锁定与清除以它为准
      if (m?.workspace_kind && acct) noteSealedKind(keysDir, acct, m.workspace_kind);
      // 第 72 批（复测 N8）：本机记的律所 / 工作室名称跟着云端当前工作空间走（升级为团队并改名、团队改名后）——
      // 对外文书的署名与页眉（doc_style）、修订作者、恢复包名称、成员入组核对都读它；只认同一租户的应答
      noteFirmName(j);
    },
    switchTo: (j: Record<string, unknown>): Record<string, unknown> => {
      const acc = (j.account ?? {}) as Record<string, any>;
      const onb = (j.onboarding ?? {}) as Record<string, any>;
      const tid = String(acc.tid ?? "");
      const memberSlug = String(acc.member_slug ?? "");
      if (!/^ten_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(tid) || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(memberSlug) || typeof j.session_token !== "string") throw new DomainError("provider_unavailable", "中软服务的答复格式不对，请稍后重试", 502);
      const view = { email: String(acc.email ?? ""), name: String(acc.name ?? ""), role: String(acc.role ?? "") };
      const targetProfile = profileScopeId({ tid, member_slug: memberSlug });
      const here = config.activation;
      const keepHere = () => {
        // 当前档案留一份记录（升级前的工作区可能还没有），切回来时据此找到它
        if (here) writeProfile(config.dataRoot, here);
        // 安全复核 P-2：切走前把本档案的会话删掉、记“要重新登录”——切回本档案必须再登录这个账号（只改 activation.json 指针打不开已登录的工作区）
        if (accountSession) {
          try {
            dropAccountSession(keysDir);
          } catch {
            // 删不掉：会话仍按云端有效期失效
          }
          accountSession = null;
        }
        workspaceAccessEpoch++;
        accountProblem = "session_required";
        persistProblem(accountProblem);
      };
      const prof = findProfile(config.dataRoot, tid, memberSlug);
      if (prof) {
        keepHere();
        writeActivationFile(config.dataRoot, prof);
        profileSwitching = true;
        slog.event("KERNEL_PROFILE_SWITCH", { to: "existing" });
        const h: ProfileHandoff = { v: 1, kind: "session", tid, member_slug: memberSlug, session: { token: j.session_token, aid: String(acc.aid ?? ""), email: view.email, name: view.name || (prof.member_name ?? ""), tid, role: view.role || prof.role } };
        setTimeout(() => broadcast({ type: "kernel.switch_profile", handoff: h }), 300).unref?.();
        return { ok: true, switched: true, profile_id: targetProfile, account: view, firm: { name: prof.firm_name } };
      }
      const state = String(onb.state ?? "");
      if (state === "needs_device_auto" || state === "needs_device_join" || state === "needs_founder_setup") {
        keepHere();
        // 当前档案原样留在它的工作区里（含退出登录的状态）；这台电脑换到待激活，按这次登录的答复为新账号登记
        rmSync(activationFilePath(config.dataRoot), { force: true });
        profileSwitching = true;
        slog.event("KERNEL_PROFILE_SWITCH", { to: "enroll" });
        const h: ProfileHandoff = { v: 1, kind: "auth", tid, member_slug: memberSlug, auth: j };
        setTimeout(() => broadcast({ type: "kernel.switch_profile", handoff: h }), 300).unref?.();
        return { ok: true, switched: true, enrolling: true, profile_id: targetProfile, account: view, firm: { name: String(onb.firm?.name ?? acc.org?.name ?? "") } };
      }
      // 不能在这台电脑上继续（设备数已满、律所未开通等）：不切换，就地说明原因（设备数已满时带上已登记的电脑，可就地移除一台再继续）
      const reason = /^[a-z_]{1,40}$/.test(state) ? state : "unknown";
      const devices = Array.isArray(onb.devices) ? onb.devices.slice(0, 20) : [];
      if (state === "device_limit" && devices.length > 0) limitSession = { token: j.session_token, at: Date.now() };
      const limitN = Number.isSafeInteger(onb.device_limit) && (onb.device_limit as number) > 0 && (onb.device_limit as number) <= 99 ? (onb.device_limit as number) : null;
      throw new DomainError("conflict", onboardingStateText(state, { admin: acc.role === "admin" }), 409, { reason, devices, ...(limitN ? { device_limit: limitN } : {}), ...(state === "device_limit" && devices.length > 0 && cloudSwitch?.unbind ? { can_unbind: true } : {}), ...(state === "device_limit" && devices.length > 0 && cloudSwitch?.signout ? { can_signout: true } : {}), ...(onb.limit_kind === "registered" || onb.limit_kind === "signed_in" ? { limit_kind: onb.limit_kind } : {}), account: { name: typeof acc.name === "string" ? acc.name.slice(0, 80) : null, phone: typeof acc.phone === "string" && /^[0-9*+ ]{7,20}$/.test(acc.phone) ? acc.phone : null } });
    },
    // ─── 第 71 批（V45，D-298）：同时登录已满时就地让一台退出登录（或移除）再继续 ───
    holdLimitSession: (token: string, same: boolean) => {
      limitSession = { token, at: Date.now(), same };
    },
    limitSessionPeek: () => (limitSession && Date.now() - limitSession.at <= 9 * 60_000 ? { token: limitSession.token, at: limitSession.at, same: limitSession.same === true } : null),
    clearLimitSession: () => {
      limitSession = null;
    },
    cloudDeviceFeatures: () => ({ unbind: cloudSwitch?.unbind === true, signout: cloudSwitch?.signout === true }),
    // 第 71 批：这台电脑上别的账号的工作空间个数（不列姓名；共用电脑的人看不到彼此是谁）
    otherProfiles: () => {
      try {
        const here = config.activation;
        return listProfiles(config.dataRoot).filter((x) => !(here && x.tid === here.tid && x.member_slug === here.member_slug)).length;
      } catch {
        return 0;
      }
    },
    unbindForLogin: async (deviceId: string): Promise<Record<string, unknown>> => {
      const ls = limitSession;
      if (!ls || Date.now() - ls.at > 9 * 60_000) throw new DomainError("conflict", "这次登录已超过 10 分钟：请重新登录后再移除", 409);
      const controlPlane = cloud();
      if (!controlPlane) throw new DomainError("validation", "这台电脑没有连接中软账号服务", 400);
      await controlPlane.accountUnsigned("POST", `/v1/auth/devices/${deviceId}/unbind`, {}, ls.token);
      let o: Record<string, unknown>;
      try {
        o = await controlPlane.accountUnsigned("POST", "/v1/auth/onboarding", {}, ls.token);
      } catch (e) {
        // 安全复核 O-2：与待激活模式同口径——那台电脑已经移除了，不要让律师再移除一台
        const code = String((e as { code?: unknown })?.code ?? "error");
        throw new DomainError("provider_unavailable", `已移除那台电脑；${accountErrorText(code)}`, 502, { reason: code, removed: true });
      }
      limitSession = null;
      return accountDeps.switchTo({ ...o, session_token: ls.token });
    },
  };
  /** 第 68 批：云端是否支持带签名登录别的账号（/v1/meta 取一次记 60 秒）。 */
  let cloudSwitch: { at: number; ok: boolean; unbind: boolean; signout: boolean; features: string[] } | null = null;
  /** 第 72 批：当前工作空间的类型与账号级上手状态（工作区里 account-meta.json；取自登录 / me 应答）。 */
  let accountMeta: AccountMeta | null = config.onboarding ? null : readAccountMeta(config.workspaceDir);
  /** 第 68 批：换到的账号电脑数已满时那次登录的会话（只在内存、10 分钟内），就地移除一台后继续。第 71 批：same = 本档案账号重新登录满额 */
  let limitSession: { token: string; at: number; same?: boolean } | null = null;
  /**
   * 记下“要重新登录”（第 44 批同步口径；第 47 批起模型调用被网关确定地按身份拒绝时也走这里，不等下一次同步）：
   * 原因写进同一个 accountProblem（kernel.status 的 account.login_required / reason、发起前检查的拦截都读它）；
   * 第一次出问题时清掉本机席位令牌（AI 停用）；原因第一次出现或变了（如先“登录已失效”、同步后得知“账号已停用”）都广播
   * account.login_required，界面出登录框。重新登录成功由 account.login 清掉原因。
   */
  const markAccountProblem = (code: string, source: "sync" | "model"): void => {
    const prev = accountProblem;
    if (prev === code) return;
    // 第 74 批（D-317，U-5）：被移出 / 退出团队的成员身份，设备签名的请求（同步、席位、模型）回的是笼统的 account_disabled，
    // 会话请求（/v1/auth/me）回的是 session_team_removed / left——已知更具体的原因时不改回“账号已停用”（重新登录页据它写去处）；
    // 先得到 account_disabled 时问一次会话，拿到具体原因
    if (code === "account_disabled" && (prev === "session_team_removed" || prev === "session_team_left")) return;
    if (code === "account_disabled") setTimeout(() => void checkSessionNow(), 0).unref?.();
    if (prev === null) workspaceAccessEpoch++;
    accountProblem = code;
    persistProblem(code);
    // 第 74 批（D-325）：被移出 / 退出团队 → 这个团队空间立即锁定（会话答复不是签名信号：只用来锁定，到期清除另凭签名目录）
    if (code === "session_team_removed" || code === "session_team_left") noteDeparted({ source: "session", reason: code === "session_team_left" ? "left" : "removed" });
    if (prev === null) governance.seatDroppedForSession("session");
    const reason = /^[a-z_]{1,40}$/.test(code) ? code : "other";
    slog.event("KERNEL_ACCOUNT_LOGIN_REQUIRED", { reason, source });
    broadcast({ type: "account.login_required", reason: code, source, message: accountErrorText(code) });
  };
  /**
   * 模型网关拒绝了内核发出的一次模型请求（问答、确定性工作流、独立复核：闸门 provider 的 onRejection；Agent 任务：执行器的失败回调）。
   * 只有账号停用、登录失效这类确定的身份拒绝才切到“要重新登录”；额度、限流、5xx、网络错误不动登录状态（identityRejectionOf）。
   * 只在接入控制面（有账号）时；本机开发形态没有账号。
   */
  /** 第 71 批（D-298）：问一次云端这台电脑的登录会话还在不在（要重新登录的原因由 ControlPlaneClient 的 onSessionProblem 记下并广播）；网络失败不动登录状态。 */
  let sessionChecking: Promise<unknown> | null = null;
  const checkSessionNow = (): Promise<unknown> => {
    const cp = cloud();
    if (!cp || !accountSession || accountSession.device_pending) return Promise.resolve();
    sessionChecking ??= cp
      .account("GET", "/v1/auth/me")
      // 第 72 批：顺带记下当前工作空间的类型与账号级上手状态
      .then((j) => accountDeps.noteMeta(j))
      .catch(() => undefined)
      .finally(() => {
        sessionChecking = null;
      });
    return sessionChecking;
  };
  let credentialRefetchAt = 0;
  const onModelRejection = (codeOrMessage: string | null | undefined): void => {
    const controlPlane = cloud();
    if (!controlPlane) return;
    // 第 76 批（独立复核 P2-4）：网关说这台电脑的设备凭据已在云端更新（恢复、换钥后旧席位令牌）——丢掉席位令牌、马上同步重取（至多 30 秒一次）；不是登录问题
    if (CREDENTIAL_ROTATED_RE.test(String(codeOrMessage ?? "")) && Date.now() - credentialRefetchAt >= 30_000) {
      credentialRefetchAt = Date.now();
      if (governance.seatDroppedForCredential()) slog.event("KERNEL_DEVICE_CERT", { action: "seat_refetch" });
      void controlPlane.sync().catch(() => undefined);
    }
    // 第 66 批：所选模型被网关按模型拒绝（套餐不含、停用、未登记、未定价、无可用上游）→ 刷新一次模型目录（至多 30 秒一次），界面随之置灰并说明
    if (isModelRejection(codeOrMessage)) void refreshCatalog("model_rejection", { minIntervalMs: 30_000 });
    const code = modelRejectionProblem(codeOrMessage, Date.now() - accountClearedAt);
    if (code) {
      markAccountProblem(code, "model");
      // 第 71 批（V45，D-298）：网关只说“这台电脑被暂停”（会话失效），说不出是不是本人在别的电脑上让它退出了——问一次云端，取准确原因（session_signed_out 等）
      if (code === "session_invalid") void checkSessionNow();
    }
  };
  /**
   * 第 74 批（D-325）：每次同步后看签名设备目录（D-313）是否列出本人——列出即锁定并记下目录所记的离开时刻；
   * 已锁定、满 30 天时请主进程重启（重启前主进程为这个档案拉起签名核对，确认后清除）。至多每 6 小时请一次。
   */
  const noteSignedDeparture = (): void => {
    if (!lockOwner) return;
    const sig = signedDepartedOf(db, identity.tenantId);
    const me = sig.list.get(identity.userId);
    if (!me || !sig.fresh) return;
    // FX3（SR2-P2-4）：类型以封装副本为准；签名目录列出本人“被移出 / 本人退出”本身就证明这是团队空间（不看明文 account-meta）
    if (governedKindOf(keysDir, lockOwner, accountMeta?.workspace_kind ?? null) !== "team" && !PURGE_REASONS.includes(me.reason)) return;
    noteDeparted({ source: "directory", signed: { at: me.at, reason: me.reason } });
    const t = Date.parse(me.at);
    if (PURGE_REASONS.includes(me.reason) && Number.isFinite(t) && Date.now() - t >= PURGE_AFTER_MS && Date.now() - departedDueSent >= 6 * 3600_000) {
      departedDueSent = Date.now();
      slog.event("KERNEL_DEPARTED_LOCK", { action: "due", source: "directory" });
      broadcast({ type: "kernel.departed_due" });
    }
  };

  return {
    /** 交给账号、工作空间、团队接口用的操作（api/handlers/account.ts 等）。 */
    ops: accountDeps,
    get session() {
      return accountSession;
    },
    /** 要重新登录的原因；没有为 null。 */
    get problem() {
      return accountProblem;
    },
    /** 正在换到另一个账号档案，本内核即将被替换。 */
    get switching() {
      return profileSwitching;
    },
    /** 登录、退出、锁定都会加一：一次调用前后不一致，说明期间工作区已不属于原来的人。 */
    get epoch() {
      return workspaceAccessEpoch;
    },
    get lock() {
      return departedLock;
    },
    get meta() {
      return accountMeta;
    },
    /** 个人工作室（不需要第二人确认、不受团队名单约束）。 */
    get personal() {
      return !!acct && (!lockOwner || accountMeta?.workspace_kind === "personal");
    },
    markProblem: markAccountProblem,
    checkSession: checkSessionNow,
    onModelRejection,
    noteSignedDeparture,
    /** 账号签发钥签的设备证书（恢复、短信验证后由云端换发）；换回律所根证书后清掉。 */
    recoveryCert: {
      read: () => recoveryCert,
      save: (cert: DeviceCertificate) => {
        writeStagedSecret(recoveryCertPath, cert);
        recoveryCert = cert;
      },
      clear: () => {
        rmSync(recoveryCertPath, { force: true });
        recoveryCert = null;
      },
    },
  };
}
