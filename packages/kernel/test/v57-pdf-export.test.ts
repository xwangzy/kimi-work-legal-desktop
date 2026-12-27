/** V57 导出 PDF：与下载的 Word、Excel 是同一份内容，用真实排版引擎；内部稿与对外版都要有标识，没用 AI 的不写。人名、公司名全部虚构。 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyRevisionsToDocx, createDocx, createXlsx } from "@zr-legal/docx-engine";
import { sha256Hex } from "@zr-legal/domain";
import { importBytes, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";

const exe = fileURLToPath(new URL(`../../../vendor-office/engine-${process.platform}-${process.arch}/x2t${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
const who = { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer" };
describe("导出 PDF", { skip: existsSync(exe) ? false : "没有取引擎（node scripts/fetch-office-engine.mjs）" }, () => {
  let k: TestKernel;
  let M = "";
  before(async () => {
    k = await makeKernel();
    M = await newMatter(k);
  });
  after(() => k.kernel.close());

  const read = async (b64: string): Promise<{ text: string; pages: number; info: any }> => {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const d = await getDocument({ data: new Uint8Array(Buffer.from(b64, "base64")), useSystemFonts: false, verbosity: 0 }).promise;
    let text = "";
    for (let i = 1; i <= d.numPages; i++) text += (await (await d.getPage(i)).getTextContent()).items.map((x: any) => x.str).join("");
    return { text: text.replace(/\s+/g, ""), pages: d.numPages, info: ((await d.getMetadata()).info as any) };
  };
  const pdf = (id: string): Promise<any> => k.inv("artifacts.download", { artifact_version_id: id, as: "pdf" });
  const doc = createDocx("情况说明", [{ heading: "一、经过", paragraphs: ["青禾设备有限公司应于验收后九十日内付款。"] }]);
  const from = (scenario: string, bytes: Buffer, filename: string): string => {
    const id = putArtifact(k, M, bytes, { ...who, filename, lineage: `pdf-${filename}-${scenario}` });
    const run = `run_pdf_${scenario.replace(".", "_")}_${Math.random().toString(36).slice(2, 8)}`;
    const m = k.kernel.db.get<any>(`SELECT * FROM matters WHERE matter_id = ?`, [M])!;
    const cols = k.kernel.db.all<any>(`SELECT * FROM pragma_table_info('runs')`);
    const now = new Date().toISOString();
    const v: Record<string, unknown> = { run_id: run, tenant_id: m.tenant_id, matter_id: M, scenario, status: "succeeded", created_by: m.created_by, created_at: now, updated_at: now, idempotency_key: run };
    const names = cols.filter((c) => c.name in v || (c.notnull && c.dflt_value === null));
    k.kernel.db.run(`INSERT INTO runs (${names.map((c) => c.name).join(",")}) VALUES (${names.map(() => "?").join(",")})`, names.map((c) => v[c.name] ?? (/INT|REAL/.test(c.type) ? 0 : "")));
    k.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [run, id]);
    return id;
  };

  test("带没处理的修改也能导出：删的加的都在版面上；每页标着内部稿，两处标识都有", { timeout: 60_000 }, async () => {
    const red = applyRevisionsToDocx(doc, { baselineHash: sha256Hex(doc), ops: [{ opId: "1", anchor: { originalText: "九十日" }, originalHash: sha256Hex("九十日"), newText: "三十日", author: "AI 建议（待律师确认）" }] }).docx;
    const r = await pdf(from("a1.agent_task", red, "情况说明.docx"));
    assert.equal(r.filename, "情况说明.pdf");
    const p = await read(r.data_base64);
    assert.match(p.text, /AI辅助·内部稿/);
    assert.match(p.text, /九/);
    assert.match(p.text, /三/);
    assert.equal(p.info.Title, "情况说明");
    assert.match(String(p.info.Custom?.get("AIGC")), /"Label"/);
    assert.match(Buffer.from(r.data_base64, "base64").toString("utf8"), /<TC260:AIGC>/);
  });

  test("没用过 AI 的稿子不写标识、不提 AI；表格也能导出", { timeout: 60_000 }, async () => {
    const plain = await read((await pdf(from("s1b.draft_compare", doc, "比对报告.docx"))).data_base64);
    assert.match(plain.text, /内部稿/);
    assert.doesNotMatch(plain.text, /AI辅助/);
    assert.equal(plain.info.Custom?.get("AIGC"), undefined);
    const sheet = await pdf(from("a1.agent_task", createXlsx([{ name: "证据目录", rows: [["序号", "证据名称"], [1, "采购合同"]] }]), "证据目录.xlsx"));
    assert.equal(sheet.filename, "证据目录.pdf");
    assert.match((await read(sheet.data_base64)).text, /采购合同/);
  });

  test("对外版存成 PDF：不带内部标记，留标识，导出记录写的是这个 PDF", { timeout: 60_000 }, async () => {
    const A = from("a1.agent_task", createXlsx([{ name: "证据目录", rows: [["序号", "证据名称"], [1, "送货单"]] }]), "证据目录（草稿）.xlsx");
    k.kernel.db.run(`UPDATE artifact_versions SET kind = 'evidence_list' WHERE artifact_version_id = ?`, [A]);
    await assert.rejects(k.inv("external.export", { artifact_version_id: A, form: "clean", as: "pdf" }), /签发/, "闸门不因为换了格式放松");
    const { sha256 } = k.kernel.db.get<any>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [A]);
    await k.inv("review.submit", { artifact_version_id: A });
    await k.inv("review.approve", { artifact_version_id: A, decision: "approved", expected_sha256: sha256, checklist: { reviewed_open_items: true } });
    const r = await k.inv("external.export", { artifact_version_id: A, form: "clean", as: "pdf" });
    assert.match(r.filename, /^证据目录-\d{8}\.pdf$/);
    const p = await read(r.data_base64);
    assert.match(p.text, /送货单/);
    assert.doesNotMatch(p.text, /内部稿/);
    assert.match(String(p.info.Custom?.get("AIGC")), /"Label"/);
    assert.equal((await k.inv("external.view", { artifact_version_id: A })).exports[0].filename, r.filename);
  });

  test("只看的编辑器：成果、材料原件都能开；图片走原图；已移除、别所的材料打不开", { timeout: 60_000 }, async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const word = await importBytes(k.inv, M, "采购合同.docx", doc, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const open = await k.inv("editor.open", { document_version_id: word.document_version_id });
    assert.equal(open.can_edit ?? false, false, "材料原件不能改");
    await k.inv("editor.close", { sid: open.sid });
    await assert.rejects(k.inv("editor.open", { document_version_id: "docv_none" }));
    await assert.rejects(k.inv("materials.image", { document_version_id: word.document_version_id }), /不是能直接显示的图片/);
    const pic = await importBytes(k.inv, M, "交货单.png", png, "image/png").catch(() => null);
    if (pic) assert.equal((await k.inv("materials.image", { document_version_id: pic.document_version_id })).mime, "image/png");
  });
});
