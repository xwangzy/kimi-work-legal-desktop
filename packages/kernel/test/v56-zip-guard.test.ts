/** V56：材料解析与文书引擎用同一套压缩包读取——“声明 1 KB、实际很大”的文件不会解压进内存。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeZip } from "@zr-legal/docx-engine";
import { parseDocument } from "../src/services/parser.ts";
import { officeFileText } from "../src/services/office-jobs.ts";

/** 把中央目录里声明的解压后大小改小：实际内容仍是 80 MB。 */
function lying(name: string): Buffer {
  const buf = Buffer.from(writeZip([{ name, data: Buffer.alloc(80 * 1024 * 1024, 0x20) }]));
  for (let i = 0; i < buf.length - 4; i++) if (buf.readUInt32LE(i) === 0x02014b50) buf.writeUInt32LE(1024, i + 24);
  return buf;
}

test("Word 材料解压出来比声明的大：拒收，不占满内存", async () => {
  const before = process.memoryUsage().rss;
  await assert.rejects(async () => parseDocument("合同.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", lying("word/document.xml")), /疑似压缩炸弹/);
  assert.ok(process.memoryUsage().rss - before < 400 * 1024 * 1024);
});

test("通用办公产出的文件扫描走同一套", () => {
  assert.throws(() => officeFileText("表.pptx", lying("ppt/slides/slide1.xml")), /疑似压缩炸弹/);
});
