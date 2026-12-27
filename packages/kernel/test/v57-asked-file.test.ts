/** V57 D-697：律师点名要哪一份，就以那一份为主文书（默认打开、排第一、复核以它为主）。案情为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelDb } from "../src/db.ts";
import { askedFile, primaryFileOf } from "../src/services/doc-type.ts";

test("要求里点名的那一份排第一；没点名的不猜", () => {
  const files = ["来函应对（内部稿）-云州澄岚食品.docx", "关于解约函的复函.docx"];
  assert.equal(askedFile("对方发来一封解约函。请写一份《关于解约函的复函》，发给对方。", files), "关于解约函的复函.docx");
  assert.equal(askedFile("请写一份《关于解约函的复函（草稿）》，另写《来函应对（内部稿）》给我看", files), "关于解约函的复函.docx", "两份都点了名，取先说的");
  assert.equal(askedFile("帮我回一下对方的函", files), null);
  assert.equal(askedFile("写答辩状和证据目录", ["证据目录.xlsx", "民事答辩状-2026-12-24.docx"]), "证据目录.xlsx", "没写书名号、名称不全的只认写全的");
});

test("选了方法的按方法登记的；没选的看点名，追问里没提就看上一轮；都没有再按助手加载的方法", () => {
  const db = new KernelDb(join(mkdtempSync(join(tmpdir(), "kwl-v57-asked-")), "l.db"));
  db.migrate();
  db.db.pragma("foreign_keys = OFF");
  const run = (id: string, snap: object) => db.run(`INSERT INTO runs(run_id, tenant_id, matter_id, created_by, idempotency_key, scenario, workflow_version, status, budget_points, input_snapshot, created_at, updated_at) VALUES (?, 't', 'm', 'u', ?, 'a1.agent_task', '1', 'succeeded', 0, ?, 'x', 'x')`, [id, id, JSON.stringify(snap)]);
  let n = 0;
  const file = (runId: string, name: string, kind = "agent_report") => db.run(`INSERT INTO artifact_versions(artifact_version_id, tenant_id, matter_id, run_id, kind, version, audience, status, filename, sha256, storage_uri, created_by, created_at) VALUES (?, 't', 'm', ?, ?, ?, 'internal', 'draft', ?, 's', 'u', 'u', ?)`, [`a${++n}`, runId, kind, n, name, `t${n}`]);
  run("r1", { goal: "请写一份《关于解约函的复函》" });
  file("r1", "来函应对（内部稿）.docx");
  file("r1", "关于解约函的复函.docx");
  file("r1", "草稿.md", "a1_agent_draft");
  assert.equal(primaryFileOf(db, "r1", () => "来函应对（内部稿）.docx"), "关于解约函的复函.docx");
  run("r2", { goal: "语气再硬一点", followup_of: "r1" });
  file("r2", "来函应对（内部稿）.docx");
  file("r2", "关于解约函的复函.docx");
  assert.equal(primaryFileOf(db, "r2", () => null), "关于解约函的复函.docx");
  run("r3", { goal: "请写一份《关于解约函的复函》", skill: "demand-letter", skill_primary_output: "来函应对（内部稿）.docx" });
  assert.equal(primaryFileOf(db, "r3", () => null), "来函应对（内部稿）.docx");
  run("r4", { goal: "回一下" });
  file("r4", "甲.docx");
  assert.equal(primaryFileOf(db, "r4", () => "律师函.docx"), "律师函.docx");
  // 追问里先说表格再说函：主文书还是函
  run("r5", { goal: "写一份《律师函》和《发送前核对》" });
  run("r6", { goal: "《发送前核对》第 4 行改一下；《律师函》里把“前述”去掉", followup_of: "r5" });
  file("r6", "发送前核对.xlsx", "agent_table");
  file("r6", "律师函.docx");
  assert.equal(primaryFileOf(db, "r6", () => null), "律师函.docx");
  db.close();
});
