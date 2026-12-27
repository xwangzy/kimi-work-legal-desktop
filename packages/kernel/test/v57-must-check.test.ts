/** V57（D-821）这类事情必查的规定：每一条都在随包法规库里、写的理由与原文对得上；认得出、不乱认；交给起草与复核的两份。例子全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { MUST_CHECK_TOPICS } from "../src/services/must-check-topics.ts";
import { ARTICLES_MAX, lawPoints, mustCheckForDraft, mustCheckForReview, mustCheckOf, topicsOf } from "../src/services/must-check.ts";
import { lawExcerptLines } from "../src/services/independent-review.ts";
import { LAWDB_SHIPPED } from "./helpers.ts";

const pub = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/keys/content-signing-dev.pub.json", import.meta.url)), "utf8")).publicKeyPem;
const lawdb = openLawdb(LAWDB_SHIPPED, { expectedSignerPubPem: pub });
const AS_OF = "2026-12-24";
const lines = (as_of = AS_OF) => (points: readonly { law: string; article: number }[]): string[] => lawExcerptLines(lawdb, [...points], as_of);
const ids = (goal: string, ...texts: string[]): string[] => topicsOf(goal, texts.map((text, i) => ({ filename: `材料${i + 1}.docx`, text }))).map((t) => t.id);

test("每一类的每一条都在随包法规库里、当前有效；编号不重、词能认", () => {
  assert.equal(new Set(MUST_CHECK_TOPICS.map((t) => t.id)).size, MUST_CHECK_TOPICS.length);
  for (const t of MUST_CHECK_TOPICS) {
    assert.ok(t.when.global, t.id);
    assert.ok(t.notes.length > 0, t.id);
    for (const [law, articles] of t.laws)
      for (const no of articles) {
        const [line] = lines()([{ law, article: no }]);
        assert.match(line ?? "", /^【《.+》第.+条】（.+起施行的版本[^）]*）\n[\s\S]{15,}/, `${t.id}：${law} 第 ${no} 条取不到原文：${line?.slice(0, 80)}`);
      }
  }
});

test("要紧的几条，说明与原文对得上（改了法规库、条号挪了位会在这里失败）", () => {
  const JG2 = "最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（二）";
  const want: [string, number, RegExp][] = [
    ["最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）", 27, /对付款时间没有约定或者约定不明/],
    [JG2, 16, /未通知承包人修复/],
    ["最高人民法院关于适用《中华人民共和国民法典》有关担保制度的解释", 68, /折价或者以拍卖、变卖/],
    ["最高人民法院关于适用《中华人民共和国民法典》合同编通则若干问题的解释", 28, /期限届满前达成以物抵债协议/],
    ["中华人民共和国民法典", 693, /保证人不再承担保证责任/],
    ["中华人民共和国民法典", 564, /一年内不行使/],
    ["中华人民共和国民法典", 588, /选择适用违约金或者定金/],
    ["中华人民共和国著作权法", 19, /著作权属于受托人/],
    ["中华人民共和国著作权法", 54, /五百元以上五百万元以下/],
    ["最高人民法院关于审理著作权民事纠纷案件适用法律若干问题的解释", 23, /确定赔偿数额/],
    ["最高人民法院关于审理著作权民事纠纷案件适用法律若干问题的解释", 24, /合理开支/],
    ["计算机软件保护条例", 11, /著作权由受托人享有/],
    ["最高人民法院关于新民间借贷司法解释适用范围问题的批复", 1, /不适用新民间借贷司法解释/],
    ["广告绝对化用语执法指南", 10, /应当依法不予行政处罚/],
    ["市场监督管理行政处罚程序规定", 57, /五个工作日/],
    ["中华人民共和国行政处罚法", 64, /听证公开举行/],
    ["人工智能生成合成内容标识办法", 9, /不少于六个月/],
    ["企业职工带薪年休假实施办法", 12, /不足1整天/],
    ["职工带薪年休假条例", 3, /已满10年不满20年/],
    ["最高人民法院关于审理劳动争议案件适用法律问题的解释（一）", 47, /起诉前用人单位已经补正/],
    ["最高人民法院关于审理劳动争议案件适用法律问题的解释（二）", 20, /仲裁时效抗辩的，人民法院不予支持/],
    ["最高人民法院关于民事执行中变更、追加当事人若干问题的规定", 32, /十五日内/],
    ["最高人民法院关于人民法院办理财产保全案件若干问题的规定", 18, /届满七日前/],
    ["中华人民共和国企业破产法", 18, /二个月内未通知[\s\S]*三十日内未答复/],
    ["中华人民共和国企业破产法", 53, /损害赔偿请求权申报债权/],
    ["最高人民法院关于适用《中华人民共和国企业破产法》若干问题的规定（二）", 37, /视为到期[\s\S]*百分之七十五以上/],
    ["最高人民法院关于适用《中华人民共和国企业破产法》若干问题的规定（二）", 38, /返还已支付价款[\s\S]*价值明显减少/],
    ["最高人民法院关于适用《中华人民共和国企业破产法》若干问题的规定（二）", 42, /三个月内向人民法院提起诉讼/],
    ["最高人民法院关于适用《中华人民共和国企业破产法》若干问题的规定（三）", 8, /十五日内/],
    ["最高人民法院关于适用《中华人民共和国民法典》有关担保制度的解释", 22, /停止计息/],
    ["最高人民法院关于适用《中华人民共和国民法典》有关担保制度的解释", 67, /参照本解释第五十四条/],
    ["中华人民共和国公司法", 57, /十五日内书面答复/],
    ["最高人民法院关于适用《中华人民共和国公司法》若干问题的规定（四）", 8, /实质性竞争关系/],
  ];
  for (const [law, no, re] of want) assert.match(lines()([{ law, article: no }])[0]!, re, `${law} 第 ${no} 条`);
});

test("按委托与材料认类别：该认的认出来，顺带提一句的不认", () => {
  assert.ok(ids("请起草答辩状，把到底该付多少算清楚。", "甲乙双方签订装修工程施工合同，承包人完成施工，发包人未付工程款。质保金百分之三。").includes("construction"));
  assert.ok(ids("请起草劳动仲裁答辩书。", "申请人要求支付未休年休假工资；年休假从未安排；员工年休假登记表。").includes("annual-leave"), "专属的词反复出现就算");
  const pledge = ids("客户能不能直接拿走股权，要不要承担出资责任？股东把股权过户到客户名下作担保，约定到期不还就归客户所有。");
  assert.ok(pledge.includes("security-transfer") && pledge.includes("shareholder-enforcement"), pledge.join());
  assert.ok(ids("收到听证告知书，要不要申请听证？", "依据《广告法》，商品页面广告使用“销量第一”，广告费用无法计算。").includes("advertising"));
  assert.deepEqual(ids("帮我把这封邮件改得客气一点。", "附件里提了一次违约金。"), []);
  assert.ok(ids("请对照新规出一份整改清单。", "公司用 AI 生成海报，未加显式标识；AI生成的文章；生成合成内容。").includes("ai-label"));
  // 破产（第八轮律师评审）：条款在合同里只写一次也认；已经进了破产，不再给“怎么催款”那一类；没有破产的买卖合同不谈破产里取回
  const claim = "受理某某公司破产清算，指定管理人。需方付清该批货款之前，该批货物的所有权归供方。法定代表人承担连带责任保证，保证期间两年。货款逾期付款违约金。";
  assert.deepEqual(ids("请写债权申报书和债权计算表。", claim).sort(), ["bankruptcy-claim", "bankruptcy-goods", "guarantee"]);
  const sale = ids("请审查这份买卖合同。", "货款逾期付款违约金。需方付清货款之前，货物所有权归供方。");
  assert.ok(sale.includes("payment") && !sale.some((x) => x.startsWith("bankruptcy")), sale.join());
  assert.deepEqual(ids("请写给股东的回函，把能给的、不能给的分清楚。", "查阅会计账簿、会计凭证；查阅章程。"), ["shareholder-inspection"]);
  assert.ok(topicsOf("违约金 解除合同 定金 工程款 保证人 租赁合同 股权转让 借条 竞业限制", []).length <= 4);
});

test("各类轮流取条文：名额不够时不会整类丢掉；重复的只取一次", () => {
  const topics = MUST_CHECK_TOPICS.filter((t) => ["construction", "payment", "rescission", "quality"].includes(t.id));
  const got = lawPoints(topics, 24);
  assert.equal(got.length, 24);
  assert.equal(new Set(got.map((x) => `${x.law}|${x.article}`)).size, got.length);
  for (const t of topics) assert.ok(got.some((g) => t.laws.some(([l, a]) => l === g.law && a.includes(g.article))), t.id);
});

test("交给起草的一份：讲明不是律师的要求；当时还没施行的条文不给", () => {
  const goal = "请起草答辩状：施工合同没约定付款时间，对方要求先付修复费。";
  const now = mustCheckForDraft(mustCheckOf(goal, [], lines()));
  assert.match(now, /^【这类事情必查】.*不是律师的要求/);
  assert.match(now, /第二十七条】/);
  assert.match(now, /未通知承包人修复/);
  const before = mustCheckForDraft(mustCheckOf(goal, [], lines("2026-01-10")));
  assert.doesNotMatch(before, /未通知承包人修复/, "解释（二）2026-06-30 才施行");
  assert.equal(mustCheckForDraft(mustCheckOf("帮我把这封邮件改得客气一点。", [], lines())), "");
});

test("交给复核的一份：程序点出文书一次没引到的条，引过的不列", () => {
  const m = mustCheckOf("请写催告函，保留解除权，要求双倍返还定金。", [], lines());
  const [body, ask] = mustCheckForReview(m, ["依据《民法典》第五百六十三条、第五百八十七条，我方有权解除。"]);
  assert.match(body!, /保留依合同哪一条解除的权利/);
  assert.match(ask!, /第五百六十四条/);
  assert.doesNotMatch(ask!.split("逐条看该不该引：")[1]!, /第五百六十三条|第五百八十七条/);
  assert.deepEqual(mustCheckForReview(null, ["x"]), []);
});

test("裁员单独一类：认得“46 个人要裁”“关两家门店”；被辞退的个人、关商场的房东不算；库里有延迟退休与裁减人员规定（第十五轮新案）", () => {
  for (const [g, t] of [
    ["我是公司法务。冲压车间 46 个人要裁，帮我写裁减人员方案", "全部员工 186 人。工会还没有通知。"],
    ["公司要关掉两家门店，三十多个员工怎么安置？", "劳动合同"],
  ] as const) assert.ok(ids(g, t).includes("layoff"), g);
  for (const [g, t] of [
    ["房东要关掉商场，我的门店怎么办？", "租赁合同"],
    ["他被公司辞退了要仲裁", "解除劳动合同通知书"],
  ] as const) assert.ok(!ids(g, t).includes("layoff"), g);
});

test("大企业拿“业主没付款”挡着不付：认得出，给批复和条例；别的“业主”“第三方支付”不算", () => {
  const hit = (g: string, t: string): boolean => ids(g, t).includes("sme-payment");
  assert.ok(hit("给总包发催款函", "7.6 甲方在收到业主相应工程款后十五个工作日内向乙方支付；业主未付款的，甲方付款期限相应顺延。"));
  assert.ok(hit("供应商催货款", "待最终用户付款后，我司将统筹安排支付。"));
  assert.ok(hit("看看这个背靠背条款有没有效", "采购合同。"));
  assert.ok(!hit("催业主交物业费", "物业服务合同。业主未支付物业费，业主没有付款记录。"));
  assert.ok(!hit("起草会员协议", "会员可以通过微信等第三方支付平台付款。收到第三方支付平台的通知后开通会员。"));
  assert.ok(!hit("审查施工合同", "业主有权随时检查。业主代表签字。"));
});

test("一个人借的钱、配偶要不要还：有借条又提到配偶才给；离婚、继承、劳动材料提到配偶不算", () => {
  const hit = (g: string, t: string): boolean => ids(g, t).includes("spouse-debt");
  assert.ok(hit("起诉要回借款", "借条：今借到五十万元。罗某是借款人的妻子，钱打进她的账户。"));
  assert.ok(!hit("写离婚起诉状", "原告的丈夫多次家暴，分居两年。"));
  assert.ok(!hit("继承纠纷", "配偶、子女为第一顺序继承人。"));
  assert.ok(!hit("劳动仲裁", "紧急联系人：妻子。"));
  // 借条上写“担保人”的，保证期间那一项要给
  assert.ok(ids("起诉要回借款", "借条。借款人：沈某。担保人：顾某（签名、按手印）。聊天：你是担保人，你得盯着他还。担保人的车。").includes("guarantee"));
  assert.ok(!ids("审查融资协议", "反担保人的义务。被担保人的义务。反担保人签字。").includes("guarantee"));
});
