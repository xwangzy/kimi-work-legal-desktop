/** V56 第十轮界面评审整改：改稿结论按表格行数说、计划批过的旧话不再挂着。内容虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { diffCounts, diffSummary } from "../src/lib/doc-page.ts";
import { revisionLine } from "../src/lib/run-conclusion.ts";
import { progressView } from "../src/lib/progress.ts";

const row = (kind: string, ...cells: string[]) => ({ kind, cells });

test("改稿的结论：表格删一行就说删了一行、是哪一行，不按格子数", () => {
  const changes = [{ kind: "changed" }, { kind: "changed" }, row("removed", "6", "律师费发票及付款凭证", "证明律师费支出")];
  assert.deepEqual(diffCounts(changes), ["改了 2 段", "表格删了 1 行（6 律师费发票及付款凭证）"]);
  assert.equal(diffSummary(changes as never), "改了 2 段，表格删了 1 行（6 律师费发票及付款凭证）");
  assert.match(revisionLine({ changes, places: ["诉讼请求", "附：证据目录"], asks: "changed", from: { version: 1 } }, "民事起诉状")!, /^《民事起诉状》比第 1 版改了 2 段、表格删了 1 行（6 律师费发票及付款凭证），在“诉讼请求”、“附：证据目录”。请求事项有改动，请逐项看。$/);
  assert.deepEqual(diffCounts([row("added", "1", "甲"), row("added", "2", "乙"), row("added", "3", "丙")]), ["表格加了 3 行"], "多了就只说几行");
  assert.deepEqual(diffCounts([row("added", "1", "甲"), row("added", "2", "乙")]), ["表格加了 2 行（1 甲等）"]);
  assert.equal(diffSummary([]), "文字没有变化");
});

test("计划批过以后，“提交批准”“批准后开始写”这类旧话不再挂着；还在等批的照样显示", () => {
  const of = (texts: string[]) => ({ retry: null, todo: [], tasks: [], thought: null, compaction: { running: false, blocked: false, count: 0 }, notes: texts.map((text) => ({ text })) }) as any;
  const notes = (texts: string[], o: { planPending?: boolean }) => progressView(of(texts), o).notes.map((x: any) => x.text ?? x);
  assert.deepEqual(notes(["计划写好了，提交批准。", "正在核对付款日期。"], { planPending: false }), ["正在核对付款日期。"]);
  for (const t of ["计划写好了，提交批准。", "批准后我就开始写正文。"]) {
    assert.deepEqual(notes([t], { planPending: false }), []);
    assert.deepEqual(notes([t], { planPending: true }), [t]);
  }
});
