/** Excel 取文字：只解压用得到的部分，写坏一点的文件也读得出。版面预览走 ONLYOFFICE（packages/office）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createXlsx, readZipEntries, writeRawZip, xlsxSheetWidths, xlsxToText } from "../src/index.ts";

test("XLSX 预览只解压表格本身（复核 B13-O01 余项）：图片条目声明 10 字节、实际解压出 1 MB（全部解压会按压缩炸弹拒收）——预览照常", () => {
  const base = createXlsx([{ name: "附图", rows: [["说明"], ["见图一"]] }]);
  const entries = [...readZipEntries(base)].map(([name, data]) => ({ name, data }));
  const big = Buffer.alloc(1024 * 1024, 7);
  const zip = writeRawZip([...entries, { name: "xl/media/image1.png", data: big }]);
  // 把图片条目在中央目录里声明的解压后大小改成 10（偏移 24）
  const nameBuf = Buffer.from("xl/media/image1.png");
  let cd = zip.indexOf(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02])]));
  while (cd >= 0 && !zip.subarray(cd + 46, cd + 46 + nameBuf.length).equals(nameBuf)) cd = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), cd + 4);
  assert.ok(cd >= 0, "找到图片条目的中央目录记录");
  zip.writeUInt32LE(10, cd + 24);
  assert.throws(() => readZipEntries(zip), /压缩炸弹/, "对照：全部解压会拒收");
  assert.match(xlsxToText(zip).text, /见图一/);
});

test("ZIP 条目实际比声明的小（写入器缺陷或损坏，复核 R2B-30）：照常读出；只拒收比声明的大", () => {
  const xlsx = createXlsx([{ name: "小", rows: [["甲"], ["乙"]] }]);
  const sig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  const name = Buffer.from("xl/worksheets/sheet1.xml");
  let cd = xlsx.indexOf(sig);
  while (cd >= 0 && !xlsx.subarray(cd + 46, cd + 46 + name.length).equals(name)) cd = xlsx.indexOf(sig, cd + 4);
  assert.ok(cd >= 0);
  xlsx.writeUInt32LE(xlsx.readUInt32LE(cd + 24) + 100, cd + 24); // 声明比实际大 100 字节
  assert.match(xlsxToText(xlsx).text, /乙/);
});

test("表格里的空行（带格式、没有格子）不吃掉下一行", () => {
  const parts = readZipEntries(createXlsx([{ name: "应收", rows: [["甲公司"], ["乙公司"], ["丙公司"]] }]));
  const at = "xl/worksheets/sheet1.xml";
  const xml = parts.get(at)!.toString("utf8").replace(/(<row [^>]*r="2")/, '<row r="9" spans="1:3" ht="12" customHeight="1"/>$1');
  assert.match(xml, /customHeight="1"\/>/);
  const text = xlsxToText(writeRawZip([...parts].map(([name, data]) => ({ name, data: name === at ? Buffer.from(xml) : data })))).text;
  for (const t of ["甲公司", "乙公司", "丙公司"]) assert.match(text, new RegExp(t));
});

test("每张表用到的列各多宽：没写宽度的按缺省，空表是 0，后面没内容的列不算（V57 第四轮界面评审必改 5）", () => {
  const w = xlsxSheetWidths(createXlsx([{ name: "明细", rows: [["日期", "品名", "金额"], ["1", "2", "3"]] }, { name: "说明", rows: [["一句话"]] }]));
  assert.equal(w.length, 2);
  assert.deepEqual(w.map((x) => x.length), [3, 1]);
  assert.ok(w.flat().every((x) => x > 0), w.join("、"));
});

test("七列以上的宽表冻住认行的前一两列；窄表只冻表头", () => {
  const pane = (rows: string[][]): string => /<pane [^>]*>/.exec(readZipEntries(createXlsx([{ name: "表", rows }])).get("xl/worksheets/sheet1.xml")!.toString("utf8"))?.[0] ?? "";
  const wide = ["序号", "条款", "原文", "问题", "建议", "级别", "依据"];
  assert.match(pane([wide, wide.map(() => "甲")]), /xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight"/);
  assert.match(pane([["条款", ...wide.slice(2), "备注", "状态"], Array(8).fill("甲")]), /xSplit="1" ySplit="1" topLeftCell="B2"/);
  assert.match(pane([wide, ["1", "很长的一格".repeat(12), ...Array(5).fill("甲")]]), /xSplit="1"/, "条款那格太宽，只冻序号");
  assert.match(pane([wide.slice(0, 5), Array(5).fill("甲")]), /<pane ySplit="1" topLeftCell="A2"/);
});
