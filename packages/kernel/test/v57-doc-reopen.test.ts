/** V57 改主意：接受、拒绝过的改回待处理；这次的改动整个放弃；恢复成以前的某一版。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { deleteBlock, editBlockText, insertBlocksAfter, projectDocx, resolveChanges } from "@zr-legal/docx-engine";
import { editorDocument, saveFromEditor } from "../src/services/editor-draft.ts";
import type { PageDeps } from "../src/services/doc-page.ts";
import { AI_REVISION_AUTHOR as AI } from "../src/services/structured-patch.ts";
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
const edit = (b: Buffer, t: string, text: string, comment?: string): Buffer => editBlockText(b, at(b, t), text, { author: AI, comment });
const changes = (p: any): any[] => p.blocks.flatMap((b: any) => b.changes);
const brief = (p: any): unknown[] => changes(p).map((c: any) => [c.kind, c.before, c.after, c.comment ?? null, c.origin]);
const pick = (p: any, t: string): any => changes(p).find((c: any) => c.before.includes(t) || c.after.includes(t));
const does = async (id: string, p: any, ...ds: [string, "accept" | "reject"][]): Promise<any> => {
  for (const [t, action] of ds) p = (await k.inv("drafts.resolve", { artifact_version_id: id, rev: p.rev, decisions: [{ id: pick(p, t).id, action }] })).page;
  return p;
};
/** AI 改了三处：同一段两处（各带理由），另一段一处 */
const redlined = (): Buffer => {
  let b = edit(answerDocx(), "显然与事实不符", "原告主张已交付全部货物，与事实不符，且未提交证据。", "“显然”是议论");
  b = edit(b, "未举证", "原告未举证证明实际损失，应承担举证不能的后果。", "补上后果");
  return b;
};

test("改回一处：文字、作者、理由都回到待处理；同一段另一处已定的还是定的；段落键不变", async () => {
  const A = putArtifact(k, M, redlined(), { ...who, lineage: "ro1" });
  const p0 = await open(A);
  const was = brief(p0);
  let p = await does(A, p0, ["显然", "accept"], ["且未提交证据", "accept"], ["举证不能", "reject"]);
  assert.equal(changes(p).length, 0);
  assert.deepEqual(p.disposed.map((d: any) => [d.action, d.before, d.after]), [["accept", "显然", ""], ["accept", "", "，且未提交证据"], ["reject", "", "，应承担举证不能的后果"]]);
  const key = blockWith(p, "未提交证据").key;
  p = (await k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: [p.disposed[0].i] })).page;
  assert.deepEqual(brief(p), [was[0]], "只有这一处回来，理由批注也在");
  assert.equal(blockWith(p, "未提交证据").key, key);
  assert.deepEqual(p.disposed.map((d: any) => d.after || d.before), ["，且未提交证据", "，应承担举证不能的后果"]);
  // 全部改回：等于没动过，工作副本收掉
  p = (await k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: p.disposed.map((d: any) => d.i) })).page;
  assert.equal(p.dirty, false);
  assert.deepEqual(brief(p), was);
  assert.equal((await k.inv("drafts.commit", { artifact_version_id: A })).saved, false);
});

test("整段加的、整段删的：拒绝或接受后段已经不在，改回时放回原位", async () => {
  let b = insertBlocksAfter(answerDocx(), at(answerDocx(), "未举证"), ["原告自认只收到六成货款。"], { author: AI });
  b = deleteBlock(b, at(b, "万分之五"), { author: AI });
  const A = putArtifact(k, M, b, { ...who, lineage: "ro2" });
  const p0 = await open(A);
  const texts = (p: any): string[] => p.blocks.map((x: any) => x.text || x.base);
  let p = await does(A, p0, ["六成货款", "reject"], ["万分之五", "accept"]);
  assert.equal(p.blocks.length, p0.blocks.length - 2);
  p = (await k.inv("drafts.edit", { artifact_version_id: A, rev: p.rev, ops: [{ op: "replace", block: blockWith(p, "未举证").key, text: "原告至今未举证证明实际损失。" }] })).page;
  p = (await k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: p.disposed.map((d: any) => d.i) })).page;
  assert.equal(p.blocks.length, p0.blocks.length);
  assert.deepEqual(p.blocks.map((x: any) => x.key), p0.blocks.map((x: any) => x.key), "顺序与段落键都回到原样");
  assert.deepEqual(texts(p).filter((t) => !t.includes("至今")), texts(p0).filter((t) => !t.includes("未举证")));
  assert.deepEqual(changes(p).filter((c: any) => c.origin === "ai").map((c: any) => c.kind).sort(), ["delete_block", "insert_block"]);
  await k.inv("drafts.discard", { artifact_version_id: A });
});

test("那一段后来又改过字：不替律师丢掉，说清楚；别的段照样能改回", async () => {
  const A = putArtifact(k, M, redlined(), { ...who, lineage: "ro3" });
  let p = await does(A, await open(A), ["显然", "accept"], ["举证不能", "accept"]);
  const b = blockWith(p, "举证不能");
  p = (await k.inv("drafts.edit", { artifact_version_id: A, rev: p.rev, ops: [{ op: "replace", block: b.key, text: b.text.replace("后果", "不利后果") }] })).page;
  const of = (t: string): number => p.disposed.find((d: any) => (d.before + d.after).includes(t)).i;
  await assert.rejects(k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: [of("举证不能")] }), (e: any) => e.code === "conflict" && /又改过字/.test(e.message));
  p = (await k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: [of("显然")] })).page;
  assert.ok(pick(p, "显然"));
  assert.match(blockWith(p, "不利后果").text, /不利后果/);
  // 放弃：回到打开时的样子
  p = (await k.inv("drafts.discard", { artifact_version_id: A })).page;
  assert.equal(p.dirty, false);
  assert.equal(changes(p).length, 3);
});

test("改后接受：一步写成律师定的字，记录里是律师的字；改回时连同他改的那几个字一起回到待处理", async () => {
  const A = putArtifact(k, M, redlined(), { ...who, lineage: "ro3b" });
  const p0 = await open(A);
  const was = brief(p0);
  const want = pick(p0, "举证不能");
  let p = (await k.inv("drafts.resolve", { artifact_version_id: A, rev: p0.rev, decisions: [{ id: want.id, action: "accept", text: "，其主张不能成立" }] })).page;
  assert.match(blockWith(p, "实际损失").text, /证明实际损失，其主张不能成立。$/);
  assert.deepEqual(p.disposed.map((d: any) => [d.action, d.after, d.edited]), [["accept", "，应承担举证不能的后果", "，其主张不能成立"]]);
  assert.equal(changes(p).filter((c: any) => c.origin === "ai").length, 2, "别的修改一处没动");
  p = (await k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: [p.disposed[0].i] })).page;
  assert.deepEqual(brief(p), was);
  // 同一段里先改后接受一处、再接受一处，只改回后一处：律师改过的那处还是他定的字
  p = (await k.inv("drafts.resolve", { artifact_version_id: A, rev: p.rev, decisions: [{ id: pick(p, "显然").id, action: "accept", text: "明显" }] })).page;
  p = await does(A, p, ["且未提交证据", "accept"]);
  p = (await k.inv("drafts.reopen", { artifact_version_id: A, rev: p.rev, items: [p.disposed.at(-1).i] })).page;
  assert.match(blockWith(p, "已交付全部货物").text, /明显/);
  assert.ok(pick(p, "且未提交证据"));
  await assert.rejects(k.inv("drafts.resolve", { artifact_version_id: A, rev: p.rev, decisions: [{ id: pick(p, "举证不能").id, action: "reject", text: "x" }] }), (e: any) => e.code === "validation");
  const v2 = await k.inv("drafts.commit", { artifact_version_id: A });
  assert.equal(v2.saved, true);
});

test("编辑器里接受后又撤销：处理记录跟着拿掉，也不算本人改过，离开不多出一版", async () => {
  const src = redlined();
  const A = putArtifact(k, M, src, { ...who, lineage: "ro4" });
  const d = editorDocument(deps, A, user, { view: false, reopen: false });
  const save = (rev: number, bytes: Buffer): any => k.kernel.db.tx(() => saveFromEditor(deps, { artifactVersionId: A, userId: user, rev, seen: d.sha, bytes, authors: { [d.author]: user } }));
  const c = projectDocx(src).blocks.flatMap((b) => b.changes).find((x) => x.before === "显然")!;
  const r1 = save(0, resolveChanges(src, [{ id: c.id, action: "accept" }]));
  assert.equal((await open(A)).disposed.length, 1);
  save(r1.draft.rev, src);
  const p = await open(A);
  assert.deepEqual(p.disposed, []);
  const t = JSON.parse(k.kernel.db.get<any>(`SELECT touched FROM doc_drafts WHERE base_version_id = ? AND user_id = ?`, [A, user]).touched);
  assert.deepEqual(t.self, {});
  assert.equal((await k.inv("drafts.commit", { artifact_version_id: A })).saved, false);
});

test("恢复成以前的一版：内容照旧版、排成最新一版；手头没存的先存成一版；最新一版不能恢复自己", async () => {
  const A = putArtifact(k, M, redlined(), { ...who, lineage: "ro5" });
  await does(A, await open(A), ["显然", "accept"]);
  const v2 = (await k.inv("drafts.commit", { artifact_version_id: A })).artifact_version_id;
  let p = await does(v2, await open(v2), ["举证不能", "reject"]);
  assert.equal(p.dirty, true);
  const v4 = (await k.inv("drafts.restore", { artifact_version_id: A })).artifact_version_id;
  p = await open(v4);
  assert.deepEqual([p.version, p.latest_artifact_version_id, changes(p).length], [4, v4, 3], "手头的先存成第 3 版，恢复的是第 4 版");
  assert.equal(p.versions[3].how, "draft.restore");
  assert.deepEqual(brief(p), brief(await open(A)));
  await assert.rejects(k.inv("drafts.restore", { artifact_version_id: v4 }), (e: any) => e.code === "conflict");
  await assert.rejects(k.inv("drafts.restore", { artifact_version_id: A }), (e: any) => /内容一样/.test(e.message));
});
