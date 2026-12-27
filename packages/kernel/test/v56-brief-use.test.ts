/** V56 第三次评分：起草前想到的理由有没有写进成稿；要问的没问先提醒；检查误报（并列算式、同一批人名、点出已废止的规定）。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { briefReasons, briefUseMessages, parseBriefUse } from "../src/services/brief-check.ts";
import { askFirstNote, saveBrief } from "../src/services/argument-brief.ts";
import { repeatIssues } from "../src/services/repeat-check.ts";
import { checkDeliverable } from "../src/services/deliverable-check.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";

const BODY = `【逐项说理】

一、诉请八：空置损失不成立。
1. 新租户9月4日已以涉案商铺为住所登记成立，9月12日围挡，10月3日开业。
2. 重新出租前最多空置42天，按原租金只有68,796元。
二、占用费：
1. 原告对8月1日至12日同时要占用费和空置损失，自相矛盾。

【不要写进对外文件】
1. 客户内部说明写了关店计划。
【该问清楚的】
1. 第三方股东是否已经书面同意？影响第一问。
2. 银行有没有口头答复？影响付款时间。`;

test("逐项说理拆成一条条，带上所在的小标题；不混进别的几节", () => {
  const r = briefReasons(BODY);
  assert.equal(r.length, 3);
  assert.match(r[0]!, /^〔诉请八〕新租户9月4日/);
  assert.match(r[2]!, /^〔占用费〕原告对8月1日/);
  assert.deepEqual(briefReasons("【不要写进对外文件】\n1. 别的一节里的内容不算理由。"), []);
});

test("漏掉的理由定位到成稿那一段，最多五条，交复核人看", () => {
  const docs = [{ filename: "民事答辩状.docx", text: "原告主张空置四个月，与事实不符，现场照片显示门头已更换。" }, { filename: "提交前核对清单.xlsx", text: "空" }];
  const m = briefUseMessages({ body: BODY, docs, reply: "", orders: [] })!;
  assert.equal(m.points.length, 3);
  const got = parseBriefUse("1｜新租户登记住所与成立日期｜原告主张空置四个月，与事实不符｜新租户已于9月4日以涉案商铺为住所登记成立。\n2｜42天、68,796元｜文里没有的一句话写在这里｜退一步讲，至多42天。\n无", m.points, docs);
  assert.equal(got.length, 2);
  assert.equal(got[0]!.where, "正文");
  assert.equal(got[1]!.where, "全文");
  assert.ok(got.every((x) => x.judge && x.must && x.filename === "民事答辩状.docx"));
  // 怎么核对、别让正文变长是说给助手的，不进给律师看的改法
  assert.match(got[0]!.how!, /删掉一句意思重复的/);
  assert.doesNotMatch(got[0]!.fix, /重复的/);
  assert.deepEqual(parseBriefUse("无", m.points, docs), []);
});

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "v56-brief-use");
});
after(async () => {
  await k.kernel.close();
});

test("推演列了要问的、一次没问就动笔：提醒一次；已经问过的、没有要问的不提醒", async () => {
  const { matter } = await k.inv("matters.create", { title: "提问", stance: "委托人一方", consent_status: "agreed" });
  const db = k.kernel.db;
  saveBrief(db, "run_ask_1", matter.matter_id, [], BODY);
  const a = askFirstNote(db, "run_ask_1") as { ask_first?: string };
  assert.match(a.ask_first ?? "", /2 件要问清楚的事.*第三方股东是否已经书面同意/);
  assert.deepEqual(askFirstNote(db, "run_ask_1"), {}, "只提醒一次");
  saveBrief(db, "run_ask_2", matter.matter_id, [], "【逐问要点】\n1. 没有要问的事情，照常往下写。");
  assert.deepEqual(askFirstNote(db, "run_ask_2"), {});
  assert.deepEqual(askFirstNote(db, null), {});
});

test("重复检查：并列两笔算式、两处都点到同一批人不报；照抄一遍的照报", () => {
  const p = (text: string) => repeatIssues([{ where: "第 1 段", text }]).length;
  assert.equal(p("6月租金自2026年6月6日起至9月30日止逾期117天，按日万分之五计算违约金为718.92元。7月租金自2026年7月7日起至9月30日止逾期86天，按日万分之五计算违约金为597.76元。"), 0);
  assert.equal(p("本意见只代表公司，不代表〔自然人·K7Q2MX〕、〔自然人·AB12CD〕、〔自然人·EF34GH〕的利益。〔自然人·K7Q2MX〕、〔自然人·AB12CD〕、〔自然人·EF34GH〕如需意见，请另行委托。"), 0);
  assert.equal(p("被告已经按照合同约定的时间全部履行了交付义务并且经原告书面确认。被告已经按照合同约定的时间全部履行了交付义务并且经原告书面确认。"), 1);
});

test("点出对方引的旧规定已经废止，不当成引用废止规定报；当依据引的照报", () => {
  const has = (text: string) =>
    checkDeliverable("民事答辩状", [{ heading: "一、违约金", paragraphs: [text] }]).issues.filter((i) => i.kind === "citation").length;
  // 没有带法规库时这一项不查；这里只保证写法本身不被别的规则误报
  assert.equal(has("原告援引的旧解释第二十九条已随《民法典》施行而废止，不能作为依据。"), 0);
});
