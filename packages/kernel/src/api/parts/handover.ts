/** 成员离开与交接：交接计数上报、交接清单、由谁负责同步（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError } from "@zr-legal/domain";
import { slog } from "@zr-legal/safe-log";
import type { Identity } from "../../identity.ts";
import { departedMembers } from "../../services/departed.ts";
import type { RosterMember } from "../../services/team-roster.ts";
import type { ApiContext } from "../handlers/context.ts";
import type { OffboardingMatterRow } from "../model.ts";

export function handoverParts(cx: ApiContext) {
  const { db, config, keyctx, deps } = cx;
  /**
   * 第 74 批（U-6）：看页面用的同事名单（成员编号 → 名单项）：账号工作空间里两分钟内取过的直接用，取不到用本机缓存；
   * 旧律所体系、个人空间、缓存也没有 → null（不按名单筛，照旧只看电脑）。只用来收紧（不列已离开的人），不放宽任何权限。
   */
  async function rosterForView(id: Identity): Promise<Map<string, RosterMember> | null> {
    if (!cx.accountMode()) return null;
    let members: RosterMember[] = [];
    try {
      members = (await cx.loadRoster(id, 120_000)).members;
    } catch {
      members = cx.cachedRoster(id)?.members ?? [];
    }
    return members.length > 0 ? new Map(members.map((x) => [x.user_id, x])) : null;
  }

  /** 第 74 批（U-6）：按同事名单这位已不在团队里（被移出、本人退出、停用，或根本不在名单上）；没有名单时 false。 */
  function rosterDeparted(roster: Map<string, RosterMember> | null | undefined, userId: string): boolean {
    return !!roster && roster.get(userId)?.status !== "active";
  }

  // ─── 第 74 批（D-316，A6 K-8 / C-3）：交接状态上报——只报两个计数，不报标题、编号、成员 ───

  /**
   * 本人的交接计数：进行中的团队共享事项里，本人是负责人、且没有别的在用负责人（名单里在用、电脑能接收）的件数；
   * 本人是同步管理人（中继上的控制成员）的件数。示例事项、已删除、已结案的不算（结案的按导出归档交接，不在这里）。
   */
  async function handoverCounts(id: Identity): Promise<{ sole_owner_matters: number; controller_matters: number }> {
    const roster = await rosterForView(id);
    const rows = db.all<{ matter_id: string }>(
      `SELECT m.matter_id FROM matters m
         JOIN matter_members mm ON mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL AND mm.matter_role = 'owner'
        WHERE m.tenant_id = ? AND m.status = 'active' AND m.collab_scope = 'team' AND COALESCE(m.lifecycle, 'active') = 'active'
          AND m.matter_id NOT IN (SELECT matter_id FROM sample_matters WHERE removed_at IS NULL)`,
      [id.userId, id.tenantId],
    );
    let sole = 0;
    let controller = 0;
    for (const r of rows) {
      const others = db.all<{ user_id: string }>(`SELECT user_id FROM matter_members WHERE matter_id = ? AND matter_role = 'owner' AND removed_at IS NULL AND user_id <> ?`, [r.matter_id, id.userId]);
      if (!others.some((o) => cx.canReceiveOf(o.user_id, id) && !rosterDeparted(roster, o.user_id))) sole += 1;
      if (deps.shareRelay?.controllerOf(r.matter_id) === id.userId) controller += 1;
    }
    return { sole_owner_matters: sole, controller_matters: controller };
  }

  /** 例行上报的刷新间隔：计数没变也至少这么久发一次（缺省 6 小时；ZR_HANDOVER_REPORT_MS 可调，至少 1 分钟；off 关掉自动上报）。 */
  const HANDOVER_REFRESH_MS = config.env.ZR_HANDOVER_REPORT_MS === "off" ? 6 * 3600_000 : Math.max(60_000, Number(config.env.ZR_HANDOVER_REPORT_MS ?? 6 * 3600_000) || 6 * 3600_000);
  /** 两次实际发送之间至少隔这么久（限频；计数变了也等到这个间隔之后补发一次）。 */
  const HANDOVER_MIN_GAP_MS = 30_000;
  let handoverInflight: Promise<Record<string, unknown>> | null = null;
  let handoverLast: { at: number; key: string } | null = null;
  let handoverTriedAt = 0;
  let handoverTimer: NodeJS.Timeout | null = null;

  /**
   * 上报一次（单飞：正在报就等它）。不是账号团队空间、旧云端（/v1/meta 没有 member_handover）、没有会话、电脑已停用时不发；
   * 计数与上次发成的一样且不到刷新间隔不发；距上次尝试不足 30 秒不发（计数变了的，到点补发）。force（用例、界面“立即上报”）跳过后两条。失败不抛。
   */
  function reportHandover(id: Identity, reason: string, force = false): Promise<Record<string, unknown>> {
    if (handoverInflight) return handoverInflight;
    handoverInflight = (async (): Promise<Record<string, unknown>> => {
      const cp = deps.controlPlane;
      if (!cp || !cx.accountMode()) return { sent: false, reason: "not_supported" };
      if (deps.governance?.exitMode()) return { sent: false, reason: "exit_mode" };
      if (deps.account?.meta?.()?.workspace_kind !== "team") return { sent: false, reason: "not_team" };
      if (!deps.account?.session()) return { sent: false, reason: "no_session" };
      const fs = (await deps.account?.features?.().catch(() => null)) ?? null;
      if (!fs) return { sent: false, reason: "offline" };
      if (!fs.includes("member_handover")) return { sent: false, reason: "not_supported" };
      const counts = await handoverCounts(id);
      const key = `${counts.sole_owner_matters}/${counts.controller_matters}`;
      const now = Date.now();
      if (!force && handoverLast && handoverLast.key === key && now - handoverLast.at < HANDOVER_REFRESH_MS) return { sent: false, reason: "unchanged", counts };
      if (!force && now - handoverTriedAt < HANDOVER_MIN_GAP_MS) {
        scheduleHandover(id, HANDOVER_MIN_GAP_MS - (now - handoverTriedAt) + 100);
        return { sent: false, reason: "rate_limited", counts };
      }
      handoverTriedAt = now;
      try {
        await cp.account("POST", "/v1/me/offboarding", counts);
        handoverLast = { at: now, key };
        slog.event("KERNEL_HANDOVER_REPORT", { outcome: "sent", reason: /^[a-z_]{1,20}$/.test(reason) ? reason : "other" });
        return { sent: true, reason, counts };
      } catch (e) {
        const code = String((e as { code?: unknown })?.code ?? (e as Error)?.message ?? "error");
        const c = /^[a-z0-9_]{1,60}$/.test(code) ? code : "other";
        slog.event("KERNEL_HANDOVER_REPORT", { outcome: "failed", reason: c });
        return { sent: false, reason: c, counts };
      }
    })().finally(() => {
      handoverInflight = null;
    });
    return handoverInflight;
  }

  /** 稍后再报一次（防抖：已排着的不再排）。ZR_HANDOVER_REPORT_MS=off（用例）时不自动排。 */
  function scheduleHandover(id: Identity, delayMs: number): void {
    if (config.env.ZR_HANDOVER_REPORT_MS === "off" || handoverTimer) return;
    handoverTimer = setTimeout(() => {
      handoverTimer = null;
      void reportHandover(id, "change").catch(() => undefined);
    }, Math.max(1_000, delayMs));
    handoverTimer.unref?.();
  }

  /** 负责人 / 同步管理关系可能变了（转让、加人、移出、移交、建 / 改 / 结案 / 删事项，收到同事的成员变更）：3 秒后按需上报。 */
  function noteHandoverChanged(id: Identity): void {
    scheduleHandover(id, 3_000);
  }

  /**
   * 离所交接的一件事项（B-10）：只在这台电脑上的事项（或团队里已没有在用同事的）看最近一次导出归档之后有没有新改动；
   * 团队事项看还有没有别的在用负责人、本人是不是中继上的控制成员。
   * 第 74 批（U-6）：可接手的同事与“另有负责人”都排除已离开团队的人（同事名单 status ≠ active）；电脑按 canReceiveOf（在用、未墓碑）。
   */
  function offboardingItem(m: OffboardingMatterRow, id: Identity, roster: Map<string, RosterMember> | null = null): Record<string, unknown> & { status: "ok" | "needs_archive" | "needs_owner" | "needs_handoff" } {
    // 已结案的事项不能再加负责人（复核 R15A-18）：按导出归档交接
    const colleagues =
      m.collab_scope === "team" && (m.lifecycle ?? "active") === "active"
        ? db
            .all<{ user_id: string; matter_role: string }>(`SELECT user_id, matter_role FROM matter_members WHERE matter_id = ? AND removed_at IS NULL AND user_id <> ? ORDER BY added_at`, [m.matter_id, id.userId])
            .filter((x) => cx.canReceiveOf(x.user_id, id) && !rosterDeparted(roster, x.user_id))
            .map((x) => ({ user_id: x.user_id, name: roster?.get(x.user_id)?.name ?? cx.displayNameOf(x.user_id, null), role: x.matter_role }))
        : [];
    const base = { matter_id: m.matter_id, title: m.title, scope: m.collab_scope === "team" ? "team" : "personal", closed: (m.lifecycle ?? "active") !== "active", colleagues };
    if (colleagues.length === 0) {
      const archivedAt = db.get<{ at: string | null }>(`SELECT MAX(created_at) AS at FROM audit_events WHERE action = 'matter.archive_exported' AND object_kind = 'matter' AND object_id = ?`, [m.matter_id])?.at ?? null;
      const changed = [
        m.created_at,
        db.get<{ at: string | null }>(`SELECT MAX(created_at) AS at FROM document_versions WHERE matter_id = ?`, [m.matter_id])?.at,
        db.get<{ at: string | null }>(`SELECT MAX(created_at) AS at FROM artifact_versions WHERE matter_id = ?`, [m.matter_id])?.at,
        db.get<{ at: string | null }>(`SELECT MAX(updated_at) AS at FROM runs WHERE matter_id = ?`, [m.matter_id])?.at,
        // 复核 R15A-06：风险卡决定、事实的提交与确认、签发记录也进归档——这些变了同样要重新导出
        db.get<{ at: string | null }>(`SELECT MAX(COALESCE(decided_at, created_at)) AS at FROM risk_cards WHERE matter_id = ?`, [m.matter_id])?.at,
        db.get<{ at: string | null }>(`SELECT MAX(COALESCE(decided_at, created_at)) AS at FROM matter_facts WHERE matter_id = ?`, [m.matter_id])?.at,
        db.get<{ at: string | null }>(`SELECT MAX(a.created_at) AS at FROM approvals a JOIN artifact_versions v ON v.artifact_version_id = a.artifact_version_id WHERE v.matter_id = ?`, [m.matter_id])?.at,
      ].reduce<string>((a, b) => (b && b > a ? b : a), "");
      // 严格早于导出才算导出过（同一毫秒里的改动按“导出后又有改动”处理——宁可多导一次，不漏）
      return { ...base, status: archivedAt && changed < archivedAt ? "ok" : "needs_archive", archived_at: archivedAt };
    }
    const relayController = deps.shareRelay?.controllerOf(m.matter_id) === id.userId;
    const otherOwner = colleagues.some((c) => c.role === "owner");
    return { ...base, status: !otherOwner ? "needs_owner" : relayController ? "needs_handoff" : "ok", relay_controller: relayController };
  }

  /**
   * 经中软同步的事项，成员调整与轮换只能由最先同步它的负责人（中继上的“控制成员”）在其电脑上做。
   * 第 73 批（D-310）：报错原句给律师看——只说“这个事项的同步由谁管理、请他来调整”，不讲中继、控制成员、策略、密钥；
   * 机器可判的原因在 detail.reason（relay_policy_stale / relay_controller_pending / relay_state_broken / relay_controller_not_owner /
   * relay_controller_departed / relay_controller_other），另带 manager_user_id 与 manager_name（知道是谁时）。
   */
  function requireRelayController(matterId: string, what: string): void {
    const ctl = deps.shareRelay?.foreignController(matterId);
    if (!ctl) return;
    const deny = (msg: string, reason: string, extra: Record<string, unknown> = {}) => new DomainError("forbidden", msg, 403, { reason, ...extra });
    if (ctl === "~") throw deny(`这个事项的同事之间同步暂停了（所内的规则需要更新）：请先联网同步一次再${what}；暂停期间在这里调整同事不会生效`, "relay_policy_stale");
    if (ctl === "?") throw deny(`正在确认这个事项的同事名单由谁管理：请稍后再${what}（可先点“立即同步”）`, "relay_controller_pending");
    const row = db.get<{ matter_role: string; removed_at: string | null }>(`SELECT matter_role, removed_at FROM matter_members WHERE matter_id = ? AND user_id = ?`, [matterId, ctl]);
    const name = cx.displayNameOf(ctl) ?? ctl;
    const who = { controller_user_id: ctl, controller_name: name };
    // 第三轮复核 S11A-31：控制成员根本不是本事项成员（被抢先登记）时，如实说明须找中软客服
    if (!row) throw deny(`这个事项的同事名单状态异常，现在不能${what}：请联系中软客服处理这个事项`, "relay_state_broken");
    // 第 74 批（D-315）：他已离开团队（签名的离开名单或同事名单，或电脑都已停用）——由在册负责人接手同步管理（matters.relay_takeover），
    // 不再让律师去找已离开的人，也不再叫律师联系中软客服办理交接。takeover_confirmed：已有签名确认，可以直接接手；否则接手时先同步一次
    const tenantId = db.get<{ tenant_id: string }>(`SELECT tenant_id FROM devices WHERE device_id = ?`, [keyctx.device.deviceId])?.tenant_id ?? "";
    const ctlDevices = db.all<{ status: string }>(`SELECT status FROM devices WHERE tenant_id = ? AND member_id = ? AND role <> 'node'`, [tenantId, ctl]);
    const stopped = ctlDevices.length > 0 && ctlDevices.every((d) => d.status !== "active");
    const gone = departedMembers(db, keyctx.keysDir, tenantId, { self: keyctx.device.cert.memberId }).get(ctl) ?? null;
    if (gone) {
      throw deny(`这个事项的同事之间同步由${name}负责，他已离开团队：先改由你负责同步，再${what}`, "relay_controller_departed", { ...who, takeover: true, takeover_confirmed: !!gone.confirmed });
    }
    // 第 74 批（D-330 第 1 条）：只是电脑都已停用、不在离开名单里（可能正在换电脑，旧律所体系也没有离开名单）——不能接手（中软那边同样不认），
    // 请他在新电脑上同步一次后由他来做；他确已离所的，接手须中软按事项处理
    if (stopped) {
      throw deny(
        `这个事项的同事之间同步由${name}管理，他的电脑都已停用：他换了电脑的，请他在新电脑上同步一次后再${what}；他已离所的，请联系中软客服处理这个事项`,
        "relay_controller_devices_stopped",
        who,
      );
    }
    if (row.removed_at || row.matter_role !== "owner") throw deny(`这个事项的同事名单由${name}管理，而他已不是负责人，现在不能${what}：请联系中软客服办理交接`, "relay_controller_not_owner", who);
    throw deny(what === "加人" || what === "移出同事" ? `这个事项的同事名单由${name}管理：请他来加人或移出` : `这个事项的同事名单由${name}管理：请他在自己的电脑上${what}`, "relay_controller_other", who);
  }

  return { rosterForView, reportHandover, noteHandoverChanged, offboardingItem, requireRelayController };
}
