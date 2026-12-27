/** 等助手做完一段事：等律师的时间、合盖睡过去的时间都不算进时限；没做完就离开时先把宿主停下来。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { watchTask, type WatchOptions } from "../src/executor/agent-task.ts";

const ID = { tid: "t", uid: "u", mid: "m", rid: "r", aid: "a", fence: 1 };
const MIN = 60_000;

/** 每检查一次，时钟走 step；第 n 次检查时任务的状态由 status(n) 给。 */
function setup(o: { step: (n: number) => number; status?: (n: number) => string; doneAt?: number }) {
  const real = Date.now;
  let t = real();
  let n = 0;
  const cancelled: string[] = [];
  const advance = () => (t += o.step(++n));
  const ctx = {
    deps: {
      db: { get: () => ({ status: (advance(), o.status?.(n) ?? "running") }) },
      agentClient: {
        poll: async () => ({ status: n >= (o.doneAt ?? 1e9) ? "succeeded" : "running", events: [], next_cursor: 0, artifacts: [], preview_text: "", error: null, reason: null, last_activity_at: 0 }),
        cancel: async (_id: unknown, _t: unknown, why: string) => void cancelled.push(why),
      },
    },
  };
  const run = async (w: Partial<WatchOptions>) => {
    Date.now = () => t;
    try {
      return await watchTask(ctx as never, "r", ID, "task", { limitMs: null, wallMs: 480 * MIN, stallMs: null, everyMs: 1, why: "停", ...w });
    } finally {
      Date.now = real;
    }
  };
  return { run, cancelled, checks: () => n };
}

test("合盖三小时：醒来不判超时、不判卡住，接着等到做完", async () => {
  const s = setup({ step: (n) => (n === 5 ? 180 * MIN : 1_000), doneAt: 20 });
  const r = await s.run({ limitMs: 10 * MIN, wallMs: 60 * MIN, stallMs: 20 * MIN });
  assert.equal(r.end, "done");
  assert.deepEqual(s.cancelled, [], "做完了不用停宿主");
});

test("醒着一直没动静：到点判卡住，并把宿主停下来", async () => {
  const s = setup({ step: () => 30_000 });
  assert.equal((await s.run({ stallMs: 20 * MIN })).end, "stalled");
  assert.equal(s.checks(), 41);
  assert.deepEqual(s.cancelled, ["停"]);
});

test("等律师的时间不算进工作时限，但算进总时长", async () => {
  const waiting = setup({ step: () => 30_000, status: (n) => (n < 100 ? "waiting_input" : "running"), doneAt: 105 });
  assert.equal((await waiting.run({ limitMs: 10 * MIN })).end, "done");
  const forever = setup({ step: () => 30_000, status: () => "waiting_input" });
  assert.deepEqual(await forever.run({ limitMs: 10 * MIN, wallMs: 60 * MIN }), { end: "wall", waiting: true, poll: null });
});

test("取消：先停宿主再离开", async () => {
  const s = setup({ step: () => 1_000, status: (n) => (n < 3 ? "running" : "cancelled") });
  await assert.rejects(s.run({}), { name: "RunCancelled" });
  assert.deepEqual(s.cancelled, ["停"]);
});
