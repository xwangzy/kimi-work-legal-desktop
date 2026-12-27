import assert from "node:assert/strict";
import { test } from "node:test";
import { recognizeNames } from "../src/names.ts";

const has = (text: string, ...names: string[]): void => {
  const got = recognizeNames(text);
  for (const n of names) assert.ok(got.has(n), `${text} 应认出 ${n}，实得 ${[...got].join("、")}`);
};

test("亲属与熟人关系里的姓名都换代号（D-687）", () => {
  has("李岚是李烨的姐姐，现任采购部经理。", "李岚", "李烨");
  has("孙立系被告吴强之兄。", "孙立", "吴强");
  has("郑洁为原告的配偶。", "郑洁");
  has("合同是我爱人王敏签的字。", "王敏");
  has("陈昊是钱进的表弟。", "陈昊", "钱进");
  has("钱款打给了章程妻弟胡博的公司。", "胡博");
  has("货款由他儿子何亮代收。", "何亮");
  has("许佳与被告系夫妻关系。", "许佳");
  has("许佳和曹磊是夫妻。", "许佳", "曹磊");
  has("许佳、曹磊系同学。", "许佳", "曹磊");
  has("（张宁是〔自然人·K7Q2MX〕的姐姐。）", "张宁");
});

test("姓名后面紧跟代号或称谓时，“是、致”不并进名字（D-687）", () => {
  const a = recognizeNames("澹台榆是〔自然人·K7Q2MX〕的姐姐。");
  assert.ok(a.has("澹台榆") && !a.has("澹台榆是"), [...a].join("、"));
  const b = recognizeNames("公司董事长澹台烨致章程先生");
  assert.ok(b.has("澹台烨") && !b.has("澹台烨致"), [...b].join("、"));
});

test("职务、称呼与平常的词不因为后面跟着亲属称呼就当成姓名（D-687）", () => {
  for (const t of ["付款是合同的主要义务。", "原股东配偶同意书", "郎总儿子新成立的公司，做仓储。", "双方是多年的朋友。", "全体职工及其配偶、子女", "合同与附件是一个整体。", "申请人系女职工，其丈夫无业。", "于是被告的母亲到场。"]) {
    const got = [...recognizeNames(t)].filter((n) => /股东|郎总|付款|双方|全体|合同|于是|女职工|职工/.test(n));
    assert.deepEqual(got, [], `${t} → ${got.join("、")}`);
  }
});
