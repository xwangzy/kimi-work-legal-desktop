/** V57 批第四次：刑法（含“之一”类条文与罪名）、商业秘密与知识产权三部解释、软件条例、公司法 2018 年文本、民间借贷适用范围批复（来源登记 official-text-collected-2026-12-v57d）。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { CitationState } from "@zr-legal/domain";
import { openLawdb } from "@zr-legal/lawdb";
import { MUST_CHECK_TOPICS } from "../src/services/must-check-topics.ts";
import { reasonText } from "../src/services/artifact-citations.ts";
import { lawExcerptLines, lawRefsIn } from "../src/services/independent-review.ts";
import { checkStatuteQuotes } from "../src/services/statute-quote-check.ts";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle, lawSearch } from "../src/tools/tools/law.ts";
import { repealedInfo } from "../src/tools/tools/law-names.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
after(() => lawdb.close());
const AS_OF = "2026-12-24";
type Got = ReturnType<typeof lawGetArticle> & { read_with?: string[]; whole_text?: boolean };
const get = (law: string, article: number | string, as_of = AS_OF): Got => lawGetArticle(lawdb, { law, article, as_of });
const verify = (text: string, as_of = AS_OF) => citationsVerify(lawdb, { text, as_of }).verdicts[0]!;

test("刑法：第二百一十九条、之一、第二百二十条各取各的原文；主条不夹带“之一”，另行给出", () => {
  const main = get("刑法", 219);
  assert.equal(main.found, true);
  assert.match(main.text!, /^有下列侵犯商业秘密行为之一，情节严重的/);
  assert.doesNotMatch(main.text!, /为境外的机构/);
  assert.deepEqual(main.sub_articles?.map((x) => x.article), ["第二百一十九条之一"]);
  assert.match(main.sub_articles![0]!.text, /^为境外的机构、组织、人员窃取、刺探、收买、非法提供商业秘密的/);
  assert.equal(main.source_license_id, "official-text-collected-2026-12-v57d");
  assert.match(main.read_with!.join("\n"), /修正案（十一）》修改，2021-03-01 起施行.*第十二条/);
  for (const a of ["第二百一十九条之一", "第219条之一"]) {
    const s = get("中华人民共和国刑法", a);
    assert.equal(s.article, "第二百一十九条之一");
    assert.equal(s.text, main.sub_articles![0]!.text);
    assert.equal(s.sub_articles, undefined);
    assert.match(s.read_with!.join("\n"), /第二百一十九条之一由.*增设/);
  }
  assert.match(get("刑法", "第二百二十条").text!, /单位犯本节第二百一十三条至第二百一十九条之一规定之罪的/);
  assert.match(get("刑法", "第一百三十三条之二").text!, /公共交通工具/);
});

test("刑法：没有的“之一”、删去的条、超出条数的各说各的；没收的法说没有收录", () => {
  const none = get("刑法", "第二百二十条之一");
  assert.deepEqual([none.found, none.reason], [false, "article_not_exist"]);
  assert.match(none.note, /没有“第二百二十条之一”/);
  const gone = get("刑法", 199);
  assert.deepEqual([gone.found, gone.reason, gone.deleted, gone.text], [false, "article_not_exist", true, undefined]);
  assert.equal(get("刑法", 453).reason, "article_not_exist");
  // 施行日以前、正文没收、库里没有这部法：都不说成“没有这一条”
  assert.equal(get("刑法", 219, "2020-06-01").reason, "no_applicable_version");
  assert.equal(get("网络数据安全管理条例", "第十条之一").reason, "text_not_collected");
  assert.equal(get("反有组织犯罪法", "第十条之一").reason, "law_not_in_lawdb");
});

test("引用核验：“之一”按它自己的正文核款项；没有的、删去的拦截并说清楚；引号里的条文对得上“之一”的原文", () => {
  assert.deepEqual(extractCitations("涉嫌刑法第二百一十九条之一、第二百二十条").map((c) => [c.law, c.article, c.suffix ?? null]), [["刑法", 219, "之一"], ["刑法", 220, null]]);
  const ok = verify("《刑法》第二百一十九条之一");
  assert.equal(ok.state, CitationState.supportPending);
  assert.ok(!ok.reasons.some((r) => /unchecked/.test(r)), ok.reasons.join("|"));
  assert.equal(verify("《刑法》第一百三十三条之一第二款").state, CitationState.supportPending);
  assert.match(verify("《刑法》第二百一十九条之一第三款").reasons[0]!, /^paragraph_out_of_range:/);
  const none = verify("《刑法》第二百二十条之一");
  assert.equal(none.state, CitationState.intercepted);
  assert.equal(reasonText(none), "《中华人民共和国刑法》2024-03-01 起施行的版本没有第二百二十条之一：请核对条号");
  assert.equal(reasonText(verify("《刑法》第一百九十九条")), "《中华人民共和国刑法》第一百九十九条已经删去：请核对条号");
  // 修正案自己的条号不归到刑法
  assert.ok(!extractCitations("《中华人民共和国刑法修正案（十一）》第二十三条").some((c) => /刑法$/.test(c.law)));
  const doc = (text: string) => [{ filename: "意见.docx", kind: "docx", text, paragraphs: [{ where: "第 1 段", text }] }] as never;
  const src = get("刑法", "第二百一十九条之一").text!;
  assert.deepEqual(checkStatuteQuotes(lawdb, doc(`《刑法》第二百一十九条之一规定：“${src}”`)), []);
  assert.equal(checkStatuteQuotes(lawdb, doc(`《刑法》第二百一十九条之一规定：“${src.replace("刺探、", "")}”`)).length, 1);
});

test("按罪名、按意思都能找到刑法条文；写明“之一”的直接出那一条；复核拿到主条时连“之一”一起给", () => {
  const top = (q: string, n = 5) => lawSearch(lawdb, { query: q, as_of: AS_OF }).articles.slice(0, n).map((a) => `${a.law_name.replace("中华人民共和国", "")}${(a as { article?: string }).article ?? `第${a.article_no}条`}`);
  for (const [q, want] of [
    ["职务侵占罪", "刑法第271条"],
    ["合同诈骗罪", "刑法第224条"],
    ["拒不支付劳动报酬罪", "刑法第二百七十六条之一"],
    ["刑法 帮助信息网络犯罪活动罪", "刑法第二百八十七条之二"],
    ["侵犯商业秘密罪", "刑法第219条"],
    ["为境外 窃取 商业秘密", "刑法第二百一十九条之一"],
  ] as const) assert.ok(top(q).includes(want), `${q} → ${top(q).join(" / ")}`);
  assert.deepEqual(top("刑法第二百一十九条之一"), ["刑法第二百一十九条之一"]);
  assert.deepEqual(top("刑法第二百一十九条"), ["刑法第219条"]);
  assert.match(lawExcerptLines(lawdb, [{ law: "刑法", article: 219 }], AS_OF).join("\n"), /第二百一十九条之一　为境外的机构/);
  assert.match(lawExcerptLines(lawdb, [{ law: "刑法", article: 199 }], AS_OF).join("\n"), /这一条已经删去/);
});

test("商业秘密、知识产权刑事、著作权、软件条例：简称取得到关键条；旧条号有提示；旧解释说已废止", () => {
  for (const [law, article, needle] of [
    ["商业秘密规定", 5, "相应保密措施"],
    ["商业秘密司法解释", 14, "反向工程"],
    ["知识产权刑事解释", 17, "商业秘密"],
    ["侵犯知识产权刑事案件解释", 31, "同时废止"],
    ["著作权司法解释", 24, "合理开支"],
    ["软件保护条例", 11, "由受托人享有"],
  ] as const) {
    const r = get(law, article);
    assert.equal(r.found, true, law);
    assert.ok(r.text!.includes(needle), `${law} 第 ${article} 条：${r.text}`);
  }
  assert.match(get("商业秘密规定", 1).read_with!.join("\n"), /对应第十条第四款/);
  assert.match(get("计算机软件保护条例", 25).read_with!.join("\n"), /对应第五十四条/);
  assert.deepEqual(extractCitations("参照商业秘密规定第七条、计算机软件保护条例第十一条").map((c) => [c.law, c.article]), [["最高人民法院关于审理侵犯商业秘密民事案件适用法律若干问题的规定", 7], ["计算机软件保护条例", 11]]);
  for (const n of ["", "（二）", "（三）"]) assert.equal(repealedInfo(`最高人民法院、最高人民检察院关于办理侵犯知识产权刑事案件具体应用法律若干问题的解释${n}`)?.on, "2025-04-26");
  assert.equal(repealedInfo("知识产权刑事解释"), null);
});

test("公司法：2024-06-10 取 2018 年文本第十六条，2024-07-01 起取现行第十五条；法名里写了版本的取那一版", () => {
  const old = get("公司法", 16, "2024-06-10");
  assert.deepEqual([old.lsv_id, old.effective, old.superseded], ["lsv_company_2018", "2018-10-26", "2024-07-01"]);
  assert.match(old.text!, /^公司向其他企业投资或者为他人提供担保，依照公司章程的规定，由董事会或者股东会、股东大会决议/);
  assert.match(old.version_change!, /本条内容改在第 15 条/);
  assert.equal(get("公司法", 16, "2024-06-30").lsv_id, "lsv_company_2018");
  const now = get("公司法", 15, "2024-07-01");
  assert.equal(now.lsv_id, "lsv_company_2023");
  assert.match(now.text!, /^公司向其他企业投资或者为他人提供担保，按照公司章程的规定，由董事会或者股东会决议/);
  // 不给时点：写了版本的取那一版，没写的取现行；库里没有的版本直说
  assert.equal(lawGetArticle(lawdb, { law: "公司法（2018年修正）", article: 16 }).text, old.text);
  assert.equal(lawGetArticle(lawdb, { law: "公司法", article: 15 }).text, now.text);
  const none = lawGetArticle(lawdb, { law: "公司法（2013年修正）", article: 16 });
  assert.deepEqual([none.found, none.reason], [false, "no_applicable_version"]);
  assert.match(none.note, /没有“2013年修正”这一版/);
  assert.equal(get("公司法", 16, "2018-10-25").reason, "no_applicable_version");
  // 引用：按担保函出具的时点核第十六条；新法里第十六条讲的是职工保护
  assert.equal(verify("《公司法》第十六条第二款", "2024-06-10").lsv_id, "lsv_company_2018");
  assert.equal(verify("《公司法》第二百一十九条", "2024-06-10").state, CitationState.intercepted);
  assert.match(lawSearch(lawdb, { query: "公司法 担保 股东会 决议", as_of: "2024-06-10" }).articles.map((a) => `${a.lsv_id}#${a.article_no}`).join(" "), /lsv_company_2018#16/);
  // 复核拿到的是文书所引那一版的原文，不是同条号的现行条文；没收的版本直说
  const seen = (t: string) => lawExcerptLines(lawdb, lawRefsIn([t]), AS_OF).join("\n");
  assert.match(seen("依据《公司法》（2018年修正）第十六条第二款"), /^【《公司法》第十六条】（2018-10-26 起施行的版本）\n公司向其他企业投资/);
  assert.doesNotMatch(seen("依据《公司法》（2018年修正）第十六条第二款"), /职工/);
  assert.deepEqual(lawRefsIn(["《公司法》（2018年修正）第十六条、第二十条，现行《公司法》第十五条"]), [{ law: "公司法（2018年修正）", article: 16 }, { law: "公司法（2018年修正）", article: 20 }, { law: "公司法", article: 15 }]);
  assert.match(seen("依据《民事诉讼法》（2021年修正）第二百六十条"), /“2021年修正”的文本，本机法规库没有收录这一版/);
  // 时间效力规定另有安排的条，提示在条文上
  assert.match(get("公司法", 71, "2024-06-10").read_with!.join("\n"), /第一条第二款第四项规定适用现行公司法第八十四条第二款/);
});

test("2018 年文本与现行文本的条号对应：两头的条都在，主题不重复", () => {
  const rows = lawdb.getRenumbering("law_company", "lsv_company_2018", "lsv_company_2023");
  assert.equal(rows.length, 48);
  for (const r of rows) assert.ok(lawdb.getArticle("lsv_company_2018", r.from_article) && lawdb.getArticle("lsv_company_2023", r.to_article), r.topic);
});

test("小额贷款公司放贷：批复取得到、不分条；民间借贷规定第一条提示去看；借款类事项的必查清单里有它", () => {
  const r = get("法释〔2020〕27号", 1);
  assert.equal(r.found, true);
  assert.equal(r.whole_text, true);
  assert.match(r.text!, /小额贷款公司、融资担保公司.*不适用新民间借贷司法解释/);
  assert.equal(get("民间借贷适用范围批复", 1).text, r.text);
  assert.match(get("民间借贷规定", 1).read_with!.join("\n"), /小额贷款公司.*法释〔2020〕27号/);
  assert.ok(lawSearch(lawdb, { query: "小额贷款公司 民间借贷", as_of: AS_OF }).articles.slice(0, 3).some((a) => /适用范围问题的批复/.test(a.law_name)));
  assert.ok(MUST_CHECK_TOPICS.find((t) => t.id === "loan")!.laws.some(([law]) => law === r.law_name));
});

test("将被新版替代的法：复核人看到的原文写明哪天起换新版、新版库里也有；没有新版的照旧", () => {
  const line = (law: string, article: number, asOf: string): string => lawExcerptLines(lawdb, [{ law, article }], asOf)[0]!;
  assert.match(line("商标法", 57, "2026-12-24"), /^【《商标法》第五十七条】（2019-11-01 起施行的版本，2027-01-01 起不再适用、改用新修订的版本，新版本机法规库也已收录）\n/);
  assert.match(line("商标法", 57, "2027-02-01"), /（2027-01-01 起施行的版本）\n/);
  assert.match(line("民法典", 577, "2026-12-24"), /（2021-01-01 起施行的版本）\n/);
});
