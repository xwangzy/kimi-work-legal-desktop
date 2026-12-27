/**
 * V56（D-490）：外部检索真实取回的案号算有出处——只认本事项、取回并在原始返回里对得上的；只有要旨，加引号仍报回。
 * 反例同样要守住：凭记忆写的、别的事项查到的、调用失败的、整理时多写出来的、只是把检索词回显一遍的，照旧报“找不到”。
 * 闸门是用例替身（按协议返回写好的应答）；真实返回的格式待真实联调验证。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { createDocx } from "@zr-legal/docx-engine";
import type { ResearchRequestV1 } from "@zr-legal/research-contract";
import { KernelDb } from "../src/db.ts";
import { BlobStore } from "../src/blobs.ts";
import { ResearchJobs, type ResearchGatePort } from "../src/services/research-jobs.ts";
import { ProdbService } from "../src/services/prodb.ts";
import { CASE_EXTERNAL_QUOTE_FIX, CASE_NOT_IN_MATERIALS_FIX, materialCaseIndex } from "../src/services/case-provenance.ts";
import { extractCaseHits } from "../src/services/external-cases.ts";
import { checkDeliverable } from "../src/services/deliverable-check.ts";
import { checkArtifactCitations } from "../src/services/artifact-citations.ts";
import { LAWDB_SHIPPED } from "./helpers.ts";

const signerPub = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/keys/content-signing-dev.pub.json", import.meta.url)), "utf8")).publicKeyPem;
const lawdb = openLawdb(LAWDB_SHIPPED, { expectedSignerPubPem: signerPub });
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const REQ = { v: 1, purpose: "legal_research", subjects: [], checks: [], law_queries: [], case_queries: ["设备买卖检验期限内未提异议"] } as ResearchRequestV1;
const TASK = { tid: "ten_x", uid: "usr_x", mid: "mat_x", rid: "run_x" };
const YD = "（2024）虚01民终1001号";
const GIST = "买受人在检验期限内未提出质量异议的，视为标的物质量符合约定";

async function retrieved(o: { status?: string; items?: Record<string, string>[]; raw?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "kwl-v56-ext-"));
  const db = new KernelDb(join(dir, "l.db"));
  db.migrate();
  const raw = Buffer.from(o.raw ?? JSON.stringify({ data: [{ ah: "(2024)虚01民终1001号", fy: "云州市中级人民法院", cprq: "2024-05-06", yz: GIST }] }));
  let polled = false;
  const gate: ResearchGatePort = {
    async call(_t, body) {
      if (body.op === "start") return { status: 202, json: { job_id: `rj_${"a".repeat(32)}`, status: "running", sources: ["yuandian_law"] } };
      if (body.op === "ack") return { status: 200, json: { ok: true } };
      if (!polled) return (polled = true), { status: 200, json: { status: "running" } };
      const rec = { id: "R1", source: "yuandian_law", api: "案例检索", params: { q: "检验期限" }, retrieved_at: "2026-12-17T20:30:00Z", status: o.status ?? "ok", raw_file: "yd.json", kind: "case", items: o.items ?? [{ 案号: YD, 法院: "云州市中级人民法院", 裁判日期: "2024-05-06", 裁判要旨: GIST }], total: 1, url: null };
      return { status: 200, json: { status: "done", result: { schema: "kwl.research.v1", records: [rec], not_found: [], errors: [] }, files: [{ name: "yd.json", sha256: sha(raw), size: raw.length, b64: raw.toString("base64") }], problems: [] } };
    },
  };
  const jobs = new ResearchJobs({ db, blobs: new BlobStore(join(dir, "blobs")), gate, pollMs: 3_600_000 });
  const j = await jobs.start(TASK, REQ);
  await new Promise((r) => setTimeout(r, 20));
  await jobs.pollOne(j.job_id);
  return { db, jobs, job: jobs.get("mat_x", j.job_id)! };
}

const cites = (text: string, idx: ReturnType<typeof materialCaseIndex>) => checkDeliverable("研究备忘录", [{ heading: "类案", paragraphs: [text] }], { caseIndex: idx });

test("平台库（华宇元典）取回的案号有出处：交付前检查不再要求删去；签发页写明只有要旨、须找判决原文", async () => {
  const { db } = await retrieved();
  const idx = materialCaseIndex(db, "mat_x");
  const r = cites(`据华宇元典检索，${YD}案支持这一理解。`, idx);
  assert.ok(!r.issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX), JSON.stringify(r.issues));
  assert.match(r.note, /只有检索要旨.*判决原文/);
  const c = checkArtifactCitations(lawdb, "备忘录.docx", createDocx("备忘录", [{ heading: "类案", paragraphs: [`${YD}案可参考。`] }] as any), "2026-12-18", {}, idx);
  const it = c.items.find((i) => i.kind === "case")!;
  assert.match(it.source ?? "", /外部检索记录（华宇元典，2026-12-18 查询）/, "查询日按北京日期");
  assert.match(it.reason ?? "", /只有检索要旨，没有判决原文/);
  assert.equal(c.cases_unsourced, 0);
  assert.equal(c.cases_external, 1);
  assert.equal(c.unverified_offline, 1, "签发门禁不变：仍须律师逐个核对并勾选");
});

test("反例：凭记忆写的、别的事项查到的、调用失败的案号照旧报找不到", async () => {
  const { db } = await retrieved();
  const idx = materialCaseIndex(db, "mat_x");
  assert.ok(cites("（2024）虚01民终9999号案亦同。", idx).issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX));
  assert.ok(cites(`${YD}案亦同。`, materialCaseIndex(db, "mat_other")).issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX), "别的事项查到的不算");
  const failed = await retrieved({ status: "error" });
  assert.ok(cites(`${YD}案亦同。`, materialCaseIndex(failed.db, "mat_x")).issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX));
});

test("反例：托管智能体整理结果时多写出来、原始返回里没有的案号不登记，并在核对提示里写明", async () => {
  const { db, job } = await retrieved({ items: [{ 案号: YD, 裁判要旨: GIST }, { 案号: "（2024）虚01民终7777号", 裁判要旨: "编出来的" }] });
  const idx = materialCaseIndex(db, "mat_x");
  assert.ok(cites("（2024）虚01民终7777号案亦同。", idx).issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX));
  assert.ok(!cites(`${YD}案亦同。`, idx).issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX));
  assert.ok(job.problems.some((p) => p.includes("7777") && p.includes("原始返回")), JSON.stringify(job.problems));
});

test("只有要旨的案例加引号：哪怕与要旨逐字相同也报回，去掉引号即可", async () => {
  const { db } = await retrieved();
  const idx = materialCaseIndex(db, "mat_x");
  assert.ok(cites(`${YD}案认为：“${GIST}”。`, idx).issues.some((i) => i.fix === CASE_EXTERNAL_QUOTE_FIX));
  assert.ok(cites(`${YD}判决“${GIST}”。`, idx).issues.some((i) => i.fix === CASE_EXTERNAL_QUOTE_FIX), "没有引出语的也算");
  assert.ok(!cites(`${YD}案的要旨是买受人逾期未提异议即视为质量合格（据华宇元典，只有要旨）。`, idx).issues.some((i) => i.fix === CASE_EXTERNAL_QUOTE_FIX));
  assert.ok(!cites(`${YD}案适用《民法典》第六百二十一条“当事人约定检验期限的，买受人应当在检验期限内通知出卖人”。`, idx).issues.some((i) => i.fix === CASE_EXTERNAL_QUOTE_FIX), "引的是法条，不是判决");
});

test("律师后来把判决原文放进材料：改按材料对照，不再算只有要旨", async () => {
  const { db } = await retrieved();
  db.run(`INSERT INTO tenants (tenant_id, name) VALUES ('ten_x','虚构律所')`);
  db.run(`INSERT INTO users (user_id, tenant_id, display_name) VALUES ('usr_x','ten_x','测试律师')`);
  db.run(`INSERT INTO matters (matter_id, tenant_id, title, stance, created_by) VALUES ('mat_x','ten_x','虚构事项','买方','usr_x')`);
  db.run(`INSERT INTO document_versions (document_version_id, matter_id, tenant_id, filename, sha256, size_bytes, mime, storage_mode, storage_uri, uploaded_by) VALUES ('dv1','mat_x','ten_x','判决.docx','x',1,'x','import','blob://x','usr_x')`);
  db.run(`INSERT INTO parse_versions (parse_version_id, document_version_id, parser, parser_version, text_uri) VALUES ('pv1','dv1','p','1','x')`);
  db.run(`INSERT INTO parse_texts (parse_version_id, content) VALUES ('pv1', ?)`, [`${YD} 本院认为，买受人在约定期限内没有提出异议，应当支付价款。`]);
  const idx = materialCaseIndex(db, "mat_x");
  assert.ok(!cites(`${YD}案认为：“买受人在约定期限内没有提出异议，应当支付价款”。`, idx).issues.some((i) => i.kind === "citation"));
});

function prodb(reply: { text: string; is_error?: boolean }) {
  const db = new KernelDb(join(mkdtempSync(join(tmpdir(), "kwl-v56-pro-")), "l.db"));
  db.migrate();
  db.run(`INSERT INTO prodb_connections (source, status, client_id, endpoints, access_token, connected_at, calls) VALUES ('pkulaw','connected','c','{}','t','2026-12-18',0)`);
  const svc = new ProdbService({
    db,
    gate: async () => ({ ok: false, reason: "x" }),
    query: async (_t, b) => ({ status: 200, json: { result: { source: b.query.source, op: b.query.op, tool: "search_cases", queried_at: "2026-12-18T09:00:00+08:00", text: reply.text, truncated: false, is_error: reply.is_error ?? false, injection_suspected: false, cite_as: "据北大法宝" } } }),
  });
  return { db, svc };
}
const CASES = `1. 甲公司与乙公司买卖合同纠纷案\n案号：（2023）虚02民终55号\n审理法院：云州市青石区人民法院\n裁判日期：2023年8月9日\n裁判要旨：${GIST}。\n\n2. 丙厂诉丁店案\n案号：（2022）虚民申66号\n`;

test("订阅库类案结果先落库再索引：记案号、法院、日期与要旨；调用报错的不记", async () => {
  const { db, svc } = prodb({ text: CASES });
  await svc.query({ tid: "t", uid: "u", mid: "mat_x", rid: "run_x" }, { source: "pkulaw", op: "case_search", query: "检验期限内未提异议" });
  const row = db.get<any>(`SELECT * FROM external_cases WHERE matter_id = 'mat_x' AND case_no LIKE '%55号'`)!;
  assert.deepEqual([row.court, row.decided_on, row.source], ["云州市青石区人民法院", "2023-08-09", "pkulaw"]);
  assert.match(row.gist, /视为标的物质量符合约定/);
  const idx = materialCaseIndex(db, "mat_x");
  assert.ok(!cites("（2023）虚02民终55号、（2022）虚民申66号两案可参考。", idx).issues.some((i) => i.fix === CASE_NOT_IN_MATERIALS_FIX));
  const bad = prodb({ text: CASES, is_error: true });
  await bad.svc.query({ tid: "t", uid: "u", mid: "mat_x", rid: "run_x" }, { source: "pkulaw", op: "case_search", query: "检验期限" });
  assert.equal(bad.db.get<{ n: number }>(`SELECT COUNT(*) n FROM external_cases`)!.n, 0);
});

test("反例：拿凭记忆写的案号去查、数据库只把检索词回显一遍，不算查到", async () => {
  const q = "（2021）虚01民终321号";
  for (const text of [`未检索到与“${q}”相关的案例`, `检索词：${q}\n共 0 条`, JSON.stringify({ query: q, total: 0, items: [] })]) {
    const { db, svc } = prodb({ text });
    await svc.query({ tid: "t", uid: "u", mid: "mat_x", rid: "run_x" }, { source: "pkulaw", op: "case_keyword", query: q });
    assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) n FROM external_cases`)!.n, 0, text);
  }
  // 真查到这一件（有审理法院）就算
  assert.equal(extractCaseHits(`案号：${q}\n审理法院：云州市中级人民法院\n裁判要旨：略`, q).length, 1);
  assert.equal(extractCaseHits(JSON.stringify({ items: [{ case_number: q, court: "云州市中级人民法院" }] }), q).length, 1);
});
