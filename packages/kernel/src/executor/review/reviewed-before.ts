/**
 * 这份稿子前面到底整份复核过没有（架构第十八轮 N1）。
 *
 * 小改的一轮只核改过的几处，前提是别处前面核过、没有剩下的问题。原来只看改了几处、律师怎么说：首稿的复核没做成、
 * 或者还有一条必须改没落实，接着去掉两个字，任务就记成“已完成”，那一条再也不出现；真实账本里已有一例。
 *
 * 同一件事里往回看，直到最近一次整份复核：其间每一轮都要办成、都核过；那次之后依据的东西没有变。差一样就照常整份复核，
 * 剩下的问题自然重新列出来。依据了什么由整份复核开始时记下来，这一次拿现在的去比（架构第十九轮 N1：两轮都没勾材料、助手自己去事项里
 * 找，原来只比勾了哪几份，两边都是空的就算没变——中间来了对方的函、争点改了主意，都照旧只核改过的几处）。律师在文书页上另外改过的，改得多、动了钱数的，也没有人核过，同样照常整份复核。
 */
import { chainRoot } from "../../services/artifact-lineage.ts";
import { LIVE_ARTIFACT } from "../../services/attempt-supersede.ts";
import { COMPARED, handDelta, roundDelta, type DeltaDeps } from "../../services/round-delta.ts";
import { readOrders } from "../../services/lawyer-orders.ts";
import { smallChange } from "../../services/small-round.ts";
import { runDocIds, type ExecutorDeps, type RunRow } from "../run-context.ts";
import { RunStatus, sha256Hex } from "@zr-legal/domain";

/** 律师定过、改过主意就要整份重核的几种记录：争点页列了什么、怎么回应、哪天收到、更正过的事实。 */
const DECIDED = ["issue.set", "issue.remove", "issue.decide", "issue.focus", "service.set", "fact.changed"];
/**
 * 这一刻依据的东西：勾了的材料（没勾的，事项里现有的全部材料，助手自己会去找）连同识别出来的是哪一版、标的什么用途，
 * 站在哪一方、本案指示、律师定过的事、这件事里确认过的论点（架构第二十轮 S1：材料重新识别后数字变了、立场改了、争点页加了一条、
 * 材料改标成我方内部说明，都照旧只核改过的几处）。
 * 只存一个摘要：事件会同步给同事、抹不掉，不放内容。读不出来的返回空，空的一律不算“没变”。
 */
export function groundsMark(deps: Pick<ExecutorDeps, "db" | "workRecords">, run: RunRow, chain: readonly string[]): string {
  const { db } = deps;
  try {
    const picked = runDocIds(run);
    // 勾过又被移除、隔离的也算变了
    const live = db.all<{ id: string; latest: number }>(`SELECT d.document_version_id AS id, NOT EXISTS (SELECT 1 FROM document_versions n WHERE n.supersedes = d.document_version_id) AS latest FROM document_versions d WHERE d.matter_id = ? AND d.quarantined_at IS NULL`, [run.matter_id]);
    const read = new Map(db.all<{ id: string; pv: string }>(`SELECT p.document_version_id AS id, MAX(p.created_at || ' ' || p.parse_version_id) AS pv FROM parse_versions p JOIN document_versions d ON d.document_version_id = p.document_version_id WHERE d.matter_id = ? GROUP BY p.document_version_id`, [run.matter_id]).map((x) => [x.id, x.pv]));
    const use = new Map(db.all<{ id: string; role: string }>(`SELECT document_version_id AS id, role FROM document_roles WHERE matter_id = ?`, [run.matter_id]).map((x) => [x.id, x.role]));
    const docs = live.filter((x) => (picked.length > 0 ? picked.includes(x.id) : x.latest === 1)).map((x) => `${x.id} ${read.get(x.id) ?? ""} ${use.get(x.id) ?? ""}`);
    const side = db.get<{ stance: string | null; jurisdiction: string | null }>(`SELECT stance, jurisdiction FROM matters WHERE matter_id = ?`, [run.matter_id]);
    // 这一刻管这件任务的全部指示。任务快照里追问只记新带的几条，每轮不同，拿它比就永远不一样
    const told = readOrders(db, run.matter_id, run.run_id).map((x) => x.text);
    const decided = (deps.workRecords?.(run, DECIDED) ?? []).map((r) => r.record_id);
    const args = db.all<{ id: string; at: string | null }>(`SELECT outline_id AS id, decided_at AS at FROM argument_outlines WHERE matter_id = ? AND status = 'confirmed' AND (run_id IS NULL OR run_id IN (${chain.map(() => "?").join(",")}))`, [run.matter_id, ...chain]).map((x) => `${x.id} ${x.at ?? ""}`);
    return sha256Hex(JSON.stringify([picked.length > 0, side?.stance ?? "", side?.jurisdiction ?? "", docs.sort(), told.sort(), decided.sort(), args.sort()]));
  } catch {
    return "";
  }
}

const applied = (db: DeltaDeps["db"], runId: string): boolean => !!db.get(`SELECT 1 AS x FROM run_events WHERE run_id = ? AND type = 'review.skipped' AND json_extract(payload, '$.reason') = 'review_apply' LIMIT 1`, [runId]);

export function wholeReviewStands(deps: DeltaDeps, run: RunRow, grounds: string): boolean {
  const { db } = deps;
  const root = chainRoot(db, run.run_id);
  const before = db.all<RunRow>(`SELECT * FROM runs WHERE matter_id = ? AND run_id <> ? AND created_at <= (SELECT created_at FROM runs WHERE run_id = ?) ORDER BY created_at DESC, run_id DESC`, [run.matter_id, run.run_id, run.run_id]);
  for (const r of before) {
    if (chainRoot(db, r.run_id) !== root) continue;
    // 只问了一句、没有动文件的，不影响稿子
    if (!db.get(`SELECT 1 AS x FROM artifact_versions WHERE run_id = ? AND ${COMPARED} AND ${LIVE_ARTIFACT} LIMIT 1`, [r.run_id])) continue;
    const started = db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'review.started' ORDER BY event_id DESC LIMIT 1`, [r.run_id]);
    // 律师自己勾了意见、照着改的那一轮不另做复核：他看过那几条才勾的，改得又不多，不算断了（V57 第十二轮界面评审该改 2：勾一条改完，
    // 下一次加四个字又从头复核了一遍，90 秒）
    if (!started && r.status === RunStatus.succeeded && applied(db, r.run_id) && smallChange(roundDelta(deps, r.run_id, run.matter_id))) continue;
    const done = !!db.get(`SELECT 1 AS x FROM run_events WHERE run_id = ? AND type = 'review.completed' LIMIT 1`, [r.run_id]);
    if (r.status !== RunStatus.succeeded || !started || !done) return false;
    const then = JSON.parse(started.payload) as { small?: boolean; grounds?: string };
    if (then.small) continue;
    return grounds !== "" && then.grounds === grounds && smallChange(handDelta(deps, run.run_id, run.matter_id, root));
  }
  return false;
}
