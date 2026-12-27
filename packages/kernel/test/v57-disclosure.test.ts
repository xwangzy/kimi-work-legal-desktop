/** V57 D-709：卖方披露清单——按协议定义逐份有结论，“需对方同意”只进内部表。公司、合同全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { checkDisclosure } from "../src/services/disclosure-check.ts";

const SPA = { filename: "股权转让协议（草案）.docx", content: "第1.1条 “重大合同”是指：(a) 年度金额超过人民币200万元的合同；(b) 含排他或最惠条款的合同；(c) 控制权变更须经对方同意的合同。" };
// 20 份虚构合同：1～8 按金额命中，9～11 含排他，12 控制权变更，13 查不到年度金额，其余不命中
const contracts = Array.from({ length: 20 }, (_, i) => ({ filename: `${String(i + 1).padStart(2, "0")}-${["钢材", "包装", "运输", "仓储", "检测", "模具", "软件", "保洁", "代理", "经销", "许可", "租赁", "委托加工", "绿化", "班车", "饮水", "印刷", "培训", "安保", "食堂"][i]}合同.docx`, content: "双方就有关事项达成一致。" }));
const itemOf = (i: number): string => (i < 8 ? "第1.1条（重大合同）(a)" : i < 11 ? "第1.1条（重大合同）(b)" : i === 11 ? "第1.1条（重大合同）(a)、(c)" : "");
type Row = [name: string, verdict: string, item: string, consent: string];
const inner = (over: (r: Row, i: number) => Row = (r) => r, n = 20): AmountDoc =>
  ({ filename: "披露核对表（内部稿）-青禾交易.xlsx", kind: "xlsx", rows: contracts.slice(0, n).map((c, i) => ({ where: `逐份判断第 ${i + 1} 行`, columns: ["文件名称", "结论", "命中的定义（条款号）", "需对方同意或通知（条款·办法）"], cells: over([c.filename.replace(".docx", ""), i < 12 ? "命中" : i === 12 ? "待核" : "不命中：年度金额 86 万元，未到 200 万元", itemOf(i), i === 11 ? "第 9 条，控制权变更须经出租人书面同意" : ""], i) })) }) as unknown as AmountDoc;
const outer = (count: number, fact = "按合同约定履行中"): AmountDoc =>
  ({ filename: "披露清单-青禾交易.docx", kind: "docx", title: "披露清单", paragraphs: [{ where: "第 1 段", text: "依据股权转让协议第1.1条、第5.8条，基准日为2026年10月31日。" }], rows: contracts.slice(0, count).map((c, i) => ({ where: `表格第 ${i + 1} 行`, columns: ["编号", "文件名称", "相对方", "披露的事实"], cells: [`5.8-${i + 1}`, c.filename.slice(3).replace(".docx", ""), "某公司", fact] })) }) as unknown as AmountDoc;
const keys = (...docs: AmountDoc[]): string[] => checkDisclosure(docs, [SPA, ...contracts]).map((x) => x.key.split("|").slice(0, 2).join("|"));

test("20 份逐份有结论、命中与待核的都进清单、需对方同意只在内部表：不报", () => {
  assert.deepEqual(keys(inner(), outer(13)), []);
});
test("漏披露、判不命中却列了、没判过、没写命中哪一项，各报一条", () => {
  assert.deepEqual(keys(inner(), outer(11)), ["disclosure-missing|2"], "待核的也要先列");
  assert.deepEqual(keys(inner(), outer(14)), ["disclosure-extra|1"]);
  assert.deepEqual(keys(inner(undefined, 18), outer(13)), ["disclosure-unread|2"], "交易协议本身不算漏判");
  assert.deepEqual(keys(inner((r, i) => (i === 2 ? [r[0], r[1], "金额较大", r[3]] : r)), outer(13)), ["disclosure-basis|1"]);
});
test("对外清单里写着需对方同意、命中理由的报回；没有出这两份的不查", () => {
  assert.deepEqual(keys(inner(), outer(13, "控制权变更须经出租人书面同意，正在沟通")), ["disclosure-leak|13"]);
  assert.deepEqual(keys(inner()), []);
  assert.deepEqual(keys(outer(13)), []);
});
