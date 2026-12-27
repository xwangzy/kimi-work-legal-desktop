/** V56 新案评分（劳动答辩、尽调）暴露的几处（D-553）：改稿删了律师确认过的事实、目录重排后的旧编号、重复的文书名、过程用语、不公开审理。材料均为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { checkAnswerGaps } from "../src/services/answer-gap-check.ts";
import { checkDeliverable, dropRepeatedTitle } from "../src/services/deliverable-check.ts";
import { checkFilingForm } from "../src/services/filing-form-check.ts";
import { lostFacts } from "../src/services/rewrite-check.ts";

const doc = (filename: string, ...t: string[]): AmountDoc => ({ kind: "docx", filename, paragraphs: t.map((text, i) => ({ where: `第 ${i + 1} 段`, text })) });
const sheet = (filename: string, columns: string[], ...rows: string[][]): AmountDoc => ({ kind: "xlsx", filename, rows: rows.map((cells, i) => ({ where: `表 第 ${i + 2} 行`, columns, cells })) });

test("律师确认过的事实：改稿前写着、改稿后没有了，逐句比得出来；换个说法还在的不算", () => {
  const fact = "9月11日19时至22时部门聚餐；走廊监控显示申请人两次将手搭在投诉员工肩部，对方第一次侧身避开、第二次推开离开；申请人在笔录中承认搭过肩膀。";
  const before = ["9月11日19时至22时部门举行聚餐。走廊监控显示，申请人两次将手搭在投诉员工肩部，对方第一次侧身避开、第二次推开后离开；申请人在谈话笔录中亦承认搭过肩膀。"];
  assert.deepEqual(lostFacts([fact], before, ["9月11日19时至22时部门举行聚餐，聚餐属实。申请人在谈话笔录中承认搭过肩膀。"]), ["走廊监控显示申请人两次将手搭在投诉员工肩部，对方第一次侧身避开、第二次推开离开"]);
  assert.deepEqual(lostFacts([fact], before, ["9月11日19时至22时部门举行聚餐。当日走廊监控显示，申请人两次把手搭在投诉员工肩部，对方先侧身避开、第二次推开后离开；申请人在笔录中承认搭过肩膀。"]), []);
  // 改稿前本来就没写的，不算改稿丢的
  assert.deepEqual(lostFacts([fact], ["申请人的主张不能成立。"], ["申请人的主张不能成立。"]), []);
});

test("证据目录重排后，别处的旧项号报出来；没超出的、条文第几项不报", () => {
  const cat = sheet("证据目录.xlsx", ["序号", "证据名称"], ["1", "劳动合同"], ["2", "谈话笔录"], ["3", "解除通知书"]);
  const at = (t: string) => checkFilingForm([doc("劳动仲裁答辩书.docx", "请求驳回。"), cat, sheet("提交前核对清单.xlsx", ["序号", "事项"], ["1", t])]).filter((i) => i.key.startsWith("catalog-range")).length;
  assert.equal(at("证据目录第1至2、4至5项须带原件"), 1);
  assert.equal(at("证据目录第1至3项须带原件"), 0);
  assert.equal(at("劳动合同法第三十九条第（二）项"), 0);
});

test("文书名换个全称又写一遍的删掉；另一种文书名、正文首段不动", () => {
  const f = (title: string, first: string) => dropRepeatedTitle(title, [{ heading: "", paragraphs: [first, "正文。"] }])[0]!.paragraphs;
  assert.deepEqual(f("劳动仲裁答辩书", "劳动人事争议仲裁答辩书"), ["正文。"]);
  assert.deepEqual(f("民事答辩状", "民事答辩状"), ["正文。"]);
  assert.deepEqual(f("劳动仲裁答辩书", "劳动仲裁申请书"), ["劳动仲裁申请书", "正文。"]);
  assert.deepEqual(f("法律意见书", "关于股权转让的意见书"), ["关于股权转让的意见书", "正文。"]);
});

test("尽调报告里的过程用语报出来；“与 F05 对应的条款见下”这类正常写法不报", () => {
  const hits = (t: string) => checkDeliverable("尽调报告", [{ heading: "一、情况", paragraphs: [t] }]).issues.filter((i) => /过程|安排工作|代号/.test(i.fix)).length;
  for (const t of ["本报告按股权收购通用模块核查。", "法定赔偿路径（补充F15法律依据）", "例外口径（D1补充）", "停产损失（与F05处理方案对应）", "不直接等同于厂长代号"]) assert.ok(hits(t) > 0, t);
  for (const t of ["各项发现按股权、资产、合同分别说明。", "该项风险见发现 F05，处理方案为先决条件。", "统一社会信用代码已核对。"]) assert.equal(hits(t), 0, t);
});

test("涉及他人隐私的仲裁：全套没提不公开的提示一次", () => {
  const f = "劳动仲裁答辩书.docx";
  const keys = (list: string) => checkAnswerGaps([doc(f, "申请人对同事实施性骚扰，答辩人依法解除劳动合同。", "请求劳动仲裁委员会驳回。", "年休假工资一裁终局。"), sheet("提交前核对清单.xlsx", ["序号", "事项"], ["1", list], ["2", "可能一裁终局"])], ["解除违法"], [], []).map((x) => x.key.split("|")[0]);
  assert.ok(keys("核对考勤").includes("closed-hearing"));
  assert.ok(!keys("申请仲裁不公开进行，由委托人决定").includes("closed-hearing"));
});
