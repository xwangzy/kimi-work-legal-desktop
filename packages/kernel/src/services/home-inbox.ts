/**
 * 首页“等我处理的”里的“待我看的稿子”（V55 06 §3）。一份稿子一行：AI 改了几处、同事改了几处、谁提了几条意见、是不是新完成。
 * 只列与本人有关的稿子：本人发起或写过其中某一版。该稿没有未处理的修改和意见、最新版也打开过，就离开；定稿的不列。
 */
import type { KernelDb } from "../db.ts";
import { listDeadlines } from "./deadline-board.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";
import { REVIEWER_MUST } from "./signoff.ts";
import { localEgressSql } from "./egress-origin.ts";
import { TERMINAL_RUN_STATUSES } from "@zr-legal/domain";
import { runNamer } from "./artifact-lineage.ts";
import { draftOf, lineageVersions, listRequests, load, pendingChanges, type ArtRow, type PageDeps } from "./doc-page.ts";

export interface InboxDraft {
  artifact_version_id: string;
  matter_id: string;
  matter_title: string;
  filename: string;
  /** 同一张卡片做过几回时，这一份写的是哪一件（RunNaming.about） */
  about?: string;
  kind: string;
  version: number;
  created_at: string;
  /** 还没处理的修改：AI、同事或外部 */
  ai: number;
  others: number;
  /** 没处理的意见，按提出人 */
  /** must：独立复核提的自认、事实、数额、引用几类，签发前要逐条处理；其余是建议 */
  requests: { by: string | null; name: string | null; n: number; reviewer?: true; must?: number }[];
  /** 最新版本人还没打开过 */
  fresh: boolean;
  /** 最新版是谁保存的（不是本人时界面写“某某保存了新版本”） */
  saved_by: string;
  opened: boolean;
}

export function markSeen(db: KernelDb, art: Pick<ArtRow, "artifact_version_id" | "matter_id">, userId: string): void {
  db.run(`INSERT OR IGNORE INTO artifact_seen (artifact_version_id, matter_id, user_id, at) VALUES (?,?,?,?)`, [art.artifact_version_id, art.matter_id, userId, new Date().toISOString()]);
}

/** 同一版文件里留着多少处修改不会变，解析一次就够；本人有没保存的工作副本时现算。 */
const cache = new Map<string, { ai: number; others: number }>();
function pendingOf(deps: PageDeps, art: ArtRow, userId: string): { ai: number; others: number } {
  if (!/\.docx$/i.test(art.filename)) return { ai: 0, others: 0 };
  const draft = draftOf(deps, art.artifact_version_id, userId);
  const key = `${art.artifact_version_id}|${userId}`;
  const hit = !draft ? cache.get(key) : undefined;
  if (hit) return hit;
  const items = pendingChanges(load(deps, art, userId), userId);
  const out = { ai: items.filter((i) => i.origin === "ai").length, others: items.filter((i) => i.origin === "member" || i.origin === "external").length };
  if (!draft) {
    if (cache.size > 500) cache.clear();
    cache.set(key, out);
  }
  return out;
}

const UNSIGNED_DAYS = 14;
/** 要递交、要发出去的文书；清单、计算表、复核意见这类内部稿不催。 */
const UNSIGNED_DOC = (filename: string): boolean => MAIN_OUTBOUND(filename) && !/复核意见|清单|提纲|对照表|内部/.test(filename);

export interface InboxUnsigned {
  artifact_version_id: string;
  matter_id: string;
  matter_title: string;
  filename: string;
  about?: string;
  version: number;
  created_at: string;
  /** 这件事最近的期限 */
  due: string | null;
  due_name: string | null;
}
/** 看过还没签发的对外文书，临近期限的排前。 */
export function inboxUnsigned(deps: PageDeps, tenantId: string, userId: string): InboxUnsigned[] {
  const near = new Map<string, { due: string; name: string } | null>();
  return inboxDrafts(deps, tenantId, userId, { days: UNSIGNED_DAYS, limit: 20, unsigned: true })
    .map((d) => {
      if (!near.has(d.matter_id)) near.set(d.matter_id, listDeadlines(deps, d.matter_id).flatMap((x) => (x.status === "open" && x.due ? [{ due: x.due, name: x.name }] : [])).sort((a, b) => a.due.localeCompare(b.due))[0] ?? null);
      const x = near.get(d.matter_id);
      return { artifact_version_id: d.artifact_version_id, matter_id: d.matter_id, matter_title: d.matter_title, filename: d.filename, ...(d.about ? { about: d.about } : {}), version: d.version, created_at: d.created_at, due: x?.due ?? null, due_name: x?.name ?? null };
    })
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.created_at.localeCompare(a.created_at));
}

export function inboxDrafts(deps: PageDeps, tenantId: string, userId: string, o: { days?: number; limit?: number; /** 只要看过还没签发的对外文书 */ unsigned?: boolean } = {}): InboxDraft[] {
  const unsignedSince = new Date(Date.now() - UNSIGNED_DAYS * 86_400_000).toISOString();
  const since = new Date(Date.now() - (o.days ?? 60) * 86_400_000).toISOString();
  // 每份稿子取最新一版；表格、清单这类附件只在“新完成”时出现在主稿那一行里，不单列
  const rows = deps.db.all<ArtRow & { matter_title: string; run_owner: string | null }>(
    `SELECT av.*, m.title AS matter_title, r.created_by AS run_owner
       FROM artifact_versions av
       JOIN matters m ON m.matter_id = av.matter_id AND COALESCE(m.lifecycle,'active') = 'active'
       JOIN open_matter_members mm ON mm.matter_id = av.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL
       LEFT JOIN runs r ON r.run_id = av.run_id
      WHERE av.tenant_id = ? AND av.audience = 'internal' AND av.status IN ('draft','pending_verification','blocked') AND av.created_at >= ? AND lower(av.filename) LIKE '%.docx'
        -- 还在做（复核、改稿）的先不列：这时打开，看到的不是交出来的那一版
        AND (r.status IS NULL OR r.status IN (${TERMINAL_RUN_STATUSES.map(() => "?").join(",")}))
        AND NOT EXISTS (SELECT 1 FROM artifact_versions n WHERE n.matter_id = av.matter_id AND n.kind = av.kind AND n.audience = av.audience AND n.lineage IS av.lineage AND n.status <> 'superseded' AND n.version > av.version)
      ORDER BY av.created_at DESC LIMIT 120`,
    [userId, tenantId, since, ...TERMINAL_RUN_STATUSES],
  );
  const out: InboxDraft[] = [];
  const naming = runNamer(deps.db, deps.restore);
  const aboutOf = (a: ArtRow): { about?: string } => {
    const about = a.run_id ? naming(a.matter_id, a.run_id).about : undefined;
    return about ? { about } : {};
  };
  for (const a of rows) {
    if (out.length >= (o.limit ?? 30)) break;
    const versions = lineageVersions(deps, a);
    if (a.run_owner !== userId && a.created_by !== userId && !versions.some((v) => v.created_by === userId)) continue;
    const seen = !!deps.db.get(`SELECT 1 AS x FROM artifact_seen WHERE artifact_version_id = ? AND user_id = ?`, [a.artifact_version_id, userId]);
    let n = { ai: 0, others: 0 };
    try {
      n = pendingOf(deps, a, userId);
    } catch {
      // 读不出修改的文件照样列（新完成），不因为一份坏文件让首页空着
    }
    const reqs = listRequests(deps, a).filter((r) => (r.status === "open" || r.status === "pending_adoption") && !r.held);
    const by = new Map<string, InboxDraft["requests"][number]>();
    for (const r of reqs) {
      const k = r.raised_by ?? `n:${r.raised_name ?? ""}`;
      const g = by.get(k) ?? { by: r.raised_by, name: r.raised_name, n: 0, ...(r.source === "reviewer" ? { reviewer: true as const, must: 0 } : {}) };
      g.n++;
      if (g.reviewer && REVIEWER_MUST.has(r.category ?? "")) g.must = (g.must ?? 0) + 1;
      by.set(k, g);
    }
    const fresh = !seen && !(a.created_by === userId && a.run_owner === null);
    const waiting = n.ai + n.others + reqs.length > 0 || fresh;
    // 看过、没有要处理的，但对外的文书还没签发：另列一组，不能从首页消失（V56 第五轮界面评审 P13：答辩状打开过一次就不见了，离期限只剩 5 天）
    if (o.unsigned ? waiting || !UNSIGNED_DOC(a.filename) || a.created_at < unsignedSince : !waiting) continue;
    out.push({ artifact_version_id: a.artifact_version_id, matter_id: a.matter_id, matter_title: a.matter_title, filename: a.filename, ...aboutOf(a), kind: a.kind, version: versions.findIndex((v) => v.artifact_version_id === a.artifact_version_id) + 1, created_at: a.created_at, ...n, requests: [...by.values()], fresh, saved_by: a.created_by, opened: seen });
  }
  return out;
}

export interface InboxFailedRun {
  run_id: string;
  matter_id: string;
  matter_title: string;
  scenario: string;
  goal: string | null;
  title: string | null;
  status: string;
  at: string;
}
/**
 * 首页“等我处理的”里没做成的任务（V56 产品评审 P2-7：失败的任务首页不出现，和看板口径不一）。
 * 只算本人发起、近 7 天停在失败或超时、事项还在办的；之后在同一事项又发起过同类任务（同一方法，没方法时同一目标）的算已经重来过，不列。
 * “重新运行”沿用原任务编号、状态会离开失败，自然不列。
 */
export function failedRunsFor(db: KernelDb, userId: string, now = Date.now()): InboxFailedRun[] {
  const since = new Date(now - 7 * 86_400_000).toISOString();
  return db
    .all<{ run_id: string; matter_id: string; matter_title: string; scenario: string; snap: string; status: string; at: string }>(
      `SELECT r.run_id, r.matter_id, m.title AS matter_title, r.scenario, r.input_snapshot AS snap, r.status, r.updated_at AS at
         FROM runs r JOIN matters m ON m.matter_id = r.matter_id
        WHERE r.created_by = ? AND r.status IN ('failed','timed_out') AND r.updated_at >= ? AND m.lifecycle = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM runs n WHERE n.matter_id = r.matter_id AND n.created_by = r.created_by AND n.scenario = r.scenario AND n.created_at > r.created_at AND n.run_id <> r.run_id
               AND json_extract(n.input_snapshot, '$.skill') IS json_extract(r.input_snapshot, '$.skill')
               AND (json_extract(r.input_snapshot, '$.skill') IS NOT NULL OR json_extract(n.input_snapshot, '$.goal') IS json_extract(r.input_snapshot, '$.goal')))
        ORDER BY r.updated_at DESC LIMIT 20`,
      [userId, since],
    )
    .map((r) => {
      let s: Record<string, unknown> = {};
      try {
        s = JSON.parse(r.snap) ?? {};
      } catch {
        s = {};
      }
      const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
      return { run_id: r.run_id, matter_id: r.matter_id, matter_title: r.matter_title, scenario: r.scenario, goal: str(s.goal), title: str(s.title), status: r.status, at: r.at };
    });
}
/**
 * 有几条发送不确定有没有发出去（闸门或内核中断留下的）：按事项合一条，去“帮助与诊断”登记。首页、左下角与登记处都按这一条数。
 * 只算这台电脑写的；同事电脑上的由他在自己电脑上核。
 */
export function unsureSendsFor(db: KernelDb, id: { tenantId: string; userId: string }, deviceId: string): { matter_id: string; matter_title: string; n: number; at: string }[] {
  return db.all(
    `SELECT e.matter_id, m.title AS matter_title, COUNT(*) AS n, MAX(e.created_at) AS at
       FROM egress_records e JOIN matters m ON m.matter_id = e.matter_id AND m.lifecycle <> 'purged'
       JOIN open_matter_members mm ON mm.matter_id = e.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL
      WHERE e.outcome = 'unknown' AND e.tenant_id = ? AND COALESCE(CASE WHEN json_valid(e.note) THEN json_extract(e.note, '$.reconcile') END, '') <> 'done' AND ${localEgressSql("e")}
      GROUP BY e.matter_id, m.title ORDER BY at DESC LIMIT 20`,
    [id.userId, id.tenantId, deviceId, deviceId],
  );
}
