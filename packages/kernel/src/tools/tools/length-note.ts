/** 写完一份文书，随工具结果告诉助手正文实际多少字、超没超律师定的篇幅（V55 恢复第 9 项）。没定篇幅时不给。 */
import type { InvokeCtx } from "../registry.ts";
import type { ArtRow, PageDeps } from "../../services/doc-page.ts";
import { checkLength, targetOfVersion, versionLength } from "../../services/text-length.ts";
import { originalBytes } from "../../services/doc-page.ts";
import { clientLongIssue } from "../../services/ask-check.ts";
import { clientNotes, clientPages, pageLimitTarget, pagesNote } from "../../services/page-limit.ts";
import { LIVE_ARTIFACT } from "../../services/attempt-supersede.ts";

export function lengthNote(ctx: InvokeCtx, artifactVersionId: string): { length?: { chars: number; limit: number | null; over: number; note: string } } {
  const { db, blobs, tokens } = ctx;
  const art = db.get<ArtRow>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [artifactVersionId]);
  if (!art) return {};
  const target = targetOfVersion(db, art);
  if (!target) return {};
  const deps = { db, blobs, restore: tokens ? (mid: string, text: string) => tokens.restore(mid, text) : null } as unknown as PageDeps;
  // “别再变长”比的是这次任务动手之前的那一版，不是任务里自己出的中间稿
  const prev = db.get<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND kind = ? AND filename = ? AND run_id IS NOT ? AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, rowid DESC LIMIT 1`, [art.matter_id, art.kind, art.filename, art.run_id]);
  const c = checkLength(target, versionLength(deps, art), prev ? versionLength(deps, prev) : null);
  if (!c) return {};
  return { length: { chars: c.chars, limit: c.limit, over: c.over, note: c.over > 0 ? `正文实际 ${c.chars} 字，比律师定的 ${c.limit} 字多 ${c.over} 字。先压缩可有可无的话；依据、事实、请求不能删。压不下来的保持原样，在最后的答复里说明` : `正文实际 ${c.chars} 字，在律师定的篇幅之内` } };
}

/** 律师按页说的篇幅（D-696）：排一遍数实际页数，随工具结果告诉助手。没说页数、数不出来时不给。 */
export async function pageCountNote(ctx: InvokeCtx, artifactVersionId: string): Promise<{ page_count?: ReturnType<typeof pagesNote> }> {
  const { db, blobs, tokens } = ctx;
  if (!ctx.pages || !ctx.claims.rid) return {};
  const goal = db.get<{ g: string | null }>(`SELECT json_extract(input_snapshot, '$.goal') AS g FROM runs WHERE run_id = ?`, [ctx.claims.rid])?.g;
  const art = goal ? db.get<ArtRow>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [artifactVersionId]) : undefined;
  if (!goal || !art) return {};
  // 说的是别的文件的篇幅，不往这一份上套
  const files = db.all<{ filename: string }>(`SELECT DISTINCT filename FROM artifact_versions WHERE run_id = ? AND kind = 'agent_report' AND ${LIVE_ARTIFACT}`, [ctx.claims.rid]).map((r) => r.filename);
  // 委托里写的是真名，文件名里可能是代号：都按真名对（“给权知夏写一页纸”）
  const real = (f: string): string => tokens?.restore(art.matter_id, f).text ?? f;
  const target = pageLimitTarget(real(goal), [art.filename, ...files.filter((f) => f !== art.filename)].map(real));
  // 律师没说几页的客户说明，写完就说太长，不等复核再提（主播解约案：7 页，改两轮没压下来）
  const own = target?.filename === real(art.filename) ? target.limit : null;
  if (own === null && clientNotes([art.filename], goal).length === 0) return {};
  // 按还原了真名的样子排：代号和真名长短不同，页数会差
  const deps = { db, blobs, restore: tokens ? (mid: string, text: string) => tokens.restore(mid, text) : null } as unknown as PageDeps;
  const pages = await ctx.pages(originalBytes(deps, art), tokens?.restore(art.matter_id, art.filename).text ?? art.filename, ctx.claims.tid);
  if (!pages) return {};
  if (own !== null) return { page_count: pagesNote(own, pages) };
  const { fine, max } = clientPages(goal, art.filename);
  const long = clientLongIssue(art.filename, pages, fine, max);
  return long ? { page_count: { pages, limit: fine, over: pages - fine, note: `${long.problem}。${long.fix}。${long.how}` } } : {};
}
