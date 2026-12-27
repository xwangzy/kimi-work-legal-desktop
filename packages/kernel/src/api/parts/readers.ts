/** 后台读材料：分析台的逐份读取、批量同类文书；发出前核对别的客户（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError } from "@zr-legal/domain";
import { slog } from "@zr-legal/safe-log";
import { dataLevelOf } from "../../egress/gate-host.ts";
import type { Identity } from "../../identity.ts";
import { createReader } from "../../services/analysis-api.ts";
import { type AnalysisDeps, caseInfo } from "../../services/analysis.ts";
import { createBatchPool } from "../../services/batch-docs.ts";
import { createOtherMatterGuard, type OtherMatterGuard } from "../../services/other-matters.ts";
import { matterWords, type Said } from "../../services/prompt-words.ts";
import type { ApiContext } from "../handlers/context.ts";

export function readersParts(cx: ApiContext) {
  const { db, blobs, keyctx, tokens, deps } = cx;
  const otherMatters: OtherMatterGuard | null = tokens ? createOtherMatterGuard(db, tokens) : null;
  /** 每次要把事项记录发给 AI 之前：律师写在里面的话，连同这一次另外要带的（more），再核一遍（D-524、D-541）。登记的代号由闸门换。 */
  const guardRecord = (mid: string, id: Identity, more: readonly Said[] = []): void => otherMatters?.prompt(mid, [...matterWords(cx.chainDeps(id), mid), ...more], id);
  const analysisDeps = (tenantId: string): AnalysisDeps => ({ db, keyctx, tenantId, blobs, ...(tokens ? { tokens } : {}) });
  const reader = createReader({
    depsOf: analysisDeps,
    chat: async (who, system, user, note, signal, subject) => (await cx.shortChat({ tenantId: who.tenantId, userId: who.userId } as Identity, who.matterId, "analysis", [{ role: "system", content: system }, { role: "user", content: user }], note, signal, subject)).content,
    busy: () => !!db.get(`SELECT 1 AS x FROM runs WHERE status = 'running' LIMIT 1`),
    log: (outcome, f) => slog.event("KERNEL_MATERIAL_READ", { outcome, ms: f.ms, ...(f.reason ? { reason: f.reason } : {}) }),
  });
  if (deps.readerRef) deps.readerRef.current = reader;
  // V55 R-15：批量同类文书逐份读原件
  const batchPool = createBatchPool({
    depsOf: analysisDeps,
    chat: async (who, system, user, note, signal, subject) => {
      if (cx.modelBlockReason(db.get(`SELECT * FROM matters WHERE matter_id = ?`, [who.matterId]))) throw new DomainError("validation", "这个事项现在不能用 AI，没有读。可以照着原件自己填", 403);
      return (await cx.shortChat({ tenantId: who.tenantId, userId: who.userId } as Identity, who.matterId, "batch", [{ role: "system", content: system }, { role: "user", content: user }], note, signal, subject)).content;
    },
    log: (outcome, f) => slog.event("KERNEL_MATERIAL_READ", { outcome, ms: f.ms, ...(f.reason ? { reason: f.reason } : {}) }),
  });
  const sensitiveMatter = (mid: string): boolean => {
    const m = db.get<{ confidentiality: string; consent_status: string }>(`SELECT confidentiality, consent_status FROM matters WHERE matter_id = ?`, [mid]);
    return !m || dataLevelOf(m.confidentiality, m.consent_status) !== "L2";
  };
  /** 新导入的材料：这个事项开了“自动先读”、又能用 AI 的，排进后台。 */
  function readAhead(id: Identity, mid: string, docId: string): void {
    const info = caseInfo(analysisDeps(id.tenantId), mid, { sensitive: sensitiveMatter(mid), firmDefault: deps.governance?.materialReadAhead() ?? false });
    if (!info.read_ahead || cx.modelBlockReason(db.get(`SELECT * FROM matters WHERE matter_id = ?`, [mid]))) return;
    void reader.start({ matterId: mid, userId: id.userId, tenantId: id.tenantId }, [docId], false);
  }

  return { otherMatters, guardRecord, analysisDeps, reader, batchPool, sensitiveMatter, readAhead };
}
