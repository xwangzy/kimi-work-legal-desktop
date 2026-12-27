/**
 * 第 77 批（D-374/D-376）：内核检索任务——经闸门发起、后台取结果、本机再校验、落本机后通知云端删除暂存。
 * 闸门在用例里是**用例替身**（ScriptedGate：按协议返回写好的应答），只用于单元用例；真实联调走 socketGatePort → 出站闸门 → 云端检索代理。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { KernelDb } from "../src/db.ts";
import { BlobStore } from "../src/blobs.ts";
import { ResearchJobs, type ResearchGatePort, type ResearchTask } from "../src/services/research-jobs.ts";
import type { ResearchRequestV1 } from "@zr-legal/research-contract";

const RJ = `rj_${"a".repeat(32)}`;
const RAW = Buffer.from('{"name":"甲科技有限公司"}');
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const REQ: ResearchRequestV1 = { v: 1, purpose: "due_diligence", subjects: [{ name: "甲科技有限公司" }], checks: ["profile"], law_queries: [], case_queries: [] } as ResearchRequestV1;
const TASK = { tid: "ten_x", uid: "usr_x", mid: "mat_x", rid: "run_x" };
const rec = (o: Record<string, unknown> = {}) => ({ id: "R1", source: "tianyancha", api: "工商信息-企业基本信息", params: { keyword: "甲科技有限公司" }, retrieved_at: "2026-12-07T10:00:00+08:00", status: "ok", raw_file: "tyc.json", kind: "company", items: [{ 名称: "甲科技有限公司" }], total: 1, url: null, ...o });

class ScriptedGate implements ResearchGatePort {
  calls: { op: string; task: ResearchTask; background: boolean }[] = [];
  poll: { status: number; json: any } = { status: 200, json: { status: "running" } };
  startReply: { status: number; json: any } = { status: 202, json: { job_id: RJ, status: "running", sources: ["tianyancha"] } };
  keys: (string | undefined)[] = [];
  /** 发起时断线：请求也许已经到了云端 */
  cut: Error | null = null;
  async call(task: ResearchTask, body: { op: "start" | "poll" | "ack"; key?: string }, o?: { background?: boolean }) {
    if (body.op === "start") this.keys.push(body.key);
    if (body.op === "start" && this.cut) throw this.cut;
    this.calls.push({ op: body.op, task, background: !!o?.background });
    if (body.op === "start") return this.startReply;
    if (body.op === "poll") return this.poll;
    return { status: 200, json: { ok: true } };
  }
}

/** start() 会立刻起一次后台取结果（运行中）：等它走完再改应答，避免与用例的 pollOne 交错。 */
const idle = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kwl-b77-rj-"));
  const db = new KernelDb(join(dir, "l.db"));
  db.migrate();
  const gate = new ScriptedGate();
  const changes: string[] = [];
  const jobs = new ResearchJobs({ db, blobs: new BlobStore(join(dir, "blobs")), gate, pollMs: 3_600_000, onChange: (_m, _j, s) => changes.push(s) });
  return { db, gate, jobs, changes };
}

test("发起：经闸门 op=start；结果“查到”须有本机收存的原始文件；落本机后通知云端删除暂存（op=ack，后台令牌不带运行）", async () => {
  const { gate, jobs, changes } = setup();
  const j = await jobs.start(TASK, REQ);
  await idle();
  assert.equal(j.status, "running");
  assert.deepEqual(j.sources, ["tianyancha"]);
  gate.poll = { status: 200, json: { status: "done", result: { schema: "kwl.research.v1", records: [rec()], not_found: [], errors: [] }, files: [{ name: "tyc.json", sha256: sha(RAW), size: RAW.length, b64: RAW.toString("base64") }], problems: [], usage: { input: 1, cached: 0, output: 1, reasoning: 0 }, fees: { calls: { tianyancha: 1 }, sandbox_ms: 1000 } } };
  await jobs.pollOne(j.job_id);
  const v = jobs.get("mat_x", j.job_id)!;
  assert.equal(v.status, "done");
  assert.equal(v.result!.records[0]!.status, "ok");
  assert.equal(v.files[0]!.sha256, sha(RAW));
  assert.match(v.files[0]!.storage_uri, /^blob:\/\/mat_x\//, "原始文件按事项存");
  assert.deepEqual(v.fees, { calls: { tianyancha: 1 }, sandbox_ms: 1000 });
  assert.deepEqual(gate.calls.map((c) => c.op), ["start", "poll", "poll", "ack"], "发起后立刻取一次（运行中），结束后取结果再 ack");
  assert.ok(gate.calls.slice(1).every((c) => c.background && !("rid" in c.task)), "后台取结果只绑事项");
  assert.deepEqual(changes, ["done"]);
  assert.equal(jobs.get("mat_other", j.job_id), null, "别的事项看不到");
});

test("本机再校验：云端声明的摘要与实际字节不符 → 不收这份文件，引用它的记录降为调用失败并记问题", async () => {
  const { gate, jobs } = setup();
  const j = await jobs.start(TASK, REQ);
  await idle();
  gate.poll = { status: 200, json: { status: "done", result: { schema: "kwl.research.v1", records: [rec()], not_found: [], errors: [] }, files: [{ name: "tyc.json", sha256: "b".repeat(64), size: RAW.length, b64: RAW.toString("base64") }], problems: [] } };
  await jobs.pollOne(j.job_id);
  const v = jobs.get("mat_x", j.job_id)!;
  assert.equal(v.files.length, 0);
  assert.equal(v.result!.records[0]!.status, "error");
  assert.ok(v.problems.some((p) => p.includes("摘要与云端声明不符")));
});

test("本机再校验：结果里出现这次没发出的数据源 → 丢弃；结果结构不合格 → 任务记失败（不当“查到”）", async () => {
  const { gate, jobs } = setup();
  const j = await jobs.start(TASK, REQ);
  await idle();
  gate.poll = { status: 200, json: { status: "done", result: { schema: "kwl.research.v1", records: [rec({ source: "pkulaw" })], not_found: [], errors: [] }, files: [{ name: "tyc.json", sha256: sha(RAW), b64: RAW.toString("base64") }] } };
  await jobs.pollOne(j.job_id);
  assert.equal(jobs.get("mat_x", j.job_id)!.result!.records.length, 0);
  gate.startReply = { status: 202, json: { job_id: `rj_${"e".repeat(32)}`, status: "running", sources: ["tianyancha"] } };
  const j2 = await jobs.start(TASK, REQ);
  await idle();
  gate.poll = { status: 200, json: { status: "done", result: { schema: "other" } } };
  await jobs.pollOne(j2.job_id);
  const v2 = jobs.get("mat_x", j2.job_id)!;
  assert.equal(v2.status, "failed");
  assert.equal(v2.error!.code, "research_result_invalid");
});

test("闸门拒绝（未开通 403）→ 任务记失败、错误原样带回；同一事项同时至多 2 个", async () => {
  const { gate, jobs } = setup();
  gate.startReply = { status: 403, json: { error: { code: "research_disabled", message: "本所还没有开通专业数据库检索" } } };
  await assert.rejects(jobs.start(TASK, REQ), /还没有开通/);
  assert.equal(jobs.list("mat_x")[0]!.status, "failed");
  // 旧云端（没有检索代理）：检索服务回通用 404“没有这条路由”→ 换成律师看得懂的话，不计费
  gate.startReply = { status: 404, json: { error: { code: "not_found", message: "没有这条路由" } } };
  await assert.rejects(jobs.start(TASK, REQ), /云端 1\.12\.0/);
  const old = jobs.list("mat_x")[0]!;
  assert.equal(old.status, "failed");
  assert.equal(old.error?.code, "research_not_available");
  assert.doesNotMatch(old.error?.message ?? "", /路由/);
  gate.startReply = { status: 202, json: { job_id: RJ, status: "running", sources: ["tianyancha"] } };
  await jobs.start(TASK, REQ);
  gate.startReply = { status: 202, json: { job_id: `rj_${"c".repeat(32)}`, status: "running", sources: ["tianyancha"] } };
  await jobs.start(TASK, REQ);
  await assert.rejects(jobs.start(TASK, REQ), /已有 2 个检索任务/);
});

test("云端丢了任务（404）→ 记失败并请重新发起；取消 → 通知云端并记取消", async () => {
  const { gate, jobs, changes } = setup();
  const j = await jobs.start(TASK, REQ);
  await idle();
  gate.poll = { status: 404, json: {} };
  await jobs.pollOne(j.job_id);
  assert.equal(jobs.get("mat_x", j.job_id)!.error!.code, "research_job_lost");
  gate.startReply = { status: 202, json: { job_id: `rj_${"d".repeat(32)}`, status: "running", sources: ["tianyancha"] } };
  const k = await jobs.start(TASK, REQ);
  await idle();
  const c = await jobs.cancel("mat_x", k.job_id, TASK);
  assert.equal(c!.status, "cancelled");
  assert.deepEqual(changes, ["failed", "cancelled"]);
});

test("V56 D-495：等待时带上云端给的步骤和次数，文字本机重写；做完就没有了", async () => {
  const { gate, jobs } = setup();
  const j = await jobs.start(TASK, REQ);
  await idle();
  assert.equal(jobs.get("mat_x", j.job_id)!.progress, null, "云端没给就是空");
  gate.poll = { status: 200, json: { status: "running", progress: { step: "company", text: "甲科技有限公司", counts: { company: 2 }, updated_at: "2026-12-18T02:00:00Z" } } };
  await jobs.pollOne(j.job_id);
  assert.equal(jobs.list("mat_x")[0]!.progress!.text, "正在查天眼查（天眼查 2 次）");
  gate.poll = { status: 200, json: { status: "failed", error: { code: "x", message: "y" } } };
  await jobs.pollOne(j.job_id);
  assert.equal(jobs.get("mat_x", j.job_id)!.progress, null);
});

const other = (n: number) => `rj_${String(n).repeat(32)}`;

test("发起后没收到答复：不说“没有发出”，写明不确定；同样的检索再发起用同一个编号，云端接得上；接上之后再发起是新的一次", async () => {
  const { db, gate, jobs } = setup();
  gate.cut = new Error("gate_timeout");
  await assert.rejects(jobs.start(TASK, REQ), /不确定这次检索开始了没有.*不重复计费/);
  assert.equal(jobs.list("mat_x")[0]!.error!.code, "research_start_unknown");
  gate.cut = null;
  gate.startReply = { status: 502, json: { error: { code: "research_upstream_unreachable", message: "专业数据库检索服务不可达" } } };
  await assert.rejects(jobs.start(TASK, REQ), /不确定/);
  gate.startReply = { status: 202, json: { job_id: RJ, status: "running", sources: ["tianyancha"] } };
  await jobs.start(TASK, REQ);
  assert.deepEqual(jobs.list("mat_x").map((x) => x.error?.code ?? x.status).sort(), ["research_start_resumed", "research_start_unknown", "running"].sort());
  db.run(`UPDATE research_jobs SET error_code = 'x' WHERE error_code = 'research_start_unknown'`, []);
  gate.startReply = { status: 202, json: { job_id: other(1), status: "running", sources: ["tianyancha"] } };
  await jobs.start(TASK, REQ);
  assert.match(gate.keys[0]!, /^lrj_[0-9a-f]{32}$/);
  assert.deepEqual([gate.keys[1], gate.keys[2]], [gate.keys[0], gate.keys[0]]);
  assert.notEqual(gate.keys[3], gate.keys[0]);
  // 闸门没起来：确定没发出，照旧这样说
  gate.cut = Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
  db.run(`UPDATE research_jobs SET status = 'done'`, []);
  await assert.rejects(jobs.start(TASK, { ...REQ, checks: ["abnormal"] }), /没有发出/);
});

test("发起到一半程序关了：重开后不一直显示排队、不占名额；排队的也能取消", async () => {
  const { db, jobs, changes } = setup();
  const add = (id: string, min: number): void => void db.run(`INSERT INTO research_jobs (job_id, tenant_id, matter_id, user_id, request, summary, status, created_at) VALUES (?, 'ten_x', 'mat_x', 'usr_x', ?, 's', 'queued', ?)`, [id, JSON.stringify(REQ), new Date(Date.now() - min * 60_000).toISOString()]);
  add("lrj_1", 10);
  add("lrj_2", 1);
  await jobs.tick();
  assert.deepEqual(["lrj_1", "lrj_2"].map((id) => jobs.get("mat_x", id)!.status), ["failed", "queued"]);
  assert.equal((await jobs.cancel("mat_x", "lrj_2", TASK))!.status, "cancelled");
  assert.deepEqual(changes, ["failed", "cancelled"]);
});

test("结果大到取不回来：当场记失败，不再一轮一轮重取；半小时前还挂着的不占名额", async () => {
  const { db, gate, jobs } = setup();
  const j = await jobs.start(TASK, REQ);
  await idle();
  gate.poll = { status: 502, json: { error: { code: "research_response_too_large" } } };
  await jobs.pollOne(j.job_id);
  assert.deepEqual([jobs.get("mat_x", j.job_id)!.status, jobs.get("mat_x", j.job_id)!.error!.code], ["failed", "research_response_too_large"]);
  assert.equal(gate.calls.at(-1)!.op, "ack", "通知云端删掉");
  gate.poll = { status: 502, json: {} };
  const next = (n: number) => ((gate.startReply = { status: 202, json: { job_id: other(n), status: "running", sources: ["tianyancha"] } }), jobs.start(TASK, REQ));
  await next(1);
  await next(2);
  await assert.rejects(jobs.start(TASK, REQ), /已有 2 个/);
  db.run(`UPDATE research_jobs SET created_at = ? WHERE status = 'running'`, [new Date(Date.now() - 31 * 60_000).toISOString()]);
  await next(3);
});
