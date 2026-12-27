/** 改稿时替换文字里的换行写成真正的段落（V56 真实任务：四行当事人首部写进一个段落，两端对齐把短行拉开）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDocx, extractParagraphs, readZipEntries, splitWrittenBreaks, writeZip } from "../src/index.ts";

const xmlOf = (d: Buffer) => readZipEntries(d).get("word/document.xml")!.toString("utf8");
const withXml = (d: Buffer, f: (x: string) => string): Buffer => {
  const files = readZipEntries(d);
  files.set("word/document.xml", Buffer.from(f(xmlOf(d)), "utf8"));
  return writeZip([...files.entries()].map(([name, data]) => ({ name, data })));
};
const base = createDocx("民事答辩状", [{ heading: "一、", paragraphs: ["原有一段文字。", "另一段。"] }]);
const BR = "<w:r><w:br/></w:r>";
const body = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;

test("交上来的多行文字拆成几段，段落格式照原段；别的段落里原有的折行不动", () => {
  const d = withXml(base, (x) =>
    x
      .replace(/<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*原有一段文字。[\s\S]*?<\/w:r>/, `${body("答辩人：甲公司")}${BR}${body("法定代表人：王某")}${BR}${body("住所地：某市")}`)
      .replace(/<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*另一段。[\s\S]*?<\/w:r>/, `${body("上行")}${BR}${body("下行")}`),
  );
  const out = splitWrittenBreaks(d, ["答辩人：甲公司\n法定代表人：王某\n住所地：某市"]);
  const ps = extractParagraphs(out).map((p) => p.text);
  for (const t of ["答辩人：甲公司", "法定代表人：王某", "住所地：某市"]) assert.ok(ps.includes(t), JSON.stringify(ps));
  assert.ok(ps.some((t) => /上行\s*下行/.test(t)), "没在这次改动里的折行照旧");
  const pPr = (t: string) => new RegExp(`<w:pPr>(?:(?!</w:pPr>)[\\s\\S])*</w:pPr>(?=(?:(?!</w:p>)[\\s\\S])*${t})`).exec(xmlOf(out))?.[0].match(/<w:jc[^>]*>|<w:ind[^>]*>/g)?.join();
  assert.equal(pPr("法定代表人"), pPr("答辩人"));
  assert.equal(new Set(xmlOf(out).match(/w14:paraId="[^"]+"/g) ?? []).size, (xmlOf(out).match(/w14:paraId="[^"]+"/g) ?? []).length, "段落编号不重复");
});

test("段尾留下的空折行去掉；没有折行的文件逐字节不变", () => {
  const d = withXml(base, (x) => x.replace(/(<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*另一段。[\s\S]*?<\/w:r>)/, `$1${BR}${BR}`));
  const out = splitWrittenBreaks(d, []);
  assert.doesNotMatch(xmlOf(out), /<w:br\/>/);
  assert.ok(extractParagraphs(out).some((p) => p.text === "另一段。"));
  assert.equal(splitWrittenBreaks(base, ["甲\n乙"]), base);
});

test("折行外面套着超链接、内容控件的不拆，写出的文件标签仍配对（D-578）", () => {
  for (const [open, close] of [['<w:hyperlink w:anchor="a">', "</w:hyperlink>"], ["<w:sdt><w:sdtPr/><w:sdtContent>", "</w:sdtContent></w:sdt>"]]) {
    const d = withXml(base, (x) => x.replace(/<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*原有一段文字。[\s\S]*?<\/w:r>/, `${body("第九条 ")}${open}${body("期前三十日协商")}${BR}${body("协商不成的终止")}${close}`));
    const xml = xmlOf(splitWrittenBreaks(d, ["期前三十日协商\n协商不成的终止"]));
    for (const p of xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []) for (const n of ["hyperlink", "sdt", "sdtContent"]) assert.equal((p.match(new RegExp(`<w:${n}[ >]`, "g")) ?? []).length, (p.match(new RegExp(`</w:${n}>`, "g")) ?? []).length, n);
  }
});
