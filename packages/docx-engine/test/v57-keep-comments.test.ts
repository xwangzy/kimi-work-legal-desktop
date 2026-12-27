/** V57 架构第十九轮 S6：接受一处修改，只去掉系统替它写的理由；人另外写的批注、有人回过话的留着（Word 自己也不删）。内容虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { createDocx, editBlockText, projectDocx, readZipEntries, resolveChanges, writeZip } from "../src/index.ts";

const remap = (b: Buffer, f: (name: string, xml: string) => string): Buffer => writeZip([...readZipEntries(b)].map(([name, data]) => ({ name, data: /\.xml$/.test(name) ? Buffer.from(f(name, data.toString("utf8"))) : data })));
const plain = createDocx("合同", [{ heading: "一、付款", paragraphs: ["甲方应于收到发票后十日内向乙方付清全部货款，逾期按日万分之三计付违约金。"] }]);
const at = projectDocx(plain).blocks.findIndex((b) => b.text.includes("十日内"));
const edited = (comment: string): Buffer => editBlockText(plain, at, projectDocx(plain).blocks[at]!.text.replace("十日", "二十日"), { author: "王律师", comment });
/** 改成 Word 存出来的样子：批注没有“AI”缩写，时间只到分，改动和批注同一分钟。 */
const byWord = (b: Buffer): Buffer => remap(b, (_n, x) => x.replace(/ w:initials="AI"/g, ' w:initials="王"').replace(/w:date="[^"]*"/g, 'w:date="2026-12-25T09:30:00Z"'));
const accept = (b: Buffer): string[] => projectDocx(resolveChanges(b, projectDocx(b).blocks.flatMap((x) => x.changes).map((c) => ({ id: c.id, action: "accept" as const })))).comments.map((c) => c.text);

test("系统写的理由随修改一起去掉", () => {
  const d = edited("十日太短，财务走不完流程");
  assert.equal(projectDocx(d).comments.length, 1);
  assert.deepEqual(accept(d), []);
  assert.equal(projectDocx(resolveChanges(d, projectDocx(d).blocks[at]!.changes.map((c) => ({ id: c.id, action: "accept" as const })))).blocks[at]!.text.includes("二十日内"), true);
});

test("同事在 Word 里改了一处、又在上面写了句话：接受修改，话留着", () => {
  assert.deepEqual(accept(byWord(edited("请先问客户能不能接受二十日"))), ["请先问客户能不能接受二十日"]);
});

test("批注底下有人回过话：原话和回话都留着", () => {
  const d = remap(edited("二十日行不行？"), (n, x) => (n === "word/comments.xml" ? x.replace(/<w:p\b[^>]*>/, '<w:p xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" w14:paraId="0A0B0C01">') : x));
  const parts = [...readZipEntries(d)].map(([name, data]) => ({ name, data }));
  const ext = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:commentEx w15:paraId="0A0B0C01" w15:done="0"/><w15:commentEx w15:paraId="0A0B0C02" w15:paraIdParent="0A0B0C01" w15:done="0"/></w15:commentsEx>';
  assert.deepEqual(accept(writeZip([...parts.filter((p) => p.name !== "word/commentsExtended.xml"), { name: "word/commentsExtended.xml", data: Buffer.from(ext) }])), ["二十日行不行？"]);
});

test("同一分钟里另改的一处，不拿前一处的话当理由", () => {
  // 第二处是手工接上去的：Word 里各改各的，时间只到分，两处一样
  const two = remap(byWord(edited("财务走不完流程")), (n, x) =>
    n === "word/document.xml"
      ? x.replace(/(<w:r>(?:<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?<w:t[^>]*>[^<]*万分之)三(计付[^<]*<\/w:t><\/w:r>)/, (_m, a: string, b: string) => {
          const d = 'w:author="王律师" w:date="2026-12-25T09:30:00Z"';
          return `${a}</w:t></w:r><w:del w:id="971" ${d}><w:r><w:delText>三</w:delText></w:r></w:del><w:ins w:id="972" ${d}><w:r><w:t>一</w:t></w:r></w:ins><w:r><w:t>${b}`;
        })
      : x,
  );
  assert.deepEqual(projectDocx(two).blocks[at]!.changes.map((c) => [c.after, c.comment ?? null]), [["二", "财务走不完流程"], ["一", null]]);
});
