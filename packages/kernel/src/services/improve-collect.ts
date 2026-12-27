/**
 * 从已经发生的事实里认出共性问题（V57 平台一级，偏差 D-723）。全部按写死的规则，不问模型；出来的只有代码、版本号和次数。
 *
 * 一件任务连同它的追问算一条（同一条追问链上用过两个技能的，各算各的）。来源：
 *
 * | 环节 | 看哪里 | 怎么算一处 |
 * |---|---|---|
 * | check 程序核对 | 交付前的确定性核对 | 复核意见里带核对标识的；签发页拦下的；律师标“拦错了”的 |
 * | review 复核指出 | 独立复核写的必须改的意见 | 按关键词归类；律师点了不采纳的不算——那是复核看错了 |
 * | fix 改过仍在 | 改完回看仍没改好的 | 同上 |
 * | ask 律师补要求 | 追问里的话、稿子上提的意见 | 提问的、说这件案子的事的不算 |
 * | edit 律师大改 | 本人存下的改动 | 某一部位动了一半以上的字 |
 * | tool 工具失败 | 工具调用记录 | 最后一次仍失败，或同一工具失败五次以上；试一次改对了的不算 |
 * | finish 没做完 | 任务状态 | 额度、登录、授权造成的不算：不是产品的共性问题 |
 *
 * 不收：示例与隔离的事项、同事电脑上发起的任务、用律师自己或团队技能做的任务、开了反馈之前开始的任务。
 */
import { createHmac } from "node:crypto";
import { improveComboOk, IMPROVE_LIMITS, IMPROVE_SKILLS, IMPROVE_VER_RE, touchOf, weekOf, type ImproveHit, type ImproveReason, type ImproveStage, type ImproveTaskWire } from "@zr-legal/firm-trust";
import { parseJson, type KernelDb } from "../db.ts";
import { dataLevelOf } from "../egress/gate-host.ts";
import { findingLevel, type ReviewFinding } from "./independent-review.ts";
import { finishReason, KEY_REASON, reasonOfAsk, reasonOfFinding, toolReason, type DraftPart } from "./improve-codes.ts";
import { isolation } from "./isolation.ts";
import { localRunSql } from "./run-ownership.ts";
import { alike, askKind, ASKING, asksOf } from "./skill-tuning.ts";

const DAY = 86_400_000;
/** 签发或导出之后多久没有再动，算做完了 */
export const SETTLE_DONE_MS = DAY;
/** 没签发也没导出的，多久没动算做完了 */
export const SETTLE_IDLE_MS = 7 * DAY;
/** 一个部位动了几成字算大改；太短的部位（落款、一行标题）不看 */
const HEAVY = 0.5;
const PART_MIN = 40;
const TOOL_MANY = 5;
const LIVE = ["queued", "running", "waiting_input", "waiting_approval", "budget_paused", "reconciling", "recovering"];

export interface CollectDeps {
  db: KernelDb;
  tenantId: string;
  userId: string;
  deviceId: string;
  /** 本机随机钥：编号由它算出 */
  key: Buffer;
  appVersion: string | null;
  now: () => number;
}

interface Run {
  run_id: string;
  matter_id: string;
  status: string;
  terminal_reason: string | null;
  created_at: string;
  updated_at: string;
  snap: any;
  level: string;
}
const parse = (s: string | null | undefined): any => parseJson<any>(s, null) ?? {};
export const localId = (key: Buffer, kind: string, ...parts: string[]): string => createHmac("sha256", key).update([kind, ...parts].join("\n"), "utf8").digest("base64url").slice(0, 22);

/** 本人在这台电脑上、某个时刻之后开始的任务，按追问链归好。 */
function chains(d: CollectDeps, since: string, only?: string): Run[][] {
  const rows = d.db
    .all<Omit<Run, "snap" | "level"> & { input_snapshot: string; confidentiality: string; consent_status: string }>(
      `SELECT r.run_id, r.matter_id, r.status, r.terminal_reason, r.created_at, r.updated_at, r.input_snapshot, m.confidentiality, m.consent_status FROM runs r
         JOIN matters m ON m.matter_id = r.matter_id AND m.lifecycle <> 'purged'
        WHERE r.tenant_id = ? AND r.created_by = ? AND r.scenario = 'a1.agent_task' AND r.created_at >= ? AND r.idempotency_key NOT LIKE 'sample-%'
          AND NOT EXISTS (SELECT 1 FROM sample_matters s WHERE s.matter_id = r.matter_id) AND ${localRunSql("r")}
        ORDER BY r.created_at, r.rowid`,
      [d.tenantId, d.userId, since, d.deviceId],
    )
    .map(({ input_snapshot, confidentiality, consent_status, ...r }): Run => ({ ...r, snap: parse(input_snapshot), level: dataLevelOf(confidentiality, consent_status) }));
  const by = new Map<string, Run[]>();
  const rootOf = new Map<string, string>();
  const walled = new Map<string, boolean>();
  for (const r of rows) {
    // 设了隔离的、客户要求不上云的事项：连代码和次数也不收
    if (!walled.has(r.matter_id)) walled.set(r.matter_id, isolation(d.db, r.matter_id) !== null || r.level === "L3b");
    if (walled.get(r.matter_id)) continue;
    const prev = typeof r.snap.followup_of === "string" ? r.snap.followup_of : null;
    // 接着开反馈之前的任务问的，整条不收：前半截不知道
    const root = prev ? rootOf.get(prev) : r.run_id;
    if (!root) continue;
    rootOf.set(r.run_id, root);
    by.set(root, [...(by.get(root) ?? []), r]);
  }
  const all = [...by.values()];
  return only ? all.filter((c) => c.some((r) => r.run_id === only)) : all;
}

interface Target {
  skill: string;
  ver: string;
}
/** 这一轮算在哪个技能的哪一版头上；说不清的（自己的技能、版本对不上）为 null。 */
function targetOf(d: CollectDeps, r: Run, prev: Target | null | undefined): Target | null {
  if (r.snap.learned?.method_id) return null;
  const known = (skill: string, ver: unknown): Target | null => (Object.hasOwn(IMPROVE_SKILLS, skill) && typeof ver === "string" && IMPROVE_VER_RE.test(ver) ? { skill, ver } : null);
  if (typeof r.snap.skill === "string" && r.snap.skill) return known(r.snap.skill, r.snap.skill_version);
  if (prev !== undefined) return prev;
  // 助手自己选的技能：版本随加载事件记下；没有版本的（升级前的任务）不猜
  const loaded = d.db.all<{ s: string | null; v: string | null }>(`SELECT json_extract(payload, '$.skill') AS s, json_extract(payload, '$.version') AS v FROM run_events WHERE run_id = ? AND type = 'agent.skill' ORDER BY seq`, [r.run_id]).find((e) => e.s);
  if (loaded) return known(loaded.s!, loaded.v);
  return known("general", (d.appVersion ?? "").replace(/-.*$/, ""));
}

type Tally = Map<string, number>;
const add = (t: Tally, s: ImproveStage, r: ImproveReason, n = 1): void => {
  if (improveComboOk(s, r)) t.set(`${s}|${r}`, (t.get(`${s}|${r}`) ?? 0) + n);
};
const HIT_REASON: Readonly<Record<string, ImproveReason>> = {
  admission: "admission", partial_number: "amount", served_date: "date", placeholder: "blank", decided_not_written: "order", no_response: "issue_missed", procedural: "procedure", cross_exam: "issue_missed",
};

function readRun(d: CollectDeps, r: Run, next: Run | undefined, own: Tally): void {
  const { db } = d;
  const events = db.all<{ type: string; payload: string }>(`SELECT type, payload FROM run_events WHERE run_id = ? AND type IN ('agent.tool_started','agent.tool_result','agent.outcome','agent.primary_missing','review.followup','review.skipped') ORDER BY seq`, [r.run_id]).map((e) => ({ type: e.type, p: parse(e.payload) }));
  const arts = db.all<{ id: string; lineage: string | null }>(`SELECT artifact_version_id AS id, lineage FROM artifact_versions WHERE run_id = ?`, [r.run_id]);
  const ids = JSON.stringify(arts.map((a) => a.id));

  // 复核与回看
  const review = parse(db.get<{ j: string | null }>(`SELECT result_json AS j FROM step_checkpoints WHERE run_id = ? AND step_name = 'independent_review'`, [r.run_id])?.j);
  const declined = db
    .all<{ t: string }>(`SELECT q.text AS t FROM revision_requests q WHERE q.matter_id = ? AND q.source = 'reviewer' AND q.artifact_version_id IN (SELECT value FROM json_each(?)) AND (SELECT e.status FROM revision_request_events e WHERE e.matter_id = q.matter_id AND e.request_id = q.request_id ORDER BY e.seq DESC, e.at DESC LIMIT 1) = 'declined'`, [r.matter_id, ids])
    .map((x) => x.t);
  const findings = ((Array.isArray(review.findings) ? review.findings : []) as ReviewFinding[]).filter((f) => findingLevel(f) === "must" && !declined.some((t) => alike(t, f.problem)));
  for (const f of findings) {
    const key = (f.machine_key ?? f.hint_key ?? "").split("|")[0]!;
    add(own, Object.hasOwn(KEY_REASON, key) ? "check" : "review", reasonOfFinding(f));
  }
  const back = events.filter((e) => e.type === "review.followup" && !e.p.failed).at(-1)?.p;
  if (Array.isArray(back?.open)) for (const f of findings) if (back.open.includes(f.no)) add(own, "fix", reasonOfFinding(f));

  // 签发页拦下的、律师标了“拦错了”的
  const lineages = JSON.stringify([...new Set(arts.map((a) => a.lineage ?? a.id))]);
  const wrong = new Set(
    db.all<{ i: string | null }>(`SELECT json_extract(payload, '$.body.item') AS i FROM work_records WHERE matter_id = ? AND kind = 'check.mark' AND json_extract(payload, '$.body.action') = 'false_positive' AND subject_id IN (SELECT value FROM json_each(?))`, [r.matter_id, ids]).map((x) => x.i),
  );
  for (const h of db.all<{ item: string; kind: string }>(`SELECT item, kind FROM check_hits WHERE matter_id = ? AND lineage IN (SELECT value FROM json_each(?))`, [r.matter_id, lineages])) {
    const reason = wrong.has(h.item) ? "check_wrong" : HIT_REASON[h.kind];
    if (reason) add(own, "check", reason);
  }

  // 律师补的要求：下一轮追问说的，与在稿子上提的
  const said = [
    ...(next && next.snap.review_apply !== true && next.snap.resume !== true ? [String(next.snap.goal ?? "")] : []),
    ...db.all<{ t: string }>(`SELECT text AS t FROM revision_requests WHERE matter_id = ? AND entered_by = ? AND source = 'member' AND artifact_version_id IN (SELECT value FROM json_each(?))`, [r.matter_id, d.userId, ids]).map((x) => x.t),
  ];
  for (const t of said.flatMap(asksOf)) if (!ASKING.test(t) && askKind(t) !== "case") add(own, "ask", reasonOfAsk(t));

  // 律师大改的部位
  for (const e of db.all<{ parts: string }>(`SELECT parts FROM draft_edits WHERE tenant_id = ? AND user_id = ? AND run_id = ?`, [d.tenantId, d.userId, r.run_id]))
    for (const [part, [chars, changed]] of Object.entries(parse(e.parts) as Record<DraftPart, [number, number]>)) if (chars >= PART_MIN && changed / chars >= HEAVY) add(own, "edit", part as DraftPart);

  // 工具
  const names = new Map(events.filter((e) => e.type === "agent.tool_started").map((e) => [String(e.p.tool_call_id), String(e.p.tool ?? "")]));
  const calls = new Map<string, boolean[]>();
  for (const e of events) {
    const tool = e.type === "agent.tool_result" ? names.get(String(e.p.tool_call_id)) : undefined;
    if (tool) calls.set(tool, [...(calls.get(tool) ?? []), e.p.is_error === true]);
  }
  for (const [tool, errs] of calls) if (errs.at(-1) || errs.filter(Boolean).length >= TOOL_MANY) add(own, "tool", toolReason(tool));

  // 有没有做完
  // 主文书没出：用任务结束时记下的判定（事后重算会把撤下、换掉的稿子也算成没出）；追问只问一句话，本来就不必再出一份
  if (r.status === "partial" && !r.snap.followup_of && events.some((e) => e.type === "agent.primary_missing")) add(own, "finish", "no_file");
  else {
    const out = events.filter((e) => e.type === "agent.outcome").at(-1)?.p;
    const said1 = typeof out?.error === "string" ? out.error : r.terminal_reason;
    const why = finishReason(r.status, typeof out?.reason === "string" ? out.reason : r.terminal_reason, said1, /\[kwl:([a-z0-9_]+)/.exec(said1 ?? "")?.[1] ?? null);
    if (why) add(own, "finish", why);
  }
  const skipped = events.find((e) => e.type === "review.skipped")?.p.reason;
  if (skipped === "review_failed") add(own, "finish", "review_failed");
}

/** 一条追问链 → 每个技能版本一条记录；登记过的（have）不再算。 */
function signalsOf(d: CollectDeps, chain: Run[], have: ReadonlySet<string> = new Set()): { root: string; wires: ImproveTaskWire[] } {
  const root = chain[0]!;
  const groups = new Map<string, { id: string; target: Target; runs: { r: Run; next: Run | undefined }[] }>();
  let prev: Target | null | undefined = undefined;
  for (const [i, r] of chain.entries()) {
    const target = targetOf(d, r, prev);
    prev = target;
    if (!target) continue;
    const k = `${target.skill}|${target.ver}`;
    const g = groups.get(k) ?? { id: localId(d.key, "task", root.run_id, target.skill, target.ver), target, runs: [] };
    groups.set(k, g);
    g.runs.push({ r, next: chain.slice(i + 1).find((x) => x.snap.followup_of === r.run_id) });
  }
  const wires = [...groups.values()].filter((g) => !have.has(g.id)).map((g): ImproveTaskWire => {
    const tally: Tally = new Map();
    for (const x of g.runs) readRun(d, x.r, x.next, tally);
    const e = d.db.get<{ c: number | null; n: number | null }>(`SELECT SUM(chars) AS c, SUM(MIN(chars, changed)) AS n FROM draft_edits WHERE tenant_id = ? AND user_id = ? AND run_id IN (SELECT value FROM json_each(?))`, [d.tenantId, d.userId, JSON.stringify(g.runs.map((x) => x.r.run_id))]);
    const hits = [...tally].map(([k, n]): ImproveHit => ({ s: k.split("|")[0] as ImproveStage, r: k.split("|")[1] as ImproveReason, n: Math.min(9, n) }));
    hits.sort((a, b) => b.n - a.n || `${a.s}${a.r}`.localeCompare(`${b.s}${b.r}`));
    return { id: g.id, week: weekOf(Date.parse(root.created_at)), skill: g.target.skill, ver: g.target.ver, touch: e?.c ? touchOf(e.n! / e.c) : null, hits: hits.slice(0, IMPROVE_LIMITS.hitsMax) };
  });
  return { root: root.run_id, wires };
}

/** 做完了没有：都停下来了，而且签发、导出之后一天没再动，或者七天没动。 */
function settled(d: CollectDeps, chain: Run[]): boolean {
  if (chain.some((r) => LIVE.includes(r.status))) return false;
  const ids = JSON.stringify(chain.map((r) => r.run_id));
  const done = d.db.get<{ at: string | null }>(
    `SELECT MAX(at) AS at FROM (SELECT p.created_at AS at FROM approvals p JOIN artifact_versions a ON a.artifact_version_id = p.artifact_version_id WHERE p.decision = 'approved' AND a.run_id IN (SELECT value FROM json_each(?))
       UNION ALL SELECT v.created_at FROM deliveries v JOIN artifact_versions a ON a.artifact_version_id = v.artifact_version_id WHERE a.run_id IN (SELECT value FROM json_each(?)))`,
    [ids, ids],
  )?.at;
  const edited = d.db.get<{ at: string | null }>(`SELECT MAX(at) AS at FROM draft_edits WHERE run_id IN (SELECT value FROM json_each(?))`, [ids])?.at;
  const last = Math.max(...chain.map((r) => Date.parse(r.updated_at)), done ? Date.parse(done.includes("T") ? done : `${done.replace(" ", "T")}Z`) : 0, edited ? Date.parse(edited) : 0);
  return d.now() - last >= (done ? SETTLE_DONE_MS : SETTLE_IDLE_MS);
}

/** 做完了、还没登记过的任务。 */
export function collectTasks(d: CollectDeps, since: string): { run_id: string; wire: ImproveTaskWire }[] {
  const have = new Set(d.db.all<{ i: string }>(`SELECT task_id AS i FROM improve_outbox WHERE tenant_id = ? AND user_id = ?`, [d.tenantId, d.userId]).map((r) => r.i));
  return chains(d, since)
    .filter((c) => settled(d, c))
    .flatMap((c) => {
      const s = signalsOf(d, c, have);
      return s.wires.map((wire) => ({ run_id: s.root, wire }));
    });
}
/** 这次任务现在看得出哪些问题（给本人看，也是补一句话时挑的范围）。不看开没开反馈。 */
export const signalsOfRun = (d: CollectDeps, runId: string): ImproveTaskWire[] => chains(d, "", runId).flatMap((c) => signalsOf(d, c).wires);
