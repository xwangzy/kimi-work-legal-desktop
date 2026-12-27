/** V57 D-698 旧格式材料：导入时自动转成能读、能改的新格式（真实引擎）。内容全部虚构。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { importBytes as importWith, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { CONVERTIBLE_EXT, modernTarget, modernize } from "../src/services/modernize.ts";
import { OfficeEngine } from "../src/services/office-engine.ts";

const importBytes = (inv: TestKernel["inv"], m: string, name: string, bytes: Buffer): Promise<any> => importWith(inv, m, name, bytes, "application/octet-stream");
const dir = fileURLToPath(new URL("../../../vendor-office", import.meta.url));
const exe = join(dir, `engine-${process.platform}-${process.arch}`, `x2t${process.platform === "win32" ? ".exe" : ""}`);
const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);

test("认格式：按扩展名与文件头；新格式、设了密码的、邮件不转", () => {
  assert.deepEqual(modernTarget("起诉状.DOC", ole), { from: "doc", to: "docx" });
  assert.deepEqual(modernTarget("流水.et", ole), { from: "xls", to: "xlsx" });
  assert.deepEqual(modernTarget("改了名的旧文件.docx", ole), { from: "doc", to: "docx" });
  assert.deepEqual(modernTarget("改了名的旧表格.xlsx", ole), { from: "xls", to: "xlsx" });
  assert.deepEqual(modernTarget("其实是富文本.doc", Buffer.from("{\\rtf1 x}")), { from: "rtf", to: "docx" });
  assert.deepEqual(modernTarget("汇报.pptx", Buffer.from("PK")), { from: "pptx", to: "pdf" });
  assert.deepEqual(modernTarget("带宏.xlsm", Buffer.from("PK")), { from: "xlsm", to: "xlsx" });
  for (const f of ["合同.docx", "流水.xlsx", "扫描.pdf", "说明.txt"]) assert.equal(modernTarget(f, Buffer.from("PK")), null, f);
  assert.equal(modernTarget("合同.doc", Buffer.concat([ole, Buffer.from("EncryptedPackage", "utf16le")])), null);
  assert.equal(modernTarget("来信.msg", ole), null);
  assert.ok(!CONVERTIBLE_EXT.has("docx") && !CONVERTIBLE_EXT.has("pdf"));
});

test("没有文档组件时不转，照旧由解析说明怎么办", async () => {
  assert.equal(await modernize({ available: false, convert: () => Promise.reject(new Error("不该调")) }, "合同.doc", ole), null);
});

describe("真实转换", { skip: existsSync(exe) ? false : "没有取引擎（node scripts/fetch-office-engine.mjs）" }, () => {
  let k: TestKernel;
  let M = "";
  let engine: OfficeEngine;
  const docx = createDocx("仓储合同", [{ heading: "第一条 仓储物", paragraphs: ["存货人青禾设备有限公司将电机一千二百台交保管人储存。"] }]);
  const xlsx = createXlsx([{ name: "欠款", header: ["期次", "金额"], rows: [["第一期", "300000"]] }] as never);
  const old = async (from: Buffer, fromExt: string, to: "rtf" | "odt" | "ods"): Promise<Buffer> => (await engine.convert({ from, fromExt, to })).bytes;
  const text = async (id: string): Promise<string> => JSON.stringify(await k.inv("documents.text", { document_version_id: id }).catch(() => k.kernel.db.get(`SELECT content FROM parse_texts pt JOIN parse_versions pv ON pv.parse_version_id = pt.parse_version_id WHERE pv.document_version_id = ?`, [id])));
  before(async () => {
    k = await makeKernel();
    M = await newMatter(k);
    engine = new OfficeEngine({ dir, workDir: mkdtempSync(join(tmpdir(), "modern-")), embedder: "kwl://app" });
  });
  after(async () => {
    await engine.close();
    await k.kernel.close();
  });

  test("RTF、ODT 转成 Word，ODS 转成 Excel：读得到文字，名字、来历都对，说明写给律师看", async () => {
    for (const [name, bytes, want, inside] of [
      ["仓储合同.rtf", await old(docx, "docx", "rtf"), "仓储合同.docx", "一千二百台"],
      ["仓储合同（二）.odt", await old(docx, "docx", "odt"), "仓储合同（二）.docx", "青禾设备有限公司"],
      ["欠款.ods", await old(xlsx, "xlsx", "ods"), "欠款.xlsx", "300000"],
    ] as const) {
      const r: any = await importBytes(k.inv, M, name, bytes);
      assert.equal(r.filename, want);
      assert.ok(r.quality_flags.some((f: string) => f.startsWith("converted_from:")), name);
      assert.match(r.note, /原文件没有动/);
      assert.ok((await text(r.document_version_id)).includes(inside), `${name} 读不到“${inside}”`);
      const row = k.kernel.db.get<any>(`SELECT filename, origin_name, origin_sha256, sha256 FROM document_versions WHERE document_version_id = ?`, [r.document_version_id]);
      assert.equal(row.filename, want);
      assert.equal(row.origin_name, name);
      assert.notEqual(row.origin_sha256, row.sha256);
    }
  });

  test("演示文稿转成 PDF：按页看、读得到文字", async () => {
    const r: any = await importBytes(k.inv, M, "汇报.pptx", readFileSync(fileURLToPath(new URL("../../office/test/fixtures/slides.pptx", import.meta.url))));
    assert.equal(r.filename, "汇报.pdf");
    assert.ok(r.chars > 10, String(r.chars));
  });

  test("同一份旧文件再导入：按原文件认出来，不重复保存", async () => {
    const bytes = await old(createDocx("通知", [{ heading: "一、事由", paragraphs: ["第七期租金。"] }]), "docx", "rtf");
    const a: any = await importBytes(k.inv, M, "通知.rtf", bytes);
    const b: any = await importBytes(k.inv, M, "通知（副本）.rtf", bytes);
    assert.equal(b.duplicate, true);
    assert.equal(b.document_version_id, a.document_version_id);
  });

  test("同名的两份（合同.docx 与合同.rtf）：转出来的那份写明来历", async () => {
    await importBytes(k.inv, M, "租赁合同.docx", createDocx("租赁合同", [{ heading: "一", paragraphs: ["甲版。"] }]));
    const r: any = await importBytes(k.inv, M, "租赁合同.rtf", await old(createDocx("租赁合同", [{ heading: "一", paragraphs: ["乙版。"] }]), "docx", "rtf"));
    assert.equal(r.filename, "租赁合同（原 .rtf）.docx");
  });

  test("转不了的如实报错，不留半成品", async () => {
    const n = () => k.kernel.db.get<{ n: number }>(`SELECT count(*) AS n FROM document_versions WHERE matter_id = ?`, [M])!.n;
    const was = n();
    await assert.rejects(importBytes(k.inv, M, "坏的.doc", ole), (e: any) => /没能转换|损坏/.test(e.message));
    assert.equal(n(), was);
  });

  test("案卷文件夹：旧格式一并收进来，再同步一次不重复", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "folder-")));
    mkdirSync(join(root, "往来"));
    writeFileSync(join(root, "往来", "仓储合同.rtf"), await old(createDocx("文件夹里的合同", [{ heading: "一", paragraphs: ["第三方物流。"] }]), "docx", "rtf"));
    const m2 = await newMatter(k);
    await k.inv("matters.link_folder", { matter_id: m2, path: root }).catch(async () => k.inv("materials.link_folder", { matter_id: m2, path: root }));
    const s1: any = await k.inv("materials.sync_folder", { matter_id: m2 });
    const s2: any = await k.inv("materials.sync_folder", { matter_id: m2 });
    const docs = k.kernel.db.all<any>(`SELECT filename, rel_path FROM document_versions WHERE matter_id = ?`, [m2]);
    assert.deepEqual(docs, [{ filename: "仓储合同.docx", rel_path: "往来/仓储合同.rtf" }], JSON.stringify([s1, s2]));
  });
});
