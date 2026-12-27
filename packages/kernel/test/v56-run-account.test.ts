/** V56 这次看了什么、没看什么；材料引用核对。只报账本里有记录的事实。名称均为虚构。 */
process.env.ZR_INTERNAL_SECRET = process.env.ZR_INTERNAL_SECRET ?? "v56-account-secret-0123456789abcdef";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { runAccount } from "../src/services/run-account.ts";

let k: TestKernel;
let M = "";
before(async () => {
  k = await makeKernel({ ZR_KERNEL_TCP: "off" }, "v56-account");
  M = await newMatter(k, { client_name: "柏青禾", counterparty: "石桥重工有限公司" });
});
after(async () => k.kernel.close());
const put = async (filename: string, text: string): Promise<string> => (await k.inv("materials.import", { matter_id: M, filename, data_base64: Buffer.from(text).toString("base64") })).document_version_id;

test("材料引用核对：对方文书里的法条逐处给结论，库里没有的如实说核不了", async () => {
  const d = await put("起诉状.txt", "依据《中华人民共和国民法典》第五百七十七条、《中华人民共和国民法典》第九千条、《某某市不存在的规定》第三条，请求判令被告支付货款。");
  const r = await k.inv("materials.citations", { document_version_id: d });
  assert.equal(r.filename, "起诉状.txt");
  assert.deepEqual(r.citations.items.map((i: { kind: string }) => i.kind), ["ok", "wrong", "outside"]);
  await assert.rejects(k.inv("materials.citations", { document_version_id: "docv_none" }));
});

test("账目：读了哪几份、没读哪几份、查了几条法、算了什么；后来才导入的不算没读", async () => {
  const a = await put("合同.txt", "第一条 甲方向乙方供货。");
  const b = await put("函件.txt", "催款函");
  const db = k.kernel.db;
  const est = await k.inv("runs.estimate", { matter_id: M, scenario: "a1.agent_task", document_version_ids: [a, b], goal: "写一份说明" });
  const { run_id } = await k.inv("runs.start", { matter_id: M, estimate_id: est.estimate_id, idempotency_key: `acc-${Date.now()}`, goal: "写一份说明" });
  let att = db.get<{ attempt_id: string }>(`SELECT attempt_id FROM attempts WHERE run_id = ?`, [run_id])?.attempt_id;
  for (let i = 0; !att && i < 100; i++) {
    await new Promise((f) => setTimeout(f, 50));
    att = db.get<{ attempt_id: string }>(`SELECT attempt_id FROM attempts WHERE run_id = ?`, [run_id])?.attempt_id;
  }
  const op = (tool: string, sum: object | null, status = "succeeded"): void => void db.run(`INSERT INTO tool_operations (tool_operation_id, run_id, attempt_id, tool, operation, params_hash, status, result_summary) VALUES (?,?,?,?,?,?,?,?)`, [`op_${Math.random()}`, run_id, att!, tool, tool, "x", status, sum && JSON.stringify(sum)]);
  assert.equal(runAccount(db, run_id, M).tracked, false, "没有读取记录就不说读了几份");
  op("materials.read_excerpt", { doc: a, chars: 12 });
  // 从任务目录里打开的也算读过；打开失败的不算
  const ev = (type: string, p: object): void => void db.run(`INSERT INTO run_events (run_id, attempt_id, seq, type, payload) SELECT ?, ?, COALESCE(MAX(seq), 0) + 1000, ?, ? FROM run_events WHERE run_id = ?`, [run_id, att!, type, JSON.stringify(p), run_id]);
  ev("agent.tool_started", { tool_call_id: "x1", tool: "Read", arg: "函件.txt" });
  ev("agent.tool_result", { tool_call_id: "x1", is_error: true });
  op("law.get_article", { found: true });
  op("law.get_article", { found: false });
  op("calc.interest", {});
  op("prodb.query", null, "failed");
  const me = db.get<{ t: string; u: string }>(`SELECT tenant_id AS t, created_by AS u FROM runs WHERE run_id = ?`, [run_id])!;
  for (const [n, st] of ["done", "running", "cancelled"].entries()) db.run(`INSERT INTO research_jobs (job_id, tenant_id, matter_id, run_id, user_id, request, summary, status, sources, created_at) VALUES (?,?,?,?,?,'{}',?,?,?,?)`, [`rj_${String(n).repeat(32)}`, me.t, M, run_id, me.u, `第 ${n + 1} 次`, st, JSON.stringify(["tianyancha"]), `2026-12-18T00:00:0${n}Z`]);
  await put("后来的.txt", "任务开始以后才导入");
  const r = await k.inv("runs.account", { run_id });
  assert.deepEqual([r.tracked, r.read.map((f: { name: string }) => f.name), r.unread], [true, ["合同.txt"], ["函件.txt"]]);
  assert.deepEqual([r.law.articles, r.law.missing, r.calc], [1, 1, ["利息"]]);
  assert.deepEqual(r.external.slice(0, 3).map((x: any) => [x.summary, x.ok, x.note]), [["第 1 次", true, null], ["第 2 次", false, "还没有查完"], ["第 3 次", false, "已取消"]], "平台库检索查成的写查成");
  assert.deepEqual(r.external.slice(3), [{ label: "本所订阅的数据库", summary: "查了 1 次", ok: false, note: "其中 1 次没查成" }]);
  ev("agent.tool_started", { tool_call_id: "x2", tool: "Read", arg: "函件.txt" });
  ev("agent.tool_result", { tool_call_id: "x2", is_error: false });
  assert.deepEqual(runAccount(db, run_id, M).unread, [], "重新打开成功就算读过");
  // 追问：小结先说这一轮做了什么，前一轮读过、查过的另列；整条追问链都没读的才算没读（V57 第四轮界面评审必改 3）
  const cols = db.all<{ name: string }>(`PRAGMA table_info(runs)`).map((c) => c.name).filter((c) => !["run_id", "input_snapshot", "idempotency_key"].includes(c)).join(", ");
  db.run(`INSERT INTO runs (run_id, idempotency_key, input_snapshot, ${cols}) SELECT 'run_next', 'acc-next', json_set(input_snapshot, '$.followup_of', run_id), ${cols} FROM runs WHERE run_id = ?`, [run_id]);
  const next = runAccount(db, "run_next", M);
  assert.deepEqual([next.read, next.unread, next.law.articles, next.external], [[], [], 0, []], "这一轮什么都没做");
  assert.deepEqual([next.before?.read.map((f) => f.name).sort(), next.before?.articles], [["函件.txt", "合同.txt"].sort(), 1]);
  assert.equal(runAccount(db, run_id, M).before, undefined, "头一轮没有“此前”");
  await k.inv("runs.cancel", { run_id, expected_version: db.get<{ v: number }>(`SELECT status_version AS v FROM runs WHERE run_id = ?`, [run_id])!.v }).catch(() => {});
});
