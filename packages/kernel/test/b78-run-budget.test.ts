/** 任务额度（第 78 批）：工具调用次数按材料份数放宽。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runBudgetFor } from "../src/index.ts";

test("工具调用额度：每份 4 次，上限 1,000 次", () => {
  assert.deepEqual(runBudgetFor(0), { maxToolCalls: 200 });
  assert.equal(runBudgetFor(-3).maxToolCalls, 200);
  assert.equal(runBudgetFor(34).maxToolCalls, 336);
  assert.equal(runBudgetFor(500).maxToolCalls, 1_000);
});
