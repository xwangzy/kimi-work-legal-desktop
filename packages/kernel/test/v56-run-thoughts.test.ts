// V56 D-540：AI 的思考过程与过程中写的话——正文只在本机表里，账本只记时刻与字数；随事项、随材料移除删除
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { makeKernel } from "./helpers.ts";
import { mirrorAgentEvent } from "../src/executor/run-context.ts";
import { dropThoughts, thoughtsOf } from "../src/services/run-thoughts.ts";
import { sanitizeProgress, slimAgentPayload } from "../src/executor/run-progress.ts";

const k = await makeKernel({}, "run-thoughts-firm");
after(() => k.kernel.close());
const db = k.kernel.db;
const TID = "ten_run-thoughts-firm";
const UID = "usr_run-thoughts-firm_test-lawyer";

test("账本里只有时刻与字数，正文在本机表里", async () => {
  const s = slimAgentPayload("agent.thought", { text: "先看管辖约定", chars: 6, started_at: "2026-12-23T01:00:00.000Z", duration_ms: 4200, extra: "x" });
  assert.deepEqual(s, { chars: 6, started_at: "2026-12-23T01:00:00.000Z", duration_ms: 4200 });
  assert.deepEqual(slimAgentPayload("agent.said", { text: "先核对管辖" }), { chars: 5 });
});

test("过程快照只收规矩的思考片段，长度封顶", () => {
  const p = sanitizeProgress({ thought: { text: "想".repeat(9_000), chars: 9_000, started_at: "2026-12-23T01:00:00.000Z" } })!;
  assert.equal(p.thought!.text.length, 6_000);
  assert.equal(p.thought!.chars, 9_000);
  assert.equal(sanitizeProgress({ thought: { text: "x", started_at: "昨天" } })!.thought, null);
  assert.equal(sanitizeProgress({})!.thought, null);
});

test("镜像、读取、删除", async () => {
  const r = await k.inv("matters.create", { title: "思考过程用例", client_name: "甲公司", stance: "原告" });
  const m = r.matter ?? r;
  const [run, attempt] = ["run_thoughts1", "att_thoughts1"];
  db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by) VALUES (?,?,?,?,?,?,?,?)`, [run, TID, m.matter_id, "a1.agent_task", "1", "running", `k-${run}`, UID]);
  const deps = { db } as any;
  assert.equal(mirrorAgentEvent(deps, run, attempt, 10_001, { type: "agent.thought", payload: { text: "先看〔自然人·AAAAAA〕的劳动合同", chars: 18, started_at: "2026-12-23T01:00:00.000Z", duration_ms: 900 } }), true);
  assert.equal(mirrorAgentEvent(deps, run, attempt, 10_002, { type: "agent.said", payload: { text: "材料读完了，先算工龄" } }), true);
  assert.equal(mirrorAgentEvent(deps, run, attempt, 10_003, { type: "agent.whatever", payload: {} }), false);
  const kept = [...thoughtsOf(db, run).values()];
  assert.deepEqual(kept, ["先看〔自然人·AAAAAA〕的劳动合同", "材料读完了，先算工龄"]);
  assert.ok(!db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ?`, [run]).some((e) => /劳动合同|工龄/.test(e.payload)), "账本里没有正文");
  const ev = (await k.inv("runs.events", { run_id: run, limit: 50 })).events.filter((e: any) => /thought|said/.test(e.type));
  assert.deepEqual(ev.map((e: any) => e.payload.text), kept);
  assert.ok(ev.every((e: any) => !("attempt_id" in e)));
  dropThoughts(db, run);
  const after = (await k.inv("runs.events", { run_id: run, limit: 50 })).events.filter((e: any) => /thought|said/.test(e.type));
  assert.deepEqual(after.map((e: any) => e.payload.text), [null, null], "正文删掉后只剩时刻与字数");
});

test("按解析版本读材料：界面看到的是文件名，不是内部编号；别的事项的编号查不到", async () => {
  const r = await k.inv("matters.create", { title: "文件名用例", client_name: "乙公司", stance: "原告" });
  const m = r.matter ?? r;
  const { importText } = await import("./helpers.ts");
  const doc = await importText(k.inv, m.matter_id, "买卖合同.txt", "第八条 违约金按日千分之三计算。");
  const pv = db.get<{ parse_version_id: string }>(`SELECT parse_version_id FROM parse_versions WHERE document_version_id = ?`, [doc.document_version_id])!.parse_version_id;
  db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by) VALUES (?,?,?,?,?,?,?,?)`, ["run_names1", TID, m.matter_id, "a1.agent_task", "1", "running", "k-run_names1", UID]);
  for (const [seq, arg] of [[1, pv], [2, "psv_none"], [3, "合同.docx"]] as const) mirrorAgentEvent({ db } as any, "run_names1", "att_names1", 10_000 + seq, { type: "agent.tool_started", payload: { tool: "mcp__legal__materials_read_excerpt", tool_call_id: `c${seq}`, arg } });
  const args = (await k.inv("runs.events", { run_id: "run_names1", limit: 50 })).events.filter((e: any) => e.type === "agent.tool_started").map((e: any) => e.payload.arg);
  assert.deepEqual(args, ["买卖合同.txt", null, "合同.docx"]);
});
