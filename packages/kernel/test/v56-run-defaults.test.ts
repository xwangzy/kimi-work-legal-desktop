/** V56 产品评审 P2-12：任务页“替你定了什么”只列有记录依据的——事项里没填、按缺省口径办的几项。 */
import test from "node:test";
import assert from "node:assert/strict";
import { defaultsUsed } from "../src/services/run-account.ts";

test("事项里没填的分析截止日、事件时间、管辖地、程序阶段逐项写明按什么缺省办", () => {
  assert.deepEqual(defaultsUsed({ key_dates: null, event_date: null, region: null, stage: null }, "2026-12-01"), [
    "分析截止日没填：按发起那天（2026-12-01）的现行法律核对",
    "事件发生时间没填：引用按现行版本核对，没有按事发时的版本",
    "管辖地没填：没有按地域核对地方性规定",
    "程序阶段没填：期限与程序事项按一般情形提示",
  ]);
  assert.deepEqual(defaultsUsed({ key_dates: JSON.stringify({ analysis_as_of: "2026-06-30" }), event_date: "2025-03-01", region: "上海", stage: "first_instance" }, "2026-12-01"), []);
  assert.equal(defaultsUsed({ key_dates: "坏的", event_date: "2025-03-01", region: "上海", stage: "first_instance" }, "2026-12-01").length, 1);
});
