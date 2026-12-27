/**
 * V57 产品负责人第三轮：回看又提出来、没落实的意见也要挂到文书和签发页上；助手还在写的稿子，工作台和成果列表都要看得出来；
 * “去看”直接翻到那一段；对方会拿走什么——签完还能不能再来要，也算一类要核的。人名、公司名全部虚构。
 */
process.env.ZR_INTERNAL_SECRET = "v57-pm-3-secret-0123456789abcdef";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx } from "@zr-legal/docx-engine";
import { desk } from "./card-desk.ts";
import { liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";
import { counterReadMessages, parseCounterRead } from "../src/services/counter-read.ts";
import { recordReviewerRequests } from "../src/services/reviewer-requests.ts";

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "v57-pm-3");
});
after(() => tk.kernel.close());
const put = (rid: string, type: string, p: unknown): void => {
  const n = tk.kernel.db.get<{ n: number }>(`SELECT COALESCE(MAX(seq),0) AS n FROM run_events WHERE run_id = ?`, [rid])!.n;
  tk.kernel.db.run(`INSERT INTO run_events (run_id, seq, type, payload) VALUES (?,?,?,?)`, [rid, n + 1, type, JSON.stringify(p)]);
};

test("回看时才提出来、没落实的那一条：稿子页有一条没处理，签发页拦着；处理了就不拦", { timeout: 60_000 }, async () => {
  const mid = await newMatter(tk);
  const live = liveTaskIdentity(tk, mid, "a");
  const art = putArtifact(tk, mid, createDocx("意见书", [{ heading: "一、意见", paragraphs: ["第一期款项128,600元已经逾期。", "请尽快付款。"] }]), { tenant: live.tid, user: live.uid, filename: "意见书.docx", lineage: "l1" });
  tk.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [live.rid, art]);
  put(live.rid, "review.completed", { items: [{ no: 1, level: "must", where: "《意见书》第2段", problem: "“请尽快付款”没有写哪天以前", fix: "写明日期" }] });
  put(live.rid, "review.followup", { open: [14], open_items: [{ no: 14, level: "must", where: "《意见书》第1段", problem: "“第一期款项128,600元”和对账单不一致", fix: "改成“126,800元”" }] });
  tk.kernel.db.tx(() => recordReviewerRequests(tk.kernel.workDeps(live.tid), { run_id: live.rid, matter_id: mid, created_by: live.uid }));
  tk.kernel.db.run(`UPDATE runs SET status = 'succeeded' WHERE run_id = ?`, [live.rid]);
  const page = await tk.inv("drafts.open", { artifact_version_id: art });
  const card = page.requests.find((r: any) => /128,600/.test(JSON.stringify(r)));
  assert.ok(card, "挂在说的那一段旁边");
  const stops = async (): Promise<number> => (await tk.inv("signoff.view", { artifact_version_id: art })).blockers.filter((b: any) => b.code === "reviewer_open").length;
  assert.equal(await stops(), 1);
});

test("助手还在写：工作台、成果列表都看得出来，修订稿这时出不了；做完就恢复", { timeout: 60_000 }, async () => {
  const PAY = "3.2 甲方应于本合同签订之日起五个工作日内付款。";
  const PAY2 = "3.2 甲方应于验收合格后十个工作日内付款。";
  const t = await desk(tk, "writing", [PAY], [["付款", PAY, PAY2]], [{ anchor: PAY, proposed_text: PAY2 }]);
  const row = async (): Promise<any> => (await tk.inv("artifacts.list", { matter_id: t.mid })).artifacts.find((a: any) => a.artifact_version_id === t.art);
  assert.deepEqual([(await t.list()).writing, (await row()).writing], [null, undefined]);
  const r2 = await t.follow("writing-2");
  assert.deepEqual([(await t.list()).writing, (await row()).writing], [r2.rid, true]);
  await assert.rejects(tk.inv("riskcards.redline", { matter_id: t.mid, document_version_id: t.D }), (e: any) => e.code === "conflict" && e.detail?.reason === "writing");
  r2.end();
  assert.deepEqual([(await t.list()).writing, (await row()).writing], [null, undefined]);
});

test("改了修订稿里的数，另一份 Word 还是旧的：带着是哪一段，点“去看”直接翻到", { timeout: 60_000 }, async () => {
  const PAY = "3.2 合同签订后五个工作日内，甲方向乙方支付预付款400,000元。";
  const PAY2 = "3.2 合同签订后五个工作日内，甲方向乙方支付预付款200,000元。";
  const t = await desk(tk, "stale", [PAY], [["付款", PAY, PAY2]], [{ anchor: PAY, proposed_text: PAY2 }]);
  const run = tk.kernel.db.get<any>(`SELECT tenant_id, created_by FROM runs WHERE run_id = ?`, [t.run.rid])!;
  const memo = putArtifact(tk, t.mid, createDocx("给委托人的说明", [{ heading: "一、付款", paragraphs: ["先说结论。", "第3.2条写明甲方向乙方支付预付款200,000元。"] }]), { tenant: run.tenant_id, user: run.created_by, filename: "给委托人的说明.docx", lineage: "memo" });
  tk.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [t.run.rid, memo]);
  await t.decide("付款", "modify", { final_text: PAY2.replace("200,000", "100,000") });
  await t.save();
  const { stale } = await tk.inv("signoff.view", { artifact_version_id: t.art });
  // 系统自己出的修改对照表也还是旧数，一起列；这里看另写的那份说明
  const [found] = stale.filter((x: any) => x.artifact_version_id === memo);
  const there = await tk.inv("drafts.open", { artifact_version_id: memo });
  assert.equal(there.blocks.find((b: any) => b.key === found?.block)?.text, "第3.2条写明甲方向乙方支付预付款200,000元。");
});

test("给对方签的确认书没把他提过的那笔一并了结：是必须改的一类；对着当事人自己报的数、最怕的事逐样核", () => {
  const doc = { filename: "付款安排确认书.docx", text: "二、乙方收到首笔款后五日内复工。甲方不得从本次付款中扣减工期违约金。" };
  const [hit] = parseCounterRead("没了结｜甲方不得从本次付款中扣减工期违约金｜只管住这一次，对方签完还能另案要43万元｜补一句：双方就工期违约金一并了结，互不再主张", [doc]);
  assert.equal(hit!.must, true);
  assert.match(hit!.problem, /签了这份以后，对方提过的那笔账还能再来要/);
  const asked = (client: boolean): string => counterReadMessages({ docs: [doc, { filename: "给委托人的说明.docx", text: "二、能写上担保人。" }], materials: [{ filename: "聊天.docx", text: "算下来快一百二十万" }], orders: [], goal: "出一份付款安排确认书", stance: "乙方", client })!.messages[0]!.content;
  assert.match(asked(true), /你自己报过的数/);
  assert.match(asked(true), /不是把不利的话删掉/);
  assert.match(asked(false), /没了结：/);
});
