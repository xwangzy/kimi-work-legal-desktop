/** V57 批第五次：破产、商品房、融资租赁、民法典各编解释、仲裁、保险、知识产权、消费、外商投资、证券、票据、道路运输 31 部（来源登记 official-text-collected-2026-12-v57e）。例子全部虚构。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { CitationState } from "@zr-legal/domain";
import { openLawdb } from "@zr-legal/lawdb";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle, lawSearch } from "../src/tools/tools/law.ts";
import { LAW_ALIASES, repealedInfo } from "../src/tools/tools/law-names.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
after(() => lawdb.close());
const AS_OF = "2026-12-24";
type Got = ReturnType<typeof lawGetArticle> & { read_with?: string[] };
const get = (law: string, article: number, as_of = AS_OF): Got => lawGetArticle(lawdb, { law, article, as_of });
const hint = (law: string, article: number, as_of = AS_OF): string => (get(law, article, as_of).read_with ?? []).join("\n");
const verify = (text: string, as_of = AS_OF) => citationsVerify(lawdb, { text, as_of }).verdicts[0]!;

type Src = { laws: { law_id: string; law_name: string; versions: { lsv_id: string; source_license_id: string; topics: Record<string, number>; articles: { no: number; text: string }[] }[] }[] };
const src = JSON.parse(readFileSync(repo("content/lawdb/sources/laws.json"), "utf8")) as Src;
const mine = src.laws.filter((l) => l.versions[0]!.source_license_id === "official-text-collected-2026-12-v57e");

test("31 部按条数入库；条号连着、没有章节标题和网页尾巴、没有半角标点", () => {
  const want: Record<string, number> = {
    jud_bankruptcy_rules1: 9, jud_bankruptcy_rules2: 48, jud_bankruptcy_rules3: 16, spc_bankruptcy_minutes_2018: 50, jud_commercial_housing_interp: 24, jud_finance_lease_interp: 15,
    jud_property_rights_interp1: 21, jud_marriage_interp1: 91, jud_marriage_interp2: 23, jud_inheritance_interp1: 45, jud_tort_interp1: 26, jud_arbitration_interp: 31,
    law_insurance: 185, jud_insurance_interp2: 21, jud_insurance_interp3: 26, jud_insurance_interp4: 21, jud_ip_punitive_2026: 14, jud_ip_punitive_2021: 7,
    jud_trademark_civil_interp: 24, jud_patent_infringement_interp1: 20, jud_patent_infringement_interp2: 31, jud_patent_disputes_rules: 20, jud_online_consumer_rules1: 20,
    jud_prepaid_consumption_interp: 27, jud_network_personality_rules: 13, law_foreign_investment: 42, reg_foreign_investment_impl: 49, law_securities: 226,
    jud_securities_misrep_rules: 35, law_negotiable_instruments: 110, reg_road_transport: 82,
  };
  assert.deepEqual(Object.fromEntries(mine.map((l) => [l.law_id, l.versions[0]!.articles.length])), want);
  for (const l of mine)
    for (const [i, a] of l.versions[0]!.articles.entries()) {
      const at = `${l.law_name} 第 ${a.no} 条`;
      assert.equal(a.no, i + 1, at);
      assert.match(a.text, /[。；：）]$/, at);
      assert.doesNotMatch(a.text, /[(),;]|责任编辑|新闻链接|答记者问|中国政府网|版权所有|[ \t\u3000]{2,}/, at);
      assert.doesNotMatch(a.text, /^第[一二三四五六七八九十]+[章节编]|\n第[一二三四五六七八九十]+[章节编]/, at);
    }
});

test("破产：取回权、所有权保留、抵销、停止计息、保证人、债权异议都取得到原文；企业破产法对应条提示去看规定", () => {
  assert.match(get("破产法规定（二）", 2).text!, /所有权保留买卖中尚未取得所有权的财产/);
  assert.match(get("破产法解释二", 34).text!, /该买卖合同属于双方均未履行完毕的合同，管理人有权依据企业破产法第十八条的规定决定解除或者继续履行合同/);
  assert.match(get("破产法规定（二）", 37).text!, /百分之七十五以上/);
  assert.match(get("破产法规定（二）", 38).text!, /出卖人依据企业破产法第三十八条的规定主张取回买卖标的物的，人民法院应予支持[\s\S]*共益债务/);
  assert.match(get("破产法规定（二）", 42).text!, /三个月内向人民法院提起诉讼/);
  assert.match(get("破产法规定（三）", 3).text!, /滞纳金[\s\S]*人民法院不予确认/);
  assert.match(get("破产法规定（三）", 8).text!, /债权人会议核查结束后十五日内/);
  assert.match(get("破产法规定（一）", 1).text!, /明显缺乏清偿能力/);
  for (const [no, re] of [[18, /规定（二）》第三十四条至第三十八条/], [38, /第二十六条至第三十二条.*第三十四条至第三十八条.*第四十条/], [40, /第四十一条至第四十六条/], [46, /规定（三）》第三条.*第二十二条/], [51, /第四条、第五条/], [58, /第八条、第九条/]] as const)
    assert.match(hint("企业破产法", no), re, `企业破产法第 ${no} 条`);
  // 没有登记的所有权保留：提示去看担保制度解释
  assert.match(hint("破产法规定（二）", 38), /第六百四十一条第二款.*第六十七条、第五十四条/);
  assert.match(get("担保制度解释", 67).text!, /参照本解释第五十四条的规定处理/);
  // 四十七条里的民事诉讼法旧条号
  assert.match(hint("破产法规定（二）", 47), /第三十八条.*现为第三十九条，第三十七条.*现为第三十八条/);
  assert.match(get("民事诉讼法", 38).text!, /指定管辖/);
});

test("破产审判纪要：五十条，每条都说明不是司法解释；保证人那条另说六个月", () => {
  for (const n of [1, 25, 28, 50]) assert.match(hint("破产审判纪要", n), /不是司法解释，不能作为裁判依据援引/, String(n));
  assert.match(get("全国法院破产审判工作会议纪要", 31).text!, /破产程序终结后六个月内提出。保证人承担保证责任后，不得再向和解或重整后的债务人行使求偿权。$/);
  assert.match(hint("破产审判纪要", 31), /第二十三条.*没有写这个六个月期限/);
  assert.equal(get("破产审判纪要", 51).reason, "article_not_exist");
});

test("仲裁法解释：引的是修订前的条号，提示里的现行条号与库内仲裁法、民事诉讼法对得上；六个月与三个月对不上写明", () => {
  const cur = (n: number) => get("仲裁法", n).text!;
  for (const [no, to, re] of [[1, 27, /仲裁协议包括合同中订立的仲裁条款/], [7, 31, /应当在仲裁庭首次开庭前提出/], [10, 30, /仲裁协议独立存在/], [14, 37, /首次开庭前提交仲裁协议/], [18, 71, /没有仲裁协议/], [21, 74, /重新仲裁/], [23, 72, /三个月内/]] as const) {
    assert.match(hint("仲裁法解释", no), new RegExp(`第${["", "二十七", "三十一", "三十", "三十七", "七十一", "七十四", "七十二"][[0, 27, 31, 30, 37, 71, 74, 72].indexOf(to)]}条`), `第 ${no} 条`);
    assert.match(cur(to), re, `仲裁法第 ${to} 条`);
  }
  assert.match(get("仲裁法解释", 23).text!, /六个月内/);
  assert.match(hint("仲裁法解释", 23), /“六个月内”与.*第七十二条对不上.*三个月内/);
  assert.match(hint("仲裁法解释", 12), /法释〔2017〕22号.*第二条/);
  assert.match(get("仲裁法解释", 17).text!, /第二百五十八条规定的事由申请撤销仲裁裁决的，人民法院不予支持。$/);
  assert.match(get("民事诉讼法", 248).text!, /仲裁机构的裁决/);
  assert.match(get("民事诉讼法", 291).text!, /涉外仲裁机构/);
});

test("惩罚性赔偿：新旧两部各自成条，按时点取；旧部废止后不再当现行依据，换到新部的条", () => {
  const old = "最高人民法院关于审理侵害知识产权民事案件适用惩罚性赔偿的解释";
  assert.match(get("惩罚性赔偿解释", 12).text!, /最高为计算基数的五倍/);
  assert.equal(get("惩罚性赔偿解释", 1, "2026-04-30").reason, "no_applicable_version");
  assert.match(get(old, 5, "2026-04-30").text!, /计算基数/);
  assert.match(hint(old, 5, "2026-04-30"), /第八条、第九条、第十条/);
  assert.equal(get(old, 5, "2026-05-01").reason, "no_applicable_version");
  assert.equal(repealedInfo(old)?.on, "2026-05-01");
  assert.match(get("惩罚性赔偿解释", 14).text!, /法释〔2021〕4号）同时废止/);
  assert.equal(verify(`《${old}》第五条`).state, CitationState.intercepted);
});

test("旧条号提示与库内现行条文对得上：公司法、专利法、商标法（2027 年起）、民事诉讼法", () => {
  assert.match(hint("保险法", 82), /第一百七十八条/);
  assert.match(get("公司法", 178).text!, /不得担任公司的董事、监事、高级管理人员/);
  assert.match(hint("虚假陈述规定", 5), /第一百九十条/);
  assert.match(get("公司法", 190).text!, /损害股东利益的，股东可以向人民法院提起诉讼/);
  for (const [law, no, to, re] of [["专利侵权解释（一）", 1, 64, /保护范围/], ["专利侵权解释（一）", 14, 67, /现有技术/], ["专利侵权解释（一）", 15, 75, /不视为侵犯专利权/], ["专利侵权解释（一）", 17, 66, /新产品制造方法/], ["专利侵权解释（二）", 27, 71, /赔偿数额/], ["专利纠纷规定", 18, 75, /不视为侵犯专利权/]] as const) {
    assert.match(hint(law, no), /对应第/, `${law} ${no}`);
    assert.match(get("专利法", to).text!, re, `专利法 ${to}`);
  }
  const tm = (n: number) => get("商标法", n, "2027-01-02").text!;
  assert.match(hint("商标民事纠纷解释", 1), /第七十二条第（七）项/);
  assert.match(tm(72), /（七）给他人的注册商标专用权造成其他损害/);
  assert.match(hint("商标民事纠纷解释", 16), /第七十七条第三款/);
  assert.match(tm(77).split("\n")[2]!, /五百万元以下/);
  assert.match(tm(63), /驰名商标/);
  assert.match(tm(55), /商标使用许可/);
  assert.match(hint("婚姻家庭编解释一", 61), /第一百一十四条/);
  assert.match(hint("网络侵害人身权益规定", 3), /第一百一十七条/);
  assert.match(hint("婚姻家庭编解释一", 29), /法释〔2025〕1号.*第八条/);
  assert.match(hint("外商投资法", 42), /2024-12-31 届满/);
  assert.match(get("外商投资法实施条例", 44).text!, /自2025年1月1日起/);
});

test("简称认得出、每个简称都在库里；“商品房买卖合同解释”不被认成“买卖合同解释”，“破产法规定（二）”不加书名号也提取", () => {
  const names = new Set(src.laws.map((l) => l.law_name));
  const ours = new Set(mine.map((l) => l.law_name));
  const covered = new Set(Object.values(LAW_ALIASES).filter((v) => ours.has(v)));
  assert.deepEqual([...ours].filter((n) => !covered.has(n)), ["最高人民法院关于审理侵害知识产权民事案件适用惩罚性赔偿的解释"], "废止的那部不进简称表");
  for (const v of covered) assert.ok(names.has(v));
  const one = (t: string) => extractCitations(t).map((c) => [c.law, c.article]);
  assert.deepEqual(one("依据商品房买卖合同解释第二条"), [["最高人民法院关于审理商品房买卖合同纠纷案件适用法律若干问题的解释", 2]]);
  assert.equal(one("依据破产法规定（二）第三十八条").length, 1);
  for (const [text, name] of [
    ["依据破产法规定（二）第三十八条", "企业破产法》若干问题的规定（二）"],
    ["依据企业破产法司法解释（三）第三条", "企业破产法》若干问题的规定（三）"],
    ["按《企业破产法规定二》第三十八条", "企业破产法》若干问题的规定（二）"],
    ["按商品房买卖合同解释第十一条", "商品房买卖合同纠纷"],
    ["按买卖合同解释第二十六条", "审理买卖合同纠纷"],
    ["按保险法解释（三）第一条", "保险法》若干问题的解释（三）"],
    ["按仲裁法司法解释第十二条", "仲裁法》若干问题的解释"],
    ["按婚姻家庭编解释（二）第八条", "婚姻家庭编的解释（二）"],
    ["按民法典侵权责任编解释（一）第一条", "侵权责任编的解释（一）"],
    ["按惩罚性赔偿解释第七条", "民事纠纷案件适用惩罚性赔偿"],
    ["按证券虚假陈述规定第十三条", "虚假陈述侵权民事赔偿"],
    ["按融资租赁合同司法解释第一条", "融资租赁合同纠纷"],
    ["按《道路运输条例》第十条", "道路运输条例"],
  ] as const) {
    const v = verify(text);
    assert.ok(v?.matched_law_name?.includes(name), `${text} → ${v?.matched_law_name}`);
    assert.notEqual(v.state, CitationState.intercepted, `${text}：${v.reasons.join("；")}`);
  }
});

test("已废止的说已废止、给现行出处；没收的说没有收录", () => {
  for (const n of ["中外合资经营企业法", "外资企业法", "中华人民共和国中外合作经营企业法"]) assert.equal(repealedInfo(n)?.by, "《外商投资法》第四十二条", n);
  assert.match(get("外商投资法", 42).text!, /中外合资经营企业法》、《中华人民共和国外资企业法》、《中华人民共和国中外合作经营企业法》同时废止/);
  assert.equal(repealedInfo("最高人民法院关于审理证券市场因虚假陈述引发的民事赔偿案件的若干规定")?.on, "2022-01-22");
  assert.match(get("虚假陈述规定", 35).text!, /因虚假陈述引发的民事赔偿案件的若干规定》同时废止/);
  assert.equal(repealedInfo("保险法"), null);
  assert.equal(get("最高人民法院关于审理仲裁司法审查案件若干问题的规定", 2).reason, "law_not_in_lawdb");
});

test("检索：破产取回、所有权保留的问法找得到新收的条", () => {
  const top = (q: string, n = 3) => lawSearch(lawdb, { query: q, as_of: AS_OF }).articles.slice(0, n).map((a) => `${a.law_name}#${a.article_no}`);
  const has = (q: string, law: RegExp, n = 3) => assert.ok(top(q, n).some((x) => law.test(x)), `${q} → ${top(q, n).join(" | ")}`);
  has("买受人破产 所有权保留 出卖人取回标的物", /企业破产法》若干问题的规定（二）#3[78]/);
  has("破产 债权人主张抵销 管理人异议", /企业破产法》若干问题的规定（二）#4[1-5]/);
  has("管理人解除合同 双方均未履行完毕", /企业破产法》若干问题的规定（二）#34/);
  has("预付卡 退款 店铺闭店", /预付式消费/);
  has("保险人 明确说明义务 免责条款", /保险法》若干问题的解释（二）/);
  has("婚后父母出资购房 离婚 分割", /婚姻家庭编的解释（二）#8/);
  has("逾期交房 解除 商品房买卖合同", /商品房买卖合同纠纷/);
});
