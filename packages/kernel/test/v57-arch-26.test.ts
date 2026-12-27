/**
 * 架构第二十六轮“应当改”的几处（V57，D-1235～D-1238；工作台与修订稿联动的在 v57-card-marks.test.ts）：
 * 合同里正常的话不当成泄露客户私下说的话；要签的协议不因名字里带“风险、谈判”就不算对外文件；叫删的一句话换个说法留着的不算删；
 * 知识多了，开工前的推荐也不卡。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkInsideSource, insideSource } from "../src/services/inside-talk.ts";
import { isAnnex, isToCounterparty, isToSign } from "../src/services/outbound.ts";
import { fixCheck } from "../src/services/review-items.ts";
import { draftingNotesIn } from "../src/tools/tools/revise.ts";

test("客户私下说的话、我方内部的预算和底线要提；合同约定按客户反馈做什么、保存什么记录的不提", () => {
  for (const t of ["设备采购预算约 700,000 元（据客户沟通记录）", "来源：客户访谈", "据我方客户告知，工期不能超过六月", "经与客户沟通，底价为 80 万元", "客户说最多能付 70 万元", "客户提到资金要到年底才到位", "甲方内部预算为 70 万元", "客户在微信里说可以接受 30%", "据甲方内部沟通", "客户底线：不低于 30%"]) assert.ok(insideSource(t), t);
  for (const t of ["乙方应当根据客户反馈在二十四小时内处理投诉。", "乙方应根据客户反馈，在二十四小时内处理投诉。", "乙方应按照客户说明的规格生产。", "呼叫中心应当保存客户沟通记录不少于两年。", "乙方依据客户咨询情况出具月度报告。", "根据当事人陈述及在案证据，被告已经收到货物。", "根据当事人陈述，被告已经收到货物。", "仲裁庭根据当事人陈述认定事实。", "乙方应当妥善保管客户访谈记录。", "根据委托人说明书载明的参数施工。", "客户内部意见不一致的，以甲方书面通知为准。"]) assert.equal(insideSource(t), null, t);
  // 合同原来就写着的那一段，不是我们写进去的
  const was = "3.4 售后口径见《客户沟通记录》，由乙方留存。";
  const doc = { filename: "客服外包合同（修订稿）.docx", kind: "docx", paragraphs: [{ where: "第 8 段", text: was }, { where: "第 9 段", text: "3.5 预算约 70 万元（据客户沟通记录）。" }], rows: [] } as any;
  assert.deepEqual(checkInsideSource([doc], `合同原文\n${was}`).map((x) => x.where), ["第 9 段"]);
  assert.deepEqual(draftingNotesIn([{ anchor: was, proposed_text: "3.4 售后口径见《客户沟通记录》，由甲方留存。" }, { anchor: "3.5 预算另议。", proposed_text: "3.5 预算约 70 万元（据客户沟通记录）。" }]).map((x) => x.index), [2]);
});

test("要签的协议、合同的附件照样当成给对方看的文件", () => {
  for (const f of ["风险代理协议.docx", "独家谈判协议.docx", "股权转让事项协议.docx", "通知送达协议.docx", "问题整改承诺书.docx"]) assert.ok(isToSign(f) && isToCounterparty(f), f);
  for (const f of ["谈判策略-采购合同.docx", "采购合同签字前注意事项.docx", "解除合同通知书.docx", "风险告知书-委托代理合同.docx", "设备采购合同（签字前要办的事项）.docx"]) assert.ok(!isToSign(f), f);
  for (const f of ["附件一付款计划.docx", "采购合同附件一工程量清单.xlsx"]) assert.ok(isAnnex(f), f);
  for (const f of ["附件三：测算表.xlsx", "附带说明.docx", "附件说明.docx"]) assert.ok(!isAnnex(f), f);
});

test("叫删的一句引了两三小句：每小句换个说法留着的，不记成改过了；整句真删了的照归", () => {
  const q = "截至2026年3月1日，被告已经签收全部货物，但至今未付款。";
  const was = `经查，${q}原告多次催告。`;
  const at = (after: string, fix = "删去这一句") => fixCheck(fix, q, [{ before: was, after }]);
  assert.notEqual(at("经查，截止到2026年3月1日，被告已签收全部货物，但至今没有付款。原告多次催告。"), "done");
  assert.notEqual(at("经查，截止到2026年3月1日，被告已签收全部货物，但至今没有付款。原告多次催告。", `删去“${q}”`), "done");
  assert.equal(at("经查，原告多次催告。"), "done");
  assert.equal(at("经查，原告多次催告。", `删去“${q}”`), "done");
});
