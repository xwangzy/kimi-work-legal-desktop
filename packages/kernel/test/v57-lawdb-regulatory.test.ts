/** V57 批第三次：监管应对与合规类 10 部（来源登记 official-text-collected-2026-12-v57c）。律师会问的话能查到那一条；简称、不带书名号的写法归到对的法。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { CitationState } from "@zr-legal/domain";
import { openLawdb } from "@zr-legal/lawdb";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle, lawSearch } from "../src/tools/tools/law.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const AS_OF = "2026-12-24";

test("监管应对常问的话，对应条文排在前五", () => {
  const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
  try {
    const top = (q: string) => lawSearch(lawdb, { query: q, as_of: AS_OF }).articles.slice(0, 5).map((a) => `${a.law_name}#${a.article_no}`);
    const cases: [string, string[]][] = [
      ["广告不得使用国家级最高级最佳等用语", ["中华人民共和国广告法#9", "广告绝对化用语执法指南#2"]],
      ["绝对化用语首次违法及时改正可不予处罚", ["广告绝对化用语执法指南#9"]],
      ["绝对化用语 初次 危害后果轻微 及时改正 不予行政处罚", ["广告绝对化用语执法指南#9", "中华人民共和国行政处罚法#33"]],
      ["收到听证告知书后几天内要提出听证", ["市场监督管理行政处罚听证办法#7", "中华人民共和国行政处罚法#64"]],
      ["行政处罚听证 期限", ["市场监督管理行政处罚听证办法#7"]],
      ["较大数额罚款 听证", ["市场监督管理行政处罚听证办法#5", "中华人民共和国行政处罚法#63"]],
      ["立案之日起九十日作出处理决定", ["市场监督管理行政处罚程序规定#64", "中华人民共和国行政处罚法#60"]],
      ["电商平台对平台内经营者侵权的责任", ["中华人民共和国电子商务法#38", "中华人民共和国电子商务法#45"]],
      ["自动续费 提醒", ["网络交易监督管理办法#18"]],
      ["弹出广告 一键关闭", ["互联网广告管理办法#10", "中华人民共和国广告法#44"]],
      ["低价倾销", ["中华人民共和国价格法#14"]],
      ["食安法 惩罚性赔偿", ["中华人民共和国食品安全法#148"]],
      ["网安法 等级保护", ["中华人民共和国网络安全法#23"]],
    ];
    for (const [q, want] of cases) for (const w of want) assert.ok(top(q).includes(w), `${q} → ${top(q).join(" / ")}（缺 ${w}）`);
  } finally {
    lawdb.close();
  }
});

test("简称与不带书名号的写法归到对的法；超出条数的拦截；网络安全法施行前的时点不给新条号", () => {
  const x = (t: string) => extractCitations(t).map((c) => [c.law, c.article]);
  // 指南的条号不归到前面刚提到的广告法
  assert.deepEqual(x("依据广告法第九条，并参照绝对化用语执法指南第十条"), [["广告法", 9], ["广告绝对化用语执法指南", 10]]);
  const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
  try {
    for (const [law, article, needle] of [
      ["绝对化用语执法指南", 9, "可以不予行政处罚"],
      ["市场监管行政处罚程序规定", 64, "九十日内作出处理决定"],
      ["市场监管行政处罚听证办法", 7, "五个工作日内提出"],
      ["电商法", 38, "承担连带责任"],
      ["网安法", 23, "网络安全等级保护制度"],
      ["食安法", 148, "价款十倍或者损失三倍"],
    ] as const) {
      const r = lawGetArticle(lawdb, { law, article, as_of: AS_OF });
      assert.equal(r.found, true, law);
      assert.ok(r.text!.includes(needle), `${law} 第 ${article} 条：${r.text}`);
      assert.equal(r.source_license_id, "official-text-collected-2026-12-v57c");
    }
    const state = (text: string) => citationsVerify(lawdb, { text, as_of: AS_OF }).verdicts[0]!.state;
    for (const t of ["《广告法》第五十七条", "《市场监督管理行政处罚程序规定》第八十七条", "《广告绝对化用语执法指南》第十二条"]) assert.notEqual(state(t), CitationState.intercepted, t);
    for (const t of ["《广告法》第七十五条", "《市场监督管理行政处罚程序规定》第八十八条", "《广告绝对化用语执法指南》第十三条"]) assert.equal(state(t), CitationState.intercepted, t);
    assert.equal(lawGetArticle(lawdb, { law: "网络安全法", article: 23, as_of: "2025-12-31" }).reason, "no_applicable_version");
  } finally {
    lawdb.close();
  }
});
