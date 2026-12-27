/**
 * 定时任务（V56，D-520）：把做过的一件任务设成到点再做一次——例如每周一上午更新案件进展、每月核一次合同履约。
 *
 * - 样子取自一次已完成的任务：方法、参数、任务说明都从那次任务的快照里读；到点时材料取事项里当前有效的那些（可改为只用当时那几份）；
 * - 发起走 runs.estimate / runs.start 同一条路：客户授权、额度、隔离、退出模式照常检查；外部数据库查询仍逐条问律师；
 * - 只在建它的这台电脑、本人登录时到点发起。电脑关着错过的不自动补：两小时内开机照常做，更晚的记成“错过”，由律师点一下补做；
 * - 事项里正有任务在跑时等它做完；其他原因发起不了的写明原因，下一次照常。
 */
import { DomainError, newId, notFound, validation } from "@zr-legal/domain";
import { parseJson, type KernelDb } from "../db.ts";
import { sameAs } from "./lawyer-orders.ts";
import type { Identity } from "../identity.ts";
import { isRestDay } from "../tools/tools/cn-holidays.ts";

export interface Cadence {
  kind: "once" | "daily" | "workday" | "weekly" | "monthly";
  /** 北京时间 HH:MM */
  time: string;
  /** once */
  date?: string;
  /** weekly：1（周一）～ 7（周日） */
  dow?: number;
  /** monthly：1～31，当月没有这一天的取月末 */
  dom?: number;
}
export type MaterialsRule = "current" | "same";

const DAY = 86_400_000;
const BJ = 8 * 3_600_000;
/** 晚于这个时长才发现到点的，不自动做，记成错过 */
export const LATE_MS = 2 * 3_600_000;
const MAX_ACTIVE = 30;
const WEEK = ["", "一", "二", "三", "四", "五", "六", "日"];

export function parseCadence(x: unknown, now = Date.now()): Cadence {
  const c = (x ?? {}) as Record<string, unknown>;
  const time = String(c.time ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw validation("请选一个时间，例如 09:00", { field: "time" });
  switch (c.kind) {
    case "daily":
    case "workday":
      return { kind: c.kind, time };
    case "weekly": {
      const dow = Number(c.dow);
      if (!Number.isInteger(dow) || dow < 1 || dow > 7) throw validation("请选星期几", { field: "dow" });
      return { kind: "weekly", time, dow };
    }
    case "monthly": {
      const dom = Number(c.dom);
      if (!Number.isInteger(dom) || dom < 1 || dom > 31) throw validation("请选每月几号", { field: "dom" });
      return { kind: "monthly", time, dom };
    }
    case "once": {
      const date = String(c.date ?? "");
      const at = Date.parse(`${date}T${time}:00+08:00`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(at) || bjDate(at) !== date) throw validation("请选一个日期", { field: "date" });
      if (at <= now) throw validation("这个时间已经过了，请选以后的时间", { field: "date" });
      return { kind: "once", time, date };
    }
    default:
      throw validation("请选多久做一次", { field: "kind" });
  }
}

const bjDate = (ms: number): string => new Date(ms + BJ).toISOString().slice(0, 10);

/** after 之后的下一次（北京时间）；once 过了就没有下一次。 */
export function nextAt(c: Cadence, after: number): string | null {
  if (c.kind === "once") {
    const at = Date.parse(`${c.date}T${c.time}:00+08:00`);
    return at > after ? new Date(at).toISOString() : null;
  }
  const start = Date.parse(`${bjDate(after)}T00:00:00Z`);
  for (let i = 0; i < 400; i++) {
    const d = new Date(start + i * DAY);
    const date = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay() || 7;
    if (c.kind === "weekly" && dow !== c.dow) continue;
    if (c.kind === "monthly") {
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      if (d.getUTCDate() !== Math.min(c.dom!, last)) continue;
    }
    if (c.kind === "workday" && isRestDay(date)) continue;
    const at = Date.parse(`${date}T${c.time}:00+08:00`);
    if (at > after) return new Date(at).toISOString();
  }
  return null;
}

export function cadenceText(c: Cadence): string {
  if (c.kind === "once") return `${c.date} ${c.time} 做一次`;
  const when = c.kind === "daily" ? "每天" : c.kind === "workday" ? "每个工作日" : c.kind === "weekly" ? `每周${WEEK[c.dow!]}` : `每月 ${c.dom} 日`;
  return `${when} ${c.time}`;
}

interface Row {
  recurring_id: string;
  tenant_id: string;
  user_id: string;
  device_id: string;
  matter_id: string;
  source_run_id: string;
  title: string;
  cadence: string;
  materials: MaterialsRule;
  status: "active" | "paused" | "ended";
  next_at: string | null;
  missed_at: string | null;
  last_at: string | null;
  last_run_id: string | null;
  last_error: string | null;
  times: number;
}
export interface RecurringItem {
  recurring_id: string;
  matter_id: string;
  matter_title: string;
  title: string;
  cadence: Cadence;
  cadence_text: string;
  materials: MaterialsRule;
  status: Row["status"];
  next_at: string | null;
  missed_at: string | null;
  last: { run_id: string; status: string; at: string } | null;
  last_error: string | null;
  times: number;
}

export interface RecurringDeps {
  db: KernelDb;
  deviceId: string;
  requireMatterWriter: (matterId: string, who: Identity) => void;
  /** 这件任务是不是在这台电脑上做的（会话与工作区在本机） */
  runIsLocal: (runId: string) => boolean;
  call: (method: "runs.estimate" | "runs.start", p: Record<string, unknown>, who: Identity) => unknown;
  maxMode: (matterId: string) => string;
  modeRank: Readonly<Record<string, number>>;
  audit: (who: Identity, action: string, objectId: string) => void;
  now?: () => number;
}

export function createRecurringApi(d: RecurringDeps) {
  const now = (): number => d.now?.() ?? Date.now();
  const mine = (id: string, who: Identity): Row => {
    const r = d.db.get<Row>(`SELECT * FROM recurring_tasks WHERE recurring_id = ? AND tenant_id = ? AND user_id = ?`, [id, who.tenantId, who.userId]);
    if (!r) throw notFound("定时任务");
    return r;
  };
  /** slot：只在这一行还是“进行中、等着这一次”时才写——发起要几秒，期间律师停了、改了时间或删了，以他的为准。 */
  const set = (id: string, v: Partial<Row>, slot?: string): void => {
    const keys = Object.keys(v) as (keyof Row)[];
    d.db.run(`UPDATE recurring_tasks SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE recurring_id = ?${slot ? " AND status = 'active' AND next_at = ?" : ""}`, [...keys.map((k) => v[k] as string | number | null), new Date(now()).toISOString(), id, ...(slot ? [slot] : [])]);
  };
  const out = (r: Row): RecurringItem => {
    const c = parseJson<Cadence>(r.cadence, { kind: "daily", time: "09:00" });
    const m = d.db.get<{ title: string }>(`SELECT title FROM matters WHERE matter_id = ?`, [r.matter_id]);
    const last = r.last_run_id ? d.db.get<{ status: string }>(`SELECT status FROM runs WHERE run_id = ?`, [r.last_run_id]) : undefined;
    return {
      recurring_id: r.recurring_id,
      matter_id: r.matter_id,
      matter_title: m?.title ?? "",
      title: r.title,
      cadence: c,
      cadence_text: cadenceText(c),
      materials: r.materials,
      status: r.status,
      next_at: r.status === "active" ? r.next_at : null,
      missed_at: r.missed_at,
      last: last && r.last_at ? { run_id: r.last_run_id!, status: last.status, at: r.last_at } : null,
      last_error: r.last_error,
      times: r.times,
    };
  };
  /** 能拿来做样子的任务：本人在这台电脑上做完的 Agent 任务，不是追问（追问说的是“把上一份改一下”，隔段时间再说一遍没有意义）。 */
  const sample = (runId: string, who: Identity): { matter_id: string; model: string | null; snap: Record<string, any> } => {
    const r = d.db.get<{ matter_id: string; scenario: string; status: string; created_by: string; model: string | null; input_snapshot: string | null }>(`SELECT matter_id, scenario, status, created_by, model, input_snapshot FROM runs WHERE run_id = ? AND tenant_id = ?`, [runId, who.tenantId]);
    if (!r || r.created_by !== who.userId) throw notFound("任务");
    if (r.scenario !== "a1.agent_task" || !["succeeded", "partial"].includes(r.status)) throw validation("只有做完的任务可以设成定时");
    if (!d.runIsLocal(runId)) throw validation("这件任务是在另一台电脑上做的，请在那台电脑上设定时");
    const snap = parseJson<Record<string, any>>(r.input_snapshot, {});
    if (snap.followup_of) throw validation("这是接着上一份改的一轮，不能单独定时；请从最初那次任务设");
    return { matter_id: r.matter_id, model: r.model, snap };
  };
  const currentDocs = (matterId: string): string[] =>
    d.db
      .all<{ document_version_id: string }>(
        `SELECT document_version_id FROM document_versions v WHERE v.matter_id = ? AND v.quarantined_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM document_versions n WHERE n.supersedes = v.document_version_id AND n.matter_id = v.matter_id) ORDER BY v.created_at`,
        [matterId],
      )
      .map((x) => x.document_version_id);

  /** 发起一次。成功返回任务编号；失败抛出内核原因。 */
  const fire = async (r: Row, slot: string, who: Identity): Promise<string> => {
    // 这一次其实已经发起、只是还没来得及记上就退出了（V56，D-526）：认领那一次，不再发起、也不记成错过
    const key = `rec-${r.recurring_id}-${slot}`;
    const had0 = d.db.get<{ run_id: string; created_at: string }>(`SELECT run_id, created_at FROM runs WHERE tenant_id = ? AND idempotency_key = ? AND created_by = ?`, [who.tenantId, key, who.userId]);
    if (had0) {
      set(r.recurring_id, { last_at: new Date(Date.parse(had0.created_at)).toISOString(), last_run_id: had0.run_id, last_error: null, missed_at: null, times: r.times + 1 });
      return had0.run_id;
    }
    const { matter_id: matterId, model, snap } = sample(r.source_run_id, who);
    d.requireMatterWriter(matterId, who);
    const had: string[] = Array.isArray(snap.document_version_ids) ? snap.document_version_ids.map(String) : [];
    const live = currentDocs(matterId);
    // 当时没勾材料 = 可读全部，照旧；勾过的，“当时那几份”里已被新版本取代或移除的不再带
    const docs = had.length === 0 ? [] : r.materials === "same" ? had.filter((x) => live.includes(x)) : live;
    if (had.length > 0 && docs.length === 0) throw validation("当时用的材料已经不在了，请重新设一次");
    const goal = [String(snap.goal ?? "").trim(), r.last_at ? `这是定时再做的一次，上一次做于 ${bjDate(Date.parse(r.last_at))}：和那时相比新增或变化的事实、材料与期限，放在最前面单独说明；没有变化的也写明没有。` : ""].filter(Boolean).join("\n");
    const est = (await d.call("runs.estimate", { matter_id: matterId, scenario: "a1.agent_task", document_version_ids: docs, goal }, who)) as { estimate_id: string };
    const was = String(snap.run_options?.mode ?? "default");
    const max = d.maxMode(matterId);
    // 没有人在旁边：最高只到“默认”档
    const mode = [was, max, "default"].reduce((a, b) => ((d.modeRank[a] ?? 0) <= (d.modeRank[b] ?? 0) ? a : b));
    const run = (await d.call(
      "runs.start",
      {
        matter_id: matterId,
        estimate_id: est.estimate_id,
        idempotency_key: key,
        // 宿主按“定时”这条来路封顶档位；原来那次已经在这个事项里做过，提到别的事项的当事人不再问（换成代号发，不上云的照样拒绝）
        trigger: "schedule",
        other_matter_ok: true,
        ...(goal ? { goal } : {}),
        ...(snap.goal_card ? { goal_card: snap.goal_card } : {}),
        title: r.title,
        // 到点时律师不在旁边：不再先等他看计划；放手档的提前同意只对当次有效，这里不带
        mode,
        plan_first: false,
        ...(snap.skill ? { skill: snap.skill } : {}),
        ...(snap.skill && snap.skill_args ? { skill_args: snap.skill_args } : {}),
        ...(snap.skill && snap.skill_primary_output ? { primary_output: snap.skill_primary_output } : {}),
        learned: sameAs(d.db, matterId, r.source_run_id),
        ...(snap.learned?.method_id ? { method_id: snap.learned.method_id } : {}),
        ...(snap.pace === "fast" ? { pace: "fast" } : {}),
        ...(snap.length_target?.max ? { length_target: snap.length_target } : {}),
        ...(model ? { model } : {}),
      },
      who,
    )) as { run_id: string };
    set(r.recurring_id, { last_at: new Date(now()).toISOString(), last_run_id: run.run_id, last_error: null, missed_at: null, times: r.times + 1 });
    d.audit(who, "recurring.fired", r.recurring_id);
    return run.run_id;
  };
  const canWrite = (matterId: string, who: Identity): boolean => {
    try {
      d.requireMatterWriter(matterId, who);
      return true;
    } catch {
      return false;
    }
  };
  const fired = (r: Row, slot: string, who: Identity): boolean => !!d.db.get(`SELECT 1 AS x FROM runs WHERE tenant_id = ? AND idempotency_key = ? AND created_by = ?`, [who.tenantId, `rec-${r.recurring_id}-${slot}`, who.userId]);
  const busyOf = (e: unknown): boolean => e instanceof DomainError && e.code === "conflict" && !!(e.detail as { run_id?: string } | undefined)?.run_id;

  let ticking = false;
  /** 到点的逐个处理；返回处理了几个（界面据此刷新）。 */
  const tick = async (who: Identity): Promise<{ handled: number; started: number }> => {
    const done = { handled: 0, started: 0 };
    if (ticking) return done;
    ticking = true;
    try {
      const at = now();
      const due = d.db.all<Row>(`SELECT * FROM recurring_tasks WHERE status = 'active' AND tenant_id = ? AND user_id = ? AND device_id = ? AND next_at <= ? ORDER BY next_at LIMIT 20`, [who.tenantId, who.userId, d.deviceId, new Date(at).toISOString()]);
      for (const r of due) {
        const c = parseJson<Cadence>(r.cadence, { kind: "daily", time: "09:00" });
        const slot = r.next_at!;
        const next = nextAt(c, at);
        const after: Partial<Row> = { next_at: next, status: next ? "active" : "ended" };
        const lifecycle = d.db.get<{ lifecycle: string }>(`SELECT lifecycle FROM matters WHERE matter_id = ?`, [r.matter_id])?.lifecycle ?? "purged";
        if (lifecycle !== "active") {
          set(r.recurring_id, { status: "paused", last_error: "事项已结案，定时已停" });
        } else if (!canWrite(r.matter_id, who)) {
          set(r.recurring_id, { status: "paused", last_error: "你在这个事项里已经不能新建任务，定时已停" });
        } else if (at - Date.parse(slot) > LATE_MS && !fired(r, slot, who)) {
          set(r.recurring_id, { ...after, missed_at: slot });
        } else {
          try {
            await fire(r, slot, who);
            done.started++;
            set(r.recurring_id, after, slot);
          } catch (e) {
            if (busyOf(e)) {
              // 等那个任务做完，下一分钟再看；超过两小时按错过处理
              if (r.last_error === null) set(r.recurring_id, { last_error: "事项里还有任务在进行，等它做完就开始" });
              else continue;
            } else set(r.recurring_id, { ...after, last_error: (e as Error).message.slice(0, 300), missed_at: slot }, slot);
          }
        }
        done.handled++;
      }
      return done;
    } finally {
      ticking = false;
    }
  };

  return {
    "recurring.tick": (_p: any, who: Identity) => tick(who),
    "recurring.list": (p: any, who: Identity) => ({
      items: d.db
        .all<Row>(
          `SELECT r.* FROM recurring_tasks r JOIN open_matter_members mm ON mm.matter_id = r.matter_id AND mm.user_id = r.user_id AND mm.removed_at IS NULL
            WHERE r.tenant_id = ? AND r.user_id = ? AND r.device_id = ? ${p?.matter_id ? "AND r.matter_id = ?" : ""} ORDER BY r.status = 'active' DESC, r.next_at`,
          [who.tenantId, who.userId, d.deviceId, ...(p?.matter_id ? [String(p.matter_id)] : [])],
        )
        .map(out),
    }),
    "recurring.create": (p: any, who: Identity) => {
      const src = sample(String(p?.source_run_id ?? ""), who);
      d.requireMatterWriter(src.matter_id, who);
      const c = parseCadence(p?.cadence, now());
      // 只数在这台电脑上看得见、停得掉的
      const n = d.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM recurring_tasks r JOIN open_matter_members mm ON mm.matter_id = r.matter_id AND mm.user_id = r.user_id AND mm.removed_at IS NULL WHERE r.tenant_id = ? AND r.user_id = ? AND r.device_id = ? AND r.status = 'active'`,
        [who.tenantId, who.userId, d.deviceId],
      )!.n;
      if (n >= MAX_ACTIVE) throw validation(`定时任务最多 ${MAX_ACTIVE} 个，请先停掉几个`);
      const title = (typeof p?.title === "string" && p.title.replace(/\s+/g, " ").trim().slice(0, 40)) || String(src.snap.title || src.snap.goal || "定时任务").replace(/\s+/g, " ").slice(0, 40);
      const id = newId("recurring");
      const at = new Date(now()).toISOString();
      d.db.run(
        `INSERT INTO recurring_tasks (recurring_id, tenant_id, user_id, device_id, matter_id, source_run_id, title, cadence, materials, next_at, last_at, last_run_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, who.tenantId, who.userId, d.deviceId, src.matter_id, String(p.source_run_id), title, JSON.stringify(c), p?.materials === "same" ? "same" : "current", nextAt(c, now()), d.db.get<{ at: string }>(`SELECT updated_at AS at FROM runs WHERE run_id = ?`, [String(p.source_run_id)])?.at ?? at, String(p.source_run_id), at, at],
      );
      d.audit(who, "recurring.created", id);
      return { item: out(mine(id, who)) };
    },
    "recurring.update": (p: any, who: Identity) => {
      const r = mine(String(p?.recurring_id ?? ""), who);
      d.requireMatterWriter(r.matter_id, who);
      const v: Partial<Row> = {};
      if (p?.cadence !== undefined) Object.assign(v, { cadence: JSON.stringify(parseCadence(p.cadence, now())), missed_at: null, last_error: null });
      if (p?.materials === "same" || p?.materials === "current") v.materials = p.materials;
      if (p?.status === "paused") v.status = "paused";
      // 恢复、改了时间：从现在往后算下一次，停着期间错过的不补
      if (p?.status === "active" || v.cadence) {
        v.next_at = nextAt(parseJson<Cadence>(v.cadence ?? r.cadence, { kind: "daily", time: "09:00" }), now());
        if (!v.next_at) throw validation("这个时间已经过了，请改一个以后的时间", { field: "date" });
        v.status = p?.status === "paused" ? "paused" : "active";
        v.last_error = null;
      }
      if (p?.dismiss_missed === true) v.missed_at = null;
      if (Object.keys(v).length > 0) set(r.recurring_id, v);
      d.audit(who, "recurring.updated", r.recurring_id);
      return { item: out(mine(r.recurring_id, who)) };
    },
    "recurring.remove": (p: any, who: Identity) => {
      const r = mine(String(p?.recurring_id ?? ""), who);
      d.db.run(`DELETE FROM recurring_tasks WHERE recurring_id = ?`, [r.recurring_id]);
      d.audit(who, "recurring.removed", r.recurring_id);
      return { removed: true };
    },
    /** 现在做一次（补做错过的、或提前做）；不影响下一次的时间。 */
    "recurring.run_now": async (p: any, who: Identity) => {
      const r = mine(String(p?.recurring_id ?? ""), who);
      const runId = await fire(r, `now-${now()}`, who);
      return { run_id: runId, matter_id: r.matter_id };
    },
  };
}
