/** 公布的利率不当成“材料里找不到”“没有证据”（V57，保洁服务合同纠纷答辩状）。案情虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { factsAdded, parseAddedFacts } from "../src/services/added-facts-check.ts";
import { parseCounterRead } from "../src/services/counter-read.ts";
import { withoutPublicRate } from "../src/services/public-figure.ts";

const F = "民事答辩状.docx";
const RATE = "2026年4月11日至7月19日期间一年期贷款市场报价利率为3%，以此测算资金占用损失。";
const MIXED = "按同期一年期贷款市场报价利率3%计算，被告已于2026年7月20日通知原告免除余款。";

test("新写的句子只讲公布利率的不问；同一句里另说了一件事的照样问", () => {
  const got = factsAdded([{ filename: F, text: RATE }, { filename: F, text: MIXED }], [{ filename: "合同.docx", text: "服务费每月28,000元，次月10日前支付。" }]);
  assert.deepEqual(got.map((x) => x.text), [MIXED]);
  assert.equal(withoutPublicRate(MIXED), "被告已于2026年7月20日通知原告免除余款。");
});

test("AI 仍指着利率报的，程序不收；指着另外那半句的照收", () => {
  const p = [{ filename: F, text: MIXED }];
  assert.deepEqual(parseAddedFacts("1｜没有｜按同期一年期贷款市场报价利率3%计算｜材料里没有利率", p), []);
  assert.equal(parseAddedFacts("1｜没有｜被告已于2026年7月20日通知原告免除余款｜那天只有一笔转账", p).length, 1);
});

test("通读时报“没有证据”、指的是公布利率的不收；别的事实照收；利率前后写得不一样仍要收", () => {
  const doc = [{ filename: F, text: "以3月本金26,600元、一年期贷款市场报价利率3%测算。\n原告从未派人到场。" }];
  assert.deepEqual(parseCounterRead("没有证据｜以3月本金26,600元、一年期贷款市场报价利率3%测算｜证据目录没有公告｜补充公告", doc), []);
  assert.equal(parseCounterRead("没有证据｜原告从未派人到场｜证据目录里没有到场记录｜改成请原告举证", doc).length, 1);
  assert.equal(parseCounterRead("前后矛盾｜以3月本金26,600元、一年期贷款市场报价利率3%测算｜明细表写的是3.1%｜核对后统一", doc).length, 1);
});
