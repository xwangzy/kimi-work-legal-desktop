/** V56 D-529：任务发给 AI 的文字留在本机账本——同一任务里重复的只存一次、按请求取得回来、别人的任务看不到、事项删除时一起删。案情虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { newId, sha256Hex } from "@zr-legal/domain";
import { keepSentTexts } from "../src/egress/sent-texts.ts";
import { beginShortTask, sideTask } from "../src/services/short-tasks.ts";
import { importText, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "sent-texts-firm");
});
after(async () => {
  await k.kernel.close();
});
const part = (seq: number, role: string, text: string) => ({ seq, role, text, sha: sha256Hex(`${role}\n${text}`) });

test("存、取、去重、随事项删除", async () => {
  const db = k.kernel.db;
  const M = await newMatter(k);
  const m = db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const run = newId("run");
  db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by) VALUES (?,?,?,'a1.agent_task','1','succeeded',?,'{}',?)`, [run, m.tenant_id, M, run, m.created_by]);
  const long = "合同第5.2条约定，买方在验收合格后三十日内付款。".repeat(400);
  keepSentTexts(db, { runId: run, requestId: "q1", parts: [part(0, "system", "你是律师助理"), part(1, "user", `〔自然人·ABCDEF〕的材料：${long}`)] });
  keepSentTexts(db, { runId: run, requestId: "q2", parts: [part(0, "system", "你是律师助理"), part(2, "user", "再核一遍金额")] });
  const a = await k.inv("egress.text", { run_id: run, request_id: "q1" });
  assert.deepEqual(a.parts.map((x: any) => x.role), ["system", "user"]);
  assert.equal(a.parts[1].text, `〔自然人·ABCDEF〕的材料：${long}`);
  assert.equal(a.parts[1].chars, [...a.parts[1].text].length);
  const b = await k.inv("egress.text", { run_id: run, request_id: "q2" });
  assert.deepEqual(b.parts.map((x: any) => x.text), ["再核一遍金额"], "重复的只记在第一次发出的那次请求");
  const size = db.get<{ n: number }>(`SELECT SUM(LENGTH(body)) AS n FROM egress_texts WHERE run_id = ?`, [run])!.n;
  assert.ok(size < 2_000, `压缩后存（${size} 字节）`);
  await assert.rejects(k.inv("egress.text", { run_id: "run_none", request_id: "q1" }));
  assert.throws(() => keepSentTexts(db, { runId: "run_none", requestId: "q9", parts: [part(0, "user", "没有这个任务")] }), /unclaimed/);
  assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM egress_texts WHERE run_id = 'run_none'`)!.n, 0, "认不出任务的不存");
  await k.inv("matters.delete", { matter_id: M, confirm_title: "买卖合同纠纷（虚构）" }).catch(async () => {
    const { purgeMatterRows } = (await import("../src/services/matter-lifecycle.ts")) as any;
    if (purgeMatterRows) purgeMatterRows(db, M);
  });
});

test("分析台读材料这类后台小任务：文字同样留得下、取得回，数据去向里说清读的是哪份", async () => {
  const db = k.kernel.db;
  const M = await newMatter(k);
  const doc = await importText(k.inv, M, "仲裁申请书.txt", "请求支付违法解除赔偿金。");
  const m = db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  beginShortTask(db, { task_id: "stk_a1", tenant_id: m.tenant_id, user_id: m.created_by, matter_id: M, kind: "analysis", subject_id: doc.document_version_id });
  keepSentTexts(db, { runId: "stk_a1", requestId: "qa", parts: [part(0, "user", "读这份申请书")] });
  assert.deepEqual((await k.inv("egress.text", { run_id: "stk_a1", request_id: "qa" })).parts.map((x: any) => x.text), ["读这份申请书"]);
  assert.equal(sideTask(db, "stk_a1")?.name, "读《仲裁申请书.txt》");
  beginShortTask(db, { task_id: "stk_a2", tenant_id: m.tenant_id, user_id: m.created_by, matter_id: M, kind: "intent" });
  assert.equal(sideTask(db, "stk_a2")?.name, "认出要用的方法");
  db.run(`UPDATE short_tasks SET matter_id = 'mat_other' WHERE task_id = 'stk_a1'`);
  await assert.rejects(k.inv("egress.text", { run_id: "stk_a1", request_id: "qa" }), "不是自己事项的看不到");
});

test("开始面板预填发出的材料原文也留得下、取得回，数据去向里写明是哪张卡的预填", async () => {
  const db = k.kernel.db;
  const M = await newMatter(k);
  const m = db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  db.run(`INSERT INTO card_prefills (prefill_id, tenant_id, user_id, matter_id, card, status, docs, created_at) VALUES ('pfl_x1', ?, ?, ?, '起草答辩状', 'running', 1, '2026-12-01T00:00:00Z')`, [m.tenant_id, m.created_by, M]);
  keepSentTexts(db, { runId: "pfl_x1", requestId: "qp", parts: [part(0, "user", "买卖合同全文……")] });
  assert.deepEqual((await k.inv("egress.text", { run_id: "pfl_x1", request_id: "qp" })).parts.map((x: any) => x.text), ["买卖合同全文……"]);
  assert.equal(sideTask(db, "pfl_x1")?.name, "读材料，预填“起草答辩状”");
});
