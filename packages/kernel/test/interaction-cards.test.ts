/** 跨边界确认卡由内核按待决审批重算（第 03 篇 §8.2）——超预算卡写明这一步是什么、上限多少次。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApprovalCard, type PendingApproval } from "../src/services/interaction-cards.ts";

const ctx = { dataLevel: "L2", budget: { maxToolCalls: 100 }, screenSearch: () => ({ decision: "pass" as const }) };
const base: PendingApproval = { approval_id: "ap", tool: "Read", object_hash: "h", nonce: "n", expires_at: "2099-01-01T00:00:00.000Z", reason: "over_budget", cross_boundary: "budget", scope_options: ["once"] };

test("超预算卡：写明上限和费用；不知道上限时不写数字；别的原因不用这段话", () => {
  const card = buildApprovalCard(base, ctx).card;
  assert.deepEqual([card.kind, card.title, card.why], ["budget", "读取材料", "本任务的工具调用已达预算上限（工具调用 100 次）：继续执行须你确认。"]);
  assert.ok(card.cost);
  const { budget: _, ...noBudget } = ctx;
  assert.equal(buildApprovalCard(base, noBudget).card.why, "本任务的工具调用已达预算上限：继续执行须你确认。");
  const manual = buildApprovalCard({ ...base, reason: "manual_mode" }, ctx).card;
  assert.deepEqual([manual.kind, manual.cost], ["manual", null]);
});
