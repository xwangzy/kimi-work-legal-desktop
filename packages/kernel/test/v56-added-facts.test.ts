/** 改稿时新写进去的事实，材料里要找得到（V56，D-664）。案情虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addedCheckMessages, parseAddedCheck, trimmedParagraphs } from "../src/services/added-check.ts";
import { parseOrderCheck } from "../src/services/lawyer-order-check.ts";
import { addedFactsMessages, factsAdded, parseAddedFacts } from "../src/services/added-facts-check.ts";

const M = [
  { filename: "10-微信记录.txt", text: "2025年9月28日\n巩固：两个都面了，不太合适。\n邰砺：那我再找找。\n2025年11月3日\n2025年11月3日邰砺微信催要年丰和逄桦的服务费。" },
  { filename: "02-服务合同.txt", text: "5.2 候选人在九十日内离职的，乙方应按比例退还，甲方有权从后续应付的服务费中扣除。" },
];
const F = "民事答辩状.docx";
const add = (text: string) => ({ filename: F, text });

test("只问新写的事实：法条合同、对方说法、请求和材料里已经有的不问；不对外的文件不问", () => {
  const rows = [
    add("答辩人于2025年9月28日确定未补足，当日从年丰尾款中抵扣该款，无须另行反诉。"),
    add("依合同第5.2条，该9,240元从后续应付的服务费中扣除。"),
    add("原告主张2025年9月已经通知答辩人。"),
    add("综上，请求驳回原告的诉讼请求，并确认已付款项。"),
    add("2025年11月3日，邰砺微信催要年丰和逄桦的服务费。"),
    { filename: "提交前核对清单.xlsx", text: "2025年9月28日已经抵扣9,240元。" },
  ];
  assert.deepEqual(factsAdded(rows, M).map((x) => x.text.slice(0, 18)), ["答辩人于2025年9月28日确定未补"]);
  assert.equal(addedFactsMessages({ added: rows.slice(1), materials: M, orders: [], confirmed: [], stance: "被告" }), null, "没有要核的就不调用");
  const m = addedFactsMessages({ added: rows, materials: M, orders: [{ at: null, text: "抵扣写进答辩状" }], confirmed: ["邰砺2025年11月3日催过款"], stance: "被告" })!;
  assert.match(m.messages[1]!.content, /那我再找找[\s\S]*抵扣写进答辩状[\s\S]*催过款[\s\S]*1\. 答辩人于2025年9月28日/);
});

test("指不出是哪半句的、说“有”的不收；收下的可以说明出处不改", () => {
  const points = [add("答辩人于2025年9月28日确定未补足，当日从年丰尾款中抵扣该款，无须另行反诉。"), add("被告于2025年11月3日收到催款通知。")];
  const got = parseAddedFacts(
    ["1｜没有｜当日从年丰尾款中抵扣该款｜那天微信只说“那我再找找”，改成主张从后续服务费中扣减", "2｜有｜年丰和逄桦的服务费什么时候付｜-", "2｜没有｜原告从未催过款｜改掉"].join("\n"),
    points,
  );
  assert.equal(got.length, 1);
  assert.equal(got[0]!.text, "当日从年丰尾款中抵扣该款");
  assert.deepEqual([got[0]!.must, got[0]!.judge, got[0]!.regress], [true, true, true]);
  assert.match(got[0]!.fix, /指明在哪份文件哪一句，可以不改/);
});

const WAS = "解除前未通知工会的程序事项，应与实体违纪事由分别审查。《解释（一）》第四十七条同时规定，起诉前已经补正有关程序的除外，被申请人将依法补正。该程序事项不改变两笔行为已达到严重违纪标准的事实。";
const NOW = "解除前未通知工会的程序事项，应与实体违纪事由分别审查。该程序事项不改变两笔行为已达到严重违纪标准的事实。";

test("删过话的段：只挑大半还在的；改前就有的证据名、整段删掉的不算", () => {
  const was = [WAS, "证据3：《岗位调整通知》（2026年9月16日签收）", "申请人主张的加班费没有考勤记录支持，考勤机导出数据与其自述时间不一致，应予驳回。"];
  const got = trimmedParagraphs(was, [NOW, "证据3：《岗位调整通知》（2026年9月16日签收）"]);
  assert.equal(got.length, 1);
  assert.match(got[0]!.gone, /起诉前已经补正/);
  assert.equal(got[0]!.text, NOW);
  assert.deepEqual(trimmedParagraphs(was, was), []);
});

test("删完剩下的话有问题的照收，写明删了什么、不要原样补回；序号接着新写的句子", () => {
  const f = "劳动仲裁答辩书.docx";
  const added = [{ filename: f, text: "申请人于2026年12月7日申请仲裁。" }];
  const trimmed = [{ filename: f, ...trimmedParagraphs([WAS], [NOW])[0]! }];
  const docs = [{ filename: f, text: `${added[0]!.text}\n${NOW}` }];
  const m = addedCheckMessages({ added, trimmed, docs, orders: [], stance: "被申请人" })!;
  assert.match(m[1]!.content, /2\. 删掉的话：《解释（一）》第四十七条/);
  assert.ok(addedCheckMessages({ added: [], trimmed, docs, orders: [], stance: "被申请人" }), "只删没写新的也要看");
  const got = parseAddedCheck("2｜解除前未通知工会的程序事项，应与实体违纪事由分别审查｜只剩承认没有通知｜移到给律师的清单", added, docs, trimmed);
  assert.equal(got.length, 1);
  assert.match(got[0]!.problem, /修改时删掉了“《解释（一）》/);
  assert.match(got[0]!.fix, /不要原样补回来/);
});

test("“提不了的说明原因”是说给律师听的，不当成正文漏写；说对方提不了的照核", () => {
  const f = [{ filename: "劳动仲裁答辩书.docx", text: "一、不认可加班费请求。" }];
  const ours = [{ at: null, text: "能提时效抗辩的都提，提不了的说明原因。" }];
  assert.equal(parseOrderCheck("1｜提不了的说明原因｜没写｜无｜补一句", ours, f).items.length, 0);
  const theirs = [{ at: null, text: "申请人提不了二倍工资的，写明理由。" }];
  assert.equal(parseOrderCheck("1｜申请人提不了二倍工资的，写明理由｜没写｜无｜补一句", theirs, f).items.length, 1);
});
