/** V56：草稿改过以后，加长的那一列按新内容重新分宽度；律师自己调过列宽的、有合并单元格的不动。 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { applyRevisionsToDocx, assertWellFormed, createDocx, keepHouseMark, readZipEntries, refitTables, sanitizeDocx, writeZip } from "../src/index.ts";

const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const xmlOf = (b: Buffer): string => readZipEntries(b).get("word/document.xml")!.toString("utf8");
const grid = (b: Buffer): number[] => [...xmlOf(b).matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]));
const edit = (b: Buffer, from: string, to: string): Buffer =>
  keepHouseMark(b, sanitizeDocx(applyRevisionsToDocx(b, { baselineHash: sha(b), ops: [{ opId: "o1", anchor: { originalText: from }, originalHash: sha(from), newText: to, author: "t" }] }).docx).docx);
const LONG = "证明送货单上写明的收货数量与原告主张不符，经办人只确认了外包装完好，没有确认内物数量；签收当天收货人另发短信要求复点，对方次日回复同意，复点结果少了十二件";
const draft = createDocx("证据目录", [
  { heading: "证据目录", paragraphs: [], table: { columns: ["编号", "证据名称", "来源", "证明目的"], rows: [["证据1", "买卖合同一份，附件为设备清单与付款计划，双方盖章", "原告提交", "合同关系成立"], ["证据2", "送货单三份，载明收货人、日期、数量与外观情况", "被告提交", "已到货"]] } },
]);

test("某一格加长：那一列变宽，总宽不超版心，文件仍是好的", () => {
  const long = edit(draft, "已到货", LONG);
  assert.deepEqual(grid(long), grid(draft), "改字本身不动列宽");
  const fit = refitTables(draft, long);
  const [a, b] = [grid(draft), grid(fit)];
  assert.ok(b[3]! > a[3]! * 1.5, `${a} → ${b}`);
  assert.ok(b.reduce((x, y) => x + y, 0) <= 8845);
  const cells = [...xmlOf(fit).matchAll(/<w:tcW w:w="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(cells, [...b, ...b, ...b], "每一格的宽度与列一致");
  assertWellFormed(xmlOf(fit), "word/document.xml");
  assert.ok(xmlOf(fit).includes(LONG));
});

test("律师自己调过列宽的、没改表格的都不动", () => {
  const files = readZipEntries(draft);
  const [w0, w1] = grid(draft);
  const moved = xmlOf(draft).replaceAll(`w:w="${w0}"`, `w:w="${w0! + 300}"`).replaceAll(`w:w="${w1}"`, `w:w="${w1! - 300}"`);
  files.set("word/document.xml", Buffer.from(moved, "utf8"));
  const byLawyer = writeZip([...files.entries()].map(([name, data]) => ({ name, data })));
  assert.deepEqual(grid(refitTables(byLawyer, edit(byLawyer, "已到货", LONG))), grid(byLawyer));
  const same = edit(draft, "已到货", "已收货");
  assert.equal(refitTables(draft, same), same);
});
