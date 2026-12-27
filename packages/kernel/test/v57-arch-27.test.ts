/** V57 架构第二十七轮“应当改”：工作日算数量、旧数提醒认得出是哪一方、正常条文不报成漏了底、对方出的情况说明不算我方内部材料、改了卡片要留痕。人名、公司名全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scopeQuantitiesOf } from "../src/services/delivery-checks.ts";
import { checkToLawyer, insideSource } from "../src/services/inside-talk.ts";
import { guessRole } from "../src/services/material-triage.ts";
import { staleIn } from "../src/services/stale-copies.ts";

const norms = (t: string): string[] => scopeQuantitiesOf(t).map((q) => q.norm);

test("十个工作日、10 个工作日、四倍都是数；改成十五个工作日以后，别处还写着十个的要提醒", () => {
  assert.deepEqual(["十个工作日", "10 个工作日", "10工作日"].map((t) => norms(`应于验收后${t}内付款`)), [["10工作日"], ["10工作日"], ["10工作日"]]);
  assert.deepEqual([norms("不超过一年期贷款市场报价利率的四倍"), norms("十个月")], [["4倍"], ["10个月"]]);
  const change = [{ clause: "3.2", before: "3.2 甲方应于验收合格后十个工作日内向乙方支付服务费用。", after: "3.2 甲方应于验收合格后十五个工作日内向乙方支付服务费用。" }];
  const hit = staleIn(change, [{ where: "第 4 段", text: "第3.2条约定验收合格后十个工作日内支付服务费用，对我方较为有利。" }]);
  assert.deepEqual(hit.map((h) => [h.was, h.now]), [["十个工作日", "十五个工作日"]]);
});

test("改的是乙方的违约金，写甲方迟延付款的那一条不报；说的是同一方的照报", () => {
  const change = [{ clause: "5.1", before: "5.1 乙方迟延交付的，每逾期一日按合同总价的万分之五支付违约金。", after: "5.1 乙方迟延交付的，每逾期一日按合同总价的千分之一支付违约金。" }];
  const say = (text: string): number => staleIn(change, [{ where: "第 1 段", text }]).length;
  assert.equal(say("5.2 甲方迟延付款的，每逾期一日按合同总价的万分之五支付违约金。"), 0);
  assert.equal(say("第5.1条乙方逾期交付的违约金为合同总价每日万分之五，力度偏弱。"), 1);
  assert.equal(say("5.1 迟延交付的违约金按合同总价每日万分之五计算。"), 1, "没写哪一方的照报");
});

test("合同里正常的条文不算漏了我方的底；客户私下说的话、写出数的底价算", () => {
  for (const t of ["甲方的底价由评标委员会保管。", "甲方的内部预算批准后生效。", "因客户提到的质量问题，乙方应当在三日内答复。", "乙方与客户沟通，应当留存书面记录。", "乙方应当保存客户沟通记录。"]) assert.equal(insideSource(t), null, t);
  for (const t of ["客户张总表示可以让到五折。", "甲方的底价为九十万元。", "甲方内部预算约 70 万元。", "客户的底线是分两期。", "经与客户沟通，可以接受两期付款。", "设备采购预算约 700,000 元（据客户沟通记录）。"]) assert.ok(insideSource(t), t);
});

test("给客户的意见书：建议贵司请律师审定、已由律师审定不算留给律师看的话；“发出前由律师定稿”算", () => {
  const say = (t: string): number => checkToLawyer([{ filename: "合同审查意见（致客户）.docx", kind: "docx", paragraphs: [{ where: "第 1 段", text: t }] } as any]).length;
  assert.deepEqual(["建议贵司在签约前请律师审定补充协议。", "本意见已由主办律师审定。", "以上内容发出前由律师定稿。"].map(say), [0, 0, 1]);
});

test("对方的、派出所的情况说明，双方签过字的备忘录，不认成我方内部材料", () => {
  for (const f of ["对方情况说明.docx", "派出所情况说明.pdf", "双方签字的备忘录.docx"]) assert.notEqual(guessRole(f, "情况说明\n某年某月某日……", "other", "原告")?.role, "internal", f);
  for (const f of ["情况说明.docx", "项目备忘录.docx", "公司情况说明（给律师）.docx"]) assert.equal(guessRole(f, "", "other", "原告")?.role, "internal", f);
});
