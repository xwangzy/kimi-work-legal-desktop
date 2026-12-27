/** V56 第三轮界面评审在内核里的改动：期限改日期、发出次数、问答留下的文字、没用 AI 不标 AI、签发记录、开庭几点。案情虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { newId, sha256Hex } from "@zr-legal/domain";
import { createDocx, readAigc, readZipEntries } from "@zr-legal/docx-engine";
import { keepSentTexts } from "../src/egress/sent-texts.ts";
import { sendsOf, summarizeEgress, wentOut } from "../src/services/egress-summary.ts";
import { unregisteredDates } from "../src/services/matter-hints.ts";
import { quoteUnits } from "../src/services/signoff.ts";
import { signedChecks } from "../src/services/signed-checks.ts";
import { externalFilename } from "../src/services/delivery-checks.ts";
import { guessServed } from "../src/services/served-documents.ts";
import { usedAi } from "../src/services/artifact-lineage.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "ui3-firm");
});
after(async () => {
  await k.kernel.close();
});

test("收到日期改过再登记的，旧日期不再说还没登记；隔得远的、别类文书的照样提醒", () => {
  const run = { matter_id: "m1", matter_title: "甲", title: "起草答辩状", args: { received_on: "2026-12-15" }, at: "2026-12-16T00:00:00Z" };
  const reg = (x: { doc_type: string; served_on: string; at: string }) => () => ({ deadlines: [], served: [x.served_on], services: [x] });
  const left = (x: { doc_type: string; served_on: string; at: string }) => unregisteredDates([run], reg(x), "2026-12-20").length;
  assert.equal(left({ doc_type: "complaint", served_on: "2026-12-17", at: "2026-12-18T00:00:00Z" }), 0);
  assert.equal(left({ doc_type: "judgment", served_on: "2026-12-17", at: "2026-12-18T00:00:00Z" }), 1, "收到判决是另一回事");
  assert.equal(left({ doc_type: "complaint", served_on: "2026-12-17", at: "2026-12-15T00:00:00Z" }), 1, "登记在填写之前：填的是新日子");
  assert.equal(left({ doc_type: "complaint", served_on: "2026-08-01", at: "2026-12-18T00:00:00Z" }), 1, "隔了几个月，多半是另一次送达");
});

test("引句：分号切开的括注拼回去，只剩括号的并进前一句，句首不挂上一句的出处", () => {
  const u = quoteUnits("申请人入职在先（证据2、3；申请人证据5）。（证据6）被申请人已足额支付。").map((x) => x.text);
  assert.equal(u.length, 2, JSON.stringify(u));
  assert.match(u[0]!, /证据2、3；申请人证据5）/);
  assert.match(u.at(-1)!, /^被申请人已足额支付/);
});

test("中途停下的也算发出，三处用同一个数；拦下的、没带字的查进度不算", async () => {
  const r = (outcome: string, chars = 100, purpose = "model") => ({ outcome, chars, destination_kind: "legal_gateway", note: JSON.stringify({ purpose }) });
  assert.deepEqual([r("sent"), r("failed"), r("unknown"), r("blocked"), r("failed", 0), r("sent", 0, "research"), r("failed", 40, "fetch")].map(wentOut), [true, true, true, false, false, false, false]);
  const db = k.kernel.db;
  const M = await newMatter(k);
  const m = db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const run = newId("run");
  db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by) VALUES (?,?,?,'a1.agent_task','1','succeeded',?,'{}',?)`, [run, m.tenant_id, M, run, m.created_by]);
  for (const [i, o] of ["sent", "sent", "failed", "blocked"].entries())
    db.run(
      `INSERT INTO egress_records (record_id, tenant_id, matter_id, run_id, destination_kind, destination_host, request_id, client_idempotency_id, chars, segments, pseudonym_findings, pseudonym_counts, doc_refs, note, outcome, completed, created_at) VALUES (?,?,?,?,'legal_gateway','h',?,?,100,1,0,'{}','[]',?,?,1,?)`,
      [newId("egressRecord"), m.tenant_id, M, run, `q${i}`, `c${i}`, JSON.stringify({ purpose: "model" }), o, `2026-12-22T00:00:0${i}Z`],
    );
  const s = summarizeEgress(db, run);
  assert.equal(s.model.requests, 3);
  assert.equal(s.model.unanswered, 1);
  assert.match(s.sentence, /3 次请求（其中 1 次没有收到回答，文字按已经发出算）/);
  assert.equal(sendsOf(s), 3);
  const recs = (await k.inv("egress.records", { run_id: run })).records;
  assert.equal(recs.filter((x: any) => x.went_out).length, 3, "逐条列的与汇总同一个数");
});

test("不挂事项的问答：发出的文字本人看得到，代号写明是谁；删掉问答一起删；认不出的会话不存", async () => {
  const db = k.kernel.db;
  const M = await newMatter(k);
  const m = db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const c = newId("qaConversation");
  const part = (seq: number, role: string, text: string) => ({ seq, role, text, sha: sha256Hex(`${role}\n${text}`) });
  assert.throws(() => keepSentTexts(db, { runId: c, requestId: "r0", parts: [part(0, "user", "问")] }), /unclaimed/);
  db.run(`INSERT INTO qa_conversations (conversation_id, tenant_id, user_id, title, token_key_b64) VALUES (?,?,?,'问', 'a2V5')`, [c, m.tenant_id, m.created_by]);
  db.run(`INSERT INTO qa_tokens (conversation_id, seq, token, category, value, normalized, source) VALUES (?,1,'〔自然人·ABCDEF〕','person','罗某','罗某','pattern')`, [c]);
  keepSentTexts(db, { runId: c, requestId: "r1", parts: [part(0, "system", "例如〔自然人·K7QX2M〕"), part(1, "user", "〔自然人·ABCDEF〕的经济补偿怎么算")] });
  const t = await k.inv("egress.text", { run_id: c, request_id: "r1" });
  assert.deepEqual(t.parts.map((x: any) => x.role), ["system", "user"]);
  assert.deepEqual(t.names, { "〔自然人·ABCDEF〕": "罗某" });
  db.run(`UPDATE qa_conversations SET user_id = 'usr_other' WHERE conversation_id = ?`, [c]);
  await assert.rejects(k.inv("egress.text", { run_id: c, request_id: "r1" }), /已经删除/, "别人的问答看不到");
  db.run(`UPDATE qa_conversations SET user_id = ? WHERE conversation_id = ?`, [m.created_by, c]);
  await k.inv("chat.delete", { conversation_id: c });
  assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM egress_texts WHERE run_id = ?`, [c])!.n, 0);
});

test("比对、整理案卷这类没用 AI 的成果不标 AI；让 AI 改过一版的、来源不明的照标", async () => {
  const db = k.kernel.db;
  const M = await newMatter(k);
  const m = db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const run = (scenario: string): string => {
    const id = newId("run");
    db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by) VALUES (?,?,?,?,'1','succeeded',?,'{}',?)`, [id, m.tenant_id, M, scenario, id, m.created_by]);
    return id;
  };
  const put = (runId: string | null, o: object = {}): string => {
    const id = putArtifact(k, M, createDocx("回稿比对报告", [{ heading: "一、改动", paragraphs: ["对方把付款期改为六十日。"] }]), { tenant: m.tenant_id, user: m.created_by, kind: "s1b_report", filename: "回稿比对报告-2026-12-22.docx", lineage: "ln_ui3", ...o });
    db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [runId, id]);
    return id;
  };
  const local = run("s1b.draft_compare");
  const a = put(local);
  assert.equal(usedAi(db, a), false);
  const b = put(local, { manifest: { saved_by: "draft.save" } });
  assert.equal(usedAi(db, b), false, "律师自己改了几个字，还是没用 AI");
  put(local, { manifest: { saved_by: "draft.ai_edit" } });
  assert.equal(usedAi(db, b), true, "同一份文件里有一版让 AI 改过");
  assert.equal(usedAi(db, put(run("a1.agent_task"), { lineage: "ln_ui3b" })), true);
  assert.equal(usedAi(db, put(null, { lineage: "ln_ui3c" })), true, "没有来源的说不准，照标");
  // 真下载一次：没用 AI 的不写标识、不提 AI；用过的写
  const saved = async (id: string) => {
    const bytes = Buffer.from((await k.inv("artifacts.download", { artifact_version_id: id })).data_base64, "base64");
    const head = [...readZipEntries(bytes)].filter(([n]) => /^word\/header.*\.xml$/.test(n)).map(([, b]) => b.toString("utf8")).join("");
    return { aigc: readAigc(bytes), text: head.replace(/<[^>]+>/g, "") };
  };
  const plain = await saved(put(local, { lineage: "ln_ui3d" }));
  assert.equal(plain.aigc, null);
  assert.match(plain.text, /内部稿/);
  assert.doesNotMatch(plain.text, /AI/);
  const marked = await saved(put(run("a1.agent_task"), { lineage: "ln_ui3e" }));
  assert.ok(marked.aigc);
  assert.match(marked.text, /AI/);
});

test("签发记录照实写勾了几项；没有这几条的不写", () => {
  assert.deepEqual(signedChecks({ lawyer_items: 4, lawyer_checked: [0, 2, 2, 9, "x"] }), { ticked: 2, total: 4 });
  assert.equal(signedChecks({ lawyer_items: 0, lawyer_checked: [] }), null);
  assert.equal(signedChecks({}), null);
});

test("对外版文件名只留一个日期；传票写了几点就带上", () => {
  assert.equal(externalFilename("回稿比对报告-2026-12-22.docx", "2026-12-22"), "回稿比对报告-20261222.docx");
  assert.equal(externalFilename("答辩状-20261220.docx", "2026-12-22"), "答辩状-20261222.docx");
  const time = (t: string) => guessServed("开庭传票.docx", `某某人民法院传票\n案由：买卖合同纠纷\n${t}\n应到处所：第三法庭`)?.stated.find((s) => s.name === "开庭")?.time;
  assert.equal(time("定于2027年1月14日上午9时30分开庭审理。"), "9:30");
  assert.equal(time("定于2027年1月14日下午2时开庭审理。"), "14:00");
  assert.equal(time("定于2027年1月14日开庭审理。"), undefined);
});
