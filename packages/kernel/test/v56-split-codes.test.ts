/** V56（D-582）：代号在 Word 里被切成两截——改稿时不再切开；已经切开的，导出时并回去再还原。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDocx, extractParagraphs, minimalChange, readZipEntries, writeZip } from "@zr-legal/docx-engine";
import { restoreTokens } from "@zr-legal/tokenizer";
import { joinSplitCodes, restoreArtifactBytes } from "../src/services/export-restore.ts";

const T = { "〔自然人·7W8ZW6〕": "闻人澈", "〔自然人·7W8KKK〕": "闻人磊" } as Record<string, string>;
const table = new Map(Object.entries(T));
const restore = (t: string) => restoreTokens(t, table);
const run = (t: string, pr = "") => `<w:r>${pr}<w:t xml:space="preserve">${t}</w:t></w:r>`;

test("最小改动不从代号中间切开", () => {
  for (const [a, b] of [["要求〔自然人·7W8ZW6〕担保", "要求〔自然人·7W8KKK〕担保"], ["要求〔自然人·AB1QQQ〕担保", "要求〔自然人·7W8QQQ〕担保"], ["坚持要求〔自然人·7W8ZW6〕个人担保", "坚持要求〔自然人·7W8KKK〕对诚意金担保"]] as const) {
    const m = minimalChange(a, b);
    for (const x of [m.keepHead, m.removed, m.added, m.keepTail]) assert.equal((x.match(/〔/g) ?? []).length, (x.match(/〕/g) ?? []).length, JSON.stringify(m));
    assert.equal(m.keepHead + m.added + m.keepTail, b);
    assert.equal(m.keepHead + m.removed + m.keepTail, a);
  }
  assert.deepEqual(minimalChange("甲方应于三日内付款", "甲方应于五日内付款"), { keepHead: "甲方应于", removed: "三", added: "五", keepTail: "日内付款" });
});

test("已经切开的：并回前一截，还原成姓名，别的字不动；隔着修订痕迹的不动", () => {
  const cut = `<w:p>${run("要求〔自然人·")}${run("7W8ZW6〕对诚意金", "<w:rPr><w:b/></w:rPr>")}</w:p>`;
  assert.equal(joinSplitCodes(cut), `<w:p>${run("要求〔自然人·7W8ZW6〕")}${run("对诚意金", "<w:rPr><w:b/></w:rPr>")}</w:p>`);
  const three = `<w:p>${run("〔自然")}${run("人·7W8")}${run("ZW6〕签字")}</w:p>`;
  assert.equal(joinSplitCodes(three).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"), "|〔自然人·7W8ZW6〕|签字|");
  for (const x of [`<w:p>${run("〔自然人·")}<w:ins w:id="1">${run("7W8ZW6〕")}</w:ins></w:p>`, `<w:p>${run("〔自然人·")}</w:p><w:p>${run("7W8ZW6〕")}</w:p>`, `<w:p>${run("〔备注")}${run("一〕")}</w:p>`]) assert.equal(joinSplitCodes(x), x);
  const files = readZipEntries(createDocx("报告", [{ heading: "一、", paragraphs: ["占位段落。"] }]));
  files.set("word/document.xml", Buffer.from(files.get("word/document.xml")!.toString("utf8").replace(/<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*占位段落。[\s\S]*?<\/w:r>/, run("要求〔自然人·") + run("7W8ZW6〕对诚意金提供担保"))));
  const r = restoreArtifactBytes("报告.docx", writeZip([...files.entries()].map(([name, data]) => ({ name, data }))), restore);
  assert.deepEqual([r.unresolved, r.restored], [[], 1]);
  assert.ok(extractParagraphs(r.bytes).some((p) => p.text === "要求闻人澈对诚意金提供担保"));
});
