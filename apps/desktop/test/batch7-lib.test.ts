/**
 * 第 7 批界面纯函数：执行页步骤时刻（Y4 R-12）；旧任务里派过子任务的记录照常打开。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtShortTime, stepTime } from "../src/lib/labels.ts";
import { buildSteps, flowOf, keyStepKeys, type Step } from "../src/lib/timeline.ts";

test("R-12 步骤时刻：律师层相对时间、处理细节时分秒，悬停完整时间；时间不再拼进说明文字", () => {
  const now = Date.parse("2026-10-15T10:00:00+08:00");
  const at = "2026-10-15T09:58:00+08:00";
  const lawyer = stepTime(at, "lawyer", now)!;
  assert.equal(lawyer.text, "2 分钟前");
  assert.match(lawyer.title, /2026/);
  assert.equal(stepTime(at, "detail", now)!.text, fmtShortTime(at), "处理细节：本地时区的时分秒（不依赖测试机时区，复核 S7B-11）");
  assert.equal(stepTime("2026-10-15T09:59:40+08:00", "lawyer", now)!.text, "刚刚");
  assert.equal(stepTime(undefined, "lawyer", now), null);
  assert.equal(stepTime("不是时间", "lawyer", now), null);
  const steps = buildSteps([
    { event_id: 1, seq: 1, type: "run.started", payload: {}, created_at: at },
    { event_id: 2, seq: 2, type: "agent.started", payload: { mode: "default", data_level: "L2" }, created_at: at },
  ] as never);
  assert.equal(steps[0]!.at, at);
  // 第 27 批（评审 U3-02）：处理细节不再写“数据级别 L2”，做法与输入框胶囊同名
  assert.equal(steps[1]!.title, "做法：直接做");
  assert.equal(steps[1]!.meta, undefined, "说明文字里没有时分秒，也没有数据级别");
  assert.ok(steps.every((s) => !/\d{1,2}:\d{2}:\d{2}/.test(s.meta ?? "")));
});

test("旧任务里派过子任务的记录：照常打开——子任务的步骤和别的步骤一样排，起止不再单列，不露英文与内部编号", () => {
  const at = "2026-10-15T09:58:00+08:00";
  const events = [
    ["run.started", {}],
    ["agent.tool_started", { tool_call_id: "a", tool: "Agent", agent_id: "main", description: "核对第七条" }],
    ["agent.subagent", { subagent_id: "ag_x", event: "spawned", swarm_index: null, background: false, tokens: null }],
    ["agent.tool_started", { tool_call_id: "b", tool: "Read", agent_id: "ag_x" }],
    ["agent.tool_result", { tool_call_id: "b", agent_id: "ag_x", is_error: false }],
    ["agent.subagent", { subagent_id: "ag_x", event: "failed", swarm_index: null, background: false, tokens: 125 }],
    ["agent.tool_result", { tool_call_id: "a", agent_id: "main", is_error: false }],
    ["agent.approval_requested", { approval_id: "p", tool: "AgentSwarm", reason: "over_budget", agent_id: "main" }],
    ["agent.approval_decided", { approval_id: "p", decision: "approve", scope: "once" }],
    ["run.succeeded", {}],
  ].map(([type, payload], i) => ({ event_id: i + 1, seq: i + 1, type, payload, created_at: at }));
  const steps = buildSteps(events as never);
  assert.deepEqual(steps.map((s) => s.title), ["已收到任务", "子任务", "阅读材料", "你已同意：子任务", "已完成"]);
  assert.deepEqual(flowOf(steps).map((x) => x.kind), ["step", "activity", "step", "step"]);
  assert.doesNotMatch(JSON.stringify(steps.map((s) => [s.title, s.detail, s.meta])), /ag_x|Agent|subagent/);
});

test("R-12 关键步骤（复核 S7B-06）：律师层只有第一步、最后一步、等你处理和没有完成的步骤显示时刻", () => {
  const st = (key: string, icon: Step["icon"] = "ok", level: Step["level"] = "lawyer"): Step => ({ key, level, icon, title: key });
  assert.deepEqual([...keyStepKeys([st("d1", "ok", "detail"), st("a"), st("b"), st("c", "wait"), st("e", "fail"), st("f"), st("g")])].sort(), ["a", "c", "e", "g"]);
});
