/** 账号登录之后：同一账号继续、电脑数已满、设备重新核对（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError, validation } from "@zr-legal/domain";
import { slog } from "@zr-legal/safe-log";
import { accountErrorText, accountFailure, controlPlaneErrorText, CP_RULE_REJECTIONS, isTransientCpCode, maskedPhoneOrNull, onboardingStateText } from "../../account-session.ts";
import type { Identity } from "../../identity.ts";
import { launchCheck, type LaunchHint } from "../../services/launch-check.ts";
import type { ApiContext } from "../handlers/context.ts";
import { audit, type ControlPlaneClient, REVERIFY_RETRY_MS } from "../model.ts";

export function accountLoginParts(cx: ApiContext) {
  const { db, config, keyctx, deps } = cx;
  /**
   * 控制面调用的错误换成人话（第 46 批：原来不认识的代码写“控制面：<代码>”）。按代码映射（account-session.ts controlPlaneErrorText），
   * 不认识的一律“中软服务暂时不可用，请稍后重试”；原始代码只进日志与 detail.reason（诊断用）。要重新登录的另给原因码，界面据此出登录框。
   */
  async function cpCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof DomainError) throw e;
      const msg = String((e as Error)?.message ?? e);
      // 本机核验类拒绝（草稿摘要不符、已过时、签名人核验不过等）由客户端直接写成中文说明：原样给出
      if (!/^[a-z0-9_]{1,60}$/.test(msg) && /[\u4e00-\u9fff]/.test(msg) && !/[A-Za-z]{4,}/.test(msg)) throw new DomainError("provider_unavailable", msg.slice(0, 200), 502, { reason: "local_check" });
      const code = /^[a-z0-9_]{1,60}$/.test(msg) ? msg : "other";
      if (/^session_|^account_disabled$/.test(code)) throw new DomainError("validation", accountErrorText(code), 401, { reason: code });
      if (code === "no_seat" || code === "cap_invalid") throw new DomainError("validation", controlPlaneErrorText(code), 400, { reason: code });
      if (code === "rate_limited") throw new DomainError("rate_limited", controlPlaneErrorText(code), 429, { reason: code });
      if (CP_RULE_REJECTIONS.has(code)) throw new DomainError("conflict", controlPlaneErrorText(code), 409, { reason: code });
      slog.event("KERNEL_ACCOUNT_CALL_FAILED", { reason: code }); // 控制面调用失败与账号接口共用这条事件（只记代码）
      const text = code === "client_outdated" && deps.controlPlane?.clientOutdated()?.team ? controlPlaneErrorText("client_upgrade_required", { min_version: deps.controlPlane.clientOutdated()?.min_version ?? null }) : controlPlaneErrorText(code, { min_version: deps.controlPlane?.clientOutdated()?.min_version ?? null });
      const status = code === "client_outdated" || code === "client_upgrade_required" ? 426 : code === "admin_required" || code === "firm_role_required" || code === "firm_root_device_required" || code === "device_revoked" || code === "staff_client_forbidden" ? 403 : 502;
      throw new DomainError(status === 502 ? "provider_unavailable" : "validation", text, status, { reason: code });
    }
  }

  /** 发起任务前的检查（第 46 批）：登录、客户端版本、缓存的用量视图。viaGateway = 这个任务经中软转发调用 AI。 */
  function launchHintOf(viaGateway: boolean): LaunchHint | null {
    if (!viaGateway || !deps.controlPlane) return null;
    return launchCheck({ viaGateway, accountProblem: deps.account?.problem() ?? null, clientOutdated: deps.controlPlane.clientOutdated(), quota: deps.controlPlane.cachedQuota(), now: Date.now() });
  }

  /**
   * 第 71 批（V45，D-298）：本档案的账号在这台已登记的电脑上重新登录、而别的电脑同时登录已满——记下这次会话（内存、10 分钟），
   * 给界面一份可选的电脑列表（与换账号、新电脑同一形状：devices / device_limit / limit_kind / this_device / can_signout / can_unbind）。
   */
  function sameAccountLimit(token: string, onb: Record<string, any>, acc: Record<string, any> = {}): DomainError {
    deps.account?.holdLimitSession?.(token, true);
    const f = deps.account?.cloudDeviceFeatures?.() ?? { unbind: false, signout: false };
    const devices = Array.isArray(onb.devices) ? onb.devices.slice(0, 20) : [];
    const n = Number.isSafeInteger(onb.device_limit) && onb.device_limit > 0 && onb.device_limit <= 99 ? (onb.device_limit as number) : null;
    return new DomainError("conflict", onboardingStateText("device_limit"), 409, {
      reason: "device_limit",
      devices,
      ...(n ? { device_limit: n } : {}),
      ...(onb.limit_kind === "signed_in" || onb.limit_kind === "registered" ? { limit_kind: onb.limit_kind } : {}),
      ...(typeof onb.this_device === "string" ? { this_device: onb.this_device } : {}),
      // 本档案的电脑重新登录：云端新版本一定支持让出（这条路径只在新云端出现）；旧云端不会答 device_limit
      can_signout: true,
      ...(f.unbind ? { can_unbind: true } : {}),
      same_account: true,
      // 第 71 批：称呼本人用姓名与打码手机号（不用邮箱）
      account: { name: typeof acc.name === "string" ? acc.name.slice(0, 80) : null, phone: typeof acc.phone === "string" && /^[0-9*+ ]{7,20}$/.test(acc.phone) ? acc.phone : null },
    });
  }
  /**
   * 第 76 批（D-356 + 独立复核 P2-1/P2-2）：用刚登录的会话重新登记这台电脑；证书被云端拒（cert_invalid）时恢复同一台电脑的云端凭据。
   * 连不上、超时这类暂时性失败各再试一次（隔 1.5 秒）。云端功能清单取不到时照样试恢复（原来当成“不支持”，说成要联系管理员）；
   * 旧云端没有恢复接口（404）才说不支持。返回登记结果；device_limit 带电脑列表（detail / 抛出的 cpDetail）由调用方出选择。
   */
  async function reverifyOrRecover(cp: ControlPlaneClient, token: string, aid: string): Promise<{ ok: true } | { ok: false; code: string; detail?: Record<string, unknown> }> {
    const pause = () => new Promise<void>((r) => setTimeout(r, REVERIFY_RETRY_MS).unref?.());
    let registered = await cp.reverifyDevice(token);
    if (!registered.ok && isTransientCpCode(registered.code)) {
      await pause();
      registered = await cp.reverifyDevice(token);
    }
    if (registered.ok || registered.code !== "cert_invalid") return registered;
    const fs = (await deps.account?.features?.().catch(() => null)) ?? null;
    if (fs && !fs.includes("device_credential_recovery")) return { ok: false, code: "device_recovery_unavailable" };
    for (let attempt = 0; ; attempt++) {
      try {
        await cp.recoverDevice(token, aid);
        return { ok: true };
      } catch (e) {
        const code = String((e as { code?: unknown })?.code ?? "");
        if (code === "not_found" || code === "http_404") return { ok: false, code: "device_recovery_unavailable" };
        if (attempt === 0 && isTransientCpCode(code)) {
          await pause();
          continue;
        }
        throw e;
      }
    }
  }

  /** 第 71 批：让出 / 移除一台之后，用那次会话带本机签名取 onboarding——有名额即 ready（云端把会话绑到这台电脑），在本档案里完成登录。 */
  async function continueSameAccount(cp: ControlPlaneClient, token: string, id: Identity, done: string): Promise<Record<string, unknown>> {
    let o: Record<string, any>;
    const pending = deps.account?.session();
    try {
      if (pending?.token === token && pending.device_pending) {
        const registered = await reverifyOrRecover(cp, token, pending.aid);
        if (!registered.ok) {
          if (registered.code === "device_limit" && registered.detail) throw sameAccountLimit(token, registered.detail, pending);
          throw Object.assign(new Error(registered.code), { code: registered.code });
        }
      }
      o = await cp.confirmSessionBinding(token);
    } catch (e) {
      if (e instanceof DomainError) throw e;
      const detail = e as { code?: string; cpDetail?: Record<string, unknown> };
      if (detail.code === "device_limit" && detail.cpDetail) throw sameAccountLimit(token, detail.cpDetail, pending ?? {});
      const code = String(detail.code ?? "error");
      throw new DomainError("provider_unavailable", `${done}；${accountErrorText(code)}`, 502, { reason: code, freed: true });
    }
    const onb = (o.onboarding ?? {}) as Record<string, any>;
    const acc = (o.account ?? {}) as Record<string, any>;
    // 让出之后又被别的电脑占上：再选一次（云端已给新的一次性票据）
    if (onb.state === "device_limit") throw sameAccountLimit(token, onb, acc);
    if (onb.state !== "ready") throw new DomainError("conflict", onboardingStateText(String(onb.state ?? ""), { admin: acc.role === "admin" }), 409, { reason: /^[a-z_]{1,40}$/.test(String(onb.state ?? "")) ? String(onb.state) : "unknown" });
    deps.account?.clearLimitSession?.();
    deps.account!.save({ token, aid: String(acc.aid ?? ""), email: String(acc.email ?? ""), name: String(acc.name ?? ""), tid: id.tenantId, role: String(acc.role ?? ""), ...(maskedPhoneOrNull(acc.phone) ? { phone: String(acc.phone) } : {}) });
    deps.account!.clearProblem();
    audit(db, id, "account.login", "user", id.userId, undefined, keyctx);
    void cp.sync().catch(() => undefined);
    return { ok: true, account: { email: acc.email, name: acc.name, role: acc.role } };
  }

  function requireCpAccount(): ControlPlaneClient {
    if (!deps.controlPlane || !deps.account) throw validation(cx.edition === "trial" ? "试用版不需要登录账号" : "这台电脑没有连接中软账号服务，不能登录：请联系律所 IT 或中软客服");
    return deps.controlPlane;
  }
  /** 账号接口的错误换成律师话（控制面的原话只在密码规则、锁定剩余时间这类场合采用）。 */
  async function accountCp<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      // 第 68 批：本机已经说清原因的（如换账号时电脑数已满）原样给界面，不再按云端代码重译
      if (e instanceof DomainError) throw e;
      // 第 46 批：与待激活模式（onboarding.accountCall）共用一处映射（account-session.ts accountFailure）
      const code = String((e as { code?: unknown })?.code ?? (e as Error)?.message ?? "error");
      const cpMessage = (e as { cpMessage?: unknown })?.cpMessage;
      const minVersion = (e as { minVersion?: unknown })?.minVersion;
      const ra = (e as { retryAfter?: unknown })?.retryAfter;
      const retry = Number.isSafeInteger(ra) && (ra as number) > 0 ? (ra as number) : null;
      const f = accountFailure(code, typeof cpMessage === "string" ? cpMessage : null, { min_version: typeof minVersion === "string" ? minVersion : null, retry_after_s: retry });
      throw new DomainError(f.fault, f.text, f.status, { reason: f.reason, ...(retry ? { retry_after_s: retry } : {}) });
    }
  }
  function clientInfo(): { version: string | null; platform: string } {
    return { version: config.env.ZR_APP_VERSION ?? null, platform: process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux" };
  }

  return { cpCall, launchHintOf, sameAccountLimit, reverifyOrRecover, continueSameAccount, requireCpAccount, accountCp, clientInfo };
}
