/**
 * V57 架构第十六轮：批注稿跨电脑。三台律所根电脑（甲负责人、乙与丙一起办），共享文件夹同步。
 *   L1 两个人断着网各写各的，同步以后两版都在，界面能知道另有一版、能换着看；
 *   L2 乙只从自己电脑上移除材料，收掉的批注稿不带给别人——丙不管先从谁那里收到，都看得到甲写的；
 *   M5 窗口开着、同一个人在别处又存过一版、材料随后移除：窗口再存不写回来。
 */
process.env.ZR_INTERNAL_SECRET = process.env.ZR_INTERNAL_SECRET ?? "v57-notes-sync-secret-0123456789abcdef";
process.env.ZR_MOCK_SCRIPT = "1";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installOfficeDouble, writeMsg } from "./office-double.ts";
import { LAWDB_FIXTURE, importBytes, makeKernel, type TestKernel } from "./helpers.ts";
import { createKernel } from "../src/index.ts";

installOfficeDouble();
const FIRM = "v57ns-firm";
const usr = (s: string): string => `usr_${FIRM}_${s}`;
const [JIA, YI, BING] = [usr("test-lawyer"), usr("bob"), usr("carol")];
let [A, B, C] = [] as unknown as [TestKernel, TestKernel, TestKernel];

async function colleague(slug: string): Promise<TestKernel> {
  const dir = mkdtempSync(join(tmpdir(), `kwl-v57ns-${slug}-`));
  mkdirSync(join(dir, FIRM, "keys"), { recursive: true });
  copyFileSync(join(A.dir, FIRM, "keys", "firm-root.json"), join(dir, FIRM, "keys", "firm-root.json"));
  const env = { ...process.env, ZR_MODEL_PROVIDER: "mock", ZR_LAWDB_FILE: process.env.ZR_LAWDB_FILE ?? LAWDB_FIXTURE, ZR_LAWDB_ALLOW_TEST_FIXTURE: "1", ZR_INDEPENDENT_REVIEW: "off" };
  const kernel = await createKernel({ dataDir: dir, firmSlug: FIRM, userSlug: slug, env });
  return { kernel, dir, inv: (m, p) => kernel.invoke(m, p) as Promise<any> };
}
/** 甲的电脑登记同事的设备（加成员时按设备包裹事项密钥）。 */
function knowDevice(of: TestKernel): void {
  const d = of.kernel.db.get<any>(`SELECT * FROM devices WHERE member_id = ? AND status <> 'revoked'`, [of.kernel.identity.userId]);
  A.kernel.db.run(`INSERT OR IGNORE INTO devices (device_id, tenant_id, member_id, role, sign_pub_pem, enc_pub_pem, cert_json, status, key_epoch_at_issue) VALUES (?,?,?,?,?,?,?, 'active', 1)`, [
    d.device_id, d.tenant_id, d.member_id, d.role, d.sign_pub_pem, d.enc_pub_pem, d.cert_json,
  ]);
}
before(async () => {
  A = await makeKernel({}, FIRM);
  B = await colleague("bob");
  C = await colleague("carol");
  knowDevice(B);
  knowDevice(C);
});
after(async () => {
  for (const k of [A, B, C]) await k?.kernel.close().catch(() => undefined);
});

const PDF = readFileSync(new URL("../../parse-ocr/test/fixtures/mac-quartz-songti.pdf", import.meta.url));
let n = 0;
/** 新事项 + 一份 PDF，三台电脑都已收到。 */
async function setup(): Promise<{ mid: string; doc: string; share: string }> {
  const { matter } = await A.inv("matters.create", { title: `批注同步 ${++n}`, stance: "原告", consent_status: "not_required", collab_scope: "team", share_basis: { basis: "engagement_team", ref: "委托合同第 9 条" } });
  const mid = matter.matter_id as string;
  for (const u of [YI, BING]) await A.inv("matters.members.add", { matter_id: mid, user_id: u, matter_role: "editor" });
  const doc = (await importBytes(A.inv, mid, "对方合同.pdf", Buffer.concat([PDF, Buffer.from(`\n%${n}\n`)]), "application/pdf")).document_version_id as string;
  const share = mkdtempSync(join(tmpdir(), "v57ns-"));
  await out(A, share);
  await into(share, B, C);
  await out(B, share);
  await into(share, A);
  return { mid, doc, share };
}
const out = (k: TestKernel, share_dir: string): Promise<any> => k.inv("sync.export", { share_dir });
const into = async (share_dir: string, ...ks: TestKernel[]): Promise<void> => {
  for (const k of ks) await k.inv("sync.import", { share_dir });
};
const send = (k: TestKernel, sid: string, ...m: unknown[]): Promise<any> => k.kernel.editorRequest({ method: "POST", path: `/link/${sid}`, query: new URLSearchParams(), body: Buffer.from(JSON.stringify(m)) } as any);
const annotate = (k: TestKernel, doc: string): Promise<any> => k.inv("materials.annotate", { document_version_id: doc });
async function open(k: TestKernel, artv: string): Promise<string> {
  const { sid } = await k.inv("editor.open", { artifact_version_id: artv });
  await send(k, sid, { connect: 1 }, { msg: { type: "auth", openCmd: { c: "open" } } });
  return sid;
}
async function write(k: TestKernel, artv: string, text: string): Promise<string> {
  const sid = await open(k, artv);
  await send(k, sid, { msg: { type: "isSaveLock" } }, writeMsg("", text, "某律师"));
  const s = await k.inv("editor.save", { sid, commit: true });
  await k.inv("editor.close", { sid });
  return s.artifact_version_id;
}
const textOf = async (k: TestKernel, artv: string): Promise<string> => Buffer.from((await k.inv("artifacts.download", { artifact_version_id: artv })).data_base64, "base64").subarray(PDF.length).toString("utf8");

test("两个人断着网各写各的：同步以后两版都在，打开时说另有一版、点得开（只看）；接着写都写在最新的一份上", async () => {
  const { doc, share } = await setup();
  const [a, b] = [(await annotate(A, doc)).artifact_version_id, (await annotate(B, doc)).artifact_version_id];
  await write(A, a, "甲写的：违约金过高");
  await write(B, b, "乙写的：管辖要改");
  await out(A, share);
  await into(share, B);
  await out(B, share);
  await into(share, A);
  for (const [k, me] of [[A, JIA], [B, YI]] as const) {
    const r = await annotate(k, doc);
    assert.equal(r.others.length, 1, JSON.stringify(r));
    const texts = [await textOf(k, r.artifact_version_id), await textOf(k, r.others[0].artifact_version_id)];
    assert.match(texts.join("|"), /违约金过高/);
    assert.match(texts.join("|"), /管辖要改/);
    const by = k.kernel.db.get<any>(`SELECT created_by AS u FROM artifact_versions WHERE artifact_version_id = ?`, [r.others[0].artifact_version_id]).u;
    assert.equal(r.others[0].mine, by === me);
  }
  const before = await annotate(A, doc);
  const other = before.others[0].artifact_version_id as string;
  const seen = await A.inv("editor.open", { artifact_version_id: other, view: true });
  assert.equal(seen.view, true);
  await A.inv("editor.close", { sid: seen.sid });
  await write(A, before.artifact_version_id, "看过了，接着写");
  const after = await annotate(A, doc);
  assert.match(await textOf(A, after.artifact_version_id), /接着写/);
  assert.deepEqual(after.others.map((x: any) => x.artifact_version_id), [other], "另一版还在");
});

test("只点开没写的不算另一版；一个人接着写的几版是一条线", async () => {
  const { doc, share } = await setup();
  await annotate(B, doc);
  const v = await write(A, (await annotate(A, doc)).artifact_version_id, "第一条");
  await write(A, v, "第二条");
  await out(B, share);
  await into(share, A);
  const r = await annotate(A, doc);
  assert.deepEqual(r.others, []);
  assert.match(await textOf(A, r.artifact_version_id), /第一条[\s\S]*第二条/, "同事只点开过的空白一份版本号再大，也不当成最新的");
});

test("只从自己电脑上移除材料：收掉的批注稿不带给别人", async () => {
  const { doc, mid, share } = await setup();
  await write(A, (await annotate(A, doc)).artifact_version_id, "甲写的：违约金过高");
  await out(A, share);
  await into(share, B);
  await B.inv("materials.remove", { document_version_id: doc });
  assert.equal(B.kernel.db.get<any>(`SELECT COUNT(*) AS n FROM artifact_versions WHERE matter_id = ? AND kind = 'pdf_notes' AND status <> 'withdrawn'`, [mid]).n, 0, "乙自己这边收掉了");
  // 丙先收到乙发出来的，再收到甲的
  const fromB = mkdtempSync(join(tmpdir(), "v57ns-b-"));
  await out(B, fromB);
  await into(fromB, C, A);
  await into(share, C);
  for (const k of [C, A]) assert.match(await textOf(k, (await annotate(k, doc)).artifact_version_id), /违约金过高/);
});

test("窗口开着、自己在别处又存过一版，材料随后移除：窗口再存，不把批注写回来", async () => {
  const { doc, mid } = await setup();
  const a = (await annotate(A, doc)).artifact_version_id as string;
  const sid = await open(A, a);
  const db = A.kernel.db;
  const p = db.get<any>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [a]);
  const put = A.kernel.blobs.put(Buffer.concat([PDF, Buffer.from("\n%另一台电脑写的\n")]), mid);
  const row = { ...p, artifact_version_id: "artv_v57ns_other", version: p.version + 1, baseline_id: a, sha256: put.sha256, storage_uri: put.storage_uri };
  db.run(`INSERT INTO artifact_versions (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row) as any[]);
  await A.inv("materials.remove", { document_version_id: doc });
  await send(A, sid, { msg: { type: "isSaveLock" } }, writeMsg("", "移除以后又写的一条", "某律师"));
  await assert.rejects(A.inv("editor.save", { sid }), /已从事项里移除/);
  assert.equal(db.get<any>(`SELECT COUNT(*) AS n FROM artifact_versions WHERE matter_id = ? AND kind = 'pdf_notes' AND status <> 'withdrawn'`, [mid]).n, 0);
});
