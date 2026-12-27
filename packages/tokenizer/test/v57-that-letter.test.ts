/** V57 第十轮界面评审该改 5：“那封律师函”被认成姓那的人。案情为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { findIdentifiers, recognizeNames } from "../src/index.ts";

const names = (t: string): string[] => [...recognizeNames(t)];
const plates = (t: string): string[] => findIdentifiers(t).filter((x) => x.category === "plate").map((x) => x.value);

test("“那封、那张、那条”后面接“律师函、律师证、律师费”，说的是东西不是人；真姓那的照认", () => {
  for (const t of ["10月花材款那封律师函的付款期限改成七日，别的不动", "把那份律师函改一下", "那张律师证复印件", "那份律师意见我看过了", "第三页那条律师费的说法", "第三笔9,600元仅有律师口述", "剩下的钱有律师费一项"]) assert.deepEqual(names(t), [], t);
  assert.deepEqual(names("那英律师代理本案"), ["那英"]);
  assert.deepEqual(names("钱有才律师到庭"), ["钱有才"]);
});

test("车牌里至少有两个数字：“新AGENTS”不是新疆的车牌", () => {
  assert.deepEqual(plates("新AGENTS.md 已更新"), []);
  assert.deepEqual(plates("车牌新A12345、京A8888警、川AAB123、粤Z1234港、新AF12345"), ["新A12345", "京A8888警", "川AAB123", "粤Z1234港", "新AF12345"]);
});
