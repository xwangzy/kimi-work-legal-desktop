/** V57 D-1041：在 PDF 材料上批注——原件不动、另存批注稿、跟着材料走（不进成果、不送签发、材料移除时一并清掉）。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importBytes, importText, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { installOfficeDouble, writeMsg } from "./office-double.ts";

installOfficeDouble();
const pdf = readFileSync(fileURLToPath(new URL("../../parse-ocr/test/fixtures/mac-quartz-songti.pdf", import.meta.url)));
let k: TestKernel;
let M = "";
before(async () => {
  k = await makeKernel();
  M = await newMatter(k);
});
after(() => k.kernel.close());

const send = (sid: string, ...m: unknown[]): Promise<any> => k.kernel.editorRequest({ method: "POST", path: `/link/${sid}`, query: new URLSearchParams(), body: Buffer.from(JSON.stringify(m)) } as any);
/** 打开批注稿写一条，关窗。 */
async function note(artv: string, text: string): Promise<string> {
  const r = await k.inv("editor.open", { artifact_version_id: artv });
  assert.equal(r.view, false);
  await send(r.sid, { connect: 1 }, { msg: { type: "auth", openCmd: { c: "open" } } });
  await send(r.sid, { msg: { type: "isSaveLock" } }, writeMsg("", text, "测试律师"));
  const s = await k.inv("editor.save", { sid: r.sid });
  await k.inv("editor.close", { sid: r.sid });
  return s.artifact_version_id;
}
const docOf = async (id: string): Promise<any> => (await k.inv("matters.get", { matter_id: M })).documents.find((d: any) => d.document_version_id === id);
const bytesOf = async (artv: string): Promise<Buffer> => {
  const r = await k.inv("artifacts.download", { artifact_version_id: artv });
  assert.equal(r.filename, "对方发来的合同（批注稿）.pdf", "不加“AI 辅助·内部稿”：这不是产品出的稿子");
  return Buffer.from(r.data_base64, "base64");
};

test("批注写进另存的一份，原件一个字节不动；再点开接着上次的写；下载的带着批注", async () => {
  const doc = (await importBytes(k.inv, M, "对方发来的合同.pdf", pdf, "application/pdf")).document_version_id as string;
  const a = await k.inv("materials.annotate", { document_version_id: doc });
  assert.equal((await docOf(doc)).has_notes, false, "只点开、什么都没写的不算有批注");
  assert.deepEqual(await k.inv("materials.annotate", { document_version_id: doc }), a, "再点开是同一份");
  await note(a.artifact_version_id, "违约金过高");
  assert.equal((await docOf(doc)).has_notes, true);
  await note(a.artifact_version_id, "管辖要改");
  const v2 = await k.inv("drafts.commit", { artifact_version_id: a.artifact_version_id });
  assert.equal(v2.saved, true);
  assert.equal((await k.inv("materials.annotate", { document_version_id: doc })).artifact_version_id, v2.artifact_version_id, "之后接着最新一版");
  const out = await bytesOf(v2.artifact_version_id);
  assert.ok(out.subarray(0, pdf.length).equals(pdf));
  assert.match(out.subarray(pdf.length).toString("utf8"), /违约金过高[\s\S]*管辖要改/);
  const uri = k.kernel.db.get<any>(`SELECT storage_uri AS u FROM document_versions WHERE document_version_id = ?`, [doc]).u;
  assert.ok(k.kernel.blobs.read(uri).equals(pdf), "原件没有动");
});

test("批注稿不算成果：成果列表、搜索、问这个案子的时间线都不列，也不能送签发", async () => {
  const doc = (await importBytes(k.inv, M, "判决书扫描.pdf", Buffer.concat([pdf, Buffer.from("\n%1\n")]), "application/pdf")).document_version_id as string;
  const { artifact_version_id: a } = await k.inv("materials.annotate", { document_version_id: doc });
  await note(a, "这里的数额不对");
  const listed = JSON.stringify([await k.inv("artifacts.list", { matter_id: M }), (await k.inv("search.titles", { q: "批注稿" })).deliverables]);
  assert.doesNotMatch(listed, /批注稿/);
  await assert.rejects(k.inv("review.submit", { artifact_version_id: a }), /不用送签发/);
});

test("材料移除：带着材料全文的批注稿一起清掉，没存成版本的也不留；之后打不开、也开不出新的", async () => {
  const doc = (await importBytes(k.inv, M, "错放的.pdf", Buffer.concat([pdf, Buffer.from("\n%2\n")]), "application/pdf")).document_version_id as string;
  const { artifact_version_id: a } = await k.inv("materials.annotate", { document_version_id: doc });
  await note(a, "第一条");
  const v2 = (await k.inv("drafts.commit", { artifact_version_id: a })).artifact_version_id as string;
  await note(v2, "第二条，还没存成版本");
  const uris = [
    ...k.kernel.db.all<any>(`SELECT storage_uri AS u FROM artifact_versions WHERE artifact_version_id IN (?, ?)`, [a, v2]),
    ...k.kernel.db.all<any>(`SELECT storage_uri AS u FROM doc_drafts WHERE base_version_id = ?`, [v2]),
  ].map((x) => x.u as string);
  assert.equal(uris.length, 3);
  await k.inv("materials.remove", { document_version_id: doc });
  for (const u of uris) assert.throws(() => k.kernel.blobs.read(u), "文件已删");
  await assert.rejects(k.inv("materials.annotate", { document_version_id: doc }), /已被移除/);
  await assert.rejects(k.inv("editor.open", { artifact_version_id: v2 }));
});

test("结案归档：收掉的批注稿不当成缺文件；律师自己移除的材料不写成“国家秘密标志”", async () => {
  const r = await k.inv("matters.archive", { matter_id: M });
  const miss = r.missing.filter((x: any) => /错放的/.test(x.filename));
  assert.deepEqual(miss.map((x: any) => x.reason), ["律师已从事项里移除，不收入归档"]);
});

test("批注窗口开着的时候材料被移除：写的不再存回来，窗口关得掉", async () => {
  const doc = (await importBytes(k.inv, M, "正在批注的.pdf", Buffer.concat([pdf, Buffer.from("\n%3\n")]), "application/pdf")).document_version_id as string;
  const { artifact_version_id: a } = await k.inv("materials.annotate", { document_version_id: doc });
  const { sid } = await k.inv("editor.open", { artifact_version_id: a });
  await send(sid, { connect: 1 }, { msg: { type: "auth", openCmd: { c: "open" } } });
  await k.inv("materials.remove", { document_version_id: doc });
  await send(sid, { msg: { type: "isSaveLock" } }, writeMsg("", "迟到的一条", "测试律师"));
  await assert.rejects(k.inv("editor.save", { sid }), /已从事项里移除/);
  assert.equal((await k.inv("editor.close", { sid })).closed, true);
  assert.equal(k.kernel.db.get<any>(`SELECT COUNT(*) AS n FROM doc_drafts WHERE base_version_id = ?`, [a]).n, 0);
});

test("不是 PDF 的不能批注，说清楚", async () => {
  const t = (await importText(k.inv, M, "说明.txt", "第一条 付款。")).document_version_id;
  await assert.rejects(k.inv("materials.annotate", { document_version_id: t }), /只有 PDF/);
  await assert.rejects(k.inv("materials.annotate", { document_version_id: "docv_none" }));
});
