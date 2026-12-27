/** V57 批第六次：会计法、税收征收管理法、商业特许经营信息披露与备案两部办法（来源登记 official-text-collected-2026-12-v57f）。例子全部虚构。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { CitationState } from "@zr-legal/domain";
import { openLawdb } from "@zr-legal/lawdb";
import { citationsVerify } from "../src/tools/tools/citations.ts";
import { lawGetArticle, lawSearch } from "../src/tools/tools/law.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
after(() => lawdb.close());
const AS_OF = "2026-12-24";
type Got = ReturnType<typeof lawGetArticle> & { read_with?: string[] };
const get = (law: string, article: number, as_of = AS_OF): Got => lawGetArticle(lawdb, { law, article, as_of });
const hint = (law: string, article: number): string => (get(law, article).read_with ?? []).join("\n");

type Src = { laws: { law_id: string; law_name: string; versions: { effective: string; source_license_id: string; articles: { no: number; text: string }[] }[] }[] };
const mine = (JSON.parse(readFileSync(repo("content/lawdb/sources/laws.json"), "utf8")) as Src).laws.filter((l) => l.versions[0]!.source_license_id === "official-text-collected-2026-12-v57f");

test("四部按条数与施行日入库；条号连着、没有章节标题和网页尾巴、没有半角标点", () => {
  assert.deepEqual(Object.fromEntries(mine.map((l) => [l.law_id, [l.versions[0]!.articles.length, l.versions[0]!.effective]])), {
    law_accounting: [51, "2024-07-01"],
    law_tax_collection: [94, "2015-04-24"],
    mofcom_franchise_disclosure: [12, "2012-04-01"],
    mofcom_franchise_filing: [21, "2023-12-29"],
  });
  for (const l of mine)
    for (const [i, a] of l.versions[0]!.articles.entries()) {
      const at = `${l.law_name} 第 ${a.no} 条`;
      assert.equal(a.no, i + 1, at);
      assert.match(a.text, /[。；：）]$/, at);
      assert.doesNotMatch(a.text, /[(),;]|【|中国政府网|相关解读|版权所有|[ \t\u3000]{2,}|(^|\n)(第[一二三四五六七八九十]+[章节]|附则)/, at);
    }
});

test("会计法：会计凭证、会计账簿指什么取得到，提示去看公司法查阅的条；现行条号与 2024 年以前的旧条号写明；修正前的时点不给现行文本", () => {
  assert.match(get("会计法", 14).text!, /^会计凭证包括原始凭证和记账凭证。/);
  assert.match(get("会计法", 15).text!, /会计账簿包括总账、明细账、日记账和其他辅助性账簿/);
  assert.match(hint("会计法", 14), /公司法》第五十七条.*第一百一十条/);
  assert.match(get("公司法", 57).text!, /查阅公司会计账簿、会计凭证/);
  assert.match(get("公司法", 110).text!, /会计账簿、会计凭证/);
  assert.match(get("会计法", 41).text!, /隐匿或者故意销毁依法应当保存的会计凭证/);
  assert.match(hint("会计法", 41), /以前是第四十三条、第四十四条/);
  assert.match(hint("会计法", 40), /以前是第四十二条/);
  assert.equal(get("会计法", 41, "2024-06-30").reason, "no_applicable_version");
  assert.equal(get("会计法", 41, "2024-07-01").found, true);
});

test("税收征收管理法：偷税、追征期、先缴税再复议取得到；引的合同法旧条提示去看民法典，提示的条号与库内条文对得上", () => {
  assert.match(get("税收征管法", 63).text!, /是偷税。[\s\S]*百分之五十以上五倍以下的罚款/);
  assert.match(get("税收征收管理法", 52).text!, /三年内[\s\S]*五年[\s\S]*不受前款规定期限的限制/);
  assert.match(get("税收征收管理法", 88).text!, /必须先依照税务机关的纳税决定缴纳或者解缴税款及滞纳金或者提供相应的担保/);
  assert.match(hint("税收征收管理法", 50), /第五百三十五条至第五百三十七条.*第五百三十八条至第五百四十二条/);
  assert.match(get("民法典", 535).text!, /代位行使/);
  assert.match(get("民法典", 538).text!, /撤销债务人的行为/);
  assert.match(hint("税收征收管理法", 63), /刑法》第二百零一条/);
  assert.match(get("刑法", 201).text!, /已受行政处罚的，不予追究刑事责任/);
  assert.match(hint("税收征收管理法", 5), /国税地税机构合并/);
});

test("特许经营两部办法与条例互相指得到；备案办法收的是 2023 年修改后的文本，修改前的时点不给", () => {
  assert.match(get("特许经营信息披露办法", 4).text!, /至少30日，以书面形式/);
  assert.match(get("商业特许经营信息披露管理办法", 5).text!, /（十二）特许经营合同文本/);
  assert.match(get("商业特许经营信息披露管理办法", 9).text!, /被特许人可以解除特许经营合同/);
  assert.match(hint("商业特许经营信息披露管理办法", 9), /第二十三条第三款/);
  assert.match(get("商业特许经营管理条例", 23).text!.split("\n")[2]!, /被特许人可以解除特许经营合同/);
  const filing = get("商业特许经营备案管理办法", 6).text!;
  assert.match(filing, /中国加入或缔结的国际条约另有规定的除外/);
  assert.doesNotMatch(filing, /外商投资企业批准证书/);
  assert.match(get("商业特许经营备案管理办法", 7).text!, /15日内向备案机关申请备案/);
  assert.equal(get("商业特许经营备案管理办法", 6, "2023-12-28").reason, "no_applicable_version");
  for (const [no, re] of [[8, /备案管理办法》第六条至第八条/], [21, /信息披露管理办法》第四条、第八条/], [22, /第五条/], [23, /第九条/]] as const) assert.match(hint("商业特许经营管理条例", no), re, `条例第 ${no} 条`);
});

test("带书名号的引用核得到，超出条数的拦下；常问的话排在前五", () => {
  const v = (text: string) => citationsVerify(lawdb, { text, as_of: AS_OF }).verdicts[0]!;
  for (const [text, name] of [
    ["按《会计法》第十四条", "中华人民共和国会计法"],
    ["按《税收征管法》第六十三条", "中华人民共和国税收征收管理法"],
    ["按《商业特许经营信息披露管理办法》第五条", "商业特许经营信息披露管理办法"],
    ["按《特许经营备案管理办法》第七条", "商业特许经营备案管理办法"],
  ] as const) {
    assert.equal(v(text).matched_law_name, name, text);
    assert.notEqual(v(text).state, CitationState.intercepted, text);
  }
  for (const text of ["《会计法》第五十二条", "《税收征收管理法》第九十五条", "《商业特许经营信息披露管理办法》第十三条"]) assert.equal(v(text).state, CitationState.intercepted, text);
  const top = (q: string) => lawSearch(lawdb, { query: q, as_of: AS_OF }).articles.slice(0, 5).map((a) => `${a.law_name}#${a.article_no}`);
  for (const [q, want] of [
    ["会计凭证 原始凭证 记账凭证", "中华人民共和国会计法#14"],
    ["偷税 罚款 百分之五十", "中华人民共和国税收征收管理法#63"],
    ["税务机关 追征期 三年 五年", "中华人民共和国税收征收管理法#52"],
    ["特许人 信息披露 提前三十日", "商业特许经营信息披露管理办法#4"],
  ] as const) assert.ok(top(q).includes(want), `${q} → ${top(q).join(" / ")}`);
});
