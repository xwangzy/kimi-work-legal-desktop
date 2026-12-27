/**
 * 共性问题反馈（V57 平台一级，偏差 D-723）：授权、发件箱、补一句话、看结果、删除。认问题在 improve-collect.ts，格式在 @zr-legal/firm-trust。
 *
 * - 两道授权：律所管理员开（治理文件里带着开的时刻，缺省没有），本人再开。只收两个时刻之后开始的任务；个人工作室只看本人。
 * - 关掉即停：还没发的当场删掉，不再收集；关着的时候做的任务，以后再开也不补发。
 * - 发出去的每一个字都留一份在本机给本人看。要求删除的，云端删掉，本机这份标“已删除”，不再重发。
 * - 补的那句话：先把当事人换成“某公司”“某人”，再拿本人全部事项的名单、案情规则各扫一遍；扫出来的不让发。
 *   给本人看的就是要发的原文，点发送时连同它的摘要一起交回，对不上不发。
 */
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DomainError, validation, sha256Hex } from "@zr-legal/domain";
import {
  IMPROVE_DICT, IMPROVE_LIMITS, IMPROVE_REASONS, IMPROVE_SKILLS, IMPROVE_STAGES, improveNoteProblem, improveOutcomesProblem, improveTaskProblem, noteTextProblem, parseIssueKey,
  type ImproveNoteWire, type ImproveOutcome, type ImproveOutcomesBody, type ImproveTaskWire,
} from "@zr-legal/firm-trust";
import { readSecretFile, writeStagedSecret } from "../devices.ts";
import type { KernelDb } from "../db.ts";
import { dataLevelOf } from "../egress/gate-host.ts";
import { isolation } from "./isolation.ts";
import { governanceBody } from "./firm-governance.ts";
import { collectTasks, localId, signalsOfRun, type CollectDeps } from "./improve-collect.ts";

export const IMPROVE_KEY_FILE = "improve-key.json";
const DAY = 86_400_000;
/** 结果多久取一次 */
const OUTCOMES_EVERY_MS = 6 * 3600_000;
const STRIKES = 3;

export function loadOrCreateImproveKey(keysDir: string): Buffer {
  const path = join(keysDir, IMPROVE_KEY_FILE);
  if (existsSync(path)) {
    try {
      const f = readSecretFile<{ key?: unknown }>(path);
      const k = typeof f?.key === "string" ? Buffer.from(f.key, "base64") : Buffer.alloc(0);
      if (k.length === 32) return k;
    } catch {
      // 解封失败：下面换一把新的
    }
  }
  const key = randomBytes(32);
  writeStagedSecret(path, { v: 1, key: key.toString("base64"), created_at: new Date().toISOString() });
  return key;
}

type Call = (method: string, path: string, body?: unknown) => Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string; status?: number }>;
export interface ImproveDeps extends CollectDeps {
  /** 个人工作室：没有律所管理员这一道 */
  personal: () => boolean;
  request: Call | null;
  openSigned: <T>(envelope: unknown, kind: string) => T | null;
  audit: (action: string, detail?: string) => void;
  notify: () => void;
}
export interface NoteCheck {
  text: string;
  /** 发送时交回，对得上才发 */
  sha: string;
  /** 换掉了几处名字 */
  replaced: number;
  problem: string | null;
}
const WHY: Readonly<Record<string, string>> = {
  text_case_no: "里面有案号", text_long_number: "里面有一长串数字", text_amount: "里面有金额", text_date: "里面有具体日期", text_address: "里面有网址或邮箱", text_org: "里面有单位全称", text_control: "里面有看不见的符号", text_length: `要写一句话，不超过 ${IMPROVE_LIMITS.noteMax} 字`,
};
const NAME_OF: Readonly<Record<string, string>> = { 人: "某人", 姓: "某人", 公: "某公司", 单: "某单位", 机: "某单位" };

export class ImproveService {
  readonly #d: ImproveDeps;
  #retryAt = 0;
  #outcomesAt = 0;
  constructor(d: ImproveDeps) {
    this.#d = d;
  }
  get #who(): [string, string] {
    return [this.#d.tenantId, this.#d.userId];
  }
  #iso(): string {
    return new Date(this.#d.now()).toISOString();
  }

  /** 律所这一道：off 没开；personal 不需要；否则是开的时刻。 */
  firm(): { state: "off" | "on" | "personal"; since: string | null } {
    if (this.#d.personal()) return { state: "personal", since: null };
    const at = governanceBody(this.#d.db, this.#d.tenantId)?.improve_feedback;
    return at ? { state: "on", since: at } : { state: "off", since: null };
  }
  mine(): string | null {
    return this.#d.db.get<{ on_at: string | null }>(`SELECT on_at FROM improve_consent WHERE tenant_id = ? AND user_id = ?`, this.#who)?.on_at ?? null;
  }
  /** 从哪一刻起的任务可以收；两道没都开为 null。 */
  since(): string | null {
    const [firm, mine] = [this.firm(), this.mine()];
    return firm.state === "off" || !mine ? null : firm.since && firm.since > mine ? firm.since : mine;
  }
  setConsent(on: boolean): void {
    if (on === (this.mine() !== null)) return;
    if (on && this.firm().state === "off") throw new DomainError("conflict", "本所还没有开这一项。请管理员在管理台打开后，你再决定开不开", 409, { reason: "firm_off" });
    const at = this.#iso();
    this.#d.db.run(`INSERT INTO improve_consent (tenant_id, user_id, on_at, changed_at) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET on_at = excluded.on_at, changed_at = excluded.changed_at`, [...this.#who, on ? at : null, at]);
    if (!on) this.#dropPending();
    this.#d.audit(on ? "improve.on" : "improve.off");
  }
  #dropPending(): void {
    this.#d.db.run(`DELETE FROM improve_outbox WHERE tenant_id = ? AND user_id = ? AND sent_at IS NULL`, this.#who);
  }
  /** 律所关了：还没发的当场删掉。 */
  firmChanged(): void {
    if (this.firm().state === "off") this.#dropPending();
  }

  /** 收集做完的任务。每条先按字典核一遍，不合格的不进发件箱。 */
  collect(): number {
    const since = this.since();
    if (!since) return 0;
    const at = this.#iso();
    const { db } = this.#d;
    let n = 0;
    for (const t of collectTasks(this.#d, since)) {
      if (improveTaskProblem(t.wire)) continue;
      n += db.run(`INSERT OR IGNORE INTO improve_outbox (task_id, tenant_id, user_id, run_id, body, created_at) VALUES (?,?,?,?,?,?)`, [t.wire.id, ...this.#who, t.run_id, JSON.stringify(t.wire), at]).changes;
    }
    return n;
  }

  /** 控制面同步的最后一步。云端还不支持的，北京时间当天不再试。 */
  async sync(call: Call): Promise<string> {
    if (this.#d.now() < this.#retryAt) return "unsupported";
    const out = this.since() ? await this.#flush(call) : (this.#dropPending(), "off");
    if (out !== "unsupported") await this.#refresh(call);
    return out;
  }
  async #flush(call: Call): Promise<string> {
    this.collect();
    const { db } = this.#d;
    const old = new Date(this.#d.now() - IMPROVE_LIMITS.maxAgeDays * DAY).toISOString();
    db.run(`UPDATE improve_outbox SET dropped = 'too_old' WHERE tenant_id = ? AND user_id = ? AND sent_at IS NULL AND dropped IS NULL AND created_at < ?`, [...this.#who, old]);
    // 收好以后事项才改成不上云、设了隔离的：没发的不发了
    for (const r of db.all<{ task_id: string; matter_id: string; confidentiality: string; consent_status: string }>(
      `SELECT o.task_id, m.matter_id, m.confidentiality, m.consent_status FROM improve_outbox o JOIN runs r ON r.run_id = o.run_id JOIN matters m ON m.matter_id = r.matter_id
        WHERE o.tenant_id = ? AND o.user_id = ? AND o.sent_at IS NULL AND o.dropped IS NULL`,
      this.#who,
    ))
      if (isolation(db, r.matter_id) !== null || dataLevelOf(r.confidentiality, r.consent_status) === "L3b") db.run(`UPDATE improve_outbox SET dropped = 'matter_closed' WHERE task_id = ?`, [r.task_id]);
    const rows = db.all<{ task_id: string; body: string; attempts: number }>(`SELECT task_id, body, attempts FROM improve_outbox WHERE tenant_id = ? AND user_id = ? AND sent_at IS NULL AND dropped IS NULL ORDER BY created_at, rowid LIMIT ?`, [...this.#who, IMPROVE_LIMITS.batch]);
    // 发之前再按字典核一遍：库被直接改过的不发
    const tasks: ImproveTaskWire[] = [];
    for (const r of rows) {
      const w = JSON.parse(r.body) as ImproveTaskWire;
      if (improveTaskProblem(w) || w.id !== r.task_id) db.run(`UPDATE improve_outbox SET dropped = 'invalid' WHERE task_id = ?`, [r.task_id]);
      else tasks.push(w);
    }
    if (tasks.length === 0) return "sent:0";
    const r = await call("POST", "/v1/devices/improve", { tid: this.#d.tenantId, dict: IMPROVE_DICT, tasks });
    if (!r.ok) {
      if (r.status === 404 || r.error === "cp_path_not_allowed" || r.error === "improve_dict_unknown") return this.#unsupported();
      if (r.error === "improve_off") {
        this.#dropPending();
        return "off";
      }
      if (r.error === "improve_invalid") {
        db.run(`UPDATE improve_outbox SET attempts = attempts + 1, dropped = CASE WHEN attempts + 1 >= ? THEN 'rejected' END WHERE task_id IN (SELECT value FROM json_each(?))`, [STRIKES, JSON.stringify(tasks.map((t) => t.id))]);
        return "rejected";
      }
      return r.error;
    }
    const at = this.#iso();
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const sent = JSON.stringify([...strs(r.json.accepted), ...strs(r.json.duplicate)]);
    db.run(`UPDATE improve_outbox SET sent_at = ? WHERE sent_at IS NULL AND tenant_id = ? AND user_id = ? AND task_id IN (SELECT value FROM json_each(?))`, [at, ...this.#who, sent]);
    for (const x of (Array.isArray(r.json.dropped) ? r.json.dropped : []) as { id?: unknown; reason?: unknown }[])
      // 当天的条数满了：留着明天再发
      if (typeof x?.id === "string" && x.reason !== "rate_limited") db.run(`UPDATE improve_outbox SET dropped = ? WHERE task_id = ? AND sent_at IS NULL`, [x.reason === "too_old" ? "too_old" : "rejected", x.id]);
    return `sent:${JSON.parse(sent).length}`;
  }
  #unsupported(): string {
    const BJ = 8 * 3600_000;
    this.#retryAt = Math.floor((this.#d.now() + BJ) / DAY) * DAY + DAY - BJ;
    return "unsupported";
  }

  /** 本人打开页面时取一次；平时随同步取，六小时一次。 */
  async refresh(): Promise<void> {
    if (this.#d.request) await this.#refresh(this.#d.request, 0);
  }
  /** 取“你反馈的几类问题处理到哪一步”。发过东西的才取。 */
  async #refresh(call: Call, every = OUTCOMES_EVERY_MS): Promise<void> {
    const { db } = this.#d;
    if (this.#d.now() - this.#outcomesAt < every) return;
    if (!db.get(`SELECT 1 AS x FROM improve_outbox WHERE tenant_id = ? AND user_id = ? AND sent_at IS NOT NULL LIMIT 1`, this.#who) && !db.get(`SELECT 1 AS x FROM improve_notes WHERE tenant_id = ? AND user_id = ? LIMIT 1`, this.#who)) return;
    const r = await call("GET", "/v1/devices/improve/outcomes");
    if (!r.ok) return;
    const b = this.#d.openSigned<ImproveOutcomesBody>(r.json, "kwl-improve-outcomes");
    if (!b || improveOutcomesProblem(b)) return;
    if (b.tid !== this.#d.tenantId || b.uid !== this.#d.userId) return;
    this.#outcomesAt = this.#d.now();
    let news = false;
    db.tx(() => {
      const had = new Map(db.all<{ key: string; body: string }>(`SELECT key, body FROM improve_outcomes WHERE tenant_id = ? AND user_id = ?`, this.#who).map((x) => [x.key, x.body]));
      for (const x of b.outcomes) {
        const body = JSON.stringify(x);
        if (had.get(x.key) === body) continue;
        news = true;
        db.run(`INSERT INTO improve_outcomes (tenant_id, user_id, key, body, seen_at) VALUES (?,?,?,?,NULL) ON CONFLICT DO UPDATE SET body = excluded.body, seen_at = NULL`, [...this.#who, x.key, body]);
      }
      const keep = new Set(b.outcomes.map((x) => x.key));
      for (const k of had.keys()) if (!keep.has(k)) db.run(`DELETE FROM improve_outcomes WHERE tenant_id = ? AND user_id = ? AND key = ?`, [...this.#who, k]);
    });
    if (news) this.#d.notify();
  }

  outcomes(): (ImproveOutcome & { seen: boolean })[] {
    return this.#d.db
      .all<{ body: string; seen_at: string | null }>(`SELECT body, seen_at FROM improve_outcomes WHERE tenant_id = ? AND user_id = ?`, this.#who)
      .map((r) => ({ ...(JSON.parse(r.body) as ImproveOutcome), seen: r.seen_at !== null }))
      .sort((a, b) => b.at.localeCompare(a.at));
  }
  seen(): void {
    this.#d.db.run(`UPDATE improve_outcomes SET seen_at = ? WHERE tenant_id = ? AND user_id = ? AND seen_at IS NULL`, [this.#iso(), ...this.#who]);
  }

  /** 全部发出的、待发的：wire 就是发出去的原文。 */
  items(limit = 200): { wire: ImproveTaskWire; run_id: string | null; matter_id: string | null; created_at: string; sent_at: string | null; dropped: string | null; erased_at: string | null }[] {
    return this.#d.db
      .all<any>(`SELECT run_id, (SELECT r.matter_id FROM runs r WHERE r.run_id = improve_outbox.run_id) AS matter_id, body, created_at, sent_at, dropped, erased_at FROM improve_outbox WHERE tenant_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`, [...this.#who, limit])
      .map(({ body, ...r }) => ({ ...r, wire: JSON.parse(body) }));
  }
  notes(): { wire: ImproveNoteWire; run_id: string | null; sent_at: string; erased_at: string | null }[] {
    return this.#d.db.all<any>(`SELECT run_id, body, sent_at, erased_at FROM improve_notes WHERE tenant_id = ? AND user_id = ? ORDER BY sent_at DESC LIMIT 100`, this.#who).map(({ body, ...r }) => ({ ...r, wire: JSON.parse(body) }));
  }
  counts(): { pending: number; sent: number; notes: number } {
    const n = (sql: string): number => this.#d.db.get<{ n: number }>(sql, this.#who)?.n ?? 0;
    return {
      pending: n(`SELECT COUNT(*) AS n FROM improve_outbox WHERE tenant_id = ? AND user_id = ? AND sent_at IS NULL AND dropped IS NULL`),
      sent: n(`SELECT COUNT(*) AS n FROM improve_outbox WHERE tenant_id = ? AND user_id = ? AND sent_at IS NOT NULL AND erased_at IS NULL`),
      notes: n(`SELECT COUNT(*) AS n FROM improve_notes WHERE tenant_id = ? AND user_id = ? AND erased_at IS NULL`),
    };
  }

  /** 云端的删掉。云端没答应之前，本机不标“已删除”。还没发的也不发了：开着的从这一刻重新算起，之前做完的任务不再收。 */
  async erase(): Promise<{ tasks: number; notes: number }> {
    const r = await this.#call("POST", "/v1/devices/improve/erase", { tid: this.#d.tenantId });
    const at = this.#iso();
    this.#d.db.tx(() => {
      this.#dropPending();
      this.#d.db.run(`UPDATE improve_consent SET on_at = ? WHERE tenant_id = ? AND user_id = ? AND on_at IS NOT NULL`, [at, ...this.#who]);
      this.#d.db.run(`UPDATE improve_outbox SET erased_at = ? WHERE tenant_id = ? AND user_id = ? AND sent_at IS NOT NULL AND erased_at IS NULL`, [at, ...this.#who]);
      this.#d.db.run(`UPDATE improve_notes SET erased_at = ? WHERE tenant_id = ? AND user_id = ? AND erased_at IS NULL`, [at, ...this.#who]);
    });
    this.#d.audit("improve.erase");
    return { tasks: Number(r.tasks ?? 0), notes: Number(r.notes ?? 0) };
  }
  async #call(method: string, path: string, body: unknown): Promise<Record<string, unknown>> {
    const r = this.#d.request ? await this.#d.request(method, path, body) : ({ ok: false, error: "offline" } as const);
    if (r.ok) return r.json;
    const text: Record<string, string> = { improve_off: "本所没有开共性问题反馈", improve_notes_limit: `一天最多补 ${IMPROVE_LIMITS.notesPerDay} 句，明天再说`, improve_note_invalid: "云端没有收：内容里有不该带的东西，请改一下再发" };
    throw new DomainError("provider_unavailable", text[r.error] ?? (("status" in r ? r.status : undefined) === 404 || r.error === "cp_path_not_allowed" ? "云端还没有升级到支持这一项的版本" : "没有连上云端，请稍后再试"), 503, { reason: r.error });
  }

  /** 这次任务看得出哪些问题：开没开反馈都能看，方便本人决定。 */
  ofRun(runId: string): ImproveTaskWire[] {
    return signalsOfRun(this.#d, runId);
  }

  /** 补的一句话：换掉名字、扫一遍，返回要发的原文。problem 不为空就不能发。 */
  checkNote(raw: unknown, o: { tokenize: (t: string) => string; general: (t: string) => string | null }): NoteCheck {
    const typed = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    let replaced = 0;
    const text = o.tokenize(typed).replace(/〔([^〕]*)〕/g, (_m, t: string) => {
      replaced++;
      return NAME_OF[t[0] ?? ""] ?? "某处";
    });
    const code = !text || [...text].length > IMPROVE_LIMITS.noteMax ? "text_length" : noteTextProblem(text);
    return { text, sha: sha256Hex(text), replaced, problem: code ? (WHY[code] ?? "里面有不该带的内容") : o.general(text) };
  }
  async sendNote(runId: string, issue: unknown, check: NoteCheck, given: unknown): Promise<"new" | "same"> {
    if (!this.since()) throw new DomainError("conflict", "先打开“反馈共性问题”，才能发这句话", 409, { reason: "improve_off" });
    if (check.problem) throw validation(`这句话不能发：${check.problem}`, { reason: "note_problem" });
    // 本人看的是哪几个字，发的就得是哪几个字
    if (given !== check.sha) throw new DomainError("conflict", "内容和刚才给你看的不一样了，请再看一遍", 409, { reason: "note_changed", check });
    const k = parseIssueKey(String(issue ?? ""));
    const t = k && this.ofRun(runId).find((x) => x.skill === k.skill);
    if (!k || !t) throw validation("请先选这句话说的是哪一类问题");
    const wire: ImproveNoteWire = { id: localId(this.#d.key, "note", runId, String(issue), check.text), skill: t.skill, ver: t.ver, s: k.s, r: k.r, text: check.text };
    const bad = improveNoteProblem(wire);
    if (bad) throw validation(`这句话不能发：${WHY[bad] ?? bad}`, { reason: bad });
    const r = await this.#call("POST", "/v1/devices/improve/note", { tid: this.#d.tenantId, note: wire });
    this.#d.db.run(`INSERT INTO improve_notes (note_id, tenant_id, user_id, run_id, body, sent_at) VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET sent_at = excluded.sent_at, erased_at = NULL`, [wire.id, ...this.#who, runId, JSON.stringify(wire), this.#iso()]);
    this.#d.audit("improve.note_sent", sha256Hex(check.text));
    return r.state === "duplicate" ? "same" : "new";
  }
}

/** 界面要的字典：代码都配着中文。 */
export const improveDict = () => ({ stages: IMPROVE_STAGES, reasons: Object.fromEntries(Object.entries(IMPROVE_REASONS).map(([k, v]) => [k, { label: v.label, means: v.means, stages: v.stages }])), skills: IMPROVE_SKILLS, limits: IMPROVE_LIMITS });

/** 离所清除：本机的授权、发送记录、补过的话与处理结果都删；还没发的不再发。已发到云端的要在此之前点“要求删除”。返回删了几行。 */
export function clearFeedback(db: KernelDb, tenantId: string, userId: string): number {
  return db.tx(() => ["improve_consent", "improve_outbox", "improve_notes", "improve_outcomes"].reduce((n, t) => n + Number(db.run(`DELETE FROM ${t} WHERE tenant_id = ? AND user_id = ?`, [tenantId, userId]).changes), 0));
}
