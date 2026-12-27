/** V57 架构复评第四轮：页数数不出来要说出来；小核对同时最多发四个，前一个让位后下一个才发。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createDocx, readZipEntries } from "@zr-legal/docx-engine";
import { styledForExport } from "../src/services/doc-style.ts";
import { smallChecks } from "../src/executor/review/small-checks.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => { k = await makeKernel(); });
after(() => k.kernel.close());

/** 真的建一条任务：账本里的成果、模型调用记录都要挂在任务下面。 */
async function matterWithRun(): Promise<string> {
  const M = await newMatter(k);
  k.kernel.db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by) VALUES (?,?,?,?,?,?,?,?)`, [`run_${M}`, "ten_test-firm", M, "a1.agent_task", "1", "running", `k_${M}`, "usr_test-firm_test-lawyer"]);
  k.kernel.db.run(`INSERT INTO attempts (attempt_id, run_id, seq, status, fence_token) VALUES (?,?,?,?,1)`, [`att_${M}`, `run_${M}`, 1, "running"]);
  return M;
}
const room = (M: string, extra: object): any => ({
  ctx: { deps: { db: k.kernel.db, broker: (extra as any).broker, blobs: k.kernel.blobs, ...((extra as any).deps ?? {}) } },
  run: { matter_id: M, tenant_id: "ten_test-firm", created_by: "usr_test-firm_test-lawyer" },
  runId: `run_${M}`, attemptId: `att_${M}`, db: k.kernel.db, broker: (extra as any).broker, agentClient: {}, chain: [`run_${M}`], saidSent: [], changes: [],
  tok: (xs: string[]) => xs, real: (t: string) => t, p: { goalSent: (extra as any).goal ?? "", snapshot: [] },
});

test("律师定了页数：超了列必须改；数不出来写明没有核，不当成合格；说的是别的文件不数", async () => {
  const M = await matterWithRun();
  const A = putArtifact(k, M, answerDocx(), { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer", lineage: "p2" });
  const row = k.kernel.db.get<{ filename: string }>(`SELECT filename FROM artifact_versions WHERE artifact_version_id = ?`, [A])!;
  k.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [`run_${M}`, A]);
  const keys = async (goal: string, docPages: (b: Buffer) => Promise<number | null>): Promise<string[]> => (await smallChecks(room(M, { goal, deps: { docPages } })).checkPages([row.filename])).map((x) => `${x.key.split("|")[0]}${x.must ? "!" : ""}`);
  assert.deepEqual(await keys("写一份答辩状，两页以内", async () => 3), ["page-limit!"]);
  assert.deepEqual(await keys("写一份答辩状，两页以内", async () => 2), []);
  assert.deepEqual(await keys("写一份答辩状，两页以内", async () => null), ["page-limit-unchecked"]);
  assert.deepEqual(await keys("写一份答辩状，两页以内", async () => { throw new Error("引擎忙"); }), ["page-limit-unchecked"]);
  // 按导出时的样子数：递交法院的导出换成仿宋三号，写稿时的字号数出来会少
  let seen: unknown[] = [];
  await keys("写一份答辩状，两页以内", (async (_b: Buffer, name: string, tid: string) => ((seen = [name, tid]), 2)) as never);
  assert.deepEqual(seen, [row.filename, "ten_test-firm"]);
  const stored = createDocx("民事答辩状", [{ heading: "一、事实", paragraphs: ["货款已经付清。"] }]);
  const size = (b: Buffer): string => /<w:docDefaults>[\s\S]*?<w:sz w:val="(\d+)"/.exec(readZipEntries(b).get("word/styles.xml")!.toString("utf8"))![1]!;
  assert.deepEqual([size(stored), size(styledForExport(k.kernel.db, "ten_test-firm", "示例律师事务所", "民事答辩状.docx", stored).bytes)], ["24", "32"]);
  // 说的是摘要，这次没有交摘要：不算答辩状超页，也不当成核过了
  assert.deepEqual(await keys("写一份答辩状，另附一页以内的摘要", async () => 9), ["page-limit-unchecked"]);
});

test("同时最多四个：两单一起发十二个，在途的从不超过四个，全部都有答复", async () => {
  const M = await matterWithRun();
  let flying = 0;
  let most = 0;
  const broker = {
    resolveRoute: () => ({ allowedEfforts: ["low", "high"] }),
    chatStream: async () => {
      most = Math.max(most, ++flying);
      return { chunks: (async function* () { await new Promise((r) => setTimeout(r, 20)); flying -= 1; yield JSON.stringify({ choices: [{ delta: { content: "没有问题" } }] }); yield "[DONE]"; })(), requestId: "r", finalize: async () => ({}) };
    },
  };
  const ask = (i: number): Promise<string> => smallChecks(room(M, { broker })).askSmall([{ role: "user", content: "x" }], `op${i}`, "1", "用例").catch((e: Error) => `错：${e.message}`);
  const got = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(i)));
  assert.equal(got.filter((x) => x === "没有问题").length, 12, JSON.stringify(got.slice(0, 3)));
  assert.equal(most, 4);
});
