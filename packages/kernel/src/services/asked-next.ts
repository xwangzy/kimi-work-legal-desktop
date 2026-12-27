/**
 * 上一件还在做时写下的下一句话（V56 第八轮界面评审 S4、D-617）。
 *
 * 原先只记在那一页的内存里：界面答应“上一件做完就接着处理”，换一页、刷新就没了，律师回来一看什么都没做。
 * 现在存在事项上：离开、刷新、重开都在，首页和提醒里看得到；上一件一做完就接着开始，要他先看材料和授权的改成提醒他看一眼。
 *
 * 开始任务仍由界面走 runs.estimate / runs.start（同一套拦法），这里只管记着、按次序取出、防止开两遍。
 */
import { DomainError, newId, validation } from "@zr-legal/domain";
import type { Identity } from "../identity.ts";
import type { KernelDb } from "../db.ts";
import { localRunSql } from "./run-ownership.ts";

export interface AskedNext {
  queue_id: string;
  matter_id: string;
  words: string;
  body: Record<string, unknown>;
  mode: "go" | "card";
  state: "waiting" | "starting" | "ready";
  note: string | null;
  created_at: string;
}
type Row = Omit<AskedNext, "body"> & { body: string; updated_at: string };

/** 一个事项最多排几件：再多就不是“接着说”，该另外安排了。 */
export const QUEUE_MAX = 5;
/** 隔了这么久才轮到的，先给他看一眼再开始：情况可能变了。 */
export const STALE_HOURS = 12;
/** 正在接上的那一件，超过这么久还没开始，多半是中途关了窗口。 */
const STARTING_MS = 3 * 60_000;
const LIVE = `('queued','running','recovering','waiting_input','waiting_approval','budget_paused')`;

const out = (r: Row): AskedNext => ({ queue_id: r.queue_id, matter_id: r.matter_id, words: r.words, body: JSON.parse(r.body) as Record<string, unknown>, mode: r.mode, state: r.state, note: r.note, created_at: r.created_at });
const now = (): string => new Date().toISOString();

export function queuedIn(db: KernelDb, matterId: string, userId: string): AskedNext[] {
  return db.all<Row>(`SELECT * FROM asked_next WHERE matter_id = ? AND user_id = ? AND state IN ('waiting','starting','ready') ORDER BY created_at, rowid`, [matterId, userId]).map(out);
}

const liveRun = (db: KernelDb, deviceId: string, matterId: string): boolean => !!db.get(`SELECT 1 AS x FROM runs r WHERE r.matter_id = ? AND r.scenario = 'a1.agent_task' AND r.status IN ${LIVE} AND ${localRunSql("r")}`, [matterId, deviceId]);
/** 排上之后最近结束的那一件，是不是做完了。没有的（排上时上一件刚好结束）算做完。 */
const lastEnded = (db: KernelDb, matterId: string, userId: string): string | null =>
  db.get<{ status: string }>(`SELECT status FROM runs WHERE matter_id = ? AND created_by = ? AND scenario = 'a1.agent_task' AND status NOT IN ${LIVE} ORDER BY updated_at DESC, rowid DESC LIMIT 1`, [matterId, userId])?.status ?? null;

const ENDED: Readonly<Record<string, string>> = { failed: "上一件没有做成", cancelled: "上一件被你停掉了", timed_out: "上一件超时停下了" };

/**
 * 取出现在可以接着做的：每个事项一件，按先后。直接开始的标成 starting（同一件不会被两个窗口开两遍），
 * 要他看一眼的标成 ready。没有轮到的一概不动。
 */
export function takeNext(db: KernelDb, deviceId: string, userId: string, at = Date.now()): AskedNext[] {
  return db.tx(() => {
    db.run(`UPDATE asked_next SET state = 'ready', note = '上次没有接上', updated_at = ? WHERE user_id = ? AND state = 'starting' AND updated_at < ?`, [now(), userId, new Date(at - STARTING_MS).toISOString()]);
    const go: AskedNext[] = [];
    const first = db.all<Row>(
      `SELECT q.* FROM asked_next q JOIN matters m ON m.matter_id = q.matter_id AND COALESCE(m.lifecycle,'active') = 'active'
        WHERE q.user_id = ? AND q.state = 'waiting'
          AND NOT EXISTS (SELECT 1 FROM asked_next p WHERE p.matter_id = q.matter_id AND p.user_id = q.user_id AND p.state IN ('waiting','starting','ready') AND (p.created_at < q.created_at OR (p.created_at = q.created_at AND p.rowid < q.rowid)))
        ORDER BY q.created_at LIMIT 20`,
      [userId],
    );
    for (const r of first) {
      if (liveRun(db, deviceId, r.matter_id)) continue;
      const ended = lastEnded(db, r.matter_id, userId);
      const why = ENDED[ended ?? ""] ?? (at - Date.parse(r.created_at) > STALE_HOURS * 3_600_000 ? "隔了一段时间才轮到" : null);
      const state = r.mode === "go" && !why ? "starting" : "ready";
      db.run(`UPDATE asked_next SET state = ?, note = ?, updated_at = ? WHERE queue_id = ?`, [state, why, now(), r.queue_id]);
      go.push(out({ ...r, state, note: why }));
    }
    return go;
  });
}

/** 首页“等我处理”：上一件做完了、等他看一眼的那几件。 */
export function readyFor(db: KernelDb, userId: string): { matter_id: string; matter_title: string; text: string; n: number; at: string }[] {
  return db.all(
    `SELECT q.matter_id, m.title AS matter_title, q.words AS text, 1 AS n, q.updated_at AS at FROM asked_next q JOIN matters m ON m.matter_id = q.matter_id AND COALESCE(m.lifecycle,'active') = 'active'
      WHERE q.user_id = ? AND q.state = 'ready' ORDER BY q.updated_at LIMIT 20`,
    [userId],
  );
}
/** 每个事项还排着几件（首页、任务列表里那一行后面写“还排着 1 件”）。 */
export const waitingCounts = (db: KernelDb, userId: string): Map<string, number> =>
  new Map(db.all<{ matter_id: string; n: number }>(`SELECT matter_id, COUNT(*) AS n FROM asked_next WHERE user_id = ? AND state IN ('waiting','starting') GROUP BY matter_id`, [userId]).map((r) => [r.matter_id, r.n]));

const BODY_KEYS = ["document_ids", "fresh", "length", "viewing", "answer", "draft", "chosen"] as const;

export function createAskedNextApi(d: { db: KernelDb; deviceId: string; requireMatterAccess: (matterId: string, id: Identity) => void }): Record<string, (p: any, id: Identity) => unknown> {
  const mine = (queueId: unknown, id: Identity): Row => {
    const r = d.db.get<Row>(`SELECT * FROM asked_next WHERE queue_id = ? AND user_id = ?`, [String(queueId ?? ""), id.userId]);
    if (!r) throw new DomainError("not_found", "这句话已经不在排队里了", 404);
    return r;
  };
  return {
    "matter.queue_add": (p, id) => {
      const mid = String(p?.matter_id ?? "");
      d.requireMatterAccess(mid, id);
      const words = typeof p?.words === "string" ? p.words.trim() : "";
      if (!words) throw validation("没有要排的话");
      if (words.length > 8000) throw validation("一句话最多 8000 字");
      if (queuedIn(d.db, mid, id.userId).length >= QUEUE_MAX) throw validation(`这个事项已经排着 ${QUEUE_MAX} 件，等做完几件再加`);
      const body = Object.fromEntries(BODY_KEYS.flatMap((k) => (p?.body?.[k] === undefined ? [] : [[k, p.body[k]]])));
      const q = newId("askedNext");
      d.db.run(`INSERT INTO asked_next (queue_id, tenant_id, user_id, matter_id, words, body, mode, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'waiting',?,?)`, [q, id.tenantId, id.userId, mid, words, JSON.stringify(body), p?.mode === "go" ? "go" : "card", now(), now()]);
      return { queue_id: q, queued: queuedIn(d.db, mid, id.userId) };
    },
    /** 撤回（也用于“改一下”：撤回来放回输入框）。已经开始的撤不回来，要停就去停那件任务。 */
    "matter.queue_drop": (p, id) => {
      const r = mine(p?.queue_id, id);
      if (r.state !== "waiting" && r.state !== "ready") throw new DomainError("conflict", "这件刚刚开始了，要停就在任务里点“停”", 409);
      d.db.run(`UPDATE asked_next SET state = 'withdrawn', updated_at = ? WHERE queue_id = ?`, [now(), r.queue_id]);
      return { queued: queuedIn(d.db, r.matter_id, id.userId) };
    },
    /** 界面开始之后回报：开始了哪一件；开始不了的，写明为什么，改成等他看一眼。 */
    "matter.queue_done": (p, id) => {
      const r = mine(p?.queue_id, id);
      const runId = typeof p?.run_id === "string" && p.run_id ? p.run_id : null;
      if (runId) d.db.run(`UPDATE asked_next SET state = 'done', run_id = ?, note = NULL, updated_at = ? WHERE queue_id = ?`, [runId, now(), r.queue_id]);
      else if (r.state === "starting") d.db.run(`UPDATE asked_next SET state = 'ready', note = ?, updated_at = ? WHERE queue_id = ?`, [String(p?.note ?? "").slice(0, 200) || "开始前要你看一眼", now(), r.queue_id]);
      return { ok: true };
    },
    "matter.queue_take": (_p, id) => ({ next: takeNext(d.db, d.deviceId, id.userId) }),
  };
}
