/** V57：在律师改过的表格上就地改几格——共享字符串、合并格、公式、日期、列宽底色都照旧，只有点到的格子换内容。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openXlsx, patchXlsx, readZipEntries, writeZip, xlsxToText } from "../src/index.ts";

const wb = (sheet: string, shared: string[]): Buffer =>
  writeZip(
    Object.entries({
      "xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="付款明细" sheetId="7" r:id="rId9"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId9" Target="worksheets/sheet3.xml"/></Relationships>`,
      "xl/styles.xml": `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="4"/></cellXfs></styleSheet>`,
      "xl/sharedStrings.xml": `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
      "xl/worksheets/sheet3.xml": sheet,
    }).map(([name, data]) => ({ name, data: Buffer.from(data, "utf8") })),
  );
const SHEET = `<worksheet><dimension ref="A1:D4"/><cols><col min="1" max="1" width="31"/></cols><sheetData><row r="1" spans="1:4" ht="30"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2" s="0" t="s"><v>4</v></c><c r="B2" s="1"><v>46381</v></c><c r="C2" s="2"><v>5200.5</v></c><c r="D2" s="0"/></row><row r="4"><c r="A4" t="inlineStr"><is><t>合计</t></is></c><c r="C4" s="2"><f>SUM(C2:C3)</f><v>5200.5</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A4:B4"/></mergeCells><pageMargins left="0.5"/></worksheet>`;
const book = wb(SHEET, ["事项", "日期", "金额（元）", "备注", "首期款"]);

test("读：共享字符串、日期、公式、合并格、空着的第 3 行都对得上位置", () => {
  const [s] = openXlsx(book)!;
  assert.deepEqual(s!.rows, [["事项", "日期", "金额（元）", "备注"], ["首期款", "2026-12-25", 5200.5, null], [], ["合计", null, 5200.5]]);
  assert.deepEqual([...s!.formulas.keys()], ["C4"]);
  assert.deepEqual([...s!.dates], ["B2"]);
  assert.deepEqual([...s!.covered], ["B4"]);
});

test("改：只有点到的格子换内容，样式照旧；缺的行补在原位，末尾的行照上一行排；别的字节不动", () => {
  const put = (row: number, col: number, value: string | number | null) => ({ sheet: "付款明细", row, col, value });
  const out = patchXlsx(book, [put(1, 0, "首期款（含税）<已付>"), put(1, 1, "2026-12-26"), put(1, 3, "见回单"), put(2, 0, "二期款"), put(2, 2, 300), put(4, 0, "说明")]);
  const [s] = openXlsx(out)!;
  assert.deepEqual(s!.rows, [["事项", "日期", "金额（元）", "备注"], ["首期款（含税）<已付>", "2026-12-26", 5200.5, "见回单"], ["二期款", null, 300], ["合计", null, 5200.5], ["说明"]]);
  const xml = readZipEntries(out).get("xl/worksheets/sheet3.xml")!.toString("utf8");
  assert.match(xml, /<c r="B2" s="1"><v>46382<\/v><\/c>/, "日期格仍是日期");
  assert.match(xml, /<row r="3"><c r="A3" s="0"[^>]*>.*?<c r="C3" s="2"><v>300<\/v><\/c><\/row>/);
  assert.match(xml, /<c r="C4" s="2"><f>SUM\(C2:C3\)<\/f><v>5200\.5<\/v><\/c>/);
  assert.match(xml, /<cols><col min="1" max="1" width="31"\/><\/cols>/);
  assert.match(xml, /<row r="1" spans="1:4" ht="30">/);
  assert.match(xml, /<mergeCells count="1">.*<pageMargins left="0\.5"\/><\/worksheet>$/);
  for (const n of ["xl/styles.xml", "xl/sharedStrings.xml", "xl/workbook.xml"]) assert.ok(readZipEntries(out).get(n)!.equals(readZipEntries(book).get(n)!), n);
  assert.match(xlsxToText(out).text, /首期款（含税）<已付>\t2026-12-26/);
});

test("清空一格留着底色；行没有编号的读不准，不改", () => {
  assert.match(readZipEntries(patchXlsx(book, [{ sheet: "付款明细", row: 1, col: 0, value: null }])).get("xl/worksheets/sheet3.xml")!.toString("utf8"), /<c r="A2" s="0"\/>/);
  assert.equal(openXlsx(wb(`<worksheet><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>`, [])), null);
});
