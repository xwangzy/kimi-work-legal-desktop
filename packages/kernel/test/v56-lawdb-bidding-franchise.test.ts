/** V56 批第四次：法规库补收招标投标法（2017 修正）、招标投标法实施条例（2019 修订）、商业特许经营管理条例（来源登记 official-text-collected-2026-12-v56d）。片段取自采集当日的官方页面。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { CitationState } from "@zr-legal/domain";
import { openLawdb } from "@zr-legal/lawdb";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle } from "../src/tools/tools/law.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const AS_OF = "2026-12-23";
const LAW = "中华人民共和国招标投标法";
const RULE = "中华人民共和国招标投标法实施条例";
const FR = "商业特许经营管理条例";
const SAMPLES: [string, number, string, number][] = [
  [LAW, 46, "应当自中标通知书发出之日起三十日内，按照招标文件和中标人的投标文件订立书面合同", 2],
  ["招标投标法", 48, "中标人不得向他人转让中标项目", 3],
  ["招投标法", 68, "本法自2000年1月1日起施行", 1],
  [RULE, 58, "履约保证金不得超过中标合同金额的10%", 1],
  ["招标投标法实施条例", 60, "自知道或者应当知道之日起10日内向有关行政监督部门投诉", 2],
  ["招投标法实施条例", 74, "可以处中标项目金额10‰以下的罚款", 1],
  [FR, 21, "应当在订立特许经营合同之日前至少30日", 1],
  ["特许经营管理条例", 23, "特许人隐瞒有关信息或者提供虚假信息的，被特许人可以解除特许经营合同", 3],
];

test("V56 批第四次 3 部：按全称与简称取到官方文本；超出条数的引用拦截；施行前没有适用版本", () => {
  const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
  try {
    for (const [law, article, needle, paras] of SAMPLES) {
      const r = lawGetArticle(lawdb, { law, article, as_of: AS_OF });
      assert.equal(r.found, true, `${law} 第 ${article} 条：${JSON.stringify(r)}`);
      assert.ok(r.text!.includes(needle), `${law} 第 ${article} 条应含“${needle}”：${r.text}`);
      assert.equal(r.text!.split("\n").length, paras, `${law} 第 ${article} 条的分段`);
      assert.equal(r.source_license_id, "official-text-collected-2026-12-v56d");
    }
    const v = (text: string) => citationsVerify(lawdb, { text, as_of: AS_OF }).verdicts[0]!;
    for (const t of ["《招标投标法》第四十六条第一款", "《招标投标法实施条例》第七十四条", "《商业特许经营管理条例》第二十一条"]) assert.notEqual(v(t).state, CitationState.intercepted, t);
    for (const t of ["《招标投标法》第六十九条", "《招标投标法实施条例》第八十五条", "《商业特许经营管理条例》第三十五条"]) assert.equal(v(t).state, CitationState.intercepted, t);
    assert.equal(lawGetArticle(lawdb, { law: FR, article: 21, as_of: "2007-04-30" }).found, false);
  } finally {
    lawdb.close();
  }
  // 实施条例不加书名号时，不当成母法的同号条文
  const x = (t: string) => extractCitations(t).map((c) => [c.law, c.article]);
  assert.deepEqual(x("依据招标投标法第四十六条"), [["招标投标法", 46]]);
  assert.ok(!x("依据招标投标法实施条例第七十四条").some(([l, a]) => /^(中华人民共和国)?招标投标法$/.test(String(l)) && a === 74));
});
