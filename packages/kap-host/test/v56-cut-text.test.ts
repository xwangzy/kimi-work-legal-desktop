/** V56（D-579）：答复停在半句话处——认得准、接得上。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { continuePrompt, cutShort, joinCut } from "../src/cut-answer.ts";

const LONG = "《代理词》已经写好，核心结论如下。".repeat(20);
test("没合上的括号、停在逗号上，算断了；没写句号、以数字结尾、表格行，不算", () => {
  for (const t of ["3. 利息口径（核对表第 9 项）：合同约定付款（鉴定 11 月 12 日出", "下面几件事要你定，", "需要你确认的有：", "依据《民法典"]) assert.equal(cutShort(`${LONG}\n${t}`), true, t);
  for (const t of ["以上请审阅", "合计 6,896.09 元", "| 项目 | 金额，", "《代理词》第 3 版", "（以上均为虚构）"]) assert.equal(cutShort(`${LONG}\n${t}`), false, t);
  assert.equal(cutShort("好的，"), false);
});
test("补写的内容接在断处；重叠的去掉；从断句开头重写的，用重写的那句", () => {
  assert.equal(joinCut("一、已完成。\n二、鉴定 11 月 12 日出", "具，15 日到 11 月 27 日届满。"), "一、已完成。\n二、鉴定 11 月 12 日出具，15 日到 11 月 27 日届满。");
  assert.equal(joinCut("二、鉴定 11 月 12 日出", "11 月 12 日出具。"), "二、鉴定 11 月 12 日出具。");
  assert.equal(joinCut("一、已完成。\n二、合同第 7.2 条约定的付款期（鉴定出", "二、合同第 7.2 条约定的付款期，自鉴定意见出具起算。"), "一、已完成。\n二、合同第 7.2 条约定的付款期，自鉴定意见出具起算。");
  assert.equal(joinCut("半篇（", ""), "半篇（");
  assert.match(continuePrompt("……鉴定 11 月 12 日出"), /停在“……鉴定 11 月 12 日出”/);
});
