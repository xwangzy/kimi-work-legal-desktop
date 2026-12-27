/** V56 第三轮界面评审在界面上的改动：判断都在纯函数里，逐条验。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { listStep } from "../src/lib/list-keys.ts";
import { pairDrafts, preselectDocs, SCENARIOS, startGaps } from "../src/lib/scenarios.ts";
import { normalizeTimeInput } from "../src/lib/date-input.ts";
import { trackOf } from "../src/lib/analysis-page.ts";
import { signedChecksText, splitQuotes, uncheckedNote } from "../src/lib/signoff-page.ts";
import { groupByRun } from "../src/lib/flow-groups.ts";
import { hearingTime } from "../src/lib/deadline-page.ts";
import { spaced } from "../src/lib/review-flow.ts";

test("弹出列表：上下移动到头停住，Home / End 到头尾，别的键不管", () => {
  assert.deepEqual(["ArrowDown", "ArrowUp", "Home", "End", "a"].map((x) => listStep(x, 1, 3)), [2, 0, 0, 2, null]);
  assert.equal(listStep("ArrowDown", 2, 3), 2);
  assert.equal(listStep("ArrowUp", -1, 3), 2, "还没落到哪一项时往上，从最后一项起");
  assert.equal(listStep("ArrowDown", 0, 0), null);
});

const d = (id: string, filename: string) => ({ document_version_id: id, filename });
test("回稿比对：按文件名认哪份是我方的；认不准不替律师勾", () => {
  // 导入时间新的在前：对方回稿排第一
  assert.deepEqual(pairDrafts([d("b", "04-对方回稿.docx"), d("a", "03-我方稿.docx")]), ["a", "b"]);
  assert.deepEqual(pairDrafts([d("a", "采购合同.docx"), d("b", "采购合同（对方修订稿）.docx")]), ["a", "b"]);
  assert.equal(pairDrafts([d("a", "采购合同v1.docx"), d("b", "采购合同v2.docx")]), null);
  assert.equal(pairDrafts([d("a", "对方回稿一.docx"), d("b", "对方回稿二.docx")]), null, "两份都是对方的");
  const card = SCENARIOS.find((c) => c.scenario === "s1b.draft_compare")!;
  assert.deepEqual(preselectDocs(card, [d("b", "04-对方回稿.docx"), d("a", "03-我方稿.docx"), d("x", "送货单.pdf")]), ["a", "b"]);
  assert.deepEqual(preselectDocs(card, [d("a", "合同甲.docx"), d("b", "合同乙.docx")]), []);
});

test("还差两份 Word 时直接说缺哪两份，不把操作说明拼进来", () => {
  const card = SCENARIOS.find((c) => c.scenario === "s1b.draft_compare")!;
  const said = startGaps(card, { fields: [], needDocs: 2, wordGap: null, noCase: false });
  assert.match(said, /两份 Word：我方基线稿、对方回稿/);
  assert.doesNotMatch(said, /依次勾选/);
});

test("几点几分认中文与 24 小时写法，写错不收", () => {
  assert.deepEqual(["9:30", "0930", "9点半", "下午3点", "14：05", "25:00", "abc"].map(normalizeTimeInput), ["09:30", "09:30", "09:30", "15:00", "14:05", null, null]);
});

test("争点空页只给对应的一种程序", () => {
  assert.equal(trackOf("sale", "first_instance"), "litigation");
  assert.equal(trackOf("labor", "arbitration"), "labor");
  assert.equal(trackOf("labor", null), "labor");
  assert.equal(trackOf("labor", "second_instance"), "litigation");
  assert.equal(trackOf("construction", "arbitration"), "arbitration");
});

test("签发：没勾完照样能签，但前后都说清楚", () => {
  assert.match(uncheckedNote(0, 4)!, /还有 4 项没勾/);
  assert.equal(uncheckedNote(4, 4), null);
  assert.equal(uncheckedNote(0, 0), null);
  assert.match(signedChecksText({ ticked: 1, total: 4 }), /4 项里有 3 项签发时没有勾/);
  assert.match(signedChecksText({ ticked: 4, total: 4 }), /都勾过/);
  assert.equal(signedChecksText(null), "");
  assert.equal(`${spaced("demo-lawyer")}已签发`, "demo-lawyer 已签发");
  assert.equal(`${spaced("你")}已签发`, "你已签发");
});

test("引句：内核标了最贴题的先给看", () => {
  const q = (text: string, x: object = {}): never => ({ text, section: "", block: null, ...x }) as never;
  const a = q("甲", { lead: false, admits: true }), b = q("乙", { lead: true });
  assert.deepEqual(splitQuotes([a, b]), { shown: [b], rest: [a] });
});

test("一组发出几次：按内核给的算，中途停下的也算；开庭写明几点", () => {
  const r = (went_out: boolean, outcome: string) => ({ run_id: "r1", created_at: "2026-12-22T00:00:00Z", outcome, went_out }) as never;
  assert.match(groupByRun([r(true, "sent"), r(true, "failed"), r(false, "blocked")], [])[0]!.line, /发出 2 次 · 1 次没有发出/);
  assert.equal(hearingTime("《传票》写明 9:30 开庭"), " 9:30 ");
  assert.equal(hearingTime("《传票》写明"), "");
});
