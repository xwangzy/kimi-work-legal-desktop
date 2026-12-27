/** V57 界面评审第二轮第 22、24 条：追问不改任务名、搜索里一件事只列一条；已经从材料里列出事实的，不再说“AI 还没读”。事项虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { threadTitle } from "../src/services/artifact-lineage.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "thread-title-firm");
});
after(async () => {
  await k.kernel.close();
});

function run(matterId: string, runId: string, snap: Record<string, unknown>, at: string): void {
  const id = k.kernel.identity;
  k.kernel.db.run(
    `INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [runId, id.tenantId, matterId, "a1.agent_task", "test", "succeeded", `idem-${runId}`, JSON.stringify(snap), id.userId, at, at],
  );
}

test("追问沿用最初那句话当名字；⌘K 里一条追问链只有一条，点开是最近那一轮，说过的每句都搜得到", async () => {
  const M = await newMatter(k, { stance: "原告", title: "堆垛机买卖合同纠纷（虚构）" });
  run(M, "t1", { goal: "把堆垛机的交付经过排成时间线" }, "2026-12-20T01:00:00.000Z");
  run(M, "t2", { goal: "第三行的日期写错了，改一下", followup_of: "t1" }, "2026-12-20T02:00:00.000Z");
  run(M, "t3", { goal: "再加一列付款情况", followup_of: "t2" }, "2026-12-20T03:00:00.000Z");
  run(M, "u1", { goal: "看看堆垛机合同的违约金", title: "审合同" }, "2026-12-20T04:00:00.000Z");
  assert.equal(threadTitle(k.kernel.db, "t3"), "把堆垛机的交付经过排成时间线");
  assert.equal(threadTitle(k.kernel.db, "u1"), "审合同");
  const find = async (q: string) => (await k.inv("search.titles", { q, labels: {} })).runs.map((r: any) => [r.run_id, r.title ?? r.goal]);
  assert.deepEqual(await find("时间线"), [["t3", "把堆垛机的交付经过排成时间线"]]);
  assert.deepEqual(await find("付款情况"), [["t3", "把堆垛机的交付经过排成时间线"]], "中间说过的话照样搜得到");
  assert.deepEqual((await find("堆垛机")).map((x: string[]) => x[0]).sort(), ["t3", "u1"]);
});
