/** 扫描件“认不准”写到具体是哪几个字：材料行、对照页同一口径；知道是哪几处的不再叫人把整页都核一遍（V57 产品负责人第四轮）。内容虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ocrShortNote, unclearLine } from "../src/lib/labels.ts";
import { unclearCites } from "../src/lib/marks.ts";

const spot = (text: string, context: string, page_no = 1, issue: string | null = null) => ({ text, context, page_no, issue });

test("材料行：写明几处、是哪几个字；没有逐字记录的那几页才说“识别不清”", () => {
  const flags = ["image_ocr", "ocr_low_quality_pages:1"];
  assert.match(ocrShortNote(flags, [spot("12.50", "合计 12.50 万元")]), /1 处认不准：“12\.50”/);
  assert.doesNotMatch(ocrShortNote(flags, [spot("12.50", "合计 12.50 万元")]), /页识别不清/);
  assert.match(ocrShortNote(["ocr_low_quality_pages:3"], [spot("12.50", "合计 12.50 万元")]), /1 处认不准[^\n]*另有 2 页识别不清/);
  assert.match(ocrShortNote(["ocr_low_quality_pages:2"]), /2 页识别不清/);
});

test("对照页：一句话说清第几页、哪几个字、为什么；正文里同样的字出现几次，标在说的那一处", () => {
  assert.equal(unclearLine(spot("12.50", "合计 12.50 万元", 2)), "第 2 页“合计 12.50 万元”里的“12.50”");
  assert.equal(unclearLine(spot("伍万任元整", "伍万任元整", 1, "大写金额里“任”疑为“仟”")), "第 1 页“伍万任元整”：大写金额里“任”疑为“仟”");
  const cites = unclearCites("首付 12.50 万元，合计 12.50 万元。", [spot("12.50", "合计 12.50 万元")]);
  assert.deepEqual(cites.map((c) => [c.raw, c.nth, c.mark]), [["合计 12.50", 1, "？"]]);
  assert.deepEqual(unclearCites("正文里没有这几个字", [spot("12.50", "合计 12.50 万元")]), []);
});
