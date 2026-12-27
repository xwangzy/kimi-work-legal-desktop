/** “应分得”“应退回”不是人名（V57 真实追问：起诉状里的“被告应分得的 120,000 元”被换成了另一个人的代号）。人名均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { recognizeNames, stillLooksLikeName } from "../src/names.ts";

test("“应”后面接动作的是“应当”，不当成姓名", () => {
  const verbs = ["分得的120,000.00元", "分的份额", "退回", "获得", "获赔", "担责", "负担", "继承", "搬离", "腾退", "留给原告", "停止", "抚养", "探望", "少分", "多分得", "清偿", "结清", "计利息", "缴", "拿回", "补缴", "享有"];
  for (const role of ["被告", "原告", "申请人", "上诉人"]) for (const v of verbs) assert.deepEqual([...recognizeNames(`${role}应${v}。`)], [], `${role}应${v}`);
  assert.deepEqual([...recognizeNames("判令原告名下账户存款240,000.00元归原告所有，被告应分得的120,000.00元在第7项款项中抵扣。")], []);
});

test("姓应的真名照认，早先误存的几个词不再替换", () => {
  for (const n of ["应少华", "应清源", "应继业", "应多福", "应晓明", "应保国", "应享林", "应负雪"]) {
    assert.equal(stillLooksLikeName(n), true, n);
    assert.ok(recognizeNames(`被告${n}于2025年3月借款。`).has(n), n);
  }
  for (const v of ["应分得", "应分", "应退回", "应获", "应继份", "应缴"]) assert.equal(stillLooksLikeName(v), false, v);
});
