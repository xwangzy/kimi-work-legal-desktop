/** “数据库”页的输入解析与结果归类（名称、案号都是虚构的）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPANY_CHECK_IDS, planCalls, buildFetchPlan, requestFromToolArgs, validateResearchRequest } from "@zr-legal/research-contract";
import { readdirSync, readFileSync } from "node:fs";
import { sourcesOfSkill } from "../src/lib/method-catalog.ts";
import { lookupOf } from "../src/lib/cite-groups.ts";
import { buildAsk, caseCopy, cellText, CHECK_GROUPS, CHECK_SETS, columnsOf, groupRecords, lawCopy, overview, parseLawRefs, riskyValue, type AskRecord } from "../src/lib/research-ask.ts";

const refs = (t: string) => parseLawRefs(t).refs.map((r) => `${r.law}|${r.article}`);
test("法条：律师随手的几种写法都认得，写了条号没写法名的沿用前一个", () => {
  assert.deepEqual(refs("民法典第585条、第586条"), ["民法典|第五百八十五条", "民法典|第五百八十六条"]);
  assert.deepEqual(refs("《公司法》第十六条第二款；民事诉讼法 第64条"), ["公司法|第十六条", "民事诉讼法|第六十四条"]);
  assert.deepEqual(refs("《民法典》585"), ["民法典|第五百八十五条"]);
  assert.deepEqual(refs("最高人民法院关于审理买卖合同纠纷案件适用法律问题的解释第十八条"), ["最高人民法院关于审理买卖合同纠纷案件适用法律问题的解释|第十八条"]);
  assert.deepEqual(refs("刑法第一百三十三条之一和刑事诉讼法第十六条"), ["刑法|第一百三十三条之一", "刑事诉讼法|第十六条"]);
  assert.deepEqual(refs("民法典第585条\n民法典第五百八十五条"), ["民法典|第五百八十五条"]);
  assert.deepEqual(parseLawRefs("违约金怎么算").bad, ["违约金怎么算"]);
});

const company = (text: string, checks = CHECK_SETS[0]!.checks) => buildAsk({ kind: "company", text, checks, purpose: "contract_review" });
test("企业：全称或信用代码才放行；个人、简称写明为什么不能查", () => {
  assert.deepEqual((company("云州启明装备有限公司\n91440101231245152Y").request as any).subjects, [{ name: "云州启明装备有限公司" }, { credit_code: "91440101231245152Y" }]);
  assert.match(company("张三").need!, /个人不能查/);
  assert.match(company("甲有限公司甲有限公司\n乙科技有限公司\n丙科技有限公司\n丁科技有限公司").need!, /一次最多 3 家/);
  assert.match(company("云州启明装备有限公司", []).need!, /选要查哪几项/);
  assert.deepEqual(company("  "), { request: null, need: null });
});

test("四种查询拼出来的请求内核都收", () => {
  const ok = (r: unknown) => validateResearchRequest(requestFromToolArgs(r));
  for (const s of CHECK_SETS) assert.equal(ok(buildAsk({ kind: "company", text: "云州启明装备有限公司", checks: s.checks, purpose: s.purpose }).request).ok, true, s.label);
  for (const [kind, text] of [["law", "民法典第585条"], ["caseno", "(2023) 虚02民终55号"], ["case", "买卖合同 质量异议期"]] as const) assert.equal(ok(buildAsk({ kind, text, checks: [], purpose: "legal_research" }).request).ok, true, kind);
  assert.match(buildAsk({ kind: "caseno", text: "民终55号", checks: [], purpose: "legal_research" }).need!, /不像案号/);
});

test("检查项分组不漏不重；配好的组合都不超过接口次数上限", () => {
  const all = CHECK_GROUPS.flatMap((g) => g.checks);
  assert.deepEqual([...all].sort(), [...COMPANY_CHECK_IDS].sort());
  for (const s of CHECK_SETS) {
    const v = validateResearchRequest(requestFromToolArgs({ purpose: s.purpose, subjects: [{ name: "云州启明装备有限公司" }], checks: s.checks }));
    assert.ok(v.ok && planCalls(buildFetchPlan(v.request, ["tianyancha"])).tianyancha <= 100, s.label);
  }
});

const rec = (o: Partial<AskRecord>): AskRecord => ({ id: "R1", source: "tianyancha", api: "工商信息-企业股东", kind: "shareholder", status: "ok", params: { 企业: "甲公司" }, items: [{}], more: false, url: null, retrieved_at: "", cite: "", ...o });
test("结果：按企业、法条、案例归类；没查到的合成一行；同一案号在一个库查到就不再列“没查到”", () => {
  const s = groupRecords([
    rec({ api: "企业搜索（核准全称）", params: { search_keyword: "甲公司" } }),
    rec({}),
    rec({ api: "经营风险-经营异常", status: "empty", items: [] }),
    rec({ source: "yuandian_law", kind: "law", params: { 法规: "民法典", 条号: "第九千条" }, status: "empty", items: [] }),
    rec({ source: "yuandian_law", kind: "case", params: { 案号: "（2023）虚02民终55号", 案例库: "普通" }, status: "empty", items: [] }),
    rec({ source: "yuandian_law", kind: "case", params: { 案号: "（2023）虚02民终55号", 案例库: "权威" } }),
  ]);
  assert.deepEqual(s.map((x) => [x.title, x.records.length, x.empty]), [["甲公司", 1, ["经营异常"]], ["法条", 0, ["《民法典》第九千条"]], ["案例", 1, []]]);
});

test("同一项的几页接成一张表；整列都是被查企业的不占列；金额有千分位；一眼能看到各项条数", () => {
  const page = (id: string, n: number, more: boolean) => rec({ id, api: "司法风险-失信人", kind: "dishonest", items: Array.from({ length: n }, (_, i) => ({ 案号: `（2026）虚01执${i}号`, 失信被执行人: "甲公司", "涉及金额（元）": "100000000", 备注: "" })), more });
  const [s] = groupRecords([rec({ id: "R0", api: "工商信息-企业基本信息", items: [{ 登记状态: "存续" }] }), page("R1", 20, false), page("R2", 20, true)]);
  assert.deepEqual(overview(s!).map((o) => `${o.label} ${o.value} ${o.bad}`), ["登记状态 存续 false", "失信被执行人 40+ true"]);
  assert.deepEqual(columnsOf(s!.records[1]!.items, "甲公司"), ["案号", "涉及金额（元）"]);
  assert.deepEqual([cellText("涉及金额（元）", "100000000"), cellText("曾用名", "云州甲公司;"), cellText("经营范围", "设备销售。^")], ["100,000,000", "云州甲公司", "设备销售。"]);
});

test("没有同名企业：写明没查，列出名称相近的，不留空白；一家也没有同样写明", () => {
  const near = [{ 企业名称: "云州启明装备制造有限公司", 匹配方式: "公司名称匹配" }, { 企业名称: "某酒业有限公司", 匹配方式: "地址信息匹配" }];
  const s = groupRecords([rec({ api: "企业搜索（核准全称）", params: { search_keyword: "云州启明装备有限公司" }, items: near })]);
  assert.deepEqual([s[0]!.title, s[0]!.near!.map((x) => x.企业名称)], ["云州启明装备有限公司", ["云州启明装备制造有限公司"]]);
  assert.deepEqual(groupRecords([rec({ api: "企业搜索（核准全称）", params: { search_keyword: "甲公司" }, status: "empty", items: [] })])[0]!.near, []);
  // 用信用代码查的，搜索词是代码，记录里写的是名称
  assert.equal(groupRecords([rec({ api: "企业搜索（核准全称）", params: { search_keyword: "91440101231245152Y" } }), rec({ params: { 企业: "甲公司", 统一社会信用代码: "91440101231245152Y" } })])[0]!.title, "甲公司");
});

test("复制的写法能直接用；注销、失效、未履行标出来", () => {
  assert.equal(lawCopy({ 法规名称: "中华人民共和国民法典", 条号: "第五百八十五条", 条文: "第一款。 \n 第二款。" }), "《民法典》第五百八十五条：第一款。\n第二款。");
  assert.equal(caseCopy({ 法院: "云州市中级人民法院", 案号: "（2023）虚02民终55号", 标题: "甲诉乙案", 裁判日期: "2023-08-09" }), "云州市中级人民法院（2023）虚02民终55号，甲诉乙案（2023-08-09）");
  assert.deepEqual([riskyValue("登记状态", "注销"), riskyValue("登记状态", "存续"), riskyValue("时效性", "已被修改"), riskyValue("履行情况", "全部未履行")], [true, false, true, true]);
});

test("引用一键核对：同一条只问一次；超出一次上限的留到下一次；没有可核的不出现", () => {
  const law = (n: number) => ({ raw: "x", kind: "outside" as const, reason: null, ask: { law: "云州办法", article: `第${n}条` } });
  const no = { raw: "y", kind: "case" as const, reason: null, ask: { case_no: "（2023）虚02民终55号" } };
  const r = lookupOf([law(1), law(1), no, { raw: "z", kind: "outside", reason: null }])!;
  assert.deepEqual([r.request, r.count, r.rest], [{ purpose: "legal_research", articles: [{ law: "云州办法", article: "第1条" }], case_numbers: ["（2023）虚02民终55号"] }, 2, 0]);
  assert.equal(lookupOf(Array.from({ length: 23 }, (_, i) => law(i + 1)))!.rest, 3);
  assert.equal(lookupOf([{ raw: "z", kind: "outside", reason: null }]), null);
});

test("技能页标的数据库与方法正文一致：正文里能用检索工具的才标，点名天眼查的标天眼查", () => {
  const dir = new URL("../../../content/skills/", import.meta.url);
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    let text = "";
    try {
      text = readFileSync(new URL(`${d.name}/SKILL.md`, dir), "utf8");
    } catch {
      continue;
    }
    const mine = sourcesOfSkill(d.name);
    assert.equal(mine.length > 0, text.includes("research.start"), d.name);
    assert.equal(mine.includes("tianyancha"), text.includes("天眼查"), d.name);
  }
});
