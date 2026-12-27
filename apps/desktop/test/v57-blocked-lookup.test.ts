/** 外部检索没去查的原因：内核精简事件后还在，过程里照原因写（V57 隐私第五轮 F2）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { slimAgentPayload } from "../../../packages/kernel/src/executor/run-progress.ts";
import { buildSteps } from "../src/lib/timeline.ts";

test("负责人关掉检索的，过程里写的是关掉，不叫律师去补授权", () => {
  const step = (why: string): string => {
    const payload = slimAgentPayload("agent.approval_auto", { approval_id: "a", tool: "mcp__legal__prodb_query", reason: "lookup_blocked", why });
    const s = buildSteps([{ event_id: "1", type: "agent.approval_auto", payload, created_at: "2026-12-24T00:00:00.000Z" }] as never) as unknown as { title: string }[] | { steps: { title: string }[] };
    return (Array.isArray(s) ? s : s.steps).map((x) => x.title).join("");
  };
  assert.match(step("负责人关掉了这个事项的外部检索"), /负责人关掉了/);
  assert.match(step("客户授权没列到天眼查"), /客户授权/);
});
