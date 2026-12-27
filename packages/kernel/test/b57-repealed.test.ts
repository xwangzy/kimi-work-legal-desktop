/**
 * 第 57 批：已废止的法律与司法解释。
 * 全量验收（经销合同进展汇报）：我方答辩依据《合同法解释（二）》第二十四条已于 2021-01-01 废止，起草、核验、独立复核都没有识别。
 * 法规库不收废止文本，原先只报“库里没有”；现在核验结果明确写“已废止”，交付前检查当场报回助手。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openLawdb } from "@zr-legal/lawdb";
import { createDocx } from "@zr-legal/docx-engine";
import { repealedInfo } from "../src/tools/tools/law-names.ts";
import { citationsVerify } from "../src/tools/tools/citations.ts";
import { checkDeliverable } from "../src/services/deliverable-check.ts";
import { LAWDB_SHIPPED } from "./helpers.ts";
import { fileURLToPath } from "node:url";

const signerPub = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/keys/content-signing-dev.pub.json", import.meta.url)), "utf8")).publicKeyPem;
const lawdb = openLawdb(LAWDB_SHIPPED, { expectedSignerPubPem: signerPub });

test("repealedInfo：九部被民法典废止的法律与四件司法解释，各种写法都认得；现行法与没列的不认", () => {
  for (const n of ["合同法", "中华人民共和国合同法", "担保法", "物权法", "侵权责任法", "民法总则", "民法通则", "婚姻法", "继承法", "收养法"]) assert.equal(repealedInfo(n)?.on, "2021-01-01", n);
  for (const n of ["合同法解释（二）", "合同法解释二", "合同法司法解释（二）", "最高人民法院关于适用《中华人民共和国合同法》若干问题的解释（二）", "最高人民法院关于适用〈中华人民共和国合同法〉若干问题的解释（一）", "担保法解释", "民通意见"]) assert.match(repealedInfo(n)?.by ?? "", /法释〔2020〕16 号/, n);
  for (const n of ["民法典", "公司法", "劳动合同法", "民法典合同编通则解释", "劳动争议调解仲裁法", "买卖合同解释"]) assert.equal(repealedInfo(n), null, n);
});

test("citations.verify：分析时点在废止之后引用已废止的规定，结果写明“已废止”；之前的不写", () => {
  const after21 = citationsVerify(lawdb, { citations: [{ law: "合同法解释（二）", article: 24 }, { law: "合同法", article: 158 }], as_of: "2026-11-09" });
  for (const v of after21.verdicts) assert.ok(v.reasons.some((r) => /^repealed:已于 2021-01-01 废止/.test(r)), JSON.stringify(v.reasons));
  const before21 = citationsVerify(lawdb, { citations: [{ law: "合同法", article: 158 }], as_of: "2020-06-01" });
  assert.equal(before21.verdicts[0]!.reasons.some((r) => r.startsWith("repealed:")), false);
});

test("交付前检查：文书引用已废止的司法解释，当场报出并写明该怎么办", () => {
  const sections = [{ heading: "三、我方答辩依据", paragraphs: ["根据《合同法解释（二）》第二十四条，鸿岫公司未在三个月异议期内提出异议，解除通知已经生效。", "另见《民法典》第五百六十五条。"] }];
  const docx = createDocx("案件进展汇报", sections);
  const c = checkDeliverable("案件进展汇报", sections, { lawdb, asOf: "2026-11-09", docx });
  const issue = c.issues.find((i) => i.kind === "citation" && /合同法解释/.test(i.text));
  assert.ok(issue, JSON.stringify(c.issues));
  assert.match(issue!.fix, /已于 2021-01-01 废止.*只有行为发生在废止之前.*改引现行规定/);
  assert.equal(c.issues.some((i) => i.kind === "citation" && /民法典/.test(i.text)), false, "现行法不报");
});

test("点出对方引的旧规定已经废止，不当成拿它作依据（V56 真实任务）；同一部规定当依据用的照报", () => {
  const kinds = (t: string) => {
    const sections = [{ heading: "四、关于违约金", paragraphs: [t] }];
    return checkDeliverable("民事答辩状", sections, { lawdb, asOf: "2026-12-23", docx: createDocx("民事答辩状", sections) }).issues.filter((i) => i.kind === "citation").map((i) => i.text);
  };
  assert.deepEqual(kinds("原告援引的《合同法解释（二）》第二十九条已于2021年1月1日废止，不能作为本案依据。"), []);
  assert.equal(kinds("依照《合同法解释（二）》第二十九条，违约金超过损失百分之三十的应当调低。").length, 1);
});

test("库里有这部法律却写“条文原文待核”的，当场报回；旧版本、库里没有的不报", () => {
  const texts = (t: string) => {
    const sections = [{ heading: "F16", paragraphs: [t] }];
    return checkDeliverable("尽职调查报告", sections, { lawdb, asOf: "2026-12-23", docx: createDocx("尽职调查报告", sections) }).issues.filter((i) => /法规库里有/.test(i.fix)).map((i) => i.text);
  };
  assert.equal(texts("须受审查（《公司法》关于董监高忠实与关联交易规范的原则，具体条文原文待核）。").length, 1);
  assert.equal(texts("依《劳动合同法》关于保密与竞业限制的规定（具体条文原文待核），可以约定。").length, 1);
  assert.deepEqual(texts("适用行为时的旧《劳动合同法》第四十条（原文待核）。"), []);
  assert.deepEqual(texts("《易制毒化学品管理条例》（原文待核）规定购买须备案。"), []);
});
