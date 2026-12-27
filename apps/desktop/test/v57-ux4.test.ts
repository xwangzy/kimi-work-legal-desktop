/** V57 界面评审第二轮第 16～25 条里能用纯函数说清的几件。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { answerFirst, wantsNoFile } from "../src/lib/matter-ask.ts";
import { rightCollapsed } from "../src/lib/run-pane.ts";
import { FACT_BADGE } from "../src/lib/marks.ts";
import { factStateOf } from "../src/lib/citation-review.ts";
import { between, blankRows } from "../src/lib/signoff-page.ts";
import { thoughtWords } from "../src/lib/lawyer-words.ts";
const src = (p: string): string => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

test("写明不用出文件的，不管列清单还是写三行都直接答；说的是别的意思时照样出文件", () => {
  for (const t of ["请列一份三行的庭前准备清单，不用出文件，直接在对话里回答", "在这里写三条就行", "只回答一句：预付款首选改到多少？不用改文件。", "对方还欠多少，不用改稿子", "不要生成 Word，告诉我结论", "不需要单独的文件，整理一下付款时间"]) {
    assert.ok(wantsNoFile(t), t);
    assert.ok(answerFirst(t), t);
  }
  for (const t of ["写一份起诉状", "不要漏掉对方文件里的日期，写一份起诉状", "不要写成表格，写一份律师函", "不要出 Word，写一份律师函", "把答辩状第三条改短，不用出新的文件", "对话里说过的那几条写进答辩状"]) assert.ok(!wantsNoFile(t), t);
});

test("只有答复摘要时右栏不自己打开；有文件、有引用核验照旧", () => {
  const p = { artifactsLoaded: true, artifactCount: 0, hasRisk: false, hasCitations: false, userExpanded: false };
  assert.equal(rightCollapsed(p), true);
  assert.equal(rightCollapsed({ ...p, artifactCount: 1 }), false);
  assert.match(src("pages/RunView.tsx"), /artifactCount: artifacts\.filter\(\(a\) => a\.kind !== "a1_agent_draft"\)\.length/);
});

test("紫色只给 AI：已确认的事实用绿色，深浅两套都是", () => {
  const css = readFileSync(new URL("../../../packages/design-tokens/src/tokens.css", import.meta.url), "utf8");
  const of = (n: string): string[] => [...css.matchAll(new RegExp(`${n}:\\s*([^;]+);`, "g"))].map((m) => m[1]!);
  assert.deepEqual(of("--fact-confirmed-text"), ["var(--p-green-700)", of("--status-success-text").at(-1)]);
  assert.ok(!of("--fact-confirmed-text").some((v) => of("--status-purple-text").includes(v)));
  assert.equal(FACT_BADGE.confirmed.label, "已确认事实");
});

test("事实分三档：都确认过、只是写了算出来的日期的，不叫“未确认”", () => {
  const f = (status: "confirmed" | "proposed") => [{ fact_id: "f", statement: "买方签收", status, filename: null, quote: null }];
  assert.equal(factStateOf({ raw: "a", nth: 1, status: "confirmed", facts: f("confirmed") }), "confirmed");
  assert.equal(factStateOf({ raw: "a", nth: 1, status: "proposed", facts: f("proposed") }), "proposed");
  assert.equal(factStateOf({ raw: "a", nth: 1, status: "proposed", facts: f("confirmed"), unmatched: ["2026年4月14日"] }), "unlisted");
});

test("同一段里挨着的几个空并成一行；中间的字照原文接上", () => {
  const b = (block: string, mark: string, near: string) => ({ block, cell: null, mark, near });
  const rows = blankRows([b("p1", "【待填】", "住所【待填】"), b("p1", "【待填】", "住所【待填】，电话【待填】"), b("p2", "【待填】", "日期【待填】")] as never);
  assert.deepEqual(rows.map((r) => r.length), [2, 1]);
  assert.equal(between({ mark: "【待填】" }, { near: "住所【待填】，电话" }), "，电话");
});

test("思考只留说案子的句子：排版、工具、英文速记、内部代号不露", () => {
  assert.equal(thoughtWords("Now render docx. 先把表格列宽调一下。被告已付货款88万元，差额8万元迟付74日。"), "被告已付货款88万元，差额8万元迟付74日。");
  assert.equal(thoughtWords("用户要求按买方立场审查付款条款。"), "你要求按买方立场审查付款条款。");
});

test("断开后又连上，写着“没连上”的地方自己重读；进行中的任务只有往上翻才算离开底部", () => {
  assert.match(src("components/Loading.tsx"), /addEventListener\(KERNEL_BACK/);
  assert.match(src("components/Sidebar.tsx"), /dispatchEvent\(new Event\(KERNEL_BACK\)\)/);
  assert.match(src("components/RunChat.tsx"), /else if \(el\.scrollTop < last - 2\) stuck\.current = false;/);
});
