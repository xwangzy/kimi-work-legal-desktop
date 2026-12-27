/**
 * V57 D-692：律师自己查专业数据库（不经任务）、按条号取回的法条接进成果引用核对。
 * 云端检索服务在用例里是替身（按协议返回写好的应答）；公司、案号、法规名都是虚构的。真实联调见 research/2026-12-24-V57-专项能力升级。
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStyledDocx, markdownToBlocks } from "@zr-legal/docx-engine";
import { openLawdb } from "@zr-legal/lawdb";
import type { ResearchRequestV1 } from "@zr-legal/research-contract";
import { mintTaskToken, taskTokenKey } from "../src/identity.ts";
import { BlobStore } from "../src/blobs.ts";
import { KernelDb } from "../src/db.ts";
import { createGateAuthorizer } from "../src/egress/gate-host.ts";
import { preflightLine, preflightOf } from "../src/executor/prompt-text.ts";
import { checkArtifactCitations } from "../src/services/artifact-citations.ts";
import { lookupIndex, materialCaseIndex } from "../src/services/case-provenance.ts";
import { externalLawLookup, interpretationKey, lawKey } from "../src/services/external-laws.ts";
import { ResearchJobs, type ResearchGatePort, type ResearchTask } from "../src/services/research-jobs.ts";

const repo = (p: string): string => join(import.meta.dirname, "../../..", p);
const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem });
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const RJ = (c: string): string => `rj_${c.repeat(32)}`;
const BODY = "海运货物的收货人应当自收到到货通知之日起三日内提取货物；逾期提取的，应当按日支付保管费。";
const CSV = `法规名称,法条号,内容,时效性,实施日期\n云州海运货物交付办法(2022修订),第十二条,"${BODY}",现行有效,20220501\n`;
const REQ = { v: 1, purpose: "contract_review", subjects: [], checks: [], law_queries: [], case_queries: [], articles: [{ law: "云州海运货物交付办法", article: "第十二条" }, { law: "云州海运货物交付办法", article: "第九十九条" }] } as unknown as ResearchRequestV1;

const answer = (rows: Record<string, unknown>[] = [{ 法规名称: "云州海运货物交付办法(2022修订)", 条号: "第十二条", 条文: BODY, 时效性: "现行有效", 施行日期: "2022-05-01" }]) => {
  const raw = Buffer.from(CSV);
  const rec = (o: Record<string, unknown>) => ({ source: "yuandian_law", api: "yd_law_search", kind: "law", retrieved_at: "2026-12-24T10:00:00+08:00", total: null, url: null, ...o });
  return {
    status: "done",
    result: {
      schema: "kwl.research.v1",
      records: [
        rec({ id: "R1", params: { 法规: "云州海运货物交付办法", 条号: "第十二条" }, status: "ok", raw_file: "R1.csv", items: rows }),
        rec({ id: "R2", params: { 法规: "云州海运货物交付办法", 条号: "第九十九条" }, status: "empty", raw_file: null, items: [] }),
      ],
      not_found: [{ item: "《云州海运货物交付办法》第九十九条", source: "yuandian_law", api: "yd_law_search", reason: "" }],
      errors: [],
    },
    files: [{ name: "R1.csv", sha256: createHash("sha256").update(raw).digest("hex"), size: raw.length, b64: raw.toString("base64") }],
    usage: { input: 1, cached: 0, output: 1, reasoning: 0 },
    fees: { calls: { yuandian_law: 2 }, sandbox_ms: 1 },
    problems: [],
  };
};

function setup(reply: object = answer()) {
  const dir = mkdtempSync(join(tmpdir(), "kwl-v57-rd-"));
  dirs.push(dir);
  const db = new KernelDb(join(dir, "l.db"));
  db.migrate();
  db.run(`INSERT INTO tenants (tenant_id, name) VALUES ('ten_x','虚构律所')`);
  db.run(`INSERT INTO users (user_id, tenant_id, display_name) VALUES ('usr_x','ten_x','测试律师')`);
  db.run(`INSERT INTO matters (matter_id, tenant_id, title, stance, created_by) VALUES ('mat_x','ten_x','虚构事项','买方','usr_x')`);
  const calls: { op: string; task: ResearchTask }[] = [];
  let during: ((t: ResearchTask) => void) | null = null;
  const gate: ResearchGatePort = {
    async call(task, body) {
      calls.push({ op: body.op, task });
      if (body.op === "start") during?.(task);
      return body.op === "start" ? { status: 202, json: { job_id: RJ("a"), sources: ["yuandian_law"] } } : { status: 200, json: body.op === "poll" ? reply : {} };
    },
  };
  const jobs = new ResearchJobs({ db, blobs: new BlobStore(join(dir, "blobs")), gate, pollMs: 3_600_000 });
  return { db, jobs, calls, onStart: (f: (t: ResearchTask) => void) => (during = f) };
}
const doc = (text: string): Buffer => createStyledDocx(markdownToBlocks(text));

test("律师自己查：任务不属于任何运行；发出时闸门按这个检索任务认人认事项，发完同一张令牌作废", async () => {
  const { db, jobs, calls, onStart } = setup();
  const auth = createGateAuthorizer({ db, secret: taskTokenKey(), revoked: { rids: new Set(), jtis: new Set() }, anonSalt: () => Buffer.alloc(32), tokenizerContext: () => ({ keyB64: "", parties: [], table: [], fullPseudonym: false, tableVersion: 1 }), fetchAllowlist: () => [], l3aStandardAllowed: () => false } as never);
  const seen: unknown[] = [];
  let token = "";
  onStart((t) => {
    const mint = (o: object) => mintTaskToken({ tid: "ten_x", uid: "usr_x", mid: "mat_x", rid: t.rid!, jti: "j1", scope: ["egress:research"], ...o }, 60);
    token = mint({});
    const ask = (tk: string, matterId = "mat_x") => auth({ token: tk, matterId, purpose: "research" });
    seen.push(ask(token), ask(mint({ uid: "usr_y" })), ask(token, "mat_other"));
  });
  const j = await jobs.start({ tid: "ten_x", uid: "usr_x", mid: "mat_x" }, REQ);
  assert.equal(j.run_id, null);
  assert.equal(calls[0]!.task.rid, j.job_id);
  const [mine, other, wrong] = seen as { ok: boolean; reason?: string; ctx?: { runId: string } }[];
  assert.ok(mine!.ok, mine!.reason ?? "");
  assert.equal(mine!.ctx!.runId, j.job_id);
  assert.deepEqual([other!.reason, wrong!.reason], ["claims_mismatch", "matter_mismatch"]);
  const late = auth({ token, matterId: "mat_x", purpose: "research" }) as { ok: boolean; reason?: string };
  assert.deepEqual([late.ok, late.reason], [false, "run_not_running"], "已经发出的不能再用同一张令牌发一次");
});

test("库外法条取回后：成果里引用的那一条给出原文、出处；转述的天数写错判错；没查到的写明很可能写错了", async () => {
  const { db, jobs } = setup();
  const j = await jobs.start({ tid: "ten_x", uid: "usr_x", mid: "mat_x" }, REQ);
  await jobs.pollOne(j.job_id);
  assert.equal(jobs.get("mat_x", j.job_id)!.status, "done");
  const check = (text: string, asOf = "2026-12-24") => checkArtifactCitations(lawdb, "意见.docx", doc(text), asOf, {}, materialCaseIndex(db, "mat_x")).items;
  const [ok] = check("收货人应当及时提货，见《云州海运货物交付办法》第十二条。");
  assert.deepEqual([ok!.kind, ok!.effective, ok!.article_text, ok!.source], ["ok", "2022-05-01", BODY, "华宇元典，2026-12-24 查询"]);
  const [bad] = check("《云州海运货物交付办法》第十二条规定，收货人应当自收到到货通知之日起五日内提取货物。");
  assert.equal(bad!.kind, "wrong");
  assert.match(bad!.reason!, /“五日”.*原文是“三日”/);
  const [none] = check("依照《云州海运货物交付办法》第九十九条，应予赔偿。");
  assert.deepEqual([none!.kind, /也没有查到这一条（华宇元典，2026-12-24 查询）/.test(none!.reason!)], ["outside", true]);
  const [early] = check("见《云州海运货物交付办法》第十二条。", "2021-01-01");
  assert.match(early!.reason!, /2022-05-01 起施行的版本，晚于分析截止日/);
  const [never] = check("见《云州内河航运管理办法》第三条。");
  assert.equal(never!.reason, "本机法规库没有收录这部法规，系统没法核对");
  assert.equal(externalLawLookup(db, "mat_other")("云州海运货物交付办法", "第十二条", "2026-12-24"), null, "别的事项查过的不算");
});

test("还没核过的给出拿去核什么；核过的不再给，案号查不到写明是在哪个库、哪天查的", async () => {
  const no = "（2023）虚02民终55号";
  const rec = { source: "yuandian_law", api: "yd_case_search", kind: "case", retrieved_at: "2026-12-24T10:00:00+08:00", total: null, url: null, status: "empty", raw_file: null, items: [] };
  const { db, jobs } = setup({ ...answer(), files: [], result: { schema: "kwl.research.v1", records: [{ ...rec, id: "R1", params: { 案号: no, 案例库: "普通" } }, { ...rec, id: "R2", params: { 案号: no, 案例库: "权威" } }], not_found: [], errors: [] } });
  const text = `参见《云州内河航运管理办法》第三条，以及${no}民事判决书。`;
  const items = (index = materialCaseIndex(db, "mat_x")) => checkArtifactCitations(lawdb, "意见.docx", doc(text), "2026-12-24", {}, index).items;
  assert.deepEqual(items().map((i) => i.ask), [{ law: "云州内河航运管理办法", article: "第三条" }, { case_no: no }]);
  const j = await jobs.start({ tid: "ten_x", uid: "usr_x", mid: "mat_x" }, { ...REQ, purpose: "legal_research", articles: [], case_numbers: [no] } as never);
  await jobs.pollOne(j.job_id);
  assert.equal(jobs.get("mat_x", j.job_id)!.status, "done");
  const after = items()[1]!;
  assert.deepEqual([after.ask, /没有查到这个案号（华宇元典，2026-12-24 查询）/.test(after.reason!)], [undefined, true]);
  // 核对对方材料自己的引用：案号在它自己里面出现不算出处；没查到的请对方提供文书
  assert.match(items(lookupIndex(db, "mat_x"))[1]!.reason!, /可以要求对方提供裁判文书/);
});

test("整理结果与原始返回对不上的条文不登记", async () => {
  const { db, jobs } = setup(answer([{ 法规名称: "云州海运货物交付办法", 条号: "第十二条", 条文: "收货人可以随时提取货物，不收保管费。" }]));
  const j = await jobs.start({ tid: "ten_x", uid: "usr_x", mid: "mat_x" }, REQ);
  await jobs.pollOne(j.job_id);
  assert.match(jobs.get("mat_x", j.job_id)!.problems.join(), /第十二条的条文在原始返回里对不上/);
  assert.equal(externalLawLookup(db, "mat_x")("云州海运货物交付办法", "第十二条", "2026-12-24"), null);
});

test("已经查过的写进开工前已知，助手不重复花钱查；法名写法不同也对得上", async () => {
  const { db, jobs } = setup();
  assert.doesNotMatch(preflightLine(preflightOf(db, "mat_x", [])), /专业数据库/);
  const j = await jobs.start({ tid: "ten_x", uid: "usr_x", mid: "mat_x" }, REQ);
  await jobs.pollOne(j.job_id);
  const line = preflightLine(preflightOf(db, "mat_x", []));
  assert.match(line, /已经查过专业数据库：\d{4}-\d{2}-\d{2} 法条：《云州海运货物交付办法》第十二条/);
  assert.ok(line.includes(j.job_id));
  assert.equal(new Set(["《中华人民共和国公司法》", "公司法（2023修订）", "公司法(2018年修正)", "公司法"].map(lawKey)).size, 1);
  assert.notEqual(lawKey("关于适用《民法典》婚姻家庭编的解释（一）"), lawKey("关于适用《民法典》婚姻家庭编的解释（二）"));
});

test("司法解释的简称与全称相认（V57 真实任务：文书写《企业破产法解释（二）》，登记的是“关于适用……若干问题的规定（二）”，四处都成了没核到）", () => {
  const full = "最高人民法院关于适用《中华人民共和国企业破产法》若干问题的规定（二）";
  for (const n of ["企业破产法解释（二）", "《企业破产法》司法解释二", "破产法司法解释（二）", "企业破产法规定（二）".replace("规定", "解释")]) assert.equal(interpretationKey(n), interpretationKey(full), n);
  assert.equal(interpretationKey("民法典合同编通则解释"), interpretationKey("最高人民法院关于适用《中华人民共和国民法典》合同编通则若干问题的解释"));
  // 序号不同、没写序号、别的法、不是司法解释的都不相认
  for (const n of ["企业破产法解释（三）", "企业破产法解释", "公司法解释（二）"]) assert.notEqual(interpretationKey(n), interpretationKey(full), n);
  for (const n of ["企业破产法", "云州海运货物交付办法", "保障农民工工资支付条例", "某法律服务管理规定"]) assert.equal(interpretationKey(n), null, n);
});
