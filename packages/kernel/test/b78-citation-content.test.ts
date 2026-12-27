/**
 * 第 78 批（V52）内置法规库 A/B/C 对照 Q18：“《劳动合同法》第八十二条规定，……每月支付三倍的工资”此前判“来源与适用版本已核，内容支持待判”放过；
 * 北大法宝引用核验逐字比对能抓。现在：引用后紧跟“规定，……”或引号转述的，倍数、百分比、日数、月数与库内原文对不上 → content_mismatch 判错。
 * 律师自己的计算（“依据第八十二条，应支付 11 个月的二倍工资”）不当转述核；同一条里别处另有这个数也不算对上（公司法第五十二条）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { CitationState } from "@zr-legal/domain";
import { citationsVerify, quantityMismatch } from "../src/tools/tools/citations.ts";
import { reasonText } from "../src/services/artifact-citations.ts";
import { LAWDB_SHIPPED } from "./helpers.ts";

const signerPub = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/keys/content-signing-dev.pub.json", import.meta.url)), "utf8")).publicKeyPem;
const lawdb = openLawdb(LAWDB_SHIPPED, { expectedSignerPubPem: signerPub });
const one = (text: string) => citationsVerify(lawdb, { text, as_of: "2026-12-08" }).verdicts[0]!;
const L82 = "《中华人民共和国劳动合同法》第八十二条规定，用人单位自用工之日起超过一个月不满一年未与劳动者订立书面劳动合同的，应当向劳动者每月支付";

test("转述的倍数与原文不符：三倍 → 判错，写明原文是二倍；律师看的一句话也写明", () => {
  const v = one(`${L82}三倍的工资。`);
  assert.equal(v.state, CitationState.intercepted);
  assert.match(v.reasons.join(), /content_mismatch:转述里的“三倍”.*原文是“二倍”/);
  assert.match(reasonText(v) ?? "", /三倍.*二倍.*请按原文改正/);
});

test("转述与原文一致、律师自己的计算、无转述：都不判错", () => {
  assert.equal(one(`${L82}二倍的工资。`).state, CitationState.supportPending);
  assert.equal(one("依据《中华人民共和国劳动合同法》第八十二条，公司应向张某支付11个月的二倍工资差额，自2024年3月1日起算。").state, CitationState.supportPending);
  assert.equal(one("《中华人民共和国劳动合同法》第三十七条规定，劳动者提前三十日以书面形式通知用人单位，可以解除劳动合同。").state, CitationState.supportPending);
  assert.equal(one("《中华人民共和国劳动合同法》第八十二条。").state, CitationState.supportPending);
});

test("期限与比例：公司法第五十二条宽限期写成三十日（同条别处有“三十日内”也不算对上）；合同编通则解释第六十五条写成百分之五十", () => {
  const a = one("《中华人民共和国公司法》第五十二条规定，宽限期自公司发出催缴书之日起，不得少于三十日。");
  assert.equal(a.state, CitationState.intercepted);
  assert.match(a.reasons.join(), /“三十日”.*原文是“六十日”/);
  const b = one("《最高人民法院关于适用〈中华人民共和国民法典〉合同编通则若干问题的解释》第六十五条规定：“约定的违约金超过造成损失的百分之五十的，人民法院一般可以认定为过分高于造成的损失”。");
  assert.match(b.reasons.join(), /“百分之五十”.*原文是“百分之三十”/);
});

test("“依照第X条，……”没有“规定”二字：照抄条文而数不对的判错；律师自己的计算不误伤", () => {
  const v = one("依照《中华人民共和国劳动合同法》第八十二条，用人单位应当向劳动者每月支付三倍的工资。");
  assert.match(v.reasons.join(), /“三倍”.*原文是“二倍”/);
  for (const ok of ["依照《中华人民共和国劳动合同法》第八十二条，用人单位应当向劳动者每月支付二倍的工资。", "依据《中华人民共和国劳动合同法》第八十二条，双倍工资差额应计算九个月，合计三倍于申请人月薪的数额另行主张。"]) assert.equal(one(ok).state, CitationState.supportPending, ok);
});

test("quantityMismatch：历史成果里扫出来的误报不再判错（接着条文往下算的数、区间、同一条里另一段的数）", () => {
  const pay = "对职工应休未休的年休假天数，单位应当按照该职工日工资收入的300%支付年休假工资报酬。";
  assert.equal(quantityMismatch("应休未休年休假按日工资收入的300%支付，其中包含正常工作期间工资，故本案另付部分按200%计算", pay), null);
  assert.equal(quantityMismatch("应在正常工作期间工资收入之外另付200%的工资报酬", pay), null);
  assert.deepEqual(quantityMismatch("应休未休年休假按日工资收入的200%支付", pay), { said: "200%", actual: ["300%"] });
  assert.equal(quantityMismatch("累计工作已满10年不满20年的职工年休假10天", "职工累计工作已满1年不满10年的，年休假5天；已满10年不满20年的，年休假10天"), null);
  assert.equal(quantityMismatch("可以加计30%计算逾期付款损失", "以一年期贷款市场报价利率标准为基础，加计30—50%计算逾期付款损失"), null);
});

test("quantityMismatch：期间的年与月能互相比；年份、“一年期”利率、“第三年”不算期间", () => {
  assert.deepEqual(quantityMismatch("人民法院受理破产申请前一年内清偿的，管理人有权撤销", "人民法院受理破产申请前六个月内，仍对个别债权人进行清偿的"), { said: "一年", actual: ["六个月"] });
  assert.equal(quantityMismatch("应在十二个月内提出", "自知道撤销事由之日起一年内"), null);
  assert.equal(quantityMismatch("诉讼时效期间为三年", "诉讼时效期间为三年。自权利受到损害之日起超过二十年的，不予保护"), null);
  assert.equal(quantityMismatch("按一年期贷款市场报价利率计算", "超过三年的不予支持"), null);
  assert.equal(quantityMismatch("2023年签订合同", "应当在一年内行使"), null);
});

test("quantityMismatch：日期里的“1日”不算期间；原文没有这一单位不判；两、百分号同义", () => {
  assert.equal(quantityMismatch("自2024年3月1日起", "应当在三十日内"), null);
  assert.equal(quantityMismatch("违约金为三倍", "约定的违约金过分高于造成的损失的"), null);
  assert.equal(quantityMismatch("支付两倍工资", "支付二倍的工资"), null);
  assert.equal(quantityMismatch("超过损失的30%", "超过造成损失的百分之三十的"), null);
  assert.deepEqual(quantityMismatch("超过损失的50%", "超过造成损失的百分之三十的"), { said: "50%", actual: ["百分之三十"] });
});
