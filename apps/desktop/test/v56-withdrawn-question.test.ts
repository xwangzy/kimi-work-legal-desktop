/** 助手自己收回的提问（引擎中止回合时撤回）：不写成“已回答”，也不再留着“需要你定一下”。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSteps } from "../src/lib/timeline.ts";

const run = (payload: object) =>
  buildSteps([
    { event_id: 1, type: "agent.question", payload: { question_id: "q1" }, created_at: "2026-12-18T00:00:00Z" },
    { event_id: 2, type: "agent.question_answered", payload: { question_id: "q1", ...payload }, created_at: "2026-12-18T00:00:01Z" },
  ] as never).filter((s) => s.level === "lawyer").map((s) => [s.title, s.icon]);

test("收回的提问不进律师看的过程；跳过没答的写明跳过（V57 界面评审第二轮第 9 条）", () => {
  assert.deepEqual(run({ dismissed: true }), []);
  assert.deepEqual(run({}), [["助手问了你几个问题", "ok"], ["你跳过了，助手按自己的判断往下做", "ok"]]);
});

test("答过的写出问了什么、答了什么（V57）：问题一行，回答画成律师自己的话；几道题一起答的逐条列", () => {
  const steps = (answer_lines: string[]) =>
    buildSteps([
      { event_id: 1, type: "agent.question", payload: { question_id: "q1" }, created_at: "2026-12-18T00:00:00Z" },
      { event_id: 2, type: "agent.question_answered", payload: { question_id: "q1", answer_lines }, created_at: "2026-12-18T00:00:01Z" },
    ] as never).map((s) => [s.title, s.asked]);
  assert.deepEqual(steps(["问：解约函是哪天收到的？　答：12 月 21 日收到"]), [["问你：解约函是哪天收到的？", undefined], ["你的回答", "12 月 21 日收到"]]);
  assert.deepEqual(steps(["问：给几天宽限？　答：7 天", "问：抬头写谁？　答：公司全称"]), [["问你：1. 给几天宽限？ 2. 抬头写谁？", undefined], ["你的回答", "1. 7 天\n2. 公司全称"]]);
});
