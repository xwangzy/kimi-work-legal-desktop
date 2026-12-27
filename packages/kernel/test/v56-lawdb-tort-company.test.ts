/**
 * V56 批第二次：法规库补收侵权、公司、消费常用的 6 部 150 条全文（来源登记 official-text-collected-2026-12-v56b，2026-12-23 采集）。
 * 人身损害赔偿解释（2022 修正）、精神损害赔偿责任解释（2020 修正）、公司法规定（二）（四）（五）（2020 修正）取最高人民法院官网修改决定页所附全文；
 * 消费者权益保护法（2013 修正）取中国人大网。每部都与第二官方来源逐条比对，下面的片段取自采集当日的官方页面。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { CitationState } from "@zr-legal/domain";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle, lawSearch } from "../src/tools/tools/law.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const AS_OF = "2026-12-23";
const INJURY = "最高人民法院关于审理人身损害赔偿案件适用法律若干问题的解释";
const MENTAL = "最高人民法院关于确定民事侵权精神损害赔偿责任若干问题的解释";
const COMPANY = (n: string) => `最高人民法院关于适用《中华人民共和国公司法》若干问题的规定（${n}）`;

// [名称或简称, 条号, 条文里必须出现的原文片段, 款数（按换行分段，项各占一段）]
const SAMPLES: [string, number, string, number][] = [
  [INJURY, 12, "按照受诉法院所在地上一年度城镇居民人均可支配收入标准，自定残之日起按二十年计算", 2],
  ["人身损害赔偿解释", 17, "年赔偿总额累计不超过上一年度城镇居民人均消费支出额", 2],
  ["人身损害赔偿司法解释", 7, "受害人有固定收入的，误工费按照实际减少的收入计算", 3],
  ["法释〔2022〕14号", 24, "本解释自2022年5月1日起施行", 2],
  [MENTAL, 1, "因人身权益或者具有人身意义的特定物受到侵害", 1],
  ["精神损害赔偿解释", 5, "（六）受理诉讼法院所在地的平均生活水平。", 7],
  ["公司法解释（二）", 18, "债权人主张其对公司债务承担连带清偿责任的，人民法院应依法予以支持", 3],
  ["公司法司法解释（二）", 1, "单独或者合计持有公司全部股东表决权百分之十以上的股东", 6],
  ["公司法解释（四）", 21, "或者自股权变更登记之日起超过一年的除外", 3],
  [COMPANY("四"), 27, "本规定自2017年9月1日起施行", 2],
  ["公司法解释（五）", 4, "公司应当自决议作出之日起一年内完成利润分配", 2],
  ["公司法解释五", 6, "本规定自2019年4月29日起施行", 3],
  ["消费者权益保护法", 55, "增加赔偿的金额为消费者购买商品的价款或者接受服务的费用的三倍", 2],
  ["中华人民共和国消费者权益保护法", 25, "消费者有权自收到商品之日起七日内退货，且无需说明理由", 7],
  ["消保法", 63, "本法自1994年1月1日起施行", 1],
];

test("V56 批第二次 6 部：law.get_article 取到官方文本与分段、来源登记为 v56b；超出条数的引用照常拦截", () => {
  const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
  try {
    for (const [law, article, needle, paras] of SAMPLES) {
      const r = lawGetArticle(lawdb, { law, article, as_of: AS_OF });
      assert.equal(r.found, true, `${law} 第 ${article} 条：${JSON.stringify(r)}`);
      assert.ok(r.text!.includes(needle), `${law} 第 ${article} 条应含“${needle}”：${r.text}`);
      assert.equal(r.text!.split("\n").length, paras, `${law} 第 ${article} 条的分段：${r.text}`);
      assert.equal(r.source_license_id, "official-text-collected-2026-12-v56b");
      assert.equal(r.reliability, "official_text_collected");
    }
    const v = (text: string) => citationsVerify(lawdb, { text, as_of: AS_OF }).verdicts[0]!;
    for (const t of [
      "《最高人民法院关于审理人身损害赔偿案件适用法律若干问题的解释》第十二条第一款",
      "《精神损害赔偿解释》第五条",
      "《最高人民法院关于适用〈中华人民共和国公司法〉若干问题的规定（二）》第十八条第二款",
      "《公司法解释（四）》第二十一条",
      "《公司法司法解释（五）》第四条",
      "《消费者权益保护法》第五十五条第一款",
    ]) {
      const r = v(t);
      assert.notEqual(r.state, CitationState.intercepted, `${t}：${JSON.stringify(r)}`);
    }
    for (const [t, why] of [
      ["《人身损害赔偿解释》第三十五条", "2020 年修正后只有 24 条（2003 年原文本有 36 条）"],
      ["《精神损害赔偿解释》第十条", "2020 年修正后只有 6 条（2001 年原文本有 12 条）"],
      ["《公司法解释（二）》第二十五条", "只有 24 条"],
      ["《公司法解释（四）》第二十八条", "只有 27 条"],
      ["《公司法解释（五）》第七条", "只有 6 条"],
      ["《消费者权益保护法》第六十四条", "只有 63 条"],
    ] as const) {
      assert.equal(v(t).state, CitationState.intercepted, `${t}：${why}`);
    }
    // 施行前的时点没有适用版本（人身损害赔偿解释 2020 年修正本未收）
    assert.equal(lawGetArticle(lawdb, { law: INJURY, article: 12, as_of: "2022-04-30" }).found, false);
    assert.equal(lawGetArticle(lawdb, { law: "消费者权益保护法", article: 55, as_of: "2014-03-14" }).found, false);
    // 近名的另外几部没收：不认成这次收的
    for (const n of ["消费者权益保护法实施条例", "铁路运输人身损害赔偿解释", "最高人民法院关于审理国家赔偿案件确定精神损害赔偿责任适用法律若干问题的解释"]) {
      assert.equal(lawGetArticle(lawdb, { law: n, article: 1, as_of: AS_OF }).reason, "law_not_in_lawdb", n);
    }
    // 检索：简称带关键词能定位到条
    const hit = (q: string) => lawSearch(lawdb, { query: q }).articles.map((a) => [a.law_name, a.article_no] as const);
    assert.ok(hit("人身损害赔偿解释 误工费").some(([l, n]) => l === INJURY && n === 7));
    assert.ok(hit("公司法解释二 清算组 怠于履行义务").some(([l, n]) => l === COMPANY("二") && n === 18));
  } finally {
    lawdb.close();
  }
});

test("V56 批第二次简称：不加书名号也提取；铁路运输、国家赔偿的近名解释不被认成这两部", () => {
  const x = (t: string) => extractCitations(t).map((c) => [c.law, c.article]);
  assert.deepEqual(x("依据人身损害赔偿解释第十七条"), [[INJURY, 17]]);
  assert.deepEqual(x("按人身损害赔偿司法解释第七条第三款"), [[INJURY, 7]]);
  assert.deepEqual(x("参照精神损害赔偿解释第五条"), [[MENTAL, 5]]);
  assert.deepEqual(x("公司法解释（二）第十八条"), [[COMPANY("二"), 18]]);
  for (const n of ["二", "三", "四", "五"]) assert.deepEqual(x(`公司法司法解释（${n}）第四条`), [[COMPANY(n), 4]]);
  assert.deepEqual(x("消保法第五十五条"), [["消保法", 55]]);
  assert.deepEqual(x("铁路运输人身损害赔偿解释第五条"), [["最高人民法院关于审理铁路运输人身损害赔偿纠纷案件适用法律若干问题的解释", 5]]);
  assert.deepEqual(x("国家赔偿精神损害赔偿解释第七条"), [["最高人民法院关于审理国家赔偿案件确定精神损害赔偿责任适用法律若干问题的解释", 7]]);
  assert.deepEqual(x("公司法第二十三条"), [["公司法", 23]], "公司法本身不被解释的简称吞掉");
  assert.equal(x("消费者权益保护法实施条例第十条").length, 0, "实施条例不被认成消费者权益保护法");
});
