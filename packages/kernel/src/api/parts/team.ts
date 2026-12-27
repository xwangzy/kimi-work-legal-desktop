/** 团队共享事项：能不能共享、同事名单、加人与移出的前置条件（V56 从 createApi 里搬出，行为不变）。 */
import { CollabScope, DomainError, type FaultCode, newId, validation } from "@zr-legal/domain";
import { unwrapMatterKey } from "@zr-legal/keys";
import { errFields, slog } from "@zr-legal/safe-log";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { directoryGated, wrappableDevices } from "../../device-directory.ts";
import { dataLevelOf } from "../../egress/gate-host.ts";
import type { Identity } from "../../identity.ts";
import { wrapForMembers } from "../../key-wrap.ts";
import { type DepartedInfo, departedMembers } from "../../services/departed.ts";
import { escrowNotSettled, escrowSettled } from "../../services/escrow.ts";
import { firmSwitch } from "../../services/firm-duties.ts";
import { governanceBody } from "../../services/firm-governance.ts";
import { normalizedBody, seatProblemOf } from "../../services/share-relay-policy.ts";
import { readRosterCache, rosterFromReply, type RosterMember, rosterOfflineCode, rosterUnsupportedCode, writeRosterCache } from "../../services/team-roster.ts";
import type { ApiContext, RosterView } from "../handlers/context.ts";

export function teamParts(cx: ApiContext) {
  const { db, config, keyctx, deps } = cx;
  /** 本批契约错误码（@zr-legal/domain FaultCode 第 73 批的五项；界面按 code 分辨，原因在 detail.reason）。 */
  function teamFault(code: Extract<FaultCode, "team_scope_unavailable" | "member_not_in_team" | "roster_unavailable" | "scope_irreversible" | "team_scope_conflict">, msg: string, status = 409, detail?: Record<string, unknown>): DomainError {
    return new DomainError(code, msg, status, detail);
  }
  /** 第 74 批安全修复 FX2（SR-P3-5）：新设为团队共享却没有给共享依据（400；detail.reason 同 code，便于界面与旧用法按 reason 判断）。 */
  function shareBasisRequired(): DomainError {
    return new DomainError("share_basis_required", "设为团队共享须同时记下共享依据：委托合同约定由本所律师团队承办、已另行告知客户并取得同意，或其他（写一句说明）", 400, { reason: "share_basis_required" });
  }

  /** 账号体系（第 44 批起）的工作空间：登录过（本机有会话）或记下过工作空间类型。旧律所体系（开通码 / 本机开发形态）不是。 */
  function accountMode(): boolean {
    return !!deps.controlPlane && !!deps.account && (!!deps.account.session() || !!deps.account.meta?.()?.workspace_kind);
  }

  /** 这台电脑的证书是谁签的（与 kernel.status.device_issuer 同一口径）。 */
  function myIssuer(): "firm_root" | "account_ca" {
    return deps.deviceShare?.issuer() ?? ((keyctx.device.cert as { issuer?: unknown }).issuer === "account_ca" ? "account_ca" : "firm_root");
  }

  /**
   * 这位成员的电脑能否接收团队共享事项：本机设备表里有至少一台在用、未墓碑的律所根签电脑（本机设备表只收律所根签的证书，
   * 账号签发钥直接登记的电脑不进表——governance.applyDirectory）；本人看这台电脑的证书。
   */
  function canReceiveOf(userId: string, id: Identity): boolean {
    if (userId === id.userId) return myIssuer() === "firm_root";
    // 第 74 批（D-313）：已离开团队的成员（签名的离开名单或同事名单）不算能接收——此后的新纪元不包给他
    if (departedNow(id).has(userId)) return false;
    // V55 G0⑧：与包密钥同一处判定——启用设备目录的租户，没进目录的电脑不算能接收
    return wrappableDevices(db, id.tenantId, [userId]).length > 0;
  }

  /**
   * 共享目录（律所自己的文件夹）同步：启用设备目录的律所不提供（V55 G0⑧ d）——目录里的段不经中继的设备核对，
   * 没有链的首同步段按成员行引导，持律所根的人离线签一台设备就能写进来。
   */
  function assertFolderSyncAllowed(id: Identity): void {
    if (firmSwitch(db, id.tenantId, "no_shared_folder_sync")) throw new DomainError("forbidden", "本所规定团队事项不走共享文件夹：请用联网同步", 403, { reason: "folder_sync_disabled" });
    if (directoryGated(db, id.tenantId)) throw new DomainError("forbidden", "本所按设备目录同步团队事项，不提供共享文件夹同步", 403, { reason: "folder_sync_disabled" });
  }

  /** 事项现有成员（按投影；没有成员链的旧路径用）。 */
  function currentMembersOf(matterId: string): string[] {
    return db.all<{ user_id: string }>(`SELECT user_id FROM matter_members WHERE matter_id = ? AND removed_at IS NULL`, [matterId]).map((r) => r.user_id);
  }

  /** 第 74 批（D-313）：本机知道的离开团队的成员（签名的设备目录 + 同事名单缓存；本人除外；services/departed.ts）。 */
  /**
   * 第 74 批（修复 FX5，A·P2-4）：本机发起的负责人转让停在“等对方同步一次”、还没交完——最近一次 matter.owner_transfer_waiting（本人记的）之后
   * 没有本人的 matter.owner_transfer（交完）；本人此刻仍是负责人、同步的管理仍在本人；对方仍在事项里且是负责人。
   * peer_synced：这台电脑已收到过对方电脑在这个事项里发出的改动（只作提示——是否交得完以中软为准，点“继续交接”时再核）。
   */
  function transferPendingOf(matterId: string, id: Identity, roster: Map<string, RosterMember> | null): { to_user: string; name: string | null; my_role_after: "editor" | "viewer"; at: string; peer_synced: boolean; departed: boolean } | null {
    const w = db.get<{ audit_event_id: number; detail_hash: string | null; created_at: string }>(
      `SELECT audit_event_id, detail_hash, created_at FROM audit_events WHERE action = 'matter.owner_transfer_waiting' AND object_kind = 'matter' AND object_id = ? AND actor_id = ? ORDER BY audit_event_id DESC LIMIT 1`,
      [matterId, id.userId],
    );
    if (!w) return null;
    // 交完（matter.owner_transfer）或本人撤销了这次交接（第 74 批 FX9：matter.owner_transfer_cancelled）之后不再算待续
    if (db.get(`SELECT 1 AS x FROM audit_events WHERE action IN ('matter.owner_transfer', 'matter.owner_transfer_cancelled') AND object_kind = 'matter' AND object_id = ? AND actor_id = ? AND audit_event_id > ?`, [matterId, id.userId, w.audit_event_id])) return null;
    // detail：{to, after}（本批起）；更早只记了对方编号
    let to = String(w.detail_hash ?? "");
    let after: "editor" | "viewer" = "editor";
    try {
      const d = JSON.parse(to) as { to?: unknown; after?: unknown };
      if (d && typeof d === "object" && typeof d.to === "string") {
        to = d.to;
        if (d.after === "viewer") after = "viewer";
      }
    } catch {
      // 旧记录：detail 就是对方编号
    }
    if (!to || to === id.userId) return null;
    if (deps.shareRelay && deps.shareRelay.controllerOf(matterId) !== id.userId) return null;
    const role = db.get<{ matter_role: string }>(`SELECT matter_role FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, to])?.matter_role;
    if (role !== "owner") return null;
    const peerSynced = !!db.get(`SELECT 1 AS x FROM sync_segments_seen s JOIN devices d ON d.device_id = s.from_device WHERE s.matter_id = ? AND d.member_id = ? LIMIT 1`, [matterId, to]);
    // 第 74 批 FX9（设计评分 P3-1）：交接对象已离开团队（签名的离开名单，或团队名单里已不在用）——这次交接作废，界面给“撤销 / 改交给…”，不再给“继续交接”
    const rm = roster?.get(to) ?? null;
    const departed = departedNow(id).has(to) || (!!roster && (!rm || rm.status !== "active"));
    return { to_user: to, name: rm?.name ?? cx.realNameOf(to, id.tenantId), my_role_after: after, at: w.created_at, peer_synced: peerSynced, departed };
  }

  function departedNow(id: Identity): Map<string, DepartedInfo> {
    return departedMembers(db, keyctx.keysDir, id.tenantId, { self: id.userId });
  }

  /**
   * 第 74 批（D-313/D-315）：这位成员确已离开（放宽类用：签名的离开名单且本机目录未过期，或他在本机设备表里的电脑全部停用）。
   * 只看同事名单（未签名）不算——名单只能收紧。
   */
  function departedConfirmed(id: Identity, userId: string): boolean {
    if (userId === id.userId) return false;
    if (departedNow(id).get(userId)?.confirmed) return true;
    const devs = db.all<{ status: string }>(`SELECT status FROM devices WHERE tenant_id = ? AND member_id = ? AND role <> 'node'`, [id.tenantId, userId]);
    return devs.length > 0 && devs.every((d) => d.status !== "active");
  }

  /**
   * 选“团队共享”的前置（D-307，契约 §2.2）：团队空间；这台电脑的证书由律所根签发；不是“客户要求不上云”（L3b）。
   * 任一不满足 → team_scope_unavailable（detail.reason：personal_workspace / workspace_unknown / device_not_confirmed / client_no_cloud）。
   * 旧律所体系（不是账号工作空间）没有个人空间之分，只核证书与 L3b。
   */
  async function assertTeamScopeAllowed(id: Identity, level: { confidentiality: string | null | undefined; consent_status: string | null | undefined }): Promise<void> {
    if (accountMode()) {
      let kind = deps.account?.meta?.()?.workspace_kind ?? null;
      if (!kind && deps.controlPlane) {
        // 还没记下工作空间类型（旧档案）：取一次本人资料补上；取不到按不知道处理
        try {
          deps.account?.noteMeta?.(await deps.controlPlane.account("GET", "/v1/auth/me"));
        } catch {
          // 见下
        }
        kind = deps.account?.meta?.()?.workspace_kind ?? null;
      }
      if (kind === "personal") throw teamFault("team_scope_unavailable", "个人空间里的事项只在你自己的电脑上：要用团队共享，请先切换到团队空间（或把个人工作室升级为团队）", 409, { reason: "personal_workspace" });
      if (kind !== "team") throw teamFault("team_scope_unavailable", "还没确认当前是团队空间：请联网后再试", 409, { reason: "workspace_unknown" });
    }
    if (myIssuer() !== "firm_root") {
      throw teamFault("team_scope_unavailable", "这台电脑还不能接收团队共享事项：请在 设置 → 团队 里申请，管理员确认后就能建团队共享事项", 409, { reason: "device_not_confirmed" });
    }
    // V55 G0⑤：持有律所根的这台电脑上，恢复份额没有分发完（或恢复过电脑、还没接回托管公钥）之前不建团队事项
    if (deps.escrow?.gate && deps.controlPlane && !escrowSettled(db, id.tenantId, keyctx.keysDir)) throw escrowNotSettled();
    // 同事的电脑：开通律所的那台报过“还没交给保管人”的，这里也不建
    if (deps.escrow?.gate && deps.firmGov && governanceBody(db, id.tenantId)?.escrow_custody === "pending" && !existsSync(join(keyctx.keysDir, "firm-root.json"))) throw escrowNotSettled(false);
    if (dataLevelOf(level.confidentiality ?? "normal", level.consent_status ?? null) === "L3b") {
      throw teamFault("team_scope_unavailable", "客户要求不上云的事项不能设为团队共享：同事之间同步要经中软转送加密内容，与客户的要求不符", 409, { reason: "client_no_cloud" });
    }
  }

  /** matters.create 的 members 参数（契约 §2.2）：[{ user_id, matter_role: editor | viewer }]；去重、去掉本人（本人是负责人）。 */
  function teamMembersParam(raw: unknown, id: Identity): { user_id: string; matter_role: "editor" | "viewer" }[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw validation("members 须为数组：[{ user_id, matter_role }]");
    if (raw.length > 100) throw validation("一次至多加 100 位同事");
    const out = new Map<string, "editor" | "viewer">();
    for (const x of raw) {
      const uid = (x as { user_id?: unknown })?.user_id;
      const role = (x as { matter_role?: unknown })?.matter_role ?? "editor";
      if (typeof uid !== "string" || !/^usr_[A-Za-z0-9_-]{1,120}$/.test(uid)) throw validation("members 里的 user_id 不合法");
      if (role !== "editor" && role !== "viewer") throw validation("members 里的 matter_role 须为 editor（一起办）或 viewer（只看）");
      if (uid === id.userId) continue;
      out.set(uid, role);
    }
    return [...out].map(([user_id, matter_role]) => ({ user_id, matter_role }));
  }

  /** 第 74 批（D-320）：删除事项后等中软删副本的最长时间（之后在后台继续、结果到了补发回执）；用例可调。 */
  const REMOTE_DELETE_WAIT_MS = Math.min(60_000, Math.max(0, Number(config.env.ZR_REMOTE_DELETE_WAIT_MS ?? 10_000) || 0));

  /** team.refresh_share_state 的节流：距上次由这里发起的同步不足此间隔不再同步（例行同步不计；缺省 60 秒；用例可调短，至少 1 秒）。 */
  const SHARE_REFRESH_MIN_MS = Math.min(600_000, Math.max(1_000, Number(config.env.ZR_SHARE_REFRESH_MS ?? 60_000) || 60_000));

  /** 同事名单在内存里的一份（最近一次成功取到或读到的缓存）。 */

  /** 本机缓存的名单（内存优先，其次磁盘；没有 = null）。 */
  function cachedRoster(id: Identity): { fetched_at: string; members: RosterMember[] } | null {
    if (cx.rosterMem && cx.rosterMem.tid === id.tenantId) return { fetched_at: cx.rosterMem.fetched_at, members: cx.rosterMem.members };
    const c = readRosterCache(keyctx.keysDir, id.tenantId);
    if (!c) return null;
    cx.rosterMem = { tid: id.tenantId, at: 0, fetched_at: c.fetched_at, members: c.members, live: false };
    return { fetched_at: c.fetched_at, members: c.members };
  }

  /**
   * 同事名单（契约 §2.1）：经出站闸门调 GET /v1/team/roster；maxAgeMs 内取过的直接用。连不上 → 本机缓存（available:false, reason:offline）；
   * 个人空间 → personal_workspace；旧律所体系、旧云端、闸门没放行这条路径 → not_supported。会话失效等其它失败照常抛出（账号层已提示重新登录）。
   */
  async function loadRoster(id: Identity, maxAgeMs: number): Promise<RosterView> {
    if (!accountMode() || !deps.controlPlane) return { available: false, reason: "not_supported", members: [], fetched_at: null };
    if (deps.account?.meta?.()?.workspace_kind === "personal") return { available: false, reason: "personal_workspace", members: [], fetched_at: null };
    if (cx.rosterMem && cx.rosterMem.tid === id.tenantId && cx.rosterMem.live && Date.now() - cx.rosterMem.at < maxAgeMs) return { available: true, members: cx.rosterMem.members, fetched_at: cx.rosterMem.fetched_at };
    const offline = (code: string): RosterView => {
      slog.event("KERNEL_TEAM_ROSTER", { outcome: "cache_used", reason: code });
      const c = cachedRoster(id);
      return { available: false, reason: "offline", members: c?.members ?? [], fetched_at: c?.fetched_at ?? null };
    };
    // 云端答了 /v1/meta 而没有这项能力：旧云端（取不到 /v1/meta 不算——照常去取，失败再按连不上）
    const fs = (await deps.account?.features?.().catch(() => null)) ?? null;
    if (fs && !fs.includes("team_roster")) return { available: false, reason: "not_supported", members: [], fetched_at: null };
    let raw: Record<string, unknown>;
    try {
      raw = await deps.controlPlane.account("GET", "/v1/team/roster");
    } catch (e) {
      const code = String((e as { code?: unknown })?.code ?? (e as Error)?.message ?? "error");
      if (code === "team_only") return { available: false, reason: "personal_workspace", members: [], fetched_at: null };
      if (rosterUnsupportedCode(code)) return { available: false, reason: "not_supported", members: [], fetched_at: null };
      if (rosterOfflineCode(code)) {
        slog.event("KERNEL_TEAM_ROSTER", { outcome: "fetch_failed", reason: /^[a-z0-9_]{1,60}$/.test(code) ? code : "other" });
        return offline(/^[a-z0-9_]{1,60}$/.test(code) ? code : "other");
      }
      return cx.accountCp(() => Promise.reject(e));
    }
    const members = rosterFromReply(raw, id.tenantId);
    if (!members) {
      slog.event("KERNEL_TEAM_ROSTER", { outcome: "invalid" });
      return offline("invalid");
    }
    const at = new Date();
    cx.rosterMem = { tid: id.tenantId, at: at.getTime(), fetched_at: at.toISOString(), members, live: true };
    // 第 74 批（QB-5）：名单显示本人“有名额”而本机还没有席位令牌（管理员刚分配）——立即再取一次席位，不等下一次同步
    if (members.find((m) => m.user_id === id.userId)?.seat === true && deps.governance?.mode === "control_plane" && !deps.governance.seatToken()) void deps.controlPlane?.seatHint?.().catch(() => false);
    try {
      writeRosterCache(keyctx.keysDir, id.tenantId, members, at);
    } catch (e) {
      slog.event("KERNEL_TEAM_ROSTER", { outcome: "cache_failed", ...errFields(e) });
    }
    return { available: true, members, fetched_at: cx.rosterMem.fetched_at };
  }

  /**
   * 加人 / 建团队事项时核对名单用（契约 §2.2、§2.4）：账号工作空间里必须能拿到名单（现取，连不上用缓存）；缓存也没有 → roster_unavailable。
   * 旧律所体系返回 null（照旧不核对名单——旧体系没有云端名单）。
   */
  async function rosterForMutation(id: Identity): Promise<Map<string, RosterMember> | null> {
    if (!accountMode()) return null;
    const r = await loadRoster(id, 30_000);
    if (!r.available && r.reason === "personal_workspace") throw teamFault("team_scope_unavailable", "个人空间里没有同事可加：要用团队共享，请先切换到团队空间", 409, { reason: "personal_workspace" });
    if (!r.available && (r.reason === "not_supported" || r.members.length === 0)) {
      throw teamFault(
        "roster_unavailable",
        r.reason === "not_supported" ? "云端暂时取不到同事名单（服务还没升级）：请稍后再试，仍不行请联系中软客服" : "连不上云端，这台电脑上也还没有同事名单：联网后再加同事",
        r.reason === "not_supported" ? 409 : 503,
        { reason: r.reason },
      );
    }
    return new Map(r.members.map((m) => [m.user_id, m]));
  }

  /** 名单里在用的成员（不在名单或已停用 / 移出 / 离开 → member_not_in_team）。 */
  function requireRosterActive(roster: Map<string, RosterMember>, userId: string): RosterMember {
    const m = roster.get(userId);
    if (!m) throw teamFault("member_not_in_team", "这位不在团队同事名单里：只能加团队里的同事", 409, { user_id: userId, reason: "not_in_roster" });
    if (m.status !== "active") throw teamFault("member_not_in_team", `${m.name}已不在团队里（${m.status === "disabled" ? "已停用" : "已离开团队"}）：不能加进事项`, 409, { user_id: userId, reason: m.status });
    return m;
  }

  /** 本机记下这位成员（用户与律所成员行）；有名单里的真实姓名就写真实姓名（原先写成编号，界面显示的是编号）。 */
  function noteMemberUser(id: Identity, userId: string, name: string | null): void {
    if (name) db.run(`INSERT INTO users (user_id, tenant_id, display_name) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name`, [userId, id.tenantId, name]);
    else db.run(`INSERT OR IGNORE INTO users (user_id, tenant_id, display_name) VALUES (?,?,?)`, [userId, id.tenantId, userId]);
    db.run(`INSERT OR IGNORE INTO memberships (membership_id, tenant_id, user_id, role) VALUES (?,?,?,'lawyer')`, [newId("membership"), id.tenantId, userId]);
  }

  /**
   * 不在成员链上的加人（第 12 批之前的口径：测试里的旧客户端、或私有事项）：写成员行（曾墓碑的复活须显式授权动作），
   * 用本机当前纪元的事项密钥给对方在用设备补包裹。在调用方的事务里执行；返回包了几台。
   */
  function addMemberRows(id: Identity, matterId: string, userId: string, matterRole: string): { epoch: number; wrapped: number } {
    const epoch = cx.currentMatterEpoch(db, matterId);
    const devices = wrappableDevices(db, id.tenantId, [userId]);
    const rowLamport = cx.nextMemberLamport(db, matterId);
    db.run(
      `INSERT INTO matter_members (matter_id, user_id, matter_role, added_by, removed_at, removed_lamport, author_device, row_lamport)
       VALUES (?,?,?,?,NULL,NULL,?,?)
       ON CONFLICT(matter_id, user_id) DO UPDATE SET matter_role = excluded.matter_role, removed_at = NULL, removed_lamport = NULL,
         -- 移出后加回：加入时刻刷新，导出按水位才会再带上这一行（第 11 批复核 S11B 既有缺陷：否则对端一直停在“已移出”）
         added_at = excluded.added_at,
         author_device = excluded.author_device, row_lamport = excluded.row_lamport`,
      [matterId, userId, matterRole, id.userId, keyctx.device.deviceId, rowLamport],
    );
    if (devices.length > 0) {
      // 解出当前纪元事项密钥（本机设备包裹行），为对方每台 active 设备补包裹
      const myWrapped = db.get<{ wrapped_key: string }>(`SELECT wrapped_key FROM matter_keys WHERE matter_id = ? AND epoch = ? AND wrapped_for = ?`, [matterId, epoch, keyctx.device.deviceId]);
      if (!myWrapped) throw new DomainError("internal", "这台电脑还没拿到这个事项的最新内容，暂时不能加人：同步一次后再试", 500, { reason: "own_wrap_missing" });
      const matterKey = unwrapMatterKey(myWrapped.wrapped_key, keyctx.device.keys.encPrivateKeyPem);
      for (const d of wrapForMembers(db, id.tenantId, [userId], matterKey)) {
        db.run(`INSERT OR IGNORE INTO matter_keys (matter_id, epoch, wrapped_for, wrapped_key) VALUES (?,?,?,?)`, [matterId, epoch, d.device_id, d.wrapped_key]);
      }
    }
    return { epoch, wrapped: devices.length };
  }

  /** 加人结果的一句律师话（契约 §2.4、D-310 用语；律师层不讲中继、证书、密钥）。 */
  function memberAddedText(name: string, wrapped: number, canReceive: boolean, matterId: string): string {
    const team = db.get<{ collab_scope: string }>(`SELECT collab_scope FROM matters WHERE matter_id = ?`, [matterId])?.collab_scope === CollabScope.team;
    if (!team) return `已把${name}加进这个事项（这个事项只在你的电脑上：改为团队共享后他才会收到）`;
    if (!canReceive) return `已把${name}加进这个事项。他的电脑还不能接收：请他在 设置 → 团队 里申请，管理员确认后自动收到`;
    const s = syncStateOf(matterId, true);
    if ((s === "not_configured" || s === "not_allowed") && !config.syncShareDir) return `已把${name}加进这个事项。所内开通同事之间同步后，他才会收到`;
    return wrapped > 0 ? `已把${name}加进这个事项：同步后他的电脑就能打开` : `已把${name}加进这个事项：他的电脑下次同步时收到`;
  }

  /**
   * 同事之间同步的状态（契约 §2.3 sync）：not_configured（没配中继）/ not_allowed（所内还没开通，如实，不再折成“不知道”）/
   * unreachable（最近一次收发连不上）/ pending（这个事项有还没发出的内容）/ ok / unknown（退出模式等）。
   */
  function syncStateOf(matterId: string, team: boolean): "ok" | "not_configured" | "not_allowed" | "unreachable" | "pending" | "unknown" | "no_seat" | "removed" | "expired" | "deleted" | "copy_missing" {
    const sr = deps.shareRelay;
    if (!sr) return "not_configured";
    // 第 74 批（D-320）：负责人已删除这个团队共享事项（中软上的副本已删）
    if (team && matterId && sr.deletedByOwner(matterId)) return "deleted";
    // 第 73 批（P2-2）：负责人已把本机移出这个团队共享事项
    if (team && matterId && sr.removedFrom(matterId)) return "removed";
    // 第 74 批（D-330）：中软上的副本被异常删除（原因未确认）——照常可写，同步按退避重试
    if (team && matterId && sr.relayCopyMissing(matterId)) return "copy_missing";
    const st = sr.status() as { blocked: string | null; policy_fallback?: boolean; policy_fallback_reason?: string | null; push_last_ok_at?: string | null; push_last_error?: string | null; push_last_error_at?: string | null; pull_last_ok_at?: string | null; pull_last_error?: string | null; pull_last_error_at?: string | null };
    if (st.blocked === "not_configured") return "not_configured";
    // 第 73 批（W3 提请，03 第四行）：律所规则过期 / 没收到而回退（不是所内没开通）→ unknown；只有真正没开通才回 not_allowed
    // 第 74 批（D-319，A7 K-1）：本所规则过期（过期前最后一份允许同事之间同步）→ expired，界面如实写“请管理员续期”（原来是没有说明的 unknown）
    if (st.blocked === "not_allowed") {
      if (!st.policy_fallback) return "not_allowed";
      return st.policy_fallback_reason === "expired" && normalizedBody(deps.governance?.latestPolicyDoc()?.body ?? null)?.share_relay === "allow" ? "expired" : "unknown";
    }
    if (st.blocked) return "unknown";
    // 第 73 批（P2-1）：没有席位——申领同事之间同步的凭据被拒（credential_no_seat），或控制面同步时席位一步答 no_seat 而本机没有席位令牌
    // 管理员释放 / 收回了名额（seat_revoked）同样按没有席位说（11-27 实拍：原来只认 no_seat，显示“暂时连不上”）
    if (seatProblemOf(sr.credentialError(), deps.controlPlane?.lastSync?.steps.seat, !!deps.governance?.seatToken())) return "no_seat";
    const failedAfterOk = (err: string | null | undefined, errAt: string | null | undefined, okAt: string | null | undefined) => !!err && !!errAt && (!okAt || errAt > okAt) && /timeout|connect|unreachable|gate_|tls_|http_5\d\d|relay_error|credential_/.test(err);
    if (failedAfterOk(st.push_last_error, st.push_last_error_at, st.push_last_ok_at) || failedAfterOk(st.pull_last_error, st.pull_last_error_at, st.pull_last_ok_at)) return "unreachable";
    // 团队共享事项：有还没发出的段（退避 / 卡住），或这台电脑还没经中继收发过它（刚建、刚转成团队共享）
    if (team && (db.get(`SELECT 1 AS x FROM relay_outbox WHERE matter_id = ?`, [matterId]) || !db.get(`SELECT 1 AS x FROM relay_matters WHERE matter_id = ?`, [matterId]))) return "pending";
    return "ok";
  }

  return { teamFault, shareBasisRequired, accountMode, myIssuer, canReceiveOf, assertFolderSyncAllowed, currentMembersOf, transferPendingOf, departedNow, departedConfirmed, assertTeamScopeAllowed, teamMembersParam, REMOTE_DELETE_WAIT_MS, SHARE_REFRESH_MIN_MS, cachedRoster, loadRoster, rosterForMutation, requireRosterActive, noteMemberUser, addMemberRows, memberAddedText, syncStateOf };
}
