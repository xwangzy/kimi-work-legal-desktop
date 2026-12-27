/** V57 D-1041：材料查看窗口的批注档——哪些材料能批注、下载的文件名、状态那一行。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPdf, notesLine, notesName } from "../src/lib/pdf-notes.ts";

test("只有 PDF 能批注，批注稿的名字里写明是批注稿", () => {
  assert.deepEqual(["对方合同.pdf", "判决书.PDF", "合同.docx", "pdf 说明.txt"].map(isPdf), [true, true, false, false]);
  assert.equal(notesName("判决书.PDF"), "判决书（批注稿）.pdf");
});

test("状态行：没写过、正在存、存好了、和同事一起、只能看", () => {
  const s = { view: false, dirty: false, touched: false, others: [] as string[] };
  assert.equal(notesLine(s), "批注另存成一份，原件不动");
  assert.equal(notesLine({ ...s, dirty: true, touched: true }), "正在保存…");
  assert.equal(notesLine({ ...s, touched: true }), "批注已自动保存，原件没有动");
  assert.equal(notesLine({ ...s, touched: true, others: ["乙律师", "丙律师"] }), "和乙律师、丙律师一起批注 · 批注已自动保存，原件没有动");
  assert.equal(notesLine({ ...s, view: true, others: ["乙律师"] }), "你只能看这份批注，不能写");
});
