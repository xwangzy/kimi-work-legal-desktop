/** V57 D-715：不点名的依据、说死的结论，由系统查，不再靠十个方法的自检各写一遍。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDeliverable, leftoverWording, vagueIssues } from "../src/services/deliverable-check.ts";

const hit = (title: string, t: string): string[] => vagueIssues(title, t).map((x) => x.text);

test("“根据相关法律规定”“必将得到支持”报出来；点了法名的、在引号里的、否定的不报", () => {
  assert.equal(hit("代理词", "根据相关法律规定，被告应当付款。").length, 1);
  assert.equal(hit("法律意见书", "该请求必将得到法院支持。").length, 1);
  assert.equal(hit("答辩状", "原告的主张毫无疑问不能成立。").length, 1);
  assert.deepEqual(hit("代理词", "根据有关规定，即《中华人民共和国民法典》第五百七十七条，被告应当付款。"), []);
  assert.deepEqual(hit("代理词", "对方称“根据相关法律规定，我方无需付款”，没有写是哪一条。"), []);
  assert.deepEqual(hit("案件分析", "有签收单并不必然得到支持，还要看质量异议。"), []);
  assert.deepEqual(hit("起诉状", "被告依法应当承担违约责任。"), []);
});

test("合同、制度里的条款用语不查；合同审查意见书照查", () => {
  assert.deepEqual(hit("设备采购合同", "双方应按照相关法律法规办理安全手续。"), []);
  assert.deepEqual(hit("考勤管理制度", "依照国家有关规定执行。"), []);
  assert.equal(hit("设备采购合同审查意见书", "依照有关规定，本条无效。").length, 1);
});

test("起草时当场提示，修改之后还在的再报给复核人", () => {
  const sections = [{ heading: "一、理由", paragraphs: ["根据有关法律规定，被告应当承担责任。"] }];
  assert.ok(checkDeliverable("代理词", sections).issues.some((i) => i.kind === "vague_basis"));
  const left = leftoverWording("代理词", sections, () => true).filter((i) => i.text.startsWith("根据有关法律规定"));
  assert.equal(left.length, 1);
  assert.equal(left[0]!.judge, true);
});
