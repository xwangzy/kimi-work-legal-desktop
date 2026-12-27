/** 谁来核对、谁能签发、交给谁（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError, forbidden, validation } from "@zr-legal/domain";
import type { KernelDb } from "../../db.ts";
import type { Identity } from "../../identity.ts";
import { checklistSkillFor } from "../../services/doc-type.ts";
import { sendsOf, summarizeEgress } from "../../services/egress-summary.ts";
import { deriveReviewFlow, isTeamMatter, SIGN_ROLES } from "../../services/review-flow.ts";
import { skillSignChecks } from "../../skills-bundle.ts";
import type { ApiContext } from "../handlers/context.ts";
import { parseJson } from "../model.ts";

export function reviewPeopleParts(cx: ApiContext) {
  const { db, egress, deps } = cx;
  /** 成果所属任务的方法与“你来核对”清单（v9.2 §4.4；Y4 §5 D-3）：复核页显示与签发记录同一份。 */
  function lawyerChecklistOf(runId: string | null, art?: { matter_id: string; filename: string }): { skillId: string | null; items: string[] } {
    let skillId: string | null = null;
    if (runId) {
      const r = db.get<{ scenario: string; input_snapshot: string | null }>(`SELECT scenario, input_snapshot FROM runs WHERE run_id = ?`, [runId]);
      const snap = parseJson<any>(r?.input_snapshot ?? "{}", {});
      skillId = typeof snap.skill === "string" ? snap.skill : r?.scenario === "s1.contract_review" ? "contract-review" : r?.scenario === "s1b.draft_compare" ? "redraft-review" : null;
    }
    const sk = deps.skills;
    // 不是任务写出来的（自己起草、同事传来的）：按文书名称找同一套自查项（V56 产品评审 S11）
    if (!skillId && art) {
      const m = db.get<{ stance: string | null; stage: string | null }>(`SELECT stance, stage FROM matters WHERE matter_id = ?`, [art.matter_id]);
      skillId = checklistSkillFor(art.filename, /用人单位|劳动者/.test(m?.stance ?? "") && m?.stage === "arbitration");
    }
    return { skillId, items: skillId && sk?.ok ? skillSignChecks(sk.dir, skillId) : [] };
  }

  function egressSummaryOf(runId: string): Record<string, unknown> {
    const recs = egress.listRecords({ runId });
    const totalChars = recs.reduce((n, r) => n + r.chars, 0);
    const sends = sendsOf(summarizeEgress(db, runId));
    return {
      records: recs.length,
      external_sends: sends,
      total_chars: totalChars,
      note: sends === 0 ? "本任务没有向这台电脑之外发送任何内容" : `本任务发出 ${sends} 次，逐条看“数据去向”`,
    };
  }

  function requireIssuerRole(db2: KernelDb, matterId: string, id: Identity): string {
    // 第 74 批：已被移出的成员不能签发（原来没看 removed_at）
    const row = db2.get<{ matter_role: string }>(`SELECT matter_role FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, id.userId]);
    const role = row?.matter_role;
    if (!role) throw forbidden("你不是该事项成员");
    if (!["owner", "issuer"].includes(role)) throw forbidden("签发需要事项签发人/负责人角色（经办律师可申请签发）");
    return role;
  }

  /** 第 74 批（D-327）：复核进度里写同事姓名前把名单取一次（两分钟内取过的直接用；连不上用缓存；都没有也不挡）。 */
  async function warmRoster(id: Identity): Promise<void> {
    try {
      await cx.loadRoster(id, 120_000);
    } catch {
      cx.cachedRoster(id);
    }
  }

  /** 第 74 批（D-327）：本人此刻在这个事项里是不是负责人或可签发（不抛错）。 */
  function issuerNow(matterId: string, id: Identity): boolean {
    try {
      requireIssuerRole(db, matterId, id);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 第 74 批（D-327）：团队共享事项的复核人候选——本事项在册的负责人与可签发成员（已离开团队的不算），负责人在前。
   * 名字取同事名单（缓存），再取本机记的姓名；取不到为 null（界面写“本所同事”）。
   */
  function reviewCandidates(matterId: string, id: Identity): { user_id: string; name: string | null; role: string; is_me: boolean }[] {
    const roster = cx.cachedRoster(id)?.members ?? [];
    const left = new Set(roster.filter((m) => m.status !== "active").map((m) => m.user_id));
    return db
      .all<{ user_id: string; matter_role: string }>(
        `SELECT user_id, matter_role FROM matter_members WHERE matter_id = ? AND removed_at IS NULL AND matter_role IN ('owner','issuer')
          ORDER BY CASE matter_role WHEN 'owner' THEN 0 ELSE 1 END, added_at, user_id`,
        [matterId],
      )
      .filter((r) => r.user_id !== "node_service" && !left.has(r.user_id))
      .map((r) => ({ user_id: r.user_id, name: cx.realNameOf(r.user_id, id.tenantId), role: r.matter_role, is_me: r.user_id === id.userId }))
      // 缺省交给别人签：起草的人自己签，等于没有第二双眼睛
      .sort((a, b) => Number(a.is_me) - Number(b.is_me));
  }

  /**
   * V56（D-523）：这一版是不是签发人自己在“送给他签的那一版”上改出来的（多半只是接受了同事的修改）。
   * 是的话缺省仍由他签——原来缺省交给别人，签发人得先把稿子“送给自己”再签。
   */
  function carriedToMe(art: { artifact_version_id: string; matter_id: string; status: string }, id: Identity): boolean {
    if (art.status !== "draft" || !issuerNow(art.matter_id, id)) return false;
    type V = { artifact_version_id: string; matter_id: string; sha256: string; status: string; baseline_id: string | null; created_by: string };
    const at = (x: string | null): V | undefined => (x ? db.get<V>(`SELECT artifact_version_id, matter_id, sha256, status, baseline_id, created_by FROM artifact_versions WHERE artifact_version_id = ? AND matter_id = ?`, [x, art.matter_id]) : undefined);
    for (let v = at(art.artifact_version_id), n = 0; v && n < 20 && v.created_by === id.userId; n++) {
      v = at(v.baseline_id);
      if (!v || v.status !== "pending_review") continue;
      const f = deriveReviewFlow(cx.chainDeps(id), v);
      return f.assignee_id === id.userId && f.submitted_by !== id.userId;
    }
    return false;
  }

  /** 第 74 批（D-327）：复核页的团队复核进度（个人事项 null）。 */
  function reviewFlowOut(art: { artifact_version_id: string; matter_id: string; sha256: string; status: string }, id: Identity): Record<string, unknown> | null {
    if (!isTeamMatter(db, art.matter_id)) return null;
    const f = deriveReviewFlow(cx.chainDeps(id), art);
    const who = (u: string | null) => (u ? { user_id: u, name: cx.realNameOf(u, id.tenantId), is_me: u === id.userId } : null);
    const myRole = db.get<{ matter_role: string }>(`SELECT matter_role FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [art.matter_id, id.userId])?.matter_role ?? null;
    const cands = reviewCandidates(art.matter_id, id);
    const mine = f.submitted_by === id.userId || SIGN_ROLES.has(myRole ?? "");
    return {
      team: true,
      my_role: myRole,
      can_sign: SIGN_ROLES.has(myRole ?? ""),
      candidates: cands,
      default_assignee: carriedToMe(art, id) ? id.userId : (cands[0]?.user_id ?? null),
      submitted_by: who(f.submitted_by),
      submitted_at: f.submitted_at,
      submit_note: f.submit_note,
      assignee: who(f.assignee_id),
      approved_by: who(f.approved_by),
      approved_at: f.approved_at,
      returned_by: who(f.returned_by),
      returned_at: f.returned_at,
      return_note: f.return_note,
      withdrawn_by: who(f.withdrawn_by),
      sent_by: who(f.sent_by),
      sent_at: f.sent_at,
      // 核对不通过、没计入的签发或复核记录条数（伪造、签的人当时不是负责人 / 可签发等），已记同步告警
      invalid: f.invalid.length,
      pending: f.pending,
      can_reassign: art.status === "pending_review" && mine && myRole !== "viewer",
      can_withdraw: art.status === "pending_review" && mine && myRole !== "viewer",
    };
  }

  /** 交给谁复核：须是候选之一；没给时取第一位负责人。 */
  function reviewAssignee(matterId: string, raw: unknown, id: Identity): string {
    const cands = reviewCandidates(matterId, id);
    if (cands.length === 0) throw new DomainError("conflict", "这个事项里没有能复核签发的同事（负责人或“一起办 · 可签发”）：请负责人在事项成员里设一位", 409, { reason: "no_reviewer" });
    if (raw === undefined || raw === null || raw === "") return cands[0]!.user_id;
    const hit = cands.find((c) => c.user_id === String(raw));
    if (!hit) throw validation("只能交给本事项的负责人或“一起办 · 可签发”的同事复核", { reason: "assignee_not_signer" });
    return hit.user_id;
  }

  return { lawyerChecklistOf, egressSummaryOf, requireIssuerRole, warmRoster, issuerNow, reviewFlowOut, reviewAssignee };
}
