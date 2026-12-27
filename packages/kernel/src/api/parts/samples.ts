/** 诉讼示例：放过没有、放入（V56 从 createApi 里搬出，行为不变）。 */
import type { Identity } from "../../identity.ts";
import { LIT_SAMPLE_ISSUES, LIT_SAMPLE_TITLE, litigationSampleMaterials } from "../../services/sample-matter.ts";
import type { ApiContext } from "../handlers/context.ts";
import { audit } from "../model.ts";

export function samplesParts(cx: ApiContext) {
  const { db, keyctx } = cx;
  /**
   * 这台电脑（本律所）放过诉讼示例没有（含已移除的；放过就不再提示）。删除后事项名会被擦除，所以也按条数认：
   * 诉讼示例上线后两件示例一起放入，放过两件即放过诉讼示例。
   */
  const litigationSampleOffered = (id: Identity): boolean => {
    const r = db.get<{ n: number; lit: number }>(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN m.title = ? THEN 1 ELSE 0 END) AS lit FROM sample_matters s JOIN matters m ON m.matter_id = s.matter_id WHERE m.tenant_id = ?`,
      [LIT_SAMPLE_TITLE, id.tenantId],
    );
    return !!r && (r.n >= 2 || (r.lit ?? 0) > 0);
  };
  /**
   * 诉讼线示例（Z3 #27）：四份合成材料，再在本机按规则跑一次“整理案卷”（确定性流程，不调用 AI、不联网）；
   * 整理失败不影响放入——材料还在，律师可以自己点“整理案卷”（示例说明按整理任务的状态写，余项续复核 RC-B-13）。
   */
  async function installLitigationSample(id: Identity): Promise<string> {
    const lit = (await cx.api["matters.create"]!({ title: LIT_SAMPLE_TITLE, stance: "原告", client_name: "丁贸易有限公司（示例）", counterparty: "戊制造有限公司（示例）", consent_status: "not_required" }, id)) as { matter: { matter_id: string } };
    const litId = lit.matter.matter_id;
    db.run(`INSERT INTO sample_matters (matter_id) VALUES (?)`, [litId]);
    const litDocs: string[] = [];
    for (const f of litigationSampleMaterials()) {
      const d = (await cx.api["materials.import"]!({ matter_id: litId, filename: f.filename, data_base64: f.data.toString("base64"), mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, id)) as { document_version_id: string };
      db.run(`INSERT INTO document_roles (document_version_id, matter_id, role, set_by) VALUES (?,?,?,?)`, [d.document_version_id, litId, "ours", id.userId]);
      litDocs.push(d.document_version_id);
    }
    try {
      const est = (await cx.api["runs.estimate"]!({ matter_id: litId, scenario: "s2.case_file", document_version_ids: litDocs, issues: LIT_SAMPLE_ISSUES }, id)) as { estimate_id?: string };
      if (est.estimate_id) await cx.api["runs.start"]!({ matter_id: litId, estimate_id: est.estimate_id, idempotency_key: `sample-casefile-${litId}` }, id);
    } catch {
      // 见上
    }
    audit(db, id, "sample.installed", "matter", litId, undefined, keyctx);
    return litId;
  }


  return { litigationSampleOffered, installLitigationSample };
}
