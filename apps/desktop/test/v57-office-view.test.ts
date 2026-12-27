/** V57 预览：办公文件都按真实版面看；核对结果收成上方一行，要处理的排在前面。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { PreviewCite } from "../src/lib/marks.ts";
import { isOfficeFile, markRows, marksLine } from "../src/lib/office-view.ts";
import { branchName } from "../src/lib/pdf-notes.ts";

const src = (rel: string): string => readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8");
const cite = (raw: string, tone: PreviewCite["tone"], fact?: PreviewCite["fact"]): PreviewCite => ({ raw, nth: 1, mark: "①", tone, title: "", ...(fact ? { fact } : {}) });

test("能按版面看的文件：Word、WPS、表格、演示、PDF；Markdown 与图片不是", () => {
  for (const f of ["起诉状.docx", "旧合同.doc", "通知.wps", "明细.xlsx", "明细.et", "汇报.PPTX", "判决书.pdf"]) assert.equal(isOfficeFile(f), true, f);
  for (const f of ["答复摘要.md", "说明.txt", "截图.png", "docx"]) assert.equal(isOfficeFile(f), false, f);
});

test("核对条：引用与案件事实各一段；要处理的排前面，都处理过就不提醒；没有核对结果就没有这一行", () => {
  const g = marksLine([cite("《民法典》第五百七十七条", "confirmed"), cite("《仲裁法》第二十六条", "orange"), cite("《合同法》第八条", "red"), cite("2026年3月1日", "confirmed", "confirmed")]);
  assert.deepEqual(g.map((x) => [x.label, x.warn]), [["引用 3 处，1 处不合用，1 处原文核到了，待你定，1 处你定过了", true], ["案件事实 1 处，都确认过", false]]);
  assert.deepEqual(g[0]!.list.map((x) => x.tone), ["red", "orange", "confirmed"]);
  // 原文都核到、只等律师判断的不当成问题提醒；没核到来源的才提醒
  assert.deepEqual(marksLine([cite("甲", "orange"), cite("乙", "orange")]).map((x) => [x.label, x.warn]), [["引用 2 处，原文都核到了，合不合用待你定", false]]);
  assert.deepEqual(marksLine([cite("甲", "gray"), cite("乙", "orange")]).map((x) => [x.label, x.warn]), [["引用 2 处，1 处没核到来源，1 处原文核到了，待你定", true]]);
  // 条号没写明出处的单独一句，不挂橙字，也不影响“原文都核到了”
  assert.deepEqual(marksLine([cite("甲", "orange"), { ...cite("第五条", "gray"), lost: true }]).map((x) => [x.label, x.warn, x.info === true]), [["引用 1 处，原文都核到了，合不合用待你定", false, false], ["1 处条号没写明出处", false, true]]);
  assert.deepEqual(marksLine([]), []);
});

test("一处实现：各页的办公文件预览都走 OfficeView，不再自己拼网页", () => {
  for (const f of ["components/DeliverablePreview.tsx", "pages/Review.tsx", "pages/RunView.tsx", "pages/ExternalExport.tsx", "pages/Office.tsx", "components/MaterialViewer.tsx"]) {
    assert.match(src(f), /<OfficeView\s/, f);
    assert.doesNotMatch(src(f), /srcDoc=|dangerouslySetInnerHTML/, f);
  }
});

test("下拉里同一句事实、同一条法并成一行写用在几处；法规名太长时缩名字，条号留着", () => {
  const law = "《最高人民法院关于适用〈中华人民共和国民法典〉合同编通则若干问题的解释》第六十五条";
  const rows = markRows([cite("6,800 元", "orange", "proposed"), cite("6,800 元", "orange", "proposed"), cite(law, "confirmed")]);
  assert.deepEqual(rows.map((r) => [r.hint, r.marks.length]), [["用在 2 处 · 未确认", 2], ["已确认", 1]]);
  assert.match(rows[1]!.label, /^《最高人民法院关于适用〈中华人民共…》第六十五条$/);
  assert.equal(rows[1]!.title, law);
});

test("计算表里算出来的日期、金额多到几处时并成一行、摘要也分开说；文书里照旧逐处列，几处的不并", () => {
  const n = (raw: string): PreviewCite => ({ ...cite(raw, "orange", "unlisted"), unsourced: true });
  const list = [n("1 元"), n("2 元"), n("3 元"), n("4 元"), cite("9 元", "orange", "unlisted"), cite("10 元", "orange", "wider")];
  assert.equal(marksLine(list, true)[0]!.label, "案件事实 6 处，1 处写了清单里没有的日期或金额，1 处和清单不全一样，4 处多是算出来的");
  const rows = markRows(list, true);
  assert.deepEqual([rows.length, rows.at(-1)!.marks.length], [3, 4]);
  assert.match(rows.at(-1)!.label, /没有原样写着的 4 处/);
  assert.equal(marksLine(list)[0]!.label, "案件事实 6 处，5 处写了清单里没有的日期或金额，1 处和清单不全一样");
  assert.equal(markRows(list).length, 6);
  assert.equal(markRows(list.slice(1), true).length, 5);
});

test("岔开的另一版批注叫什么：写明是谁、什么时候", () => {
  assert.equal(branchName({ mine: true, by_name: null, created_at: "2026-12-25T06:03:00Z" }), "你 12 月 25 日 14:03 写的一版");
  assert.match(branchName({ mine: false, by_name: "岑某", created_at: "2026-12-25T06:03:00Z" }), /^岑某 12 月 25 日/);
  assert.match(branchName({ mine: false, by_name: null, created_at: "2026-12-25T06:03:00Z" }), /^同事 /);
});
