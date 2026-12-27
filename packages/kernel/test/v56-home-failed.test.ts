/** V56 产品评审 P2-7：失败、没重来过的任务进首页“等我处理的”（本人发起、近 7 天）。事项名称虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "home-failed-firm");
});
after(async () => {
  await k.kernel.close();
});

function run(matterId: string, runId: string, status: string, snap: Record<string, unknown>, at: string, by?: string): void {
  const id = k.kernel.identity;
  k.kernel.db.run(
    `INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [runId, id.tenantId, matterId, "a1.agent_task", "test", status, `idem-${runId}`, JSON.stringify(snap), by ?? id.userId, at, at],
  );
}

test("首页待我决定：列出近 7 天本人没做成、也没重来过的任务；重来过的、太早的、别人的不列", async () => {
  const M = await newMatter(k, { stance: "被告", title: "买卖合同纠纷（虚构）" });
  const now = Date.now();
  const ago = (d: number) => new Date(now - d * 86_400_000).toISOString();
  run(M, "r-fail", "failed", { skill: "draft-defense", goal: "起草答辩状" }, ago(1));
  run(M, "r-old", "failed", { skill: "review-contract", goal: "审合同" }, ago(9));
  run(M, "r-redo-1", "timed_out", { skill: "evidence-list", goal: "整理证据目录" }, ago(2));
  run(M, "r-redo-2", "succeeded", { skill: "evidence-list", goal: "整理证据目录" }, ago(1));
  run(M, "r-other", "failed", { skill: "draft-defense" }, ago(1), "someone-else");
  run(M, "r-goal", "timed_out", { goal: "整理时间线" }, ago(1));
  const inbox = await k.inv("home.inbox", {});
  const failed = inbox.decide.filter((x: any) => x.kind === "failed");
  assert.deepEqual(failed.map((x: any) => x.run_id).sort(), ["r-fail", "r-goal"]);
  const f = failed.find((x: any) => x.run_id === "r-fail");
  assert.equal(f.matter_title, "买卖合同纠纷（虚构）");
  assert.equal(f.goal, "起草答辩状");
});

test("首页待我决定：发送不确定有没有发出的按事项合一条；核实过的、别的设备上的不列", async () => {
  const M = await newMatter(k, { stance: "被告", title: "运输合同纠纷（虚构）" });
  const add = (rid: string, note: unknown): void => {
    k.kernel.db.run(`INSERT INTO egress_records (record_id, tenant_id, matter_id, destination_kind, destination_host, outcome, note) VALUES (?,?,?,?,?,?,?)`, [rid, k.kernel.identity.tenantId, M, "maas_model", "example.invalid", "unknown", note === null ? null : JSON.stringify(note)]);
  };
  add("eg-1", { reconcile: "pending" });
  add("eg-2", null);
  add("eg-3", { reconcile: "done", resolution: "not_sent" });
  const sends = async () => (await k.inv("home.inbox", {})).decide.filter((x: any) => x.kind === "sends");
  assert.deepEqual((await sends()).map((x: any) => [x.matter_id, x.open]), [[M, 2]]);
  await k.inv("egress.reconcile", { record_id: "eg-1", resolution: "not_sent" });
  assert.equal((await sends())[0].open, 1);
});
