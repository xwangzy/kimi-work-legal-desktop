/** V57 编辑器里写的字：没存上不当成存好，离开又回来不互相顶掉，在别处也改过时两边都留着。 */
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { editBlockText, projectDocx } from "@zr-legal/docx-engine";
import { AI_REVISION_AUTHOR } from "../src/services/structured-patch.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, newMatter, putArtifact } from "./v55-helpers.ts";
import { registerRunDraft } from "../src/services/run-draft.ts";
import { installOfficeDouble, office, writeMsg } from "./office-double.ts";

installOfficeDouble();
const WHO = { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer" };
let k: TestKernel;
let M = "";
const told: any[] = [];
before(async () => {
  k = await makeKernel();
  M = await newMatter(k);
  k.kernel.onBroadcast((m: any) => void (String(m.type).startsWith("editor.") && told.push(m)));
});
afterEach(() => {
  office.broken = false;
  told.length = 0;
});
after(() => k.kernel.close());

const send = (sid: string, ...m: unknown[]): Promise<any> => k.kernel.editorRequest({ method: "POST", path: `/link/${sid}`, query: new URLSearchParams(), body: Buffer.from(JSON.stringify(m)) } as any);
async function open(id: string): Promise<string> {
  const r = await k.inv("editor.open", { artifact_version_id: id });
  await send(r.sid, { connect: 1 }, { msg: { type: "auth", openCmd: { c: "open" } } });
  return r.sid;
}
const write = (sid: string, at: string, text: string): Promise<any> => send(sid, { msg: { type: "isSaveLock" } }, writeMsg(at, text, "测试律师"));
const now = async (id: string): Promise<string> => (await k.inv("drafts.open", { artifact_version_id: id })).blocks.map((b: any) => b.text).join("\n");
const doc = (lineage: string): string => putArtifact(k, M, answerDocx(), { ...WHO, lineage });
const until = async (ok: () => boolean, ms = 5000): Promise<void> => {
  for (const end = Date.now() + ms; !ok(); ) {
    assert.ok(Date.now() < end, "等不到");
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** 任务里助手出的一版（追问也走这条路）：记在发起任务的人名下 */
function fromRun(runId: string, filename: string, bytes: Buffer): string {
  const db = k.kernel.db;
  if (!db.get(`SELECT 1 FROM runs WHERE run_id = ?`, [runId])) {
    const now = new Date().toISOString();
    const val: Record<string, unknown> = { run_id: runId, tenant_id: WHO.tenant, matter_id: M, created_by: WHO.user, status: "succeeded", created_at: now, updated_at: now, input_snapshot: "{}" };
    const cols = db.all<any>(`PRAGMA table_info(runs)`).filter((c) => (c.notnull && c.dflt_value === null) || c.name in val).map((c) => c.name as string);
    db.run(`INSERT INTO runs (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => (val[c] ?? "x") as string));
  }
  const p = k.kernel.blobs.put(bytes, M);
  return registerRunDraft(db, M, runId, { kind: "agent_report", filename, sha256: p.sha256, storage_uri: p.storage_uri, manifest: { tool: "docx.render_report" } }).artifact_version_id;
}
const revised = (src: Buffer): Buffer => editBlockText(src, projectDocx(src).blocks.findIndex((b) => b.text.includes("显然与事实不符")), "助手按追问改好的这一段。", { author: AI_REVISION_AUTHOR });

test("编辑器开着时助手在追问里出了新一版：接着写的另存一版并列，助手改的还在，也不记成本人改的", async () => {
  const A = fromRun("run_v57_follow", "答辩状甲.docx", answerDocx());
  const sid = await open(A);
  const B = fromRun("run_v57_follow", "答辩状甲.docx", revised(answerDocx()));
  await write(sid, "未举证", "律师在编辑器里写的一段。");
  await k.inv("editor.save", { sid });
  const saved = told.findLast((m) => m.type === "editor.saved");
  assert.equal(saved.aside, true, "说清另存了一版");
  assert.notEqual(saved.artifact_version_id, B);
  assert.match(await now(B), /助手按追问改好的这一段/);
  assert.doesNotMatch(await now(B), /律师在编辑器里写的一段/);
  const p = await k.inv("drafts.open", { artifact_version_id: B });
  assert.deepEqual(p.concurrent.map((v: any) => v.artifact_version_id).sort(), [B, saved.artifact_version_id].sort(), "两版并列，等律师比较合并");
  assert.equal(p.dirty, false);
  // 之后写的接在并列的那一版上，不再另存
  await write(sid, "万分之五", "又补一句。");
  await k.inv("editor.save", { sid });
  assert.equal(told.findLast((m) => m.type === "editor.saved").aside, undefined);
  const after = await now(saved.artifact_version_id);
  assert.match(after, /律师在编辑器里写的一段/);
  assert.match(after, /又补一句/);
});

test("合成一直失败：说出来，关窗关不掉，恢复后原来写的都在", async () => {
  const A = doc("s1");
  const sid = await open(A);
  office.broken = true;
  await write(sid, "未举证", "这一小时写的内容。");
  await assert.rejects(k.inv("editor.save", { sid }));
  const failed = told.find((m) => m.type === "editor.failed");
  assert.equal(failed.sid, sid);
  assert.ok(failed.message);
  const c = await k.inv("editor.close", { sid });
  assert.equal(c.closed, false);
  assert.ok(c.failed);
  assert.equal((await k.inv("editor.state", { sid })).unsaved > 0, true);
  office.broken = false;
  await k.inv("editor.save", { sid });
  assert.deepEqual(told.filter((m) => m.type === "editor.saved").map((m) => m.pending), [false]);
  assert.equal((await k.inv("editor.close", { sid })).closed, true);
  assert.match(await now(A), /这一小时写的内容/);
});

test("开着的时候事项设了隔离、本人不在名单里：来问一次就关掉，不再给内容；只看的窗口也一样", async () => {
  const edit = await open(doc("wall1"));
  const seen = await k.inv("editor.open", { artifact_version_id: doc("wall2"), view: true });
  assert.equal((await k.inv("editor.state", { sid: seen.sid })).denied, undefined);
  k.kernel.db.run(`INSERT INTO matter_isolations (tenant_id, matter_id, allowed_json, set_by, at, active) VALUES (?,?,?,?,?,1)`, [WHO.tenant, M, "[]", "usr_x", new Date().toISOString()]);
  try {
    for (const sid of [edit, seen.sid]) {
      const s = await k.inv("editor.state", { sid });
      assert.deepEqual([s.open, s.denied], [false, true]);
      await assert.rejects(k.inv("editor.state", { sid }), /已关闭/);
      assert.notEqual((await send(sid, { msg: { type: "isSaveLock" } }).catch(() => ({ status: 410 }))).status, 200, "内容也取不到了");
    }
  } finally {
    k.kernel.db.run(`DELETE FROM matter_isolations WHERE matter_id = ?`, [M]);
  }
});

test("离开后几秒内又回来：先等上一个窗口交完存好，两次写的都在", async () => {
  const A = doc("s2");
  const old = await open(A);
  await k.inv("editor.handover", { sid: old, leaving: true });
  const next = open(A);
  await write(old, "未举证", "原告没有举证。"); // 离开前最后几个字，稍晚才交上来
  assert.equal((await k.inv("editor.close", { sid: old })).closed, true);
  const cur = await next;
  assert.equal(told.some((m) => m.type === "editor.saved" && m.sid === old), true);
  await write(cur, "万分之五", "违约金过高，应予调减。");
  await k.inv("editor.save", { sid: cur });
  const t = await now(A);
  assert.match(t, /原告没有举证/);
  assert.match(t, /违约金过高/);
  await k.inv("editor.close", { sid: cur });
});

test("界面重载、旧窗口没人关：重新打开时替它存好；它还存不上时不另开一份", async () => {
  const A = doc("s3");
  const old = await open(A);
  await write(old, "未举证", "重载之前写的。");
  office.broken = true;
  await assert.rejects(k.inv("editor.open", { artifact_version_id: A }), (e: any) => e.detail?.reason === "unsaved" && /还没有存上/.test(e.message));
  office.broken = false;
  const cur = await open(A);
  assert.match(await now(A), /重载之前写的/);
  await assert.rejects(k.inv("editor.state", { sid: old }), /已关闭/);
  await k.inv("editor.close", { sid: cur });
});

test("开着编辑器时在成果页上也改了：编辑器里的另存成一版，两边都不丢，接着写接在自己那一版上", async () => {
  const A = doc("s4");
  const sid = await open(A);
  const p = await k.inv("drafts.open", { artifact_version_id: A });
  await k.inv("drafts.edit", { artifact_version_id: A, rev: p.rev, ops: [{ op: "replace", block: p.blocks.find((b: any) => b.text.includes("显然与事实不符")).key, text: "在成果页上改的这一段。" }] });
  await write(sid, "未举证", "在编辑器里写的这一段。");
  await k.inv("editor.save", { sid });
  const saved = told.find((m) => m.type === "editor.saved");
  assert.equal(saved.aside, true);
  const versions = k.kernel.db.all<any>(`SELECT artifact_version_id, storage_uri, baseline_id FROM artifact_versions WHERE matter_id = ? AND lineage = 's4' ORDER BY version`, [M]);
  assert.equal(versions.length, 3);
  const text = (v: any): string => projectDocx(k.kernel.blobs.read(v.storage_uri)).blocks.map((b) => b.text).join("\n");
  assert.match(text(versions[1]), /在成果页上改的/);
  assert.match(text(versions[2]), /在编辑器里写的/);
  assert.deepEqual([versions[1].baseline_id, versions[2].baseline_id], [A, A], "并列的两版");
  await write(sid, "万分之五", "接着写的一段。");
  const r = await k.inv("editor.save", { sid });
  assert.equal(r.artifact_version_id, versions[2].artifact_version_id);
  assert.equal(told.filter((m) => m.type === "editor.saved").at(-1).aside, undefined);
  assert.match(await now(versions[2].artifact_version_id), /接着写的一段/);
  await k.inv("editor.close", { sid });
});

test("空闲时已经合成过一版：点保存给的是最新那一版", async () => {
  const A = doc("s5");
  const sid = await open(A);
  await write(sid, "未举证", "空闲前写的。");
  await k.inv("editor.save", { sid });
  const made = await k.inv("drafts.commit", { artifact_version_id: A });
  const r = await k.inv("editor.save", { sid, commit: true });
  assert.equal(r.artifact_version_id, made.artifact_version_id);
  assert.equal(r.committed, false);
  await k.inv("editor.close", { sid });
});
