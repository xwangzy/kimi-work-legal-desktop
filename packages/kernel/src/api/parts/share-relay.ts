/** 同事之间同步的开通、续期与待签规则（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError, sha256Hex, validation } from "@zr-legal/domain";
import type { FirmPolicyBody as FirmPolicyBodyT } from "@zr-legal/firm-trust";
import { slog } from "@zr-legal/safe-log";
import type { Identity } from "../../identity.ts";
import { carriedRelaxations, daysLeftOf, enableBodyOf, expiringOf, normalizedBody, pendingSignatureOf, sameBody, shareRelayClosedOf, shareRelayManageReason, shareRelayReminderOf, type ShareRelayState, shareRelayStateOf, signerCount } from "../../services/share-relay-policy.ts";
import type { ApiContext, DraftView } from "../handlers/context.ts";
import { audit } from "../model.ts";

export function shareRelayParts(cx: ApiContext) {
  const { db, config, keyctx, gate, deps } = cx;
  /** 管理员设备（与 requireAdminDevice 同一口径，不抛错）。 */
  function isAdminDevice(id: Identity): boolean {
    try {
      cx.requireAdminDevice(id);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 第 74 批（10a F-2）：能不能在这台电脑上开通 / 续期同事之间同步——管理员设备，且证书由律所根签发（账号直接登记、还没经团队确认的管理员电脑，
   * 控制面不给看、也不收它签的规则草稿：firm_root_device_required）。不能时给原因：not_admin / device_not_confirmed。
   */
  function shareRelayManageOf(id: Identity): { can: boolean; reason: "not_admin" | "device_not_confirmed" | null } {
    const reason = shareRelayManageReason(isAdminDevice(id), cx.myIssuer());
    return { can: reason === null, reason };
  }
  /** 开通 / 续期的入口门禁（与 shareRelayManageOf 同一口径；律师层的话）。 */
  function requireShareRelayManager(id: Identity): void {
    cx.requireAdminDevice(id);
    if (shareRelayManageOf(id).reason === "device_not_confirmed")
      throw new DomainError("forbidden", "这台电脑还没经团队确认，不能开通或续期同事之间同步：先在“协作与离开”里申请接收团队共享事项，由另一位管理员确认后再来；也可以在已确认的管理员电脑上操作", 403, { reason: "device_not_confirmed" });
  }

  /** 同事之间同步（共享中继）的地址配置了且接入了控制面。 */
  function relayConfigured(): boolean {
    return !!gate?.upstreams?.relay && !!deps.controlPlane;
  }
  /** 开通 / 续期的底稿（契约 §2.6）：enable = 当前生效规则 + share_relay；renew = 最后一份已接受策略原样（须已允许 share_relay）。 */
  function shareRelayBodies(): { enable: FirmPolicyBodyT | null; renew: FirmPolicyBodyT | null } {
    const gov = deps.governance;
    if (!gov) return { enable: null, renew: null };
    const eff = gov.effectivePolicy();
    const latest = normalizedBody(gov.latestPolicyDoc()?.body ?? null);
    let enable: FirmPolicyBodyT | null = null;
    try {
      enable = enableBodyOf(eff.body);
    } catch {
      enable = null;
    }
    return { enable, renew: latest && latest.share_relay === "allow" ? latest : null };
  }
  /** 等签名的开通 / 续期草稿：本机核验通过、内容与底稿一致、还没发布（不认内容不同的草稿——防止借“开通同步”签下别的改动）。 */
  function pendingShareRelayDraft(drafts: readonly DraftView[], bodies: ReturnType<typeof shareRelayBodies>): { draft: DraftView; kind: "enable" | "renew" } | null {
    const pick = (body: FirmPolicyBodyT | null, kind: "enable" | "renew") => {
      if (!body) return null;
      const d = [...drafts].filter((x) => x.kind === "policy" && x.valid && sameBody((x.doc as { body?: unknown }).body, body)).sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0];
      return d ? { draft: d, kind } : null;
    };
    return pick(bodies.renew, "renew") ?? pick(bodies.enable, "enable");
  }

  /** 第 74 批（D-319）：kernel.status.share_relay_expiring（生效中 7 天内 / 已过期；成员与管理员都给）。 */
  function shareRelayReminderView(): ReturnType<typeof shareRelayReminderOf> {
    const gov = deps.governance;
    const eff = gov?.effectivePolicy() ?? null;
    if (!eff) return null;
    const latest = gov?.latestPolicyDoc() ?? null;
    return shareRelayReminderOf(
      {
        source: eff.source,
        fallbackReason: eff.fallback_reason,
        effectiveAllows: eff.body.share_relay === "allow",
        effectiveExpiresAt: eff.expires_at,
        latestAllows: normalizedBody(latest?.body ?? null)?.share_relay === "allow",
        latestExpiresAt: latest?.expires_at ?? null,
      },
      Date.now(),
    );
  }

  /**
   * 第 74 批（D-319，A7 K-2）：管理员电脑上的“等你确认”——kernel.status 是同步方法、又被侧栏常规轮询：这里只读缓存；
   * 缓存过期（缺省 10 分钟，ZR_PENDING_SIG_MS 可调，至少 1 秒）时在后台取一次草稿，不阻塞、不并发。管理员打开团队页（firm_policy.share_relay_status）
   * 取到的草稿顺带刷新缓存；本机签名之后即清掉。只给管理员设备（与 requireAdminDevice 同一口径）。
   */
  const PENDING_SIG_TTL_MS = Math.min(3_600_000, Math.max(1_000, Number(config.env.ZR_PENDING_SIG_MS ?? 600_000) || 600_000));
  const pendingSig: { at: number; value: ReturnType<typeof pendingSignatureOf>; running: boolean } = { at: 0, value: null, running: false };
  function notePendingSignature(drafts: readonly DraftView[]): void {
    pendingSig.value = pendingSignatureOf(pendingShareRelayDraft(drafts, shareRelayBodies()), deps.governance?.adminThreshold() ?? 1);
    pendingSig.at = Date.now();
  }
  function pendingSignatureView(id: Identity): ReturnType<typeof pendingSignatureOf> {
    // 只有律所版（门限 ≥ 2）才可能“别人签了、等我确认”；团队版、没部署中继时不取草稿——kernel.status 不平白多出控制面请求
    if (!deps.controlPlane || (deps.governance?.adminThreshold() ?? 1) < 2 || !relayConfigured() || !shareRelayManageOf(id).can) return null;
    if (!pendingSig.running && Date.now() - pendingSig.at >= PENDING_SIG_TTL_MS) {
      pendingSig.running = true;
      const cp = deps.controlPlane;
      void cp
        .drafts()
        .then((list) => notePendingSignature(list))
        .catch(() => {
          // 连不上：沿用上一次的结果，下个周期再取
          pendingSig.at = Date.now();
        })
        .finally(() => {
          pendingSig.running = false;
        });
    }
    return pendingSig.value;
  }

  /** 同事之间同步的状态视图（契约 §2.6 firm_policy.share_relay_status）；drafts 给出时不再取一次。 */
  async function shareRelayStatusView(id: Identity, drafts?: readonly DraftView[]): Promise<Record<string, unknown>> {
    const gov = deps.governance;
    const now = Date.now();
    // 第 74 批（10a F-2）：没经团队确认的管理员电脑如实 can_manage = false（原来按管理员角色给 true，点下去被控制面拒）
    const manage = shareRelayManageOf(id);
    const canManage = manage.can;
    const threshold = gov?.adminThreshold() ?? 1;
    const eff = gov?.effectivePolicy() ?? null;
    const latest = gov?.latestPolicyDoc() ?? null;
    const bodies = shareRelayBodies();
    let list: readonly DraftView[] = drafts ?? [];
    let draftsError: string | null = null;
    if (!drafts && canManage) {
      try {
        list = await deps.controlPlane!.drafts();
        notePendingSignature(list);
      } catch (e) {
        draftsError = /^[a-z0-9_]{1,60}$/.test(String((e as Error)?.message)) ? String((e as Error).message) : "other";
      }
    }
    const pend = pendingShareRelayDraft(list, bodies);
    const effectiveAllows = eff?.body.share_relay === "allow";
    const pendingSigs = pend ? signerCount(pend.draft.signed_by) : 0;
    const state: ShareRelayState = shareRelayStateOf({ effectiveAllows, fallback: eff?.source === "strictest_fallback", latestAllows: normalizedBody(latest?.body ?? null)?.share_relay === "allow", pendingEnable: !!pend && pendingSigs < threshold });
    const expiresAt = state === "allowed" ? (eff?.expires_at ?? null) : state === "expired" ? (latest?.expires_at ?? null) : null;
    // 第 73 批：开通后又关闭过（现行规则明确不允许、更早某一版允许过）——只用于显示；再开通与首次开通同一流程（D-311）
    const closed = shareRelayClosedOf(eff?.source === "control_plane", effectiveAllows, gov?.shareRelayHistory() ?? []);
    // 第 74 批（10a F-4）：待签草稿自己的到期时刻（起草时定的有效期，不一定是 30 天）；确认它会把现行规则的到期日提前时如实给出原到期日
    const pendExpires = pend ? (typeof (pend.draft.doc as { expires_at?: unknown }).expires_at === "string" ? String((pend.draft.doc as { expires_at: string }).expires_at) : null) : null;
    const effExpires = effectiveAllows && eff?.source === "control_plane" ? eff.expires_at : null;
    const shortensFrom = pendExpires && effExpires && Date.parse(pendExpires) < Date.parse(effExpires) ? effExpires : null;
    return {
      relay_configured: relayConfigured(),
      state,
      closed: closed.closed,
      closed_at: closed.closed_at,
      expires_at: expiresAt,
      days_left: daysLeftOf(expiresAt, now),
      expiring: expiringOf(state, expiresAt, now),
      can_manage: canManage,
      // 第 74 批（10a F-2）：不能管理的原因（not_admin / device_not_confirmed；能管理为 null）
      manage_blocked: manage.reason,
      threshold,
      signatures: pendingSigs,
      // 等签名的开通 / 续期草稿（第二位管理员在自己电脑上点“开通”或“续期”即签这一份；也可 firm_policy.sign 带 digest）。
      // 第 74 批（10a F-3）：生效中发起的续期 state 仍是 allowed（同步照常），等签名靠这一项判断——界面不能只看 state
      pending: pend
        ? { draft_id: pend.draft.draft_id, kind: pend.kind, digest: pend.draft.digest, signatures: pendingSigs, signed_by_me: pend.draft.signed_by_me, expires_at: pendExpires, shortens_from: shortensFrom }
        : null,
      // 开通 / 续期时随这次签名一并带上的其它放宽项（不含同事之间同步本身）
      carry_relaxations: { enable: carriedRelaxations(bodies.enable), renew: bodies.renew ? carriedRelaxations(bodies.renew) : null },
      fallback_reason: eff?.fallback_reason ?? null,
      policy_version: eff?.version ?? null,
      ...(draftsError ? { drafts_error: draftsError } : {}),
    };
  }

  /** 第 74 批（10a F-4）：第二位管理员确认时带上界面所见那一份的编号（不给 = 旧界面，照旧按规则体找一致的草稿）。 */
  function draftIdParam(v: unknown): string | undefined {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "string" || !/^drf_[0-9a-f]{16}$/.test(v)) throw validation("draft_id 不合法");
    return v;
  }

  /** 有效期（天）：不给按控制面缺省（30 天）；给了须为 1～30 的整数。 */
  function ttlDaysParam(v: unknown): number | undefined {
    if (v === undefined || v === null) return undefined;
    if (!Number.isSafeInteger(v) || (v as number) < 1 || (v as number) > 30) throw validation("ttl_days 须为 1～30 的整数");
    return v as number;
  }

  /** 开通 / 续期：找一致的待签草稿（没有就起草）→ 本机签名 → 达门限即发布并同步。 */
  async function shareRelaySign(id: Identity, kind: "enable" | "renew", body: FirmPolicyBodyT, ttlDays: number | undefined, expectDraftId?: string): Promise<Record<string, unknown>> {
    const cp = deps.controlPlane!;
    const threshold = deps.governance?.adminThreshold() ?? 1;
    const drafts = await cx.cpCall(() => cp.drafts());
    let draft = drafts.filter((x) => x.kind === "policy" && x.valid && sameBody((x.doc as { body?: unknown }).body, body)).sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0] ?? null;
    // 第 74 批（10a F-4）：确认的是界面上看到的那一份（含它的有效期）——带了 draft_id 而现在找到的不是它（被撤回、换了一份、已发布），不签
    if (expectDraftId !== undefined && draft?.draft_id !== expectDraftId)
      throw new DomainError("conflict", "要确认的那一份已经变了（可能已被撤回、换成了新的一份或已生效）：请重新打开团队页核对后再确认", 409, { reason: "draft_changed" });
    if (!draft) {
      draft = await cx.cpCall(() => cp.createDraft({ kind: "policy", body, ...(ttlDays !== undefined ? { ttl_days: ttlDays } : {}) }));
      audit(db, id, "firm_policy.draft", "policy", draft.draft_id, sha256Hex(JSON.stringify(draft.relaxations)), keyctx);
    }
    if (!draft.valid || !draft.digest) throw new DomainError("provider_unavailable", `草稿没有通过本机核验（${draft.problem ?? "unknown"}）：没有签名`, 502, { reason: "local_check" });
    if (!draft.signed_by_me) {
      const d0 = draft;
      draft = await cx.cpCall(() => cp.signDraft(d0.draft_id, d0.digest!));
      audit(db, id, "firm_policy.sign", draft.kind, draft.draft_id, sha256Hex(JSON.stringify({ relaxations: draft.relaxations, version: (draft.doc as { version?: number }).version ?? null })), keyctx);
    }
    const sigs = signerCount(draft.signed_by);
    let published = false;
    if (sigs >= threshold) {
      const d1 = draft;
      await cx.cpCall(() => cp.publishDraft(d1.draft_id));
      audit(db, id, "firm_policy.publish", "draft", draft.draft_id, undefined, keyctx);
      await cp.sync().catch(() => undefined);
      published = true;
    }
    slog.event("KERNEL_SHARE_RELAY_POLICY", { action: kind, outcome: published ? "published" : "pending_second_signature", signatures: sigs, threshold });
    // 第 74 批：本机已签——“等你确认”的缓存清掉（下一次 kernel.status 按需重取）
    pendingSig.value = null;
    pendingSig.at = 0;
    const view = await shareRelayStatusView(id, published ? [] : [draft]);
    return {
      ...view,
      published,
      draft_id: draft.draft_id,
      lawyer_note: published
        ? kind === "renew"
          ? `已续期：同事之间同步继续有效${view.expires_at ? `，到 ${String(view.expires_at).slice(0, 10)}` : ""}`
          : `已开通同事之间同步${view.expires_at ? `，有效到 ${String(view.expires_at).slice(0, 10)}` : ""}`
        : `已签名：还需另一位管理员在自己的电脑上确认（${sigs}/${threshold}）`,
    };
  }

  return { requireShareRelayManager, relayConfigured, shareRelayBodies, shareRelayReminderView, pendingSignatureView, shareRelayStatusView, draftIdParam, ttlDaysParam, shareRelaySign };
}
