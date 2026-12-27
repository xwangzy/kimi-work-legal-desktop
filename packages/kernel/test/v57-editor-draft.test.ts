/** V57 编辑器存回工作副本：段落还是原来那一段、谁改的、别人的修改是接受还是拒绝，都要和在成果页上逐处点的一样。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { editBlockText, projectDocx, resolveChanges } from "@zr-legal/docx-engine";
import { editorDocument, saveFromEditor } from "../src/services/editor-draft.ts";
import type { PageDeps } from "../src/services/doc-page.ts";
import { AI_REVISION_AUTHOR } from "../src/services/structured-patch.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, blockWith, newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
let M = "";
let deps: PageDeps;
const user = "usr_test-firm_test-lawyer";
const who = { tenant: "ten_test-firm", user };
before(async () => {
  k = await makeKernel();
  M = await newMatter(k);
  deps = { db: k.kernel.db, blobs: k.kernel.blobs, tenantId: who.tenant, memberName: () => "测试律师" } as unknown as PageDeps;
});
after(() => k.kernel.close());
const open = (id: string): Promise<any> => k.inv("drafts.open", { artifact_version_id: id });
const at = (b: Buffer, t: string): number => projectDocx(b).blocks.findIndex((x) => x.text.includes(t));
const edit = (b: Buffer, t: string, text: string, author: string): Buffer => editBlockText(b, at(b, t), text, { author });
/** 编辑器手头那份：最近一次存的工作副本，没有就是这一版本身 */
const seenAt = (id: string): string => k.kernel.db.get<any>(`SELECT sha256 FROM doc_drafts WHERE base_version_id = ? AND user_id = ?`, [id, user])?.sha256 ?? k.kernel.db.get<any>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [id]).sha256;
const save = (id: string, rev: number, bytes: Buffer, seen = seenAt(id)): any => k.kernel.db.tx(() => saveFromEditor(deps, { artifactVersionId: id, userId: user, rev, seen, bytes, authors: { 测试律师: user } }));

test("本人在编辑器里改字：段落键不变，算本人改的；拿旧修订号来存要重新打开", async () => {
  const A = putArtifact(k, M, answerDocx(), { ...who, lineage: "e1" });
  const p0 = await open(A);
  const key = blockWith(p0, "显然与事实不符").key;
  const d = editorDocument(deps, A, user, { view: false, reopen: false });
  assert.equal(d.author, "测试律师");
  const r = save(A, 0, edit(d.bytes, "显然与事实不符", "原告主张已交付全部货物，与事实不符。", d.author));
  assert.equal(r.draft.rev, 1);
  const p = await open(A);
  const b = blockWith(p, "与事实不符");
  assert.equal(b.key, key);
  assert.deepEqual(b.changes.map((c: any) => [c.before, c.after, c.origin]), [["显然", "", "self"]]);
  assert.equal(p.blocks.length, p0.blocks.length);
  assert.throws(() => save(A, 0, d.bytes), (e: any) => e.code === "stale_change");
  // 存成新版本后编辑器没关，接着写的落到新的一版上
  const seen = seenAt(A);
  const v2 = (await k.inv("drafts.commit", { artifact_version_id: A })).artifact_version_id;
  const next = save(A, 1, edit(k.kernel.blobs.read(k.kernel.db.get<any>(`SELECT storage_uri FROM artifact_versions WHERE artifact_version_id = ?`, [v2]).storage_uri), "未举证", "原告没有举证证明实际损失。", "测试律师"), seen);
  assert.equal(next.artifactVersionId, v2);
  assert.equal(next.draft.rev, 1);
});

test("AI 的两处修改，在编辑器里接受一处、拒绝一处：留下的记录说得清是哪处、怎么处理的，本人改动不混进去", async () => {
  let src = answerDocx();
  src = edit(src, "显然与事实不符", "原告主张已交付全部货物，与事实不符。", AI_REVISION_AUTHOR);
  src = edit(src, "未举证", "原告未举证证明实际损失，应承担举证不能的后果。", AI_REVISION_AUTHOR);
  const A = putArtifact(k, M, src, { ...who, lineage: "e2" });
  const d = editorDocument(deps, A, user, { view: false, reopen: false });
  assert.equal(d.people[AI_REVISION_AUTHOR], "ai", "修订颜色按归类给");
  const ch = projectDocx(src).blocks.flatMap((b) => b.changes);
  const [c1, c2] = [ch.find((c) => c.before === "显然")!, ch.find((c) => c.after.includes("举证不能"))!];
  let out = resolveChanges(src, [{ id: c1.id, action: "accept" }, { id: c2.id, action: "reject" }]);
  out = edit(out, "万分之五", "违约金按日万分之五计算，约定标准明显过高，应予调减。", "测试律师");
  save(A, 0, out);
  const t = JSON.parse(k.kernel.db.get<any>(`SELECT touched FROM doc_drafts WHERE base_version_id = ? AND user_id = ?`, [A, user]).touched);
  assert.deepEqual(t.disposed.map((x: any) => [x.action, x.origin, x.before, x.after]), [["accept", "ai", "显然", ""], ["reject", "ai", "", "，应承担举证不能的后果"]]);
  const p = await open(A);
  assert.deepEqual(Object.keys(t.self), [blockWith(p, "万分之五").key]);
  assert.equal(p.blocks.flatMap((b: any) => b.changes).filter((c: any) => c.origin === "ai").length, 0);
});

test("只接着改 AI 写的那处、没有接受：仍算待处理，不留处理记录", async () => {
  const src = edit(answerDocx(), "未举证", "原告未举证证明实际损失，应承担举证不能的后果。", AI_REVISION_AUTHOR);
  const A = putArtifact(k, M, src, { ...who, lineage: "e3" });
  editorDocument(deps, A, user, { view: false, reopen: false });
  save(A, 0, edit(src, "举证不能", "原告未举证证明实际损失，应自行承担举证不能的不利后果。", "测试律师"));
  const t = JSON.parse(k.kernel.db.get<any>(`SELECT touched FROM doc_drafts WHERE base_version_id = ? AND user_id = ?`, [A, user]).touched);
  assert.deepEqual(t.disposed, []);
  assert.ok((await open(A)).blocks.flatMap((b: any) => b.changes).some((c: any) => c.origin === "ai"));
});

test("改来改去等于没改：不出新版本，编辑器不用重开也能接着存", async () => {
  const A = putArtifact(k, M, answerDocx(), { ...who, lineage: "e4" });
  const d = editorDocument(deps, A, user, { view: false, reopen: false });
  const r1 = save(A, 0, edit(d.bytes, "未举证", "原告没有举证证明实际损失。", d.author));
  const r2 = save(A, r1.draft.rev, d.bytes);
  assert.equal((await k.inv("drafts.commit", { artifact_version_id: A })).saved, false);
  const r3 = save(A, r2.draft.rev, edit(d.bytes, "未举证", "原告没有举证证明损失。", d.author));
  assert.equal(r3.artifactVersionId, A);
  assert.match(blockWith(await open(A), "没有举证").text, /没有举证证明损失/);
});

test("助手正在改的时候不给开编辑；只看不受影响", async () => {
  const A = putArtifact(k, M, answerDocx(), { ...who, lineage: "e5" });
  save(A, 0, edit(answerDocx(), "未举证", "原告没有举证证明实际损失。", "测试律师"));
  k.kernel.db.run(`UPDATE doc_drafts SET running = ? WHERE base_version_id = ?`, [JSON.stringify({ job_id: "j", blocks: [], started_at: new Date().toISOString() }), A]);
  assert.throws(() => editorDocument(deps, A, user, { view: false, reopen: false }), (e: any) => e.code === "conflict");
  assert.equal(editorDocument(deps, A, user, { view: true, reopen: false }).rev, 1);
  k.kernel.db.run(`UPDATE doc_drafts SET running = NULL WHERE base_version_id = ?`, [A]);
});

test("表格直接改：存进工作副本、合成下一版（记改的人）；放弃改动不出版本；已签发的要先说明是改出新版本", async () => {
  const xlsx = (s: string): Buffer => Buffer.from(`PK-虚构表格-${s}`);
  const A = putArtifact(k, M, xlsx("一"), { ...who, lineage: "s1", filename: "发现表.xlsx" });
  const d = editorDocument(deps, A, user, { view: false, reopen: false });
  assert.equal(d.author, "测试律师");
  assert.equal(save(A, 0, d.bytes).draft, null, "原样交回来不算改过");
  save(A, 0, xlsx("二"));
  assert.equal((await k.inv("drafts.status", { artifact_version_id: A })).rev, 1);
  assert.deepEqual(await k.inv("drafts.discard", { artifact_version_id: A }), { discarded: true });
  assert.equal((await k.inv("drafts.status", { artifact_version_id: A })).rev, 0);
  save(A, 0, xlsx("三"));
  const r = await k.inv("drafts.commit", { artifact_version_id: A });
  assert.equal(r.saved, true);
  const v2 = k.kernel.db.get<any>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [r.artifact_version_id]);
  assert.equal(v2.baseline_id, A);
  assert.equal(v2.created_by, user);
  assert.equal(k.kernel.blobs.read(v2.storage_uri).toString(), xlsx("三").toString());
  assert.throws(() => editorDocument(deps, A, user, { view: false, reopen: false }), (e: any) => e instanceof Error, "旧版只看");
  k.kernel.db.run(`UPDATE artifact_versions SET status = 'approved' WHERE artifact_version_id = ?`, [v2.artifact_version_id]);
  assert.throws(() => editorDocument(deps, v2.artifact_version_id, user, { view: false, reopen: false }), (e: any) => e.details?.reason === "approved" || /已经签发/.test(e.message));
  assert.equal(editorDocument(deps, v2.artifact_version_id, user, { view: false, reopen: true }).rev, 0);
});
