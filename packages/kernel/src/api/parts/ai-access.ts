/** 能不能用 AI、本机的授权与告知、数据发往哪里、共享依据（V56 从 createApi 里搬出，行为不变）。 */
import { CollabScope, validation } from "@zr-legal/domain";
import { pendingBasisLabels } from "@zr-legal/egress";
import { canonicalJson } from "@zr-legal/keys";
import { isTransientCpCode, seatBlockReason } from "../../account-session.ts";
import { dataLevelOf, parseBasis } from "../../egress/gate-host.ts";
import type { Identity } from "../../identity.ts";
import { AI_NOTICE_VERSION, AI_SUBPROCESSORS, AUTHORIZATION_AUDIT_ACTION, authorizationHistory, BASIS_SOURCES, type BasisSource, type DataFlowEntry, dataFlowsFor, type ExternalReach, normalizeRef, noticeCovered, noticeVersionFor, subprocessorsFor } from "../../services/ai-authorization.ts";
import { type AiBlock, type AiBlockCode, aiBlockOf, isBasisBlock, matterBlock } from "../../services/ai-block.ts";
import { assertLocalRun } from "../../services/run-ownership.ts";
import { currentShareBasis, normalizeShareBasis, SHARE_BASIS_AUDIT_ACTION, shareBasisAuditDetail, shareBasisHistory, type ShareBasisInput, type ShareBasisView, shareBasisViewOf } from "../../services/share-basis.ts";
import type { ApiContext } from "../handlers/context.ts";
import { audit } from "../model.ts";

export function aiAccessParts(cx: ApiContext) {
  const { db, config, keyctx, deps } = cx;
  /** 模型推理的阻断原因（与闸门、宿主、内核前置检查同一口径；规则在 services/ai-block.ts）；没有阻断返回 null。估价与发起共用（复核 C-B13）。 */
  function modelBlockOf(matter: any): { code: AiBlockCode; reason: string } | null {
    return matterBlock(matter, pendingBasisLabels(matter.basis), {
      // 律所策略（阶段 6：控制面下发、放宽须管理员设备签名；开发形态为本机配置项，D-17）
      l3aAllowed: deps.governance ? deps.governance.l3aStandardAllowed() : config.env.ZR_FIRM_L3A_STANDARD_MODEL === "allow",
      seat:
        deps.governance?.mode === "control_plane" && !deps.governance.seatToken()
          ? () => {
              // 第 74 批（QB-5）：顺带立即再取一次席位（不等；节流 10 秒）——管理员刚分配了名额，律师再点一次即可发起
              void deps.controlPlane?.seatHint?.().catch(() => false);
              // 第 55 批 K3：席位用完 / 被收回时说清找谁、做什么（原因码取最近一次同步“取席位令牌”那一步）
              return seatBlockReason(deps.controlPlane?.lastSync?.steps?.seat ?? null, deps.controlPlane?.clientOutdated() ?? null);
            }
          : null,
    });
  }
  const modelBlockReason = (matter: any): string | null => modelBlockOf(matter)?.reason ?? null;
  /** 阻断原因的类别（第 48 批）：只有依据没记齐能靠律师记录客户授权解决（consent）；其余是 policy。 */
  function modelBlockKind(matter: any): "consent" | "policy" | null {
    const b = modelBlockOf(matter);
    return b ? (isBasisBlock(b.code) ? "consent" : "policy") : null;
  }
  /** 给界面的“现在为什么不能用 AI”（V55 恢复第 6 项）：事项、这台电脑、账号与额度、断网，一处算出。 */
  function aiBlockFor(matterId: string): AiBlock | null {
    const m = db.get<any>(`SELECT * FROM matters WHERE matter_id = ?`, [matterId]);
    if (!m) return null;
    const viaGateway = m.model_endpoint === "standard";
    const last = deps.controlPlane?.lastSync ?? null;
    const step = (last?.steps.register ?? "").replace(/^error:/, "");
    // 最近一次同步连不上，且之后没有别的请求成功过
    const offline = viaGateway && !!last && isTransientCpCode(step) && !((deps.controlPlane?.cachedQuota()?.at ?? 0) > Date.parse(last.at));
    return aiBlockOf({ matter: modelBlockOf(m), exit: deps.governance?.exitMode()?.code ?? null, hint: cx.launchHintOf(viaGateway), offline });
  }

  /**
   * 律师本人的 AI 辅助授权设置（迁移 0070、0072）：委托合同是否通常含使用 AI 辅助与次处理者的条款、常用条款出处。
   * 第 51 批（D-216）起只用于预填出处，不再替新事项自动记录；随附当前的 AI 次处理者清单（界面据此告知客户）。
   */
  function aiAuthorizationOf(
    tenantId: string,
    userId: string,
    matter: { matter_id: string; collab_scope: string } | null = null,
  ): { engagement_terms: boolean; default_ref: string | null; updated_at: string | null; subprocessors: { version: string; items: readonly { name: string; role: string }[] }; scope?: string; data_flows?: DataFlowEntry[]; share_basis?: ShareBasisView | null } {
    const r = db.get<{ engagement_terms: number; default_ref: string | null; updated_at: string }>(
      `SELECT engagement_terms, default_ref, updated_at FROM user_ai_authorization WHERE tenant_id = ? AND user_id = ?`,
      [tenantId, userId],
    );
    const base = { engagement_terms: r?.engagement_terms === 1, default_ref: r?.default_ref ?? null, updated_at: r?.updated_at ?? null };
    // 第 73 批（P2-3）：给了事项时按事项范围给次处理者清单与数据去向（团队共享事项：同事电脑上也有、中软保存加密副本）
    if (!matter) return { ...base, subprocessors: AI_SUBPROCESSORS };
    // 第 74 批（D-324）：团队共享事项另带共享依据（授权卡“选团队共享时已发生”一段的一行；不是 AI 授权的一部分）
    const sb = shareBasisOf(matter.matter_id, matter.collab_scope, { tenantId, userId });
    return { ...base, subprocessors: subprocessorsFor(matter.collab_scope, externalReach(tenantId, userId)), scope: matter.collab_scope, data_flows: dataFlowsOf(matter.matter_id, matter.collab_scope), ...(sb ? { share_basis: sb.current } : {}) };
  }

  /**
   * 这台电脑现在够得着、会收到事项内容的外部服务（V56 D-513）：云端专业数据库（控制面给了数据源；还没取到额度视图时按够得着算，保守）、
   * 律师连好的本所订阅数据库。通用办公不挂事项、不收案卷（D-379 事项成果做 PPT 未开放），不算在内。授权卡只列够得着的服务方。
   */
  function externalReach(tenantId: string, userId: string): ExternalReach {
    const cp = deps.controlPlane;
    const view = cp?.cachedQuota()?.view as { research?: { sources?: unknown } } | undefined;
    const research = !!cp && (!view || (Array.isArray(view.research?.sources) && view.research.sources.length > 0));
    const prodb = (deps.prodb?.()?.connectedSources() ?? []).length > 0;
    void tenantId;
    void userId;
    return { research, prodb, office: false };
  }

  /** 事项的数据去向（P2-3）：团队共享事项带“本所同事 n 人”（除本人外在册的事项成员，不含节点服务成员）。 */
  function dataFlowsOf(matterId: string, scope: string | null | undefined): DataFlowEntry[] {
    // 用 AI 时的去向按事项的模型端点与数据级别（on_ai_use）；同事电脑、中软加密副本是团队共享就已发生的（on_team_share）
    const m = db.get<{ model_endpoint: string; confidentiality: string; consent_status: string }>(`SELECT model_endpoint, confidentiality, consent_status FROM matters WHERE matter_id = ?`, [matterId]);
    const ai = m ? { endpoint: m.model_endpoint, level: dataLevelOf(m.confidentiality, m.consent_status) } : null;
    if (scope !== CollabScope.team) return dataFlowsFor(scope, null, ai);
    const n = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM matter_members WHERE matter_id = ? AND removed_at IS NULL AND user_id <> ? AND user_id <> 'node_service'`, [matterId, keyctx.device.cert.memberId])?.n ?? 0;
    return dataFlowsFor(scope, n, ai);
  }

  /**
   * 第 74 批 FX4（P0-1）：执行类入口（重新运行、继续 / 回答、批准、取消、人工对账、追问）只受理这台电脑发起的任务；
   * 同事电脑上发起的任务只读，回明确的拒绝（谁的任务、到哪台电脑上操作）。
   */
  function ownRun(run: { run_id: string; created_by: string }, id: Identity): void {
    assertLocalRun(db, run, keyctx.device.deviceId, id.userId, (u) => cx.personNameOf(u, id.tenantId));
  }

  /** 第 74 批：同事电脑上写的去向记录——发起那个任务的同事（显示“某某的任务”）。 */
  function foreignByName(runId: string | null): string | null {
    if (!runId) return null;
    const by = db.get<{ created_by: string }>(`SELECT created_by FROM runs WHERE run_id = ?`, [runId])?.created_by;
    return by ? cx.personNameOf(by) : null;
  }

  /**
   * 第 74 批（D-324）：团队共享事项的共享依据——当前一条（没有为 null）与历史（新的在前），记录人按成员姓名。
   * 只有团队共享事项有这一项（个人事项返回 undefined，界面不出现）。
   */
  function shareBasisOf(matterId: string, scope: string | null | undefined, id?: Identity): { current: ShareBasisView | null; history: ShareBasisView[] } | undefined {
    if (scope !== CollabScope.team) return undefined;
    // 记录人姓名：同事名单里的姓名优先（同事电脑上的用户行可能只有编号式的名字，11-28 实拍），只读本机缓存、不联网
    const history = shareBasisHistory(db, matterId).map((r) => shareBasisViewOf(r, (u) => cx.personNameOf(u, id?.tenantId)));
    return { current: history[0] ?? null, history };
  }

  /** 共享依据入参（没有缺省：不给依据或依据不在三项之内即拒绝；“其他”须写说明）。 */
  function shareBasisParam(v: unknown): ShareBasisInput {
    const n = normalizeShareBasis(v);
    if (!n.ok) throw validation(n.message, { reason: "share_basis_invalid" });
    return n.value;
  }

  /** 记下共享依据的签名审计（事项操作记录：依据类型明文，说明与出处只记摘要）。在写入共享依据的事务之后调用。 */
  function auditShareBasis(id: Identity, matterId: string): void {
    const cur = currentShareBasis(db, matterId);
    if (cur) audit(db, id, SHARE_BASIS_AUDIT_ACTION, "matter", matterId, shareBasisAuditDetail(cur), keyctx);
  }

  /** 律师本人看过的“首次使用 AI 数据去向告知”版本（迁移 0072）。 */
  function aiNoticeOf(tenantId: string, userId: string): { version: string; acked_version: string | null; acked_at: string | null; needs_ack: boolean; subprocessors: typeof AI_SUBPROCESSORS } {
    const r = db.get<{ version: string; acked_at: string }>(`SELECT version, acked_at FROM user_ai_notice WHERE tenant_id = ? AND user_id = ?`, [tenantId, userId]);
    return { version: AI_NOTICE_VERSION, acked_version: r?.version ?? null, acked_at: r?.acked_at ?? null, needs_ack: r?.version !== AI_NOTICE_VERSION, subprocessors: AI_SUBPROCESSORS };
  }

  /**
   * 四项依据的记录（第 51 批，D-216；替换第 48 批的 basisSourceFrom）：来源类型 + 可核对的出处 + 记录时告知的次处理者清单版本。
   * 失败关闭：
   *  - 委托/保密授权还是“待确认”时不记来源，三列都记 NULL（“不适用”可以记：逐项记录里律师标了不适用，仍要写依据出处）；
   *  - D-225：三种来源一律须有本次给出的出处（逐项记录 confirmed 也要）；内核不再自动套用律师的常用出处——
   *    常用出处只在界面预填，每个事项仍由律师看到并点确认；
   *  - 出处至多 200 字；记来源时写当前的次处理者清单版本。
   * 返回 null 表示不记来源（调用方同时清空出处与版本）。
   */
  function basisRecordFrom(
    v: unknown,
    refRaw: unknown,
    basisJson: string | null,
    id: { tenantId: string; userId: string },
    scope: string | null | undefined,
  ): { source: BasisSource; ref: string; notice: string } | null {
    if (v === undefined || v === null || v === "") return null;
    if (!(BASIS_SOURCES as readonly unknown[]).includes(v)) throw validation(`basis_source 须为 ${BASIS_SOURCES.join(" / ")}`);
    const r = normalizeRef(refRaw, "授权依据的出处");
    if (!r.ok) throw validation(r.message);
    const eng = basisJson ? parseBasis(basisJson)?.engagement : undefined;
    if (eng !== "confirmed" && eng !== "not_applicable") return null;
    const source = v as BasisSource;
    const ref = r.value;
    if (!ref) {
      if (source === "separate_consent") throw validation("请写明客户书面同意的出处，例如日期与方式");
      if (source === "engagement_terms") throw validation("请写明授权依据的出处：委托合同名称或编号、条款号");
      throw validation("逐项记录同样须写明授权依据的出处：委托合同条款或客户书面同意的日期与方式");
    }
    // 按事项范围记次处理者清单版本（第 74 批 D-323：团队共享与只有我已是同一份）
    return { source, ref, notice: noticeVersionFor(scope, externalReach(id.tenantId, id.userId)) };
  }

  /**
   * 授权记录留痕（D-225）：每次记录或重新确认客户授权，追加一条签名审计事件，detail 列存规整 JSON 明文——
   * 依据类型、出处原文（≤200 字）、次处理者清单版本、四项；记录人与时间即审计行的 actor_id 与 created_at。
   * 出处是“委托合同第 X 条”这类文字，不是案件内容，可以明文留存；审计表只增不改（随签名链、事项同步与归档 ledger 一起走）。
   */
  function auditAuthorization(id: Identity, matterId: string, rec: { source: BasisSource; ref: string; notice: string }, basisJson: string | null, scope: string | null | undefined, recordId: string | null = null): void {
    // 第 73 批（P2-3）：授权记录里落下记录时的事项范围与数据去向（团队共享事项：同事电脑、中软加密副本）
    // 第 74 批（FX5）：团队共享事项另带同时写下的签名授权记录编号（授权历史按它去重：同一次记录不在同事电脑上出现两次）
    const detail = canonicalJson({ v: 1, basis_source: rec.source, basis_ref: rec.ref, basis_notice_version: rec.notice, basis: parseBasis(basisJson), scope: scope === CollabScope.team ? "team" : "personal", data_flows: dataFlowsOf(matterId, scope), ...(recordId ? { record_id: recordId } : {}) });
    audit(db, id, AUTHORIZATION_AUDIT_ACTION, "matter", matterId, detail, keyctx);
  }

  /** 事项的授权记录历史（D-225；新的在前）：从审计事件读明文，记录人按成员姓名。 */
  function authorizationHistoryOf(matterId: string, scope: string | null | undefined): { basis_source: string; basis_ref: string; basis_notice_version: string; current_version: boolean; scope: string | null; data_flows: DataFlowEntry[] | null; recorded_by: string | null; recorded_at: string }[] {
    return authorizationHistory(db, matterId).map((r) => ({
      basis_source: r.basis_source,
      basis_ref: r.basis_ref,
      basis_notice_version: r.basis_notice_version,
      // 第 74 批（D-323）：当前清单覆盖得了的旧版本（旧团队清单）同样算当前
      current_version: noticeCovered(r.basis_notice_version),
      scope: r.scope,
      data_flows: r.data_flows,
      // 第 74 批（D9）：同事电脑上记录人按同事名单取姓名（D6 实拍“u00d9f7记录”）
      recorded_by: cx.personNameOf(r.recorded_by_id),
      recorded_at: r.recorded_at,
    }));
  }

  return { modelBlockReason, modelBlockKind, aiBlockFor, aiAuthorizationOf, externalReach, dataFlowsOf, ownRun, foreignByName, shareBasisOf, shareBasisParam, auditShareBasis, aiNoticeOf, basisRecordFrom, auditAuthorization, authorizationHistoryOf };
}
