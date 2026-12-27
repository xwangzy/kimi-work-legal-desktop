/**
 * 后台任务的组装：专业数据库检索与通用办公。都经出站闸门，令牌只绑各自的任务。V56 从内核组装里搬出，行为不变。
 */
import { randomUUID } from "node:crypto";
import { BlobStore } from "../blobs.ts";
import { ControlPlaneClient } from "../control-plane/client.ts";
import { KernelGate } from "../egress/kernel-gate.ts";
import { MatterTokenStore } from "../egress/matter-tokens.ts";
import { mintTaskToken } from "../identity.ts";
import { governanceBody } from "../services/firm-governance.ts";
import { recordOfficeTrace } from "../services/firm-records.ts";
import { OFFICE_NOTICE_VERSION, OfficeJobs, officeSocketPort } from "../services/office-jobs.ts";
import { ResearchJobs, socketGatePort } from "../services/research-jobs.ts";
import type { AccountState } from "./account-state.ts";
import { classifiedAudit, type KernelCore } from "./core.ts";

export interface JobsDeps {
  blobs: BlobStore;
  gate: KernelGate;
  tokens: MatterTokenStore;
  controlPlane: ControlPlaneClient | null;
  account: AccountState;
  broadcast: (msg: Record<string, unknown>) => void;
  readPdf: (buf: Buffer, filename: string) => Promise<{ text: string; pageCount: number | null; unreadablePages: number }>;
}

export function startJobs(core: KernelCore, deps: JobsDeps): { research: ResearchJobs; office: OfficeJobs } {
  const { db } = core;
  const { blobs, gate, tokens, controlPlane, account, broadcast, readPdf } = deps;
  // 第 77 批（D-374）：专业数据库检索任务——经出站闸门 /m/<事项>/research；发起用在途尝试的任务令牌（闸门核对运行活性），
  // 后台取结果用只绑事项的令牌（不带运行；闸门只放行 poll / ack）
  const research = new ResearchJobs({
    db,
    blobs,
    gate: socketGatePort({
      socket: async () => (await gate.ensure()).socketPath,
      token: (task, background) => {
        if (background || !task.rid) return mintTaskToken({ tid: task.tid, uid: task.uid, mid: task.mid, jti: `rs_${randomUUID()}`, scope: ["egress:research"] }, 300);
        // 律师在“数据库”页自己发起的（D-692）：令牌只认这一个检索任务，闸门核对它在等发出、是本人在本事项发起的
        const a = task.aid ? db.get<{ fence_token: number }>(`SELECT fence_token FROM attempts WHERE attempt_id = ? AND run_id = ? AND status = 'running'`, [task.aid, task.rid]) : undefined;
        return mintTaskToken({ tid: task.tid, uid: task.uid, mid: task.mid, rid: task.rid, ...(task.aid ? { aid: task.aid } : {}), ...(a ? { fen: a.fence_token } : {}), scope: ["egress:research"] }, 300);
      },
    }),
    onChange: (matterId, jobId, status) => broadcast({ type: "research.changed", matter_id: matterId, job_id: jobId, status }),
  });
  research.startPolling();
  // 第 78 批（D-379）：通用办公——经出站闸门 /o/<本机任务>/office；令牌 mid = office、rid = 本机任务编号（闸门核对任务属于本人）
  const office = new OfficeJobs({
    db,
    // V55 G0②、G1a：团队与律所缺省关，按治理文件里的名单开；取不到或过期的按没开；个人（与没有后台的单机）首次确认一次告知
    access: (tid, uid) => {
      if (controlPlane && !account.personal) {
        const g = governanceBody(db, tid);
        if (!g || !(Date.parse(g.expires_at) > Date.now())) return { state: "closed", reason: "unknown" };
        // 团队整个没开通，与开通了但没给这个人开，是两件事：前者找管理员开通，后者请管理员把他加进名单
        if (!g.office.enabled) return { state: "closed", reason: "not_opened" };
        return g.office.members === null || g.office.members.includes(uid) ? { state: "open" } : { state: "closed", reason: "not_listed" };
      }
      return db.get(`SELECT 1 AS x FROM office_notice_acks WHERE tenant_id = ? AND user_id = ? AND version = ?`, [tid, uid, OFFICE_NOTICE_VERSION]) ? { state: "open" } : { state: "needs_notice" };
    },
    readPdf,
    onClassified: classifiedAudit(core, "office"),
    trace: (t, tid) => {
      if (controlPlane && governanceBody(db, tid)) recordOfficeTrace(db, tid, t);
    },
    gate: officeSocketPort({
      socket: async () => (await gate.ensure()).socketPath,
      token: (task) => mintTaskToken({ tid: task.tid, uid: task.uid, mid: "office", rid: task.jobId, jti: `of_${randomUUID()}`, scope: ["egress:office"] }, 300),
    }),
    // 与无事项问答同一口径：本人在册事项的当事人词典（容忍写法变体）
    parties: (text, tid, uid) => {
      const ms = db.all<{ matter_id: string; title: string }>(
        `SELECT m.matter_id, m.title FROM matters m JOIN open_matter_members mm ON mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL WHERE m.tenant_id = ?`,
        [uid, tid],
      );
      return ms.filter((m) => tokens.partiesIn(m.matter_id, text).length > 0);
    },
    onChange: (jobId, status) => broadcast({ type: "office.changed", job_id: jobId, status }),
  });
  office.recoverQueued();
  office.startPolling();
  return { research, office };
}
