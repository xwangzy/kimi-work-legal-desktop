/** 日期后面接着动词和地址：只换地址，日期和动词留给助手看（V57 第八组真实任务：起租日被整段换掉）。地址均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { findIdentifiers } from "../src/patterns.ts";

const addr = (t: string): string[] => findIdentifiers(t).filter((h) => h.category === "address").map((h) => h.value);

test("日期后面的动词不在词表里，也不会把日期吞进地址", () => {
  for (const t of [
    "买受人 2025 年 9 月 1 日起租住云溪市浦桥区柳荫里 3 幢 502 室，月租 4,200 元。",
    "原告 2024 年 3 月入住云溪市浦桥区柳荫里 3 幢 502 室",
    "2015 年分得云溪市浦桥区柳荫里 3 幢 502 室",
    "2026 年 7 月 3 日查封云溪市浦桥区柳荫里 3 幢 502 室",
    "原告入住云溪市浦桥区柳荫里 3 幢 502 室",
  ])
    assert.deepEqual(addr(t), ["柳荫里"], t);
  assert.deepEqual(addr("2026 年购买柳荫小区 3 幢 502 室"), ["柳荫小区"]);
});

test("名字里本来带日、月、年的地方照样整个换掉", () => {
  assert.deepEqual(addr("住云州市日照路 18 号"), ["日照路 18 号"]);
  assert.deepEqual(addr("云州市新年区月牙里 3 幢 502 室"), ["月牙里"]);
  assert.deepEqual(addr("云溪市取得路 18 号"), ["取得路 18 号"]);
});

test("小区名本身以“几月”开头的照换", () => {
  assert.ok(addr("原告住12月花园3栋201室。").some((x) => x.includes("花园")));
});
