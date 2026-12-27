/** 停掉的任务能接着做、从头再来（V56 第五轮界面评审 P3）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { againBody, againDocs } from "../src/lib/run-again.ts";
import { runWays } from "../src/lib/run-resume.ts";

const ways = (o: Partial<Parameters<typeof runWays>[0]>) => runWays({ status: "cancelled", scenario: "a1.agent_task", unresolved: 0, foreign: false, ...o });

test("自己停掉的：接着做、从头再来都给；追问那一轮只给接着做；别的电脑上的、有没弄清的操作时都不给", () => {
  assert.deepEqual(ways({}), { resume: true, retry: true });
  assert.deepEqual(ways({ followup: true }), { resume: true, retry: false });
  assert.deepEqual(ways({ foreign: true }), { resume: false, retry: false });
  assert.deepEqual(ways({ unresolved: 1 }), { resume: false, retry: false });
  assert.deepEqual(ways({ scenario: "s2.case_file" }), { resume: false, retry: false });
  assert.deepEqual(ways({ status: "failed", scenario: "s2.case_file" }), { resume: false, retry: true });
  assert.deepEqual(ways({ status: "succeeded" }), { resume: false, retry: false });
});

test("从头再来照原来的快照：说明、材料、方法、参数、快一点、篇幅、模型都带上；放手档的提前同意不带", () => {
  const run = {
    model: "legal/k3",
    input_snapshot: {
      document_version_ids: ["docv_1", "docv_2"],
      goal: "起草答辩状",
      goal_card: "卡片固定话",
      title: "起草答辩状",
      run_options: { mode: "default", plan_first: false, preauthorized: ["official_sites"] },
      skill: "defense-draft",
      skill_args: { received_on: "2026-12-11" },
      skill_primary_output: "docx",
      pace: "fast",
      length_target: { max: 3000 },
      estimate_id: "est_old",
    },
  };
  assert.deepEqual(againDocs(run.input_snapshot), ["docv_1", "docv_2"]);
  assert.deepEqual(againBody(run), {
    goal: "起草答辩状",
    goal_card: "卡片固定话",
    title: "起草答辩状",
    mode: "default",
    plan_first: false,
    skill: "defense-draft",
    skill_args: { received_on: "2026-12-11" },
    primary_output: "docx",
    pace: "fast",
    length_target: { max: 3000 },
    model: "legal/k3",
  });
  assert.deepEqual(againBody(null), { plan_first: false });
});

test("换收到日期：中文写法也换；签收货物、收到定金的不换；几次更正不串着换", async () => {
  const { againBody } = await import("../src/lib/run-again.ts");
  const go = (goal: string, moved: { was: string; now: string }[]): string => String(againBody({ input_snapshot: { goal } }, moved).goal);
  const m = [{ was: "2026-12-14", now: "2026-12-16" }];
  assert.equal(go("我方2026年12月14日收到起诉状。", m), "我方2026年12月16日收到起诉状。");
  assert.equal(go("起诉状12月14日送达，请写答辩状", m), "起诉状12月16日送达，请写答辩状");
  assert.equal(go("2026/12/14收到传票", m), "2026/12/16收到传票");
  assert.equal(go("2026-12-14 签收货物，2026-12-14 收到起诉状", m), "2026-12-14 签收货物，2026-12-16 收到起诉状");
  assert.equal(go("合同2026-12-14 签订并于当日收到定金", m), "合同2026-12-14 签订并于当日收到定金");
  assert.equal(go("12-14 日收到；比例 12.14%", m), "12-14 日收到；比例 12.14%", "看不准的不动");
  assert.equal(go("2026-12-14收到起诉状，2026-12-16收到传票", [{ was: "2026-12-14", now: "2026-12-16" }, { was: "2026-12-16", now: "2026-12-18" }]), "2026-12-16收到起诉状，2026-12-18收到传票");
  assert.equal(go("12月30日收到起诉状", [{ was: "2026-12-30", now: "2027-01-04" }]), "2027年1月4日收到起诉状");
});
