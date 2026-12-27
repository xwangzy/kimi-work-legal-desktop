/**
 * 学到的东西有没有用（V57 三级学习闭环的个人一级，偏差 D-720）。
 *
 * 原来只记“带上过几次”，看不出带上之后律师还改不改：一条写法带了十次、律师十次都照样自己改一遍，页面上仍显示“用了 10 次”。
 * 这里在律师保存、签发稿子的时候，对着那次任务带过的每一条判一个结果，全部按写死的规则，不问模型：
 *
 * | 结果 | 怎么判 |
 * |---|---|
 * | again 又改了同一处 | 写法：本人的改动里又出现了当初学它的那种改法；要点：追问里又说了一遍意思相近的话 |
 * | reverted 改回去了 | 写法：本人的改动正好是反方向 |
 * | wrong 用得不对 | 本人在“这次带上了什么”里点的 |
 * | held 没再动 | 稿子处理完了，上面三样都没有 |
 *
 * 自动停：
 * - 有害：改回去或点“用得不对”满 2 次（原来只有措辞、且只认正好对换的那一种，格式写法改回多少次都不停）。
 * - 没效果：最近 3 份处理过的稿子里有 2 份又改了同一处。
 * 停了告诉律师为什么；重新启用从头起算。方法（多步）不自动停，只把数字摆出来：一份稿子大改，说不清是哪一步不对。
 *
 * 前后对比只摆数字，不下“因为它”的结论：同一时间在用的写法不止一条，案子也不一样。
 */
import { phraseSwaps, listLearned, matchesRule, type EditPair, type LearnedDeps, type LearnedItem } from "./learned.ts";
import { partsOf, type DraftPart } from "./improve-codes.ts";
import { carriedItems } from "./style-check.ts";
import { chainRoot, chainRuns } from "./artifact-lineage.ts";
import { alike, asksOf, askKind } from "./skill-tuning.ts";

export type UseOutcome = "held" | "again" | "reverted" | "wrong";
/** 有害几次就停、最近几份里几份又改就停 */
export const HARM_LIMIT = 2;
export const WEAK_WINDOW = 3;
export const WEAK_LIMIT = 2;
/** 前后两边各要几份稿子才摆对比 */
export const COMPARE_MIN = 3;

const now = (): string => new Date().toISOString();

// ── 改了多少 ────────────────────────────────────────────

export interface SizedBlock {
  key: string;
  text: string;
  heading: boolean;
  table: boolean;
}
export interface EditSize {
  chars: number;
  changed: number;
  blocks: number;
  touched: number;
  parts: Partial<Record<DraftPart, [number, number]>>;
}
const len = (s: string): number => [...s.replace(/\s+/g, "")].length;
/** 一段里换掉了多少字：每处取换掉与换上两边长的那一边。太长算不动的，去掉头尾相同的部分按剩下的算。 */
export function changedChars(before: string, after: string): number {
  if (before === after) return 0;
  const swaps = phraseSwaps(before, after);
  if (swaps.length > 0) return swaps.reduce((n, s) => n + Math.max(len(s.from), len(s.to)), 0);
  let i = 0;
  while (i < before.length && i < after.length && before[i] === after[i]) i++;
  let j = 0;
  while (j < before.length - i && j < after.length - i && before[before.length - 1 - j] === after[after.length - 1 - j]) j++;
  return Math.max(len(before.slice(i, before.length - j)), len(after.slice(i, after.length - j)));
}
/** 比较助手的稿子与本人存下的一版。mine 说明这一段是不是本人动的（助手在页面里改的不算）。 */
export function editSize(base: readonly SizedBlock[], next: readonly { key: string; text: string }[], mine: (key: string) => boolean): EditSize {
  const parts = partsOf(base);
  const at = new Map(base.map((b, i) => [b.key, i]));
  const out: EditSize = { chars: 0, changed: 0, blocks: base.length, touched: 0, parts: {} };
  const add = (p: DraftPart, chars: number, changed: number): void => {
    const t = (out.parts[p] ??= [0, 0]);
    t[0] += chars;
    t[1] += changed;
  };
  base.forEach((b, i) => {
    out.chars += len(b.text);
    add(parts[i]!, len(b.text), 0);
  });
  const hit = (p: DraftPart, n: number): void => {
    if (n === 0) return;
    out.changed += n;
    out.touched++;
    add(p, 0, n);
  };
  const kept = new Set<string>();
  let last: DraftPart = "edit_head";
  for (const b of next) {
    const i = at.get(b.key);
    if (i === undefined) {
      if (mine(b.key)) hit(last, len(b.text));
      continue;
    }
    kept.add(b.key);
    last = parts[i]!;
    if (mine(b.key)) hit(last, changedChars(base[i]!.text, b.text));
  }
  base.forEach((b, i) => {
    if (!kept.has(b.key) && mine(b.key)) hit(parts[i]!, len(b.text));
  });
  return out;
}

export interface HandledDraft {
  run_id: string;
  lineage: string;
  matter_id: string;
  doc_type: string;
}
/** 记一份稿子处理完改了多少。同一份稿子分几次存的累加；字数按第一次见到的（助手那一版）算。 */
export function noteDraft(d: LearnedDeps, userId: string, x: HandledDraft, size: EditSize, approved: boolean): void {
  const have = d.db.get<{ chars: number; changed: number; touched: number; parts: string; approved: number }>(`SELECT chars, changed, touched, parts, approved FROM draft_edits WHERE tenant_id = ? AND user_id = ? AND run_id = ? AND lineage = ?`, [d.tenantId, userId, x.run_id, x.lineage]);
  if (have) {
    const parts = JSON.parse(have.parts) as EditSize["parts"];
    for (const [k, [c, n]] of Object.entries(size.parts) as [DraftPart, [number, number]][]) parts[k] = parts[k] ? [parts[k]![0], parts[k]![1] + n] : [c, n];
    d.db.run(`UPDATE draft_edits SET changed = ?, touched = ?, parts = ?, approved = ?, at = ? WHERE tenant_id = ? AND user_id = ? AND run_id = ? AND lineage = ?`, [
      have.changed + size.changed, have.touched + size.touched, JSON.stringify(parts), have.approved || approved ? 1 : 0, now(), d.tenantId, userId, x.run_id, x.lineage,
    ]);
    return;
  }
  const snap = d.db.get<{ s: string | null; v: string | null }>(`SELECT json_extract(input_snapshot, '$.skill') AS s, json_extract(input_snapshot, '$.skill_version') AS v FROM runs WHERE run_id = ?`, [x.run_id]);
  d.db.run(`INSERT INTO draft_edits (tenant_id, user_id, run_id, lineage, root_run, matter_id, doc_type, skill, skill_version, chars, changed, blocks, touched, parts, approved, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
    d.tenantId, userId, x.run_id, x.lineage, chainRoot(d.db, x.run_id), x.matter_id, x.doc_type, snap?.s ?? null, snap?.v ?? null, size.chars, size.changed, size.blocks, size.touched, JSON.stringify(size.parts), approved ? 1 : 0, now(),
  ]);
}

// ── 每一条的结果 ─────────────────────────────────────────

const RANK: Readonly<Record<UseOutcome, number>> = { held: 0, again: 1, reverted: 2, wrong: 3 };
/** 这一轮用着哪几条：追问不另外挑，沿用前面那一轮带上的，所以往回找到第一轮。 */
const usesOf = (d: Pick<LearnedDeps, "db">, runId: string): { item_id: string; run_id: string; outcome: UseOutcome | null }[] =>
  d.db.all(`SELECT item_id, run_id, outcome FROM learned_uses WHERE run_id IN (SELECT value FROM json_each(?))`, [JSON.stringify(chainRuns(d.db, runId))]);
/** 记一次结果；重的盖过轻的，同一份稿子先存一版没动、后来又改了同一处的，算又改了。返回有没有变。 */
export function setOutcome(d: LearnedDeps, itemId: string, runId: string, o: UseOutcome): boolean {
  const u = usesOf(d, runId).find((x) => x.item_id === itemId);
  if (!u || (u.outcome && RANK[u.outcome] >= RANK[o])) return false;
  d.db.run(`UPDATE learned_uses SET outcome = ?, outcome_at = ? WHERE item_id = ? AND run_id = ?`, [o, now(), itemId, u.run_id]);
  return true;
}

const sinceOf = (it: Pick<LearnedItem, "since" | "created_at">): string => it.since ?? it.created_at;
const recent = (d: LearnedDeps, it: LearnedItem): { outcome: UseOutcome }[] =>
  d.db.all<{ outcome: UseOutcome }>(`SELECT outcome FROM learned_uses WHERE item_id = ? AND outcome IS NOT NULL AND at >= ? ORDER BY outcome_at DESC, at DESC LIMIT ?`, [it.item_id, sinceOf(it), WEAK_WINDOW]);

/** 该不该停。返回写给律师看的原因，不停为 null。 */
export function pauseReason(d: LearnedDeps, it: LearnedItem): string | null {
  if (it.kind === "method") return null;
  if (it.reverts >= HARM_LIMIT) return it.kind === "style" ? `被你改回了${it.reverts === 2 ? "两" : ` ${it.reverts} `}次` : `你有 ${it.reverts} 次说它用得不对`;
  const last = recent(d, it);
  const again = last.filter((x) => x.outcome === "again").length;
  // 头两份就都又改了的，不必等第三份：第三份怎样都已经够停
  if (again < WEAK_LIMIT) return null;
  return it.kind === "style" ? `带上它写了最近 ${last.length} 份，你仍有 ${again} 份自己改了同一处` : `带上它做了最近 ${last.length} 次，你仍有 ${again} 次又说了一遍`;
}
/** 判一遍这一条；该停的停掉。 */
export function judge(d: LearnedDeps, it: LearnedItem): string | null {
  if (it.status !== "active") return null;
  const why = pauseReason(d, it);
  if (why) d.db.run(`UPDATE learned_items SET status = 'paused', pause_reason = ?, told_at = NULL, updated_at = ? WHERE item_id = ?`, [why, now(), it.item_id]);
  return why;
}

export interface Paused {
  item_id: string;
  text: string;
  why: string;
}
const fresh = (d: LearnedDeps, userId: string, ids: readonly string[]): LearnedItem[] => {
  const want = new Set(ids);
  return listLearned(d, userId, { statuses: ["active"] }).filter((x) => want.has(x.item_id));
};
const judgeAll = (d: LearnedDeps, userId: string, ids: readonly string[]): Paused[] =>
  fresh(d, userId, ids).flatMap((it) => {
    const why = judge(d, it);
    return why ? [{ item_id: it.item_id, text: String(it.body.text ?? it.body.title), why }] : [];
  });

/** 本人存下一版：对着每一条正在用的写法，看这次的改动是又改了同一处，还是改了回去。 */
export function settleEdits(d: LearnedDeps, userId: string, runId: string | null, pairs: readonly EditPair[]): Paused[] {
  const styles = listLearned(d, userId, { kind: "style", statuses: ["active"] }).filter((x) => x.rule_key);
  const used = new Set(runId ? usedBy(d, runId) : []);
  const moved: string[] = [];
  for (const it of styles) {
    const back = pairs.some((p) => matchesRule(it.rule_key!, p.after, p.before));
    const again = !back && pairs.some((p) => matchesRule(it.rule_key!, p.before, p.after));
    if (back) {
      d.db.run(`UPDATE learned_items SET reverts = reverts + 1, updated_at = ? WHERE item_id = ?`, [now(), it.item_id]);
      moved.push(it.item_id);
    }
    if (used.has(it.item_id) && (back || again) && setOutcome(d, it.item_id, runId!, back ? "reverted" : "again")) moved.push(it.item_id);
  }
  return judgeAll(d, userId, moved);
}
/** 稿子处理完了（存过或签发过）：这次带上的、没别的结果的，都算没再动。 */
export function settleHeld(d: LearnedDeps, userId: string, runId: string): void {
  d.db.run(`UPDATE learned_uses SET outcome = 'held', outcome_at = ? WHERE run_id IN (SELECT value FROM json_each(?)) AND outcome IS NULL AND EXISTS (SELECT 1 FROM runs r WHERE r.run_id = learned_uses.run_id AND r.created_by = ?)`, [now(), JSON.stringify(chainRuns(d.db, runId)), userId]);
}

/** 本人签发一份没动过的稿子：记一行“改了 0 字”，否则只有改过的稿子进统计，数字会偏高。 */
export function noteApproved(d: LearnedDeps, userId: string, x: HandledDraft, chars: number, blocks: number): void {
  noteDraft(d, userId, x, { chars, changed: 0, blocks, touched: 0, parts: {} }, true);
  settleHeld(d, userId, x.run_id);
}

/** 追问里的话，和上一轮带着的要点意思相近：等于那条要点没起作用，律师又说了一遍。 */
export function settleAsk(d: LearnedDeps, userId: string, prevRunId: string, text: string): Paused[] {
  const asks = asksOf(text).filter((t) => askKind(t) !== "case");
  if (asks.length === 0) return [];
  // 自己的与知识库的都看：上一轮带着哪几条、当时的文字，都在那次任务的快照里
  const items = carriedItems(d.db, prevRunId);
  const moved = items.filter((it) => it.kind === "point" && asks.some((a) => alike(a, it.text.replace(/（必须遵守）$/, ""))) && setOutcome(d, it.item_id, prevRunId, "again"));
  return judgeAll(d, userId, moved.map((x) => x.item_id));
}

/** 本人说这一条这次用得不对。再点一次撤回。 */
export function markWrong(d: LearnedDeps, userId: string, itemId: string, runId: string, on: boolean): Paused | null {
  const u = usesOf(d, runId).find((x) => x.item_id === itemId);
  if (!u || (u.outcome === "wrong") === on) return null;
  d.db.run(`UPDATE learned_uses SET outcome = ?, outcome_at = ? WHERE item_id = ? AND run_id = ?`, [on ? "wrong" : null, on ? now() : null, itemId, u.run_id]);
  d.db.run(`UPDATE learned_items SET reverts = MAX(0, reverts + ?), updated_at = ? WHERE item_id = ? AND tenant_id = ? AND user_id = ?`, [on ? 1 : -1, now(), itemId, d.tenantId, userId]);
  return on ? (judgeAll(d, userId, [itemId])[0] ?? null) : null;
}

// ── 给律师看的数字 ───────────────────────────────────────

export interface Side {
  drafts: number;
  /** 写法：这种改法本人动手改了几处；要点、方法没有这一项 */
  fixes: number | null;
  /** 平均改了几成字 */
  ratio: number | null;
}
export interface Effect {
  /** 带上过几次、其中几份稿子已经处理完 */
  used: number;
  handled: number;
  held: number;
  again: number;
  /** 改回去、说它用得不对 */
  bad: number;
  /** 前后都不足 COMPARE_MIN 份时为 null */
  before: Side | null;
  after: Side | null;
}
const ratioOf = (rows: readonly { chars: number; changed: number }[]): number | null => (rows.length === 0 ? null : rows.reduce((n, r) => n + Math.min(1, r.changed / Math.max(1, r.chars)), 0) / rows.length);

export function effectsOf(d: LearnedDeps, userId: string, items: readonly LearnedItem[]): Map<string, Effect> {
  const drafts = d.db.all<{ run_id: string; root_run: string; doc_type: string; chars: number; changed: number; at: string }>(`SELECT run_id, root_run, doc_type, chars, changed, at FROM draft_edits WHERE tenant_id = ? AND user_id = ? AND chars > 0`, [d.tenantId, userId]);
  const startOf = new Map(d.db.all<{ r: string; at: string }>(`SELECT run_id AS r, created_at AS at FROM runs WHERE tenant_id = ? AND created_by = ?`, [d.tenantId, userId]).map((x) => [x.r, new Date(x.at.includes("T") ? x.at : `${x.at.replace(" ", "T")}Z`).toISOString()]));
  const out = new Map<string, Effect>();
  for (const it of items) {
    const since = sinceOf(it);
    const uses = d.db.all<{ run_id: string; outcome: UseOutcome | null }>(`SELECT run_id, outcome FROM learned_uses WHERE item_id = ? AND at >= ?`, [it.item_id, since]);
    const n = (o: UseOutcome): number => uses.filter((u) => u.outcome === o).length;
    const e: Effect = { used: uses.length, handled: uses.filter((u) => u.outcome).length, held: n("held"), again: n("again"), bad: n("reverted") + n("wrong"), before: null, after: null };
    const types = it.scope.doc_types ?? [];
    const pool = drafts.filter((x) => types.length === 0 || types.includes(x.doc_type));
    const withIt = new Set(uses.map((u) => u.run_id));
    const [was, is] = [pool.filter((x) => (startOf.get(x.root_run) ?? x.at) < since), pool.filter((x) => withIt.has(x.root_run))];
    if (was.length >= COMPARE_MIN && is.length >= COMPARE_MIN) {
      const fixes = (runs: readonly { run_id: string }[]): number | null => {
        if (it.kind !== "style" || !it.rule_key) return null;
        const ids = [...new Set(runs.map((r) => r.run_id))];
        return d.db.get<{ n: number }>(`SELECT COALESCE(SUM(s.n), 0) AS n FROM learned_signals s JOIN artifact_versions a ON a.artifact_version_id = s.artifact_version_id WHERE s.tenant_id = ? AND s.user_id = ? AND s.rule_key = ? AND a.run_id IN (SELECT value FROM json_each(?))`, [d.tenantId, userId, it.rule_key, JSON.stringify(ids)])!.n;
      };
      e.before = { drafts: was.length, fixes: fixes(was), ratio: ratioOf(was) };
      e.after = { drafts: is.length, fixes: fixes(is), ratio: ratioOf(is) };
    }
    out.set(it.item_id, e);
  }
  return out;
}

/** 这次任务带过的条目编号。 */
export const usedBy = (d: Pick<LearnedDeps, "db">, runId: string): string[] => usesOf(d, runId).map((r) => r.item_id);

/** 知识库条目在本人这台电脑上的结果（团队一级汇总用，只有次数）。 */
export function tallyOf(d: LearnedDeps, itemId: string, since: string): { used: number; held: number; again: number; wrong: number } {
  const rows = d.db.all<{ o: UseOutcome | null; n: number }>(`SELECT outcome AS o, COUNT(*) AS n FROM learned_uses WHERE item_id = ? AND at >= ? GROUP BY outcome`, [itemId, since]);
  const n = (o: UseOutcome): number => rows.find((r) => r.o === o)?.n ?? 0;
  return { used: rows.reduce((s, r) => s + r.n, 0), held: n("held"), again: n("again"), wrong: n("wrong") + n("reverted") };
}

/** 刚自动停、本人还没看到的。 */
export const untold = (d: LearnedDeps, userId: string): Paused[] => {
  const ids = new Set(d.db.all<{ i: string }>(`SELECT item_id AS i FROM learned_items WHERE tenant_id = ? AND user_id = ? AND status = 'paused' AND told_at IS NULL AND pause_reason IS NOT NULL AND pause_reason <> '全部暂停'`, [d.tenantId, userId]).map((r) => r.i));
  return listLearned(d, userId, { statuses: ["paused"] }).filter((x) => ids.has(x.item_id)).map((x) => ({ item_id: x.item_id, text: String(x.body.text ?? x.body.title), why: x.pause_reason! }));
};
export const markTold = (d: LearnedDeps, userId: string): void => void d.db.run(`UPDATE learned_items SET told_at = ? WHERE tenant_id = ? AND user_id = ? AND status = 'paused' AND told_at IS NULL`, [now(), d.tenantId, userId]);
