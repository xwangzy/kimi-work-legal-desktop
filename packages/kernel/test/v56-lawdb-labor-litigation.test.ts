/**
 * V56 批：法规库补收劳动、诉讼常用的 8 部 398 条全文（来源登记 official-text-collected-2026-12-v56，2026-12-21 采集）。
 * 产品评审：劳动案成稿引用《企业职工患病或非因工负伤医疗期规定》，库里没有，成稿只能留“（原文待核）”。
 * 行政诉讼法（2017 修正）、行政诉讼法解释（法释〔2018〕1号）、工伤保险条例（2010 修订）、女职工劳动保护特别规定取国家法律法规数据库官方 Word 文本；
 * 医疗期规定、工资支付暂行规定取中国政府网国家规章库；最低工资规定取国务院公报；确立劳动关系通知取山东省人社厅政策法规库（人社部官网为反爬挑战页、未取得）。
 * 每部都与第二官方来源逐条比对，下面的片段在采集当日又从官方页面抽查过。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { CitationState } from "@zr-legal/domain";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle } from "../src/tools/tools/law.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const AS_OF = "2026-12-21";

// [名称或简称, 条号, 条文里必须出现的原文片段]
const SAMPLES: [string, number, string][] = [
  ["企业职工患病或非因工负伤医疗期规定", 3, "给予三个月到二十四个月的医疗期"],
  ["医疗期规定", 4, "医疗期三个月的按六个月内累计病休时间计算"],
  ["劳部发〔1994〕479号", 9, "本规定自一九九五年一月一日起施行"],
  ["工资支付暂行规定", 13, "劳动者本人小时工资标准的150％支付劳动者工资"],
  ["工资支付暂行规定", 16, "每月扣除的部分不得超过劳动者当月工资的20％"],
  ["最低工资规定", 12, "不得低于当地最低工资标准"],
  ["最低工资规定", 13, "按所欠工资的1至5倍支付劳动者赔偿金"],
  ["关于确立劳动关系有关事项的通知", 1, "劳动者提供的劳动是用人单位业务的组成部分"],
  ["劳社部发〔2005〕12号", 4, "由具备用工主体资格的发包方承担用工主体责任"],
  ["工伤保险条例", 14, "应当认定为工伤"],
  ["工伤保险条例", 17, "应当自事故伤害发生之日或者被诊断、鉴定为职业病之日起30日内"],
  ["女职工劳动保护特别规定", 7, "女职工生育享受98天产假"],
  ["国务院令第619号", 5, "用人单位不得因女职工怀孕、生育、哺乳降低其工资"],
  ["行政诉讼法", 46, "应当自知道或者应当知道作出行政行为之日起六个月内提出"],
  ["中华人民共和国行政诉讼法", 25, "人民检察院在履行职责中发现"],
  ["行政诉讼法解释", 64, "行政机关作出行政行为时，未告知公民、法人或者其他组织起诉期限的"],
  ["行诉解释", 1, "属于人民法院行政诉讼的受案范围"],
];

test("V56 批 8 部：law.get_article 取到官方文本、来源登记为 v56；citations.verify 不拦截，超出条数的照常拦截", () => {
  const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
  try {
    for (const [law, article, needle] of SAMPLES) {
      const r = lawGetArticle(lawdb, { law, article, as_of: AS_OF });
      assert.equal(r.found, true, `${law} 第 ${article} 条：${JSON.stringify(r)}`);
      assert.ok(r.text!.includes(needle), `${law} 第 ${article} 条应含“${needle}”：${r.text}`);
      assert.equal(r.source_license_id, "official-text-collected-2026-12-v56");
      assert.equal(r.reliability, "official_text_collected");
    }
    const v = (text: string) => citationsVerify(lawdb, { text, as_of: AS_OF }).verdicts[0]!;
    for (const t of [
      "《企业职工患病或非因工负伤医疗期规定》第三条",
      "《工资支付暂行规定》第十三条第一款第（一）项",
      "《最低工资规定》第十二条",
      "《关于确立劳动关系有关事项的通知》第二条",
      "《工伤保险条例》第十四条",
      "《女职工劳动保护特别规定》第七条",
      "《行政诉讼法》第四十六条第一款",
      "《最高人民法院关于适用〈中华人民共和国行政诉讼法〉的解释》第六十四条",
    ]) {
      const r = v(t);
      assert.notEqual(r.state, CitationState.intercepted, `${t}：${JSON.stringify(r)}`);
    }
    assert.equal(v("《企业职工患病或非因工负伤医疗期规定》第十条").state, CitationState.intercepted, "医疗期规定只有 9 条");
    assert.equal(v("《工伤保险条例》第六十八条").state, CitationState.intercepted, "工伤保险条例只有 67 条");
    assert.equal(v("《行政诉讼法》第一百零四条").state, CitationState.intercepted, "行政诉讼法只有 103 条");
    // 施行前的时点没有适用版本
    assert.equal(lawGetArticle(lawdb, { law: "工伤保险条例", article: 14, as_of: "2010-12-31" }).found, false);
    assert.equal(lawGetArticle(lawdb, { law: "行政诉讼法解释", article: 1, as_of: "2018-02-07" }).found, false);
    // 地方同名规定不被认成部门规章、行政法规
    assert.equal(lawdb.findLawVersions("北京市最低工资规定").length, 0);
    assert.equal(lawdb.findLawVersions("广东省工伤保险条例").length, 0);
    // 确立劳动关系通知第三条带合读提示（早于劳动合同法）
    const n3 = lawGetArticle(lawdb, { law: "关于确立劳动关系有关事项的通知", article: 3, as_of: AS_OF }) as any;
    assert.match(n3.read_with[0], /劳动合同法.*第八十二条/);
    // 民事诉讼法第一百三十条第一款：管辖异议在提交答辩状期间提出
    assert.match(lawGetArticle(lawdb, { law: "民事诉讼法", article: 130, as_of: AS_OF }).text!, /^人民法院受理案件后，当事人对管辖权有异议的，应当在提交答辩状期间提出。/);
  } finally {
    lawdb.close();
  }
});

test("V56 批简称：行政诉讼法解释、医疗期规定不加书名号也提取；地方最低工资规定不加书名号不提取", () => {
  const ADMIN_INTERP = "最高人民法院关于适用《中华人民共和国行政诉讼法》的解释";
  assert.deepEqual(extractCitations("依据行政诉讼法解释第六十四条").map((c) => [c.law, c.article]), [[ADMIN_INTERP, 64]]);
  assert.deepEqual(extractCitations("行诉解释第一条第二款第（十）项").map((c) => [c.law, c.article]), [[ADMIN_INTERP, 1]]);
  assert.deepEqual(extractCitations("按医疗期规定第三条").map((c) => [c.law, c.article]), [["企业职工患病或非因工负伤医疗期规定", 3]]);
  assert.ok(extractCitations("依照行政诉讼法第四十六条").some((c) => c.law === "行政诉讼法" && c.article === 46), "行政诉讼法本身不被解释的简称吞掉");
  assert.equal(extractCitations("北京市最低工资规定第五条").length, 0);
});
