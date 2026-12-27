/**
 * V56 D-522：同一个技能做了几次、每次都补同样的话，提示写进技能。只按规则在本机挑：带案情的、提问的、指着某一处说的不列；
 * 隔离的事项不看；写进去或说了“不用”之后只看新补的。人名、公司名全部虚构。
 */
process.env.ZR_INTERNAL_SECRET = process.env.ZR_INTERNAL_SECRET ?? "v56-tuning-secret-0123456789abcdef";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createDocx } from "@zr-legal/docx-engine";
import { newId } from "@zr-legal/domain";
import { createKernel } from "../src/index.ts";
import { LAWDB_FIXTURE, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";
import { projectIsolations } from "../src/services/isolation.ts";
import { alike, asksOf } from "../src/services/skill-tuning.ts";

const SLUG = "v56-tuning";
const who = { tenant: `ten_${SLUG}`, user: `usr_${SLUG}_test-lawyer` };
let k: TestKernel;
let A = "";
let B = "";
before(async () => {
  k = await makeKernel({ ZR_KERNEL_TCP: "off" }, SLUG);
  A = await newMatter(k, { title: "甲案（虚构）", client_name: "云栖机电有限公司", counterparty: "石桥重工有限公司" });
  B = await newMatter(k, { title: "乙案（虚构）", client_name: "澄湖仓储有限公司", counterparty: "北岭贸易有限公司" });
});
after(() => k.kernel.close());

let tick = 0;
/** 一次做完的任务；followup 时接在前一次后面。时刻往后排，免得同一毫秒。 */
function run(mid: string, snap: Record<string, unknown>): string {
  const id = newId("run");
  const at = new Date(Date.now() + 1000 * ++tick).toISOString();
  k.kernel.db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, budget_points, points_reserved, created_by, created_at) VALUES (?,?,?,'a1.agent_task','t','succeeded',?,?,1,0,?,?)`, [id, who.tenant, mid, id, JSON.stringify(snap), who.user, at]);
  return id;
}
const hints = async (): Promise<any[]> => (await k.inv("learned.skill_hints", {})).hints;

test("拆句与相近：按句拆、去客套；相邻两字重合过半算同一个要求", () => {
  assert.deepEqual(asksOf("请先写结论再写理由。\n2、每条理由后面注明证据编号；好的"), ["先写结论再写理由", "每条理由后面注明证据编号"]);
  assert.equal(alike("先写结论再写理由", "麻烦先写结论，再写理由"), true);
  assert.equal(alike("先写结论再写理由", "每条理由后面注明证据编号"), false);
  assert.equal(alike("不要写套话", "违约金算到今天"), false);
});

test("内置技能：两次任务里都补过一般要求才提示；带案情的、提问的、指着某一处说的不列；说了不用就不再提示", async () => {
  const one = run(A, { skill: "defense-draft", goal: "写答辩状" });
  run(A, { skill: "defense-draft", followup_of: one, goal: "先写结论再写理由。石桥重工的发货单要放在最前面。第三条改短一些" });
  assert.deepEqual(await hints(), [], "只有一次任务里补过，不提示");
  const two = run(B, { skill: "defense-draft", goal: "写答辩状" });
  const mid = run(B, { skill: "defense-draft", followup_of: two, goal: "为什么不提诉讼时效？" });
  run(B, { skill: "defense-draft", followup_of: mid, goal: "麻烦先写结论，再写理由；每条理由后面注明证据编号" });
  run(B, { skill: "defense-draft", followup_of: two, review_apply: true, goal: "按复核意见把必须改的地方改掉" });
  const [h, ...more] = await hints();
  assert.equal(more.length, 0);
  assert.deepEqual([h.target, h.kind, h.runs, h.corrected, h.specific], ["skill:defense-draft", "builtin", 2, 2, 2]);
  assert.deepEqual(h.asks.map((a: any) => [a.text, a.tasks]), [["先写结论，再写理由", 2], ["每条理由后面注明证据编号", 1]]);
  assert.ok(!JSON.stringify(h).includes("石桥") && !JSON.stringify(h).includes("复核意见"));
  // 示例事项名只给本人看，用来认出是哪一次
  assert.equal(h.asks[0].matter_title, "乙案（虚构）");
  k.kernel.db.run(`UPDATE runs SET created_at = datetime('now', '-1 day') WHERE created_by = ?`, [who.user]);
  await k.inv("learned.skip_hint", { target: h.target });
  assert.deepEqual(await hints(), []);
  await assert.rejects(k.inv("learned.skip_hint", { target: "skill:no-such" }), (e: any) => e.code === "not_found");
});

test("自己的技能：稿子上提的意见也算，对方批注不算；写进去之后只看新补的，已经写进步骤的不再提", async () => {
  const { item } = await k.inv("learned.save_method", { title: "短答辩", steps: ["先核对诉讼请求"], checks: [] });
  const doc = createDocx("答辩状", [{ heading: "一", paragraphs: ["依据合同，付款条件尚未成就。"] }]);
  const ask = (mid: string, runId: string, text: string, source: string): void => {
    const art = putArtifact(k, mid, doc, { ...who, lineage: runId });
    k.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [runId, art]);
    const body = { artifact_version_id: art, text, source, blocks: [] };
    k.kernel.db.run(`INSERT INTO work_records (record_id, tenant_id, matter_id, kind, subject_id, author_id, author_device, seq, at, payload, signature, author_cert) VALUES (?,?,?,'request.add',?,?,'d',?,?,?,'s','c')`, [newId("wr" as never), who.tenant, mid, runId, who.user, ++tick, new Date(Date.now() + 1000 * tick).toISOString(), JSON.stringify({ body })]);
  };
  for (const mid of [A, B]) {
    const r = run(mid, { skill: "defense-draft", learned: { method_id: item.item_id }, goal: "写" });
    ask(mid, r, "结尾写明附件清单和页数", "self");
    ask(mid, r, "贵方应当承认收到货物的事实", "external");
  }
  const h = (await hints()).find((x) => x.target === item.item_id)!;
  assert.deepEqual([h.kind, h.title, h.corrected], ["mine", "短答辩", 2]);
  assert.deepEqual(h.asks.map((a: any) => [a.text, a.tasks]), [["结尾写明附件清单和页数", 2]]);
  k.kernel.db.run(`UPDATE runs SET created_at = datetime('now', '-1 day') WHERE created_by = ?`, [who.user]);
  await k.inv("learned.save_method", { item_id: item.item_id, title: "短答辩", steps: ["先核对诉讼请求"], checks: ["结尾写明附件清单和页数"] });
  assert.equal((await hints()).some((x) => x.target === item.item_id), false, "写进去之后不再提示");
  for (const mid of [A, B]) ask(mid, run(mid, { learned: { method_id: item.item_id }, goal: "写" }), "结尾要写明附件清单和页数", "self");
  assert.equal((await hints()).some((x) => x.target === item.item_id), false, "技能里已经有的不再提");
});

test("隔离的事项不看，哪怕本人在名单里；清除本人数据时一起清", async () => {
  const src = await newMatter(k, { title: "隔离案（虚构）" });
  const skill = (await k.inv("skills.list")).skills.find((s: any) => s.id !== "defense-draft").id;
  for (const mid of [src, A]) {
    const r = run(mid, { skill, goal: "写意见" });
    run(mid, { skill, followup_of: r, goal: "每个结论后面写明把握大小" });
  }
  const has = async (): Promise<boolean> => (await hints()).some((x) => x.target === `skill:${skill}`);
  assert.equal(await has(), true);
  projectIsolations(k.kernel.db, who.tenant, { isolations: [{ matter_id: src, allowed: [who.user], at: new Date().toISOString(), by: who.user, release: null }] } as any, () => []);
  assert.equal(await has(), false);
  assert.ok(k.kernel.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM skill_tuning`)!.n > 0);
  await k.inv("members.offboard_clear_personal", {});
  assert.equal(k.kernel.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM skill_tuning`)!.n, 0);
});

test("自己存的技能参加匹配（曾因读错名称，存过一个技能之后首页一句话就开不了任务）；律所关了外来技能时，外来的不能带、不能用、不进匹配", async () => {
  const { item } = await k.inv("learned.save_method", { title: "催收短函", purpose: "对方逾期付款时发的短函", base_skill: "demand-letter", steps: ["先写欠款事实，再写付款期限"] });
  const ids = async (): Promise<string> => JSON.stringify(await k.inv("intent.route", { matter_id: A, text: "按〈催收短函〉写一份" }));
  assert.match(await ids(), new RegExp(item.item_id));
  const lead = async (text: string): Promise<unknown> => (await k.inv("intent.route", { matter_id: A, text })).lead?.learned_id ?? null;
  assert.equal(await lead("按催收短函写一份"), item.item_id, "点了名字就用它");
  assert.notEqual(await lead("不要按催收短函写，起草一份律师函"), item.item_id);

  // 先带进来一份，管理员再关掉：同一份数据，按关掉后的规则重开
  const slug = `${SLUG}-off`;
  const on = await makeKernel({ ZR_KERNEL_TCP: "off" }, slug);
  const m = await newMatter(on, { title: "丙案（虚构）" });
  const old = (await on.inv("learned.save_method", { title: "外来催款函", steps: ["核对欠款金额与凭证"], foreign: { name: "外来催款函", license: null, source: "同事分享", rights: true } })).item.item_id;
  await on.kernel.close();
  const kernel = await createKernel({ dataDir: on.dir, firmSlug: slug, userSlug: "test-lawyer", env: { ...process.env, ZR_MODEL_PROVIDER: "mock", ZR_LAWDB_FILE: LAWDB_FIXTURE, ZR_LAWDB_ALLOW_TEST_FIXTURE: "1", ZR_KERNEL_TCP: "off", ZR_FIRM_SKILL_IMPORT: "off" } });
  const off = { kernel, inv: (method: string, p?: Record<string, unknown>): Promise<any> => kernel.invoke(method, p) };
  try {
    const own = (await off.inv("learned.save_method", { title: "自写催款函", steps: ["先写欠款事实"] })).item.item_id;
    const no = (e: any): boolean => e.code === "forbidden" && e.detail?.reason === "skill_import_off";
    await assert.rejects(off.inv("learned.import_method", { filename: "x.md", data_b64: Buffer.from("## 步骤\n1. 核对欠款金额与凭证\n").toString("base64") }), no);
    await assert.rejects(off.inv("learned.save_method", { title: "再来一个", steps: ["看材料"], foreign: { name: "x", license: null, source: "别处", rights: true } }), no);
    const est = await off.inv("runs.estimate", { matter_id: m, scenario: "a1.agent_task", document_version_ids: [] });
    await assert.rejects(off.inv("runs.start", { matter_id: m, estimate_id: est.estimate_id, idempotency_key: "import-off-0001", goal: "写函", method_id: old, plan_first: false }), no);
    assert.equal((await off.inv("learned.methods", {})).import_allowed, false);
    const r = JSON.stringify(await off.inv("intent.route", { matter_id: m, text: "写一份催款函" }));
    assert.doesNotMatch(r, new RegExp(old));
    assert.match(JSON.stringify(await off.inv("intent.route", { matter_id: m, text: "按〈自写催款函〉写一份" })), new RegExp(own), "自己写的不受影响");
  } finally {
    await off.kernel.close();
  }
});
