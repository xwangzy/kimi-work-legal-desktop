/** V56（D-523）：同一份稿子送过几版，待办里只有一行；签过或再送过的旧版不留。事项名称虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "pending-versions-firm");
});
after(async () => {
  await k.kernel.close();
});

test("送过两版、签发人又接着改出第三版：待办只列一行，指到他手上最新的一版；同事又改出新版时指到最后送来的那一版", async () => {
  const M = await newMatter(k, { title: "加工合同纠纷（虚构）" });
  const me = k.kernel.identity;
  const put = (user = me.userId): string => putArtifact(k, M, answerDocx(), { tenant: me.tenantId, user, filename: "民事答辩状.docx", lineage: "ln-1" });
  const status = (id: string, s: string): void => void k.kernel.db.run(`UPDATE artifact_versions SET status = ? WHERE artifact_version_id = ?`, [s, id]);
  const list = async (): Promise<string[]> => (await k.inv("pending.list")).pending.filter((p: any) => p.matter_id === M).map((p: any) => p.artifact_version_id);
  const [v1, v2] = [put(), put()];
  status(v1, "pending_review");
  status(v2, "pending_review");
  assert.deepEqual(await list(), [v2]);
  const v3 = put();
  assert.deepEqual(await list(), [v3]);
  k.kernel.db.run(`UPDATE artifact_versions SET created_by = 'usr_other' WHERE artifact_version_id = ?`, [v3]);
  assert.deepEqual(await list(), [v2]);
  // 新版已送给别人签：旧版不再留在我这里
  status(v3, "pending_review");
  k.kernel.db.run(`INSERT INTO artifact_review_state (artifact_version_id, matter_id, submitted_by, submitted_at, assignee_id, updated_at) VALUES (?,?,?,?,?,?)`, [v3, M, "usr_other", new Date().toISOString(), "usr_third", new Date().toISOString()]);
  assert.deepEqual(await list(), []);
  status(v3, "approved");
  assert.deepEqual(await list(), []);
});
