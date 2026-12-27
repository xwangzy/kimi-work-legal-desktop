/**
 * V57 产品负责人第一轮评审的几条必须改：
 * 1. 任务还没跑完就能从“成果”进来签，签发页写“没有留下要核对的条目”——Word 稿、表格都等复核；签发人不等的，点一下并记下来。
 * 2. 随合同给对方的附件里写着“据客户沟通记录”、我方预算——写的时候提醒，收尾再查，模型核对也看附件。
 * 人名、公司名全部虚构。
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { ModelBroker } from "@zr-legal/model-broker";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact, until } from "./v55-helpers.ts";
import { checkInsideSource, checkToLawyer, insideSource, insideTalkNote } from "../src/services/inside-talk.ts";
import { insiderCheckMessages } from "../src/services/insider-facts-check.ts";
import { assertWritten } from "../src/services/doc-page.ts";
import { isAnnex, isToCounterparty } from "../src/services/outbound.ts";
import { draftingNotesIn } from "../src/tools/tools/revise.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "v57-pm-1");
});
after(async () => {
  await k.kernel.close();
});
const addRun = (id: string, m: string, status: string, snap: object = {}): void => {
  k.kernel.db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by, input_snapshot) VALUES (?,?,?,'a1.agent_task','v',?,?,?,?)`, [id, k.kernel.identity.tenantId, m, status, id, k.kernel.identity.userId, JSON.stringify(snap)]);
};
const event = (run: string, seq: number, type: string, payload: object): void => void k.kernel.db.run(`INSERT INTO run_events (run_id, seq, type, payload) VALUES (?,?,?,?)`, [run, seq, type, JSON.stringify(payload)]);
const setRun = (id: string, status: string): void => void k.kernel.db.run(`UPDATE runs SET status = ? WHERE run_id = ?`, [status, id]);

test("Word 稿：复核没做完签不了；点了不等才放行，记进签发记录；接着改的任务在跑也等", { timeout: 60_000 }, async () => {
  const { inv, kernel } = k;
  const mid = await newMatter(k, { title: "展厅施工合同审查" });
  const art = putArtifact(k, mid, createDocx("咨询意见", [{ heading: "一、结论", paragraphs: ["预付款比例可以接受。"] }]), { tenant: kernel.identity.tenantId, user: kernel.identity.userId, filename: "咨询意见.docx" });
  addRun("run_pm_1", mid, "running");
  kernel.db.run(`UPDATE artifact_versions SET run_id = 'run_pm_1' WHERE artifact_version_id = ?`, [art]);
  let v = await inv("signoff.view", { artifact_version_id: art });
  assert.deepEqual(v.review, { state: "running", run_id: "run_pm_1", first: true });
  assert.equal(v.blockers[0].code, "reviewing");
  assert.match(v.blockers[0].text, /独立复核还没做完/);
  const sha = kernel.db.get<any>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [art]).sha256;
  await inv("review.submit", { artifact_version_id: art });
  await assert.rejects(inv("review.approve", { artifact_version_id: art, decision: "approved", expected_sha256: sha }), (e: any) => e.code === "signoff_incomplete" && e.detail.blockers.some((b: any) => b.code === "reviewing"));

  // 做完了：没做成、没做过、做完了，各是一回事
  setRun("run_pm_1", "succeeded");
  assert.equal((await inv("signoff.view", { artifact_version_id: art })).review.state, "none");
  event("run_pm_1", 1, "review.skipped", { reason: "review_failed" });
  assert.equal((await inv("signoff.view", { artifact_version_id: art })).review.state, "failed");
  event("run_pm_1", 2, "review.completed", { findings: 0 });
  v = await inv("signoff.view", { artifact_version_id: art });
  assert.deepEqual([v.review.state, v.blockers.length], ["done", 0], JSON.stringify(v.blockers));
  await assert.rejects(inv("signoff.skip_review", { artifact_version_id: art }), /已经做完了/);

  // 接着这件事做的任务在改；不相干的任务不算
  addRun("run_pm_other", mid, "running");
  assert.equal((await inv("signoff.view", { artifact_version_id: art })).review.state, "done", "不相干的任务不拦");
  addRun("run_pm_2", mid, "waiting_input", { followup_of: "run_pm_1" });
  v = await inv("signoff.view", { artifact_version_id: art });
  assert.deepEqual([v.review.state, v.review.run_id, v.review.first], ["running", "run_pm_2", false]);
  assert.match(v.blockers[0].text, /正在接着改/);
  v = await inv("signoff.skip_review", { artifact_version_id: art });
  assert.deepEqual([v.review.waived, v.blockers.length], [true, 0]);
  await inv("review.approve", { artifact_version_id: art, decision: "approved", expected_sha256: sha });
  const list = JSON.parse(kernel.db.get<any>(`SELECT checklist FROM approvals WHERE artifact_version_id = ? AND decision = 'approved'`, [art]).checklist);
  assert.equal(list.signoff.review, "没有等独立复核做完");
});

test("表格：在它自己的签发页上等复核", { timeout: 60_000 }, async () => {
  const { inv, kernel } = k;
  const mid = await newMatter(k, { title: "付款测算" });
  const art = putArtifact(k, mid, createXlsx([{ name: "测算", rows: [["项目", "金额"], ["预付款", 700000]] }]), { tenant: kernel.identity.tenantId, user: kernel.identity.userId, filename: "付款测算表.xlsx", kind: "agent_table" });
  addRun("run_pm_3", mid, "running");
  kernel.db.run(`UPDATE artifact_versions SET run_id = 'run_pm_3' WHERE artifact_version_id = ?`, [art]);
  let d = await inv("review.completeness", { artifact_version_id: art });
  assert.equal(d.review_stage.state, "running");
  assert.match(d.blockers[0], /独立复核还没做完/);
  await inv("review.submit", { artifact_version_id: art });
  const sha = kernel.db.get<any>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [art]).sha256;
  await assert.rejects(inv("review.approve", { artifact_version_id: art, decision: "approved", expected_sha256: sha }), (e: any) => e.code === "signoff_incomplete");
  await inv("signoff.skip_review", { artifact_version_id: art });
  d = await inv("review.completeness", { artifact_version_id: art });
  assert.equal(d.review_stage.waived, true);
  assert.ok(!d.blockers.some((b: string) => /独立复核还没做完/.test(b)));
});

test("要给对方看的文件：客户私下说的话连同出处不许写进去", () => {
  for (const t of ["设备采购预算约700,000元（据客户沟通记录），便于核对", "依据委托人口头说明，拟以预付款支付", "《客户沟通记录》第二条", "来源：客户反馈", "该价格为客户内部口径"]) assert.ok(insideSource(t), t);
  for (const t of ["甲方应按采购预算支付设备款", "根据客户提供的图纸施工", "乙方应及时回复客户咨询", "双方沟通记录作为合同附件", "预付款为合同总价的30%", "委托人应在十日内付款", "客户服务热线由乙方提供"]) assert.equal(insideSource(t), null, t);
  for (const f of ["附件一-工程量清单.docx", "附件2：付款计划.docx", "附件 三、验收标准.docx", "展厅设计施工合同（甲方发来稿）（修订稿）.docx", "补充协议.docx"]) assert.ok(isToCounterparty(f), f);
  for (const f of ["附件清单说明（内部稿）.docx", "审查意见书（致客户，待律师定稿）-展厅设计施工合同.docx", "问题清单-展厅设计施工合同.xlsx", "展厅设计施工合同（修改对照表）.docx", "合同审查意见.docx", "附件一-内部测算.xlsx"]) assert.ok(!isToCounterparty(f), f);
  assert.ok(!isAnnex("附带说明.docx"));

  const said = "设备采购预算约700,000元（据客户沟通记录）";
  assert.match(insideTalkNote("附件一-工程量清单.docx", () => ["一、清单", said]).inside_talk!.places[0]!, /700,000/);
  assert.deepEqual(insideTalkNote("审查意见书（致客户，待律师定稿）.docx", () => [said]), {}, "给客户看的可以写");
  const doc = (filename: string) => ({ filename, kind: "docx", paragraphs: [{ where: "第 2 段", text: said }], rows: [] }) as any;
  const got = checkInsideSource([doc("附件一-工程量清单.docx"), doc("审查意见书.docx")]);
  assert.deepEqual(got.map((x) => [x.key, x.must]), [["inside-talk|附件一-工程量清单.docx", true]]);
  assert.deepEqual(draftingNotesIn([{ proposed_text: "预付款为30%。" }, { proposed_text: said }] as any).map((x) => x.index), [2]);

  // 模型那一路核对也看附件
  const m = insiderCheckMessages({ docs: [{ filename: "附件一-工程量清单.docx", text: "设备采购拟以预付款支付" }], materials: [{ filename: "客户沟通记录.txt", text: "我们账上只有二十万，设备要靠预付款买。", role: "internal" }], orders: [] });
  assert.match(m![1]!.content, /《附件一-工程量清单\.docx》/);
});

test("一句话改一处之后的复核：拿这次改之前的文字对照，上一轮谈成的比例不再被说成没有依据", { timeout: 60_000 }, async () => {
  const mid = await newMatter(k, { title: "付款条款" });
  const id = k.kernel.identity;
  const A = putArtifact(k, mid, createDocx("施工合同", [{ heading: "第四条 付款", paragraphs: ["甲方于验收后十五日内付至合同价的60%。", "余款一年后付清。"] }]), { tenant: id.tenantId, user: id.userId, filename: "施工合同（修订稿）.docx", lineage: "pm-edit" });
  let page = await k.inv("drafts.open", { artifact_version_id: A });
  const at = page.blocks.findIndex((b: any) => b.text.includes("60%"));
  await k.inv("drafts.edit", { artifact_version_id: A, rev: page.rev, ops: [{ op: "replace", block: page.blocks[at].key, text: "甲方于验收后十五日内付至合同价的35%。" }] });
  page = await k.inv("drafts.open", { artifact_version_id: A });
  const { request_id } = await k.inv("requests.add", { artifact_version_id: A, blocks: [page.blocks[at].key], text: "把付款期限写成具体日期" });
  const chat = ModelBroker.prototype.chat;
  const asked: any[] = [];
  let n = 0;
  (ModelBroker.prototype as any).chat = async (i: any) => {
    asked.push(i);
    return n++ > 0 ? { content: "无", toolCalls: [] } : { content: null, toolCalls: [{ id: "a", type: "function", function: { name: "replace_paragraph", arguments: JSON.stringify({ block: `P${at + 1}`, text: "甲方于2027年3月18日前付至合同价的35%。", reason: "写成日期" }) } }] };
  };
  try {
    await k.inv("requests.run", { artifact_version_id: A, request_ids: [request_id] });
    await until(async () => (await k.inv("drafts.status", { artifact_version_id: A })).running === null);
  } finally {
    ModelBroker.prototype.chat = chat;
  }
  const review = asked.map((i) => i.messages).find((m: any[]) => /独立复核/.test(String(m[0].content)));
  assert.ok(review, "日期没有出处，要复核");
  const told = String(review[1].content);
  assert.match(told, /改前：甲方于验收后十五日内付至合同价的35%/);
  assert.match(told, /找不到出处的内容：[^\n]*2027年3月18日/);
  assert.ok(!/找不到出处的内容：[^\n]*35%/.test(told), told.slice(0, 400));
  assert.match(String(review[0].content), /改前就写着的话、以前几轮改好的内容不提/);
});

test("独立复核意见：开头先写要律师定的几条，去掉核对是怎么做的那些话；叫删的那句删了不再提醒", async () => {
  const { reviewNote, firstLook } = await import("../src/services/independent-review.ts");
  const { basisForLawyer } = await import("../src/services/lawyer-words.ts");
  const { toldToCut } = await import("../src/executor/doc-reconcile.ts");
  const { droppedIn } = await import("../src/services/reply-handling.ts");
  const f = (no: number, o: object = {}) => ({ no, must: true, where: `《意见书》第${no}条`, problem: "期限没有写起算日", basis: "第4.1条原句：“十五日内付款”", fix: "补上起算日", ...o }) as any;
  const fs = [
    f(1),
    f(2, { problem: "不看成稿、对着材料单独想到的一件要紧事，这里没有：没有问定金付了没有。", basis: "起草的同时，另请 AI 不看推演和成稿、只看委托与材料单独列了一遍，复核时再拿来对（谁对由 AI 回材料裁定，不是律师的决定；先自己回材料重算，不同意的写明理由）" }),
    f(3, { basis: "开工前记下的是：“先付50万元”；开工前系统把材料和请求逐项对过一遍，当时记下的提醒（不是律师的决定；材料不支持的不改，写明理由）" }),
  ];
  const dropped = ["《修订稿》：第9条没有写通知地址"];
  const note = reviewNote("合同", fs, "", true, 0, dropped, [], false, firstLook(fs, [{ no: 1, verdict: "done" }, { no: 2, verdict: "open" }, { no: 3, verdict: "done" }], dropped));
  const top = note.split("## 全部意见")[0]!;
  assert.match(top, /## 要你定的\n\n1\. \*\*还没改好\*\*｜《意见书》第2条：漏了一件要紧的事：没有问定金付了没有。/);
  assert.match(top, /2\. \*\*这次没有改\*\*｜《修订稿》/);
  assert.match(note, /还有 1 条这次放不下、没有交回修改，请律师看一下，都列在开头。/);
  const long = reviewNote("合同（修订后全文）", [f(1, { where: "《合同（修订后全文）.docx》正文" })], "", true, 0, ["《最终答复》最终答复：该当面答律师和当事人的一件事，最终答复里没有：谈不成会怎样"]);
  assert.match(long, /# 独立复核意见：合同（修订稿）[\s\S]*《合同（修订稿）\.docx》\n[\s\S]*- 《最终答复》：/);
  assert.doesNotMatch(long, /修订后全文/);
  assert.ok(!/另请 AI|单独想到|当验收单|写明理由/.test(note), note);
  assert.match(note, /\*\*依据\*\*：开工前记下的是：“先付50万元”\n/);
  assert.match(note, /\*\*依据\*\*：第4\.1条原句/);
  assert.equal(droppedIn(note), 1);
  assert.match(firstLook(fs, [{ no: 1, verdict: "done" }], []), /没有。下面的意见都处理过了/);
  assert.equal(basisForLawyer("《民法典》第五百八十五条（2021年施行）；合同第3条"), "《民法典》第五百八十五条（2021年施行）；合同第3条");
  const cut = toldToCut([f(1, { basis: "附件原句：“设备采购预算约700,000元（据客户沟通记录）……便于核对预付款覆盖情况”“预算约700,000元，拟以预付款支付”", fix: "删除附件中的预算金额" }), f(2, { basis: "原句：“甲方应在十五日内付清全部价款”", fix: "改成三十日" })]);
  const flat = (x: string) => x.replace(/[\s，。；：、（）()“”]/g, "");
  for (const gone of ["设备采购预算约700,000元（据客户沟通记录），在相应行单独列明，便于核对预付款覆盖情况。", "本项目设备采购（预算约700,000元，拟以预付款支付），设备明细【待填】；"]) assert.ok(cut.some((q) => flat(gone).includes(q)), gone);
  assert.ok(!cut.some((q) => flat("甲方应在十五日内付清全部价款。").includes(q)), "没叫删的照旧提醒");
});

test("写这一稿的任务还没做完：稿子只能看，不能改、不能开编辑；做完就能改（D-1239）", { timeout: 60_000 }, async () => {
  const { inv, kernel } = k;
  const mid = await newMatter(k, { title: "补充协议" });
  const a = putArtifact(k, mid, createDocx("补充协议", [{ heading: "一、付款", paragraphs: ["第一条 甲方应于三十日内付款。"] }]), { tenant: kernel.identity.tenantId, user: kernel.identity.userId, filename: "补充协议.docx" });
  addRun("run_pm2_w", mid, "running");
  kernel.db.run(`UPDATE artifact_versions SET run_id = 'run_pm2_w' WHERE artifact_version_id = ?`, [a]);
  const page = await inv("drafts.open", { artifact_version_id: a });
  assert.deepEqual([page.editable, page.writing], [false, "run_pm2_w"]);
  const edit = () => inv("drafts.edit", { artifact_version_id: a, rev: 0, ops: [{ op: "replace", block: page.blocks.find((b: any) => b.text.startsWith("第一条")).key, text: "第一条 甲方应于十日内付款。" }] });
  await assert.rejects(edit(), /助手还没做完这件事/);
  assert.throws(() => assertWritten({ db: kernel.db }, { run_id: "run_pm2_w" }), /停下任务/);
  setRun("run_pm2_w", "succeeded");
  assert.equal((await inv("drafts.status", { artifact_version_id: a })).writing, null);
  assert.equal((await inv("drafts.open", { artifact_version_id: a })).editable, true);
  await edit();
});

test("给客户的文件里写给律师看的话要拿掉；对客户说的“请勿转给对方”照留；合同、客户的谈话记录按文件名建议用途", async () => {
  const doc = (filename: string, texts: string[]) => ({ filename, kind: "docx", rows: [], paragraphs: texts.map((text, i) => ({ where: `第 ${i + 1} 段`, text })) }) as any;
  const got = checkToLawyer([doc("审查意见书（致客户）-样板间合同.docx", ["一、结论", "本意见供贵公司决策使用，请勿转给对方。", "发出前由律师定稿，不得转发对方。"]), doc("审查意见书-样板间合同.docx", ["发给委托人之前由律师定稿。"])]);
  assert.deepEqual(got.map((x) => [x.filename, x.where]), [["审查意见书（致客户）-样板间合同.docx", "第 3 段"]]);
  assert.match(got[0]!.problem, /“发出前由律师定稿”/);
  assert.deepEqual(checkToLawyer([doc("法律意见书.docx", ["建议贵司另行委托律师办理公证。", "请律师陪同签约。"])]), []);
  const { guessRole } = await import("../src/services/material-triage.ts");
  assert.equal(guessRole("样板间拍摄服务合同（委托方发来稿）.docx", "样板间拍摄服务合同\n因甲方内部审批未完成的，付款期限顺延", "contract", "服务方"), null);
  assert.equal(guessRole("与委托人谈话要点.docx", "", "other" as any, "服务方")?.role, "internal");
  assert.equal(guessRole("01-内部承包协议与结算.docx", "内部承包协议", "contract", "承包人"), null);
  assert.equal(guessRole("沟通纪要.docx", "内部沟通，不得外传", "other" as any, "")?.role, "internal");
});

test("改了修订稿里的数，另外几份还是旧写法的提出来；只删没换、说别的事、已经写成新数的不提", async () => {
  const { staleIn, clauseAt } = await import("../src/services/stale-copies.ts");
  const before = "3.2 乙方按确认方案提供两轮免费修改，超过两轮的修改另行计费，交付时间相应顺延。";
  const ch = [{ clause: clauseAt(before), before, after: before.replaceAll("两轮", "三轮") }];
  const hit = staleIn(ch, [
    { where: "问题清单 第 5 行", text: "3.2；免费修改次数；建议限定为两轮，超过的另行计费" },
    { where: "第 9 段", text: "修改次数：写明两轮免费修改，超过的部分另行计费、交付时间顺延。" },
    { where: "第 10 段", text: "双方已经开过两次会，对拍摄时间没有分歧。" },
    { where: "第 11 段", text: "第3.2条改为三轮免费修改，原稿两轮不够。" },
    { where: "第 12 段", text: "第3.2条免费修改限两轮（底线三轮），超过的另行计费。" },
  ]);
  assert.deepEqual(hit.map((x) => [x.where, x.was, x.now]), [["问题清单 第 5 行", "两轮", "三轮"], ["第 9 段", "两轮", "三轮"], ["第 12 段", "两轮", "三轮"]]);
  const pay = "2.2 签订后十个工作日内支付30%，验收后五日内付清尾款。";
  assert.deepEqual(staleIn([{ clause: "2.2", before: pay, after: "2.2 签订后支付首付款，验收后付清尾款。" }], [{ where: "a", text: "2.2 首付30%" }]), [], "没有换成别的数");
  assert.equal(staleIn([{ clause: "2.2", before: pay, after: pay.replace("30%", "40%") }], [{ where: "a", text: "第2.2条签订后支付首付款30%" }, { where: "b", text: "第12.2条签订后支付30%" }]).length, 1, "12.2 不是 2.2");
});
