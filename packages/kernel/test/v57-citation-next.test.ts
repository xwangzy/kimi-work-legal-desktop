/** V57 第四轮界面评审：后一句以“第X条规定”开头的顺着前一句那部法核；材料文件名不当成法规。名称均为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { extractCitations, unrecognizedRefsAt } from "../src/tools/tools/citations.ts";

const of = (t: string): string[] => extractCitations(t).map((c) => `${c.law}/${c.article}`);

test("“《民法典》第五百七十九条规定，……。第五百八十五条第一款规定，……”：两条都核", () => {
  const t = "《民法典》第五百七十九条规定，未支付价款的，对方可以请求其支付。第五百八十五条第一款规定，当事人可以约定违约金。";
  assert.deepEqual(of(t), ["民法典/579", "民法典/585"]);
  assert.equal(unrecognizedRefsAt(t, extractCitations(t)).length, 0);
});

test("“第五百八十五条第一款、第三款规定”也认", () => {
  assert.deepEqual(of("《民法典》第五百七十九条规定，对方可以请求支付。第五百八十五条第一款、第三款规定，当事人可以约定违约金。"), ["民法典/579", "民法典/585"]);
});

test("中间说到合同的不顺着算；合同自己的条号不算没写明的法条", () => {
  const t = "《民法典》第五百七十九条规定，对方可以请求支付。《供货合同》另有约定。第九条规定，逾期按日计违约金。";
  assert.deepEqual(of(t), ["民法典/579"]);
});

test("带扩展名的是材料，不是法规", () => {
  assert.deepEqual(of("见《02-增资协议与公司情况.docx》第23条。"), []);
  assert.deepEqual(of("见《补充说明.pdf》第三条与《民法典》第五百条。"), ["民法典/500"]);
});
