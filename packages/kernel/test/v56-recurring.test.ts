/** V56（D-520）定时任务：到点发起、错过的不自动补、事项里有任务时等着、结案即停。事项名称虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { DomainError } from "@zr-legal/domain";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { cadenceText, createRecurringApi, nextAt, parseCadence } from "../src/services/recurring.ts";

const bj = (s: string): number => Date.parse(`${s}:00+08:00`);
const back = (iso: string | null): string => new Date(Date.parse(iso!) + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");

test("下一次的时间按北京时间算：每天、工作日避开周末与节假日、每周、每月末、只一次", () => {
  assert.equal(back(nextAt({ kind: "daily", time: "09:00" }, bj("2026-12-22T08:59"))), "2026-12-22 09:00");
  assert.equal(back(nextAt({ kind: "daily", time: "09:00" }, bj("2026-12-22T09:00"))), "2026-12-23 09:00");
  // 2026-12-25 周五 → 周一 12-28
  assert.equal(back(nextAt({ kind: "workday", time: "09:00" }, bj("2026-12-25T10:00"))), "2026-12-28 09:00");
  // 国庆假期里不做
  assert.ok(back(nextAt({ kind: "workday", time: "09:00" }, bj("2026-09-30T10:00"))) >= "2026-10-08");
  assert.equal(back(nextAt({ kind: "weekly", time: "18:30", dow: 1 }, bj("2026-12-22T10:00"))), "2026-12-28 18:30");
  assert.equal(back(nextAt({ kind: "monthly", time: "08:00", dom: 31 }, bj("2027-02-01T10:00"))), "2027-02-28 08:00");
  assert.equal(nextAt({ kind: "once", date: "2026-12-20", time: "08:00" }, bj("2026-12-22T10:00")), null);
  assert.equal(cadenceText({ kind: "weekly", time: "09:00", dow: 1 }), "每周一 09:00");
});

test("填错的时间不收：没有时间、过去的日期、不存在的日期、不认识的周期", () => {
  for (const bad of [{ kind: "daily" }, { kind: "daily", time: "25:00" }, { kind: "weekly", time: "09:00", dow: 8 }, { kind: "monthly", time: "09:00", dom: 0 }, { kind: "once", time: "09:00", date: "2020-01-01" }, { kind: "once", time: "09:00", date: "2030-02-30" }, { kind: "hourly", time: "09:00" }])
    assert.throws(() => parseCadence(bad), DomainError, JSON.stringify(bad));
});

let k: TestKernel;
before(async () => {
  k = await makeKernel({ ZR_RECURRING_POLL_MS: "off" }, "recurring-firm");
});
after(async () => {
  await k.kernel.close();
});

function seedRun(matterId: string, runId: string, over: Record<string, unknown> = {}, by?: string, status = "succeeded"): void {
  const id = k.kernel.identity;
  k.kernel.db.run(
    `INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by, created_at, updated_at, model) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [runId, id.tenantId, matterId, "a1.agent_task", "test", status, `idem-${runId}`, JSON.stringify({ goal: "写一份案件进展", title: "案件进展汇报", skill: "case-report", skill_args: { audience: "客户" }, document_version_ids: [], run_options: { mode: "auto", plan_first: true, preauthorized: ["search"] }, ...over }), by ?? id.userId, "2026-12-01T01:00:00.000Z", "2026-12-01T01:00:00.000Z", "legal/k3"],
  );
}

/** 只把“估价、发起”换成记录，其余走真实账本。 */
function rig(start: (p: any) => unknown = () => ({ run_id: "run_new" })) {
  let t = bj("2026-12-22T08:00");
  const calls: { method: string; p: any }[] = [];
  const api = createRecurringApi({
    db: k.kernel.db,
    deviceId: "dev-test",
    requireMatterWriter: () => undefined,
    runIsLocal: () => true,
    call: (method, p) => {
      calls.push({ method, p });
      return method === "runs.estimate" ? { estimate_id: "est_1" } : start(p);
    },
    maxMode: () => "default",
    modeRank: { chat: 0, manual: 1, default: 2, auto: 3 },
    audit: () => undefined,
    now: () => t,
  });
  return { api, calls, at: (s: string) => (t = bj(s)), me: k.kernel.identity };
}

test("到点按那次任务的方法与参数再发起：档位不超过上限、不带提前同意、不先等看计划；说明里带上一次的日期", async () => {
  const M = await newMatter(k, { stance: "被告", title: "设备款纠纷（虚构）" });
  seedRun(M, "r-src");
  const r = rig();
  const { item } = r.api["recurring.create"]({ source_run_id: "r-src", cadence: { kind: "weekly", time: "09:00", dow: 2 } }, r.me);
  assert.equal(item.cadence_text, "每周二 09:00");
  assert.equal(back(item.next_at), "2026-12-22 09:00");
  assert.deepEqual(await r.api["recurring.tick"]({}, r.me), { handled: 0, started: 0 });
  r.at("2026-12-22T09:01");
  assert.deepEqual(await r.api["recurring.tick"]({}, r.me), { handled: 1, started: 1 });
  const s = r.calls.find((c) => c.method === "runs.start")!.p;
  assert.equal(s.skill, "case-report");
  assert.deepEqual(s.skill_args, { audience: "客户" });
  assert.equal(s.mode, "default");
  assert.equal(s.plan_first, false);
  assert.equal("preauthorizations" in s, false);
  assert.match(s.goal, /写一份案件进展/);
  assert.match(s.goal, /上一次做于 2026-12-01/);
  assert.equal(s.model, "legal/k3");
  // 同一时点不会做两次；下一次排到下周
  assert.equal((await r.api["recurring.tick"]({}, r.me)).handled, 0);
  assert.equal(back(r.api["recurring.list"]({}, r.me).items[0]!.next_at), "2026-12-29 09:00");
  r.api["recurring.remove"]({ recurring_id: item.recurring_id }, r.me);
});

test("电脑关着错过两小时以上：不自动补，记成错过，律师点一下才补做；停掉再恢复不补停着的几次", async () => {
  const M = await newMatter(k, { stance: "原告", title: "租赁纠纷（虚构）" });
  seedRun(M, "r-miss");
  const r = rig();
  const id = r.api["recurring.create"]({ source_run_id: "r-miss", cadence: { kind: "daily", time: "09:00" } }, r.me).item.recurring_id;
  r.at("2026-12-22T11:30");
  await r.api["recurring.tick"]({}, r.me);
  assert.equal(r.calls.length, 0);
  let it = r.api["recurring.list"]({ matter_id: M }, r.me).items[0]!;
  assert.equal(back(it.missed_at), "2026-12-22 09:00");
  assert.equal(back(it.next_at), "2026-12-23 09:00");
  assert.equal((await r.api["recurring.run_now"]({ recurring_id: id }, r.me)).run_id, "run_new");
  it = r.api["recurring.list"]({ matter_id: M }, r.me).items[0]!;
  assert.equal(it.missed_at, null);
  assert.equal(back(it.next_at), "2026-12-23 09:00");
  r.api["recurring.update"]({ recurring_id: id, status: "paused" }, r.me);
  r.at("2026-12-26T09:00");
  assert.equal((await r.api["recurring.tick"]({}, r.me)).handled, 0);
  assert.equal(back(r.api["recurring.update"]({ recurring_id: id, status: "active" }, r.me).item.next_at), "2026-12-27 09:00");
  r.api["recurring.remove"]({ recurring_id: id }, r.me);
});

test("事项里有任务在跑：等它做完再开始；其他原因发起不了：写明原因，下一次照常", async () => {
  const M = await newMatter(k, { stance: "原告", title: "承揽纠纷（虚构）" });
  seedRun(M, "r-busy");
  let mode: "busy" | "quota" | "ok" = "busy";
  const r = rig(() => {
    if (mode === "busy") throw new DomainError("conflict", "这个事项里还有一个任务在进行", 409, { run_id: "x" });
    if (mode === "quota") throw new DomainError("conflict", "本月额度已用完", 409, { reason: "quota" });
    return { run_id: "run_ok" };
  });
  r.api["recurring.create"]({ source_run_id: "r-busy", cadence: { kind: "daily", time: "09:00" } }, r.me);
  const list = () => r.api["recurring.list"]({ matter_id: M }, r.me).items[0]!;
  r.at("2026-12-22T09:00");
  await r.api["recurring.tick"]({}, r.me);
  assert.match(list().last_error!, /等它做完/);
  assert.equal(back(list().next_at), "2026-12-22 09:00");
  mode = "ok";
  r.at("2026-12-22T09:20");
  assert.equal((await r.api["recurring.tick"]({}, r.me)).started, 1);
  assert.equal(list().last_error, null);
  mode = "quota";
  r.at("2026-12-23T09:00");
  await r.api["recurring.tick"]({}, r.me);
  assert.match(list().last_error!, /额度已用完/);
  assert.equal(back(list().next_at), "2026-12-24 09:00");
  assert.equal(back(list().missed_at), "2026-12-23 09:00");
  // 结案：停下并写明
  k.kernel.db.run(`UPDATE matters SET lifecycle = 'closed' WHERE matter_id = ?`, [M]);
  r.at("2026-12-24T09:00");
  await r.api["recurring.tick"]({}, r.me);
  assert.equal(list().status, "paused");
  assert.match(list().last_error!, /结案/);
  r.api["recurring.remove"]({ recurring_id: list().recurring_id }, r.me);
});

test("正在发起的那几秒里律师点了停、改了时间或删了：以他的操作为准，不被写回去", async () => {
  const M = await newMatter(k, { stance: "原告", title: "运输合同纠纷（虚构）" });
  seedRun(M, "r-race");
  let during: () => void = () => undefined;
  const r = rig(() => (during(), { run_id: "run_race" }));
  const id = r.api["recurring.create"]({ source_run_id: "r-race", cadence: { kind: "daily", time: "09:00" } }, r.me).item.recurring_id;
  const list = () => r.api["recurring.list"]({ matter_id: M }, r.me).items[0];
  r.at("2026-12-22T09:00");
  during = () => void r.api["recurring.update"]({ recurring_id: id, status: "paused" }, r.me);
  await r.api["recurring.tick"]({}, r.me);
  assert.equal(list()!.status, "paused");
  r.api["recurring.update"]({ recurring_id: id, status: "active" }, r.me);
  r.at("2026-12-23T09:00");
  during = () => void r.api["recurring.update"]({ recurring_id: id, cadence: { kind: "daily", time: "18:00" } }, r.me);
  await r.api["recurring.tick"]({}, r.me);
  assert.equal(back(list()!.next_at), "2026-12-23 18:00");
  r.at("2026-12-23T18:00");
  during = () => void r.api["recurring.remove"]({ recurring_id: id }, r.me);
  await r.api["recurring.tick"]({}, r.me);
  assert.equal(list(), undefined);
});

test("只有本人做完的整件任务能设定时；别人的看不到也动不了", async () => {
  const M = await newMatter(k, { stance: "原告", title: "运输纠纷（虚构）" });
  seedRun(M, "r-other", {}, "usr_someone");
  seedRun(M, "r-failed", {}, undefined, "failed");
  seedRun(M, "r-follow", { followup_of: "r-src" });
  seedRun(M, "r-mine");
  const r = rig();
  const c = { kind: "daily", time: "09:00" };
  for (const x of ["r-other", "r-failed", "r-follow", "nope"]) assert.throws(() => r.api["recurring.create"]({ source_run_id: x, cadence: c }, r.me), DomainError, x);
  const id = r.api["recurring.create"]({ source_run_id: "r-mine", cadence: c }, r.me).item.recurring_id;
  const other = { ...r.me, userId: "usr_someone" };
  assert.equal(r.api["recurring.list"]({}, other).items.length, 0);
  assert.throws(() => r.api["recurring.remove"]({ recurring_id: id }, other), DomainError);
  await assert.rejects(r.api["recurring.run_now"]({ recurring_id: id }, other), DomainError);
});

test("接进内核：走真实的估价与发起，没记录客户授权的事项发起不了，记录了的排上队", async () => {
  const cadence = { kind: "daily", time: "09:00" };
  const no = (await k.inv("matters.create", { title: "没有授权（虚构）", stance: "原告" })).matter.matter_id;
  seedRun(no, "r-no", { skill: undefined, skill_args: undefined });
  const a = (await k.inv("recurring.create", { source_run_id: "r-no", cadence })).item;
  await assert.rejects(k.inv("recurring.run_now", { recurring_id: a.recurring_id }));
  const M = await newMatter(k, { title: "定时联调（虚构）" });
  seedRun(M, "r-real", { skill: undefined, skill_args: undefined });
  const b = (await k.inv("recurring.create", { source_run_id: "r-real", cadence })).item;
  const { run_id } = await k.inv("recurring.run_now", { recurring_id: b.recurring_id });
  const row = k.kernel.db.get<any>(`SELECT matter_id, input_snapshot FROM runs WHERE run_id = ?`, [run_id])!;
  assert.equal(row.matter_id, M);
  assert.equal(JSON.parse(row.input_snapshot).title, "案件进展汇报");
  assert.equal((await k.inv("recurring.list", { matter_id: M })).items[0].last.run_id, run_id);
});

test("发起成功、还没记上就退出：重开后认领那一次，不再发起、不记成错过（D-526）", async () => {
  const M = await newMatter(k, { title: "甲（虚构）" });
  k.kernel.db.run("DELETE FROM recurring_tasks", []);
  seedRun(M, "r-claim");
  let started = 0;
  const r = rig((p) => {
    started++;
    seedRun(M, "r-claimed", {}, undefined, "running");
    k.kernel.db.run("UPDATE runs SET idempotency_key = ?, created_at = ? WHERE run_id = 'r-claimed'", [p.idempotency_key, "2026-12-22T01:00:30.000Z"]);
    throw new Error("进程被杀");
  });
  const { item } = r.api["recurring.create"]({ source_run_id: "r-claim", cadence: { kind: "once", date: "2026-12-22", time: "09:00" } }, r.me);
  const row = k.kernel.db.get<any>("SELECT * FROM recurring_tasks WHERE recurring_id = ?", [item.recurring_id])!;
  r.at("2026-12-22T09:00");
  await r.api["recurring.tick"]({}, r.me);
  // 还原成进程被杀的样子：行没有写回。三小时后才重开，也认得出来
  k.kernel.db.run("UPDATE recurring_tasks SET status='active', next_at=?, last_error=NULL, missed_at=NULL, last_run_id=?, times=0 WHERE recurring_id=?", [row.next_at, row.last_run_id, item.recurring_id]);
  r.at("2026-12-22T12:30");
  await r.api["recurring.tick"]({}, r.me);
  const it = r.api["recurring.list"]({ matter_id: M }, r.me).items[0]!;
  assert.equal(started, 1);
  assert.deepEqual([it.status, it.missed_at, it.last_error, it.times, it.last?.run_id], ["ended", null, null, 1, "r-claimed"]);
});

test("上限只数这台电脑上的；不能再写的事项自动停；自动档到点只按默认档发、标明是定时来的", async () => {
  const M = await newMatter(k, { title: "乙（虚构）" });
  seedRun(M, "r-auto", { run_options: { mode: "auto" } });
  k.kernel.db.run("DELETE FROM recurring_tasks", []);
  const make = (deviceId: string, over: Record<string, unknown> = {}) => createRecurringApi({ db: k.kernel.db, deviceId, requireMatterWriter: () => undefined, runIsLocal: () => true, call: () => ({}), maxMode: () => "auto", modeRank: { chat: 0, manual: 1, default: 2, auto: 3 }, audit: () => undefined, now: () => bj("2026-12-22T08:00"), ...over });
  const me = k.kernel.identity;
  const other = make("dev-other");
  for (let i = 0; i < 30; i++) other["recurring.create"]({ source_run_id: "r-auto", cadence: { kind: "daily", time: "09:00" } }, me);
  assert.throws(() => other["recurring.create"]({ source_run_id: "r-auto", cadence: { kind: "daily", time: "09:00" } }, me), /最多 30 个/);
  let got: any;
  const here = make("dev-here", { call: (m: string, p: any) => (m === "runs.estimate" ? { estimate_id: "e" } : ((got = p), { run_id: "r-x" })) });
  const { item } = here["recurring.create"]({ source_run_id: "r-auto", cadence: { kind: "daily", time: "09:00" } }, me);
  await here["recurring.run_now"]({ recurring_id: item.recurring_id }, me);
  assert.deepEqual([got.mode, got.trigger, got.plan_first], ["default", "schedule", false]);
  const locked = make("dev-here", { now: () => bj("2026-12-22T09:01"), requireMatterWriter: () => { throw new DomainError("forbidden", "事项已隔离", 403); } });
  await locked["recurring.tick"]({}, me);
  const it = locked["recurring.list"]({ matter_id: M }, me).items[0]!;
  assert.deepEqual([it.status, it.last_error], ["paused", "你在这个事项里已经不能新建任务，定时已停"]);
});
