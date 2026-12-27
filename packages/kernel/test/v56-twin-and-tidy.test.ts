/** V56 第五轮评审与真实任务后补的确定性核对：两份成果对数、改稿丢事实、引文合并、工具字段名换人话、经济补偿不差几分钱。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { checkTwinTexts } from "../src/services/twin-text-check.ts";
import { lostFacts, readCnNumber } from "../src/services/rewrite-check.ts";
import { asWritten, closeGaps, plainWords, tidyCell, tidyParagraph, tidySections } from "../src/services/text-tidy.ts";
import { checkOwnRecord } from "../src/services/own-record-check.ts";
import { calcLabor } from "../src/tools/tools/labor.ts";

const opinion = (items: [string, string][]): AmountDoc => ({ kind: "docx", filename: "审查意见书.docx", paragraphs: items.flatMap(([n, t]) => [{ where: `问题 ${n}`, text: `问题 ${n}｜条款` }, { where: `问题 ${n}`, text: `建议改为：${t}` }]), rows: [] }) as unknown as AmountDoc;
const list = (items: [string, string][]): AmountDoc => ({ kind: "xlsx", filename: "问题清单.xlsx", paragraphs: [], rows: items.map(([n, t]) => ({ where: `第 ${n} 行`, columns: ["序号", "首选修改"], cells: [n, t] })) }) as unknown as AmountDoc;
const pad: [string, string][] = [["8", "双方应当按照本合同约定全面履行各自义务。"], ["9", "本合同自双方签字盖章之日起生效并一式两份。"]];
const twin = (a: string, b: string) => checkTwinTexts([opinion([["1", a], ...pad]), list([["1", b], ...pad])]);

test("意见书与清单对数：真冲突必改；同一机构换个说法、写了改之前的数、中文数字，都不算冲突", () => {
  assert.equal(twin("按日万分之五支付违约金。", "按日万分之三支付违约金。")[0]?.must, true);
  for (const [a, b] of [
    ["因本合同发生争议的，任何一方可申请北京仲裁委员会仲裁。", "因本合同发生的争议由北京仲裁委员会仲裁。"],
    ["双方同意选定上海仲裁委员会作为争议解决机构。", "提交上海仲裁委员会按其规则仲裁。"],
    ["提交上海国际仲裁中心仲裁。", "提交上海国际经济贸易仲裁委员会仲裁。"],
    ["逾期付款违约金调整为日万分之五，原约定千分之三过高。", "将违约金由千分之五降至万分之五。"],
    ["赔偿上限为一百万元，逾期另计。", "赔偿上限为 100 万元，逾期另计。"],
    ["赔偿上限为一百二十万元，逾期另计。", "赔偿上限为120万元，逾期另计。"],
    ["首付款一亿二千万元，逾期另计。", "首付款12,000万元，逾期另计。"],
    ["提交原告所在地仲裁委员会仲裁。", "提交苏州仲裁委员会仲裁。"],
    ["按日万分之五支付违约金。", "违约金不低于日万分之三的部分不再调减。"],
  ] as const) assert.deepEqual(twin(a, b), [], `${a}｜${b}`);
  assert.equal(twin("争议提交北京仲裁委员会仲裁。", "争议提交上海仲裁委员会仲裁。").length, 1, "真是两家机构的照报");
});

test("清单说没写进正文：款项对得上才算必改；数字碰巧一样的不报；看不出是哪一笔的交人看", () => {
  const said = (cell: string, body: string) =>
    checkTwinTexts([
      { kind: "docx", filename: "民事答辩状.docx", paragraphs: [{ where: "", text: body }], rows: [] },
      { kind: "xlsx", filename: "给律师的核对清单.xlsx", paragraphs: [], rows: [{ where: "第 3 行", columns: ["事项"], cells: [cell] }] },
    ] as unknown as AmountDoc[]);
  assert.equal(said("备用的 8000 元运费未写入答辩状。", "运费 8,000 元由原告承担。")[0]?.must, true);
  assert.deepEqual(said("对方多算的利息 5000 元没有写进答辩状，请律师决定。", "原告主张的律师费 5000 元没有依据。"), []);
  assert.deepEqual(said("以下内容均未写入答辩状：运费 3000 元。答辩状已写的货款 80000 元不在此列。", "货款 80000 元已付。"), []);
  const unsure = said("另有 6200 元没有写进答辩状。", "运费 6200 元由原告承担。")[0];
  assert.deepEqual([unsure?.must, unsure?.judge], [false, true]);
});

test("改稿后还在不在：中文数字改成阿拉伯数字、换了说法不算丢；真删了的照报", () => {
  assert.deepEqual(["一百二十万", "十五", "二十", "三千零五", "一亿二千万"].map(readCnNumber), [1_200_000, 15, 20, 3005, 120_000_000]);
  const was = ["被告已于2024年6月1日支付货款一百二十万元，有银行回单为证。", "涉案货物存在表面划伤，被告在收货当日即以微信通知原告并附照片。"];
  assert.deepEqual(lostFacts(["被告已于2024年6月1日支付货款一百二十万元"], was, ["2024年6月1日，被告通过银行转账付清货款1200000元（见回单）。"]), []);
  assert.equal(lostFacts(["被告已于2024年6月1日支付货款一百二十万元"], was, ["2024年6月1日，被告通过银行转账付清货款120000元（见回单）。"]).length, 1, "数变了的不算还在");
  assert.equal(lostFacts(["涉案货物存在表面划伤，被告在收货当日即以微信通知原告"], was, was.slice(0, 1)).length, 1);
});

test("工具的字段名、参数写法换成律师看得懂的话；正常的字不动", () => {
  assert.equal(plainWords("起算 start=2026-01-02，截止 end=2026-03-01"), "起算 起算日2026-01-02，截止 截止日2026-03-01");
  assert.equal(plainWords("金额（calc.labor）按工具返回为准"), "金额按计算结果");
  // 引号里是引用的原文，双语写法、程序名也不动（D-578）
  for (const t of ["合同写明“start=2025-01-01 起算，scope 以附件为准”", "服务范围（Scope）以附件一为准", "计算器calc.exe", "董事长退位主张无效"]) assert.equal(plainWords(t), t);
  for (const t of ["依照《民法典》第五百八十四条", "Scope of Work 见附件", "退一步讲", "start-up 公司"]) assert.equal(plainWords(t), t);
  assert.equal(tidyCell("〖回应 3〗〔自然人·ABC123〕 反对，款项已付。"), "〔自然人·ABC123〕反对，款项已付。");
  assert.equal(tidyParagraph("由 〔自然人·ABC123〕 签收。"), "由〔自然人·ABC123〕签收。");
  assert.equal(tidyParagraph("现稿第 2.1 条约定预付 60%（5,916,000 元），按 LPR 的 4 倍计，2026 年 4 月 16 日起。"), "现稿第2.1条约定预付60%（5,916,000元），按LPR的4倍计，2026年4月16日起。");
  assert.equal(tidyParagraph("2026-04-16 收到，21:30 离场；Force Majeure clause 不适用。"), "2026-04-16 收到，21:30 离场；Force Majeure clause不适用。", "日期时刻后面、英文词之间不动");
  assert.equal(tidyParagraph("法定代表人 138 号"), "法定代表人 138 号", "不成句的短格不动");
  assert.equal(closeGaps("第 2.1 条"), "第2.1条");
  assert.equal(tidyParagraph("3.1 因本协议第 5 条发生的争议，按【第 2 项：回应方式待定】处理。"), "3.1 因本协议第5条发生的争议，按【第 2 项：回应方式待定】处理。", "段首条款号后面、占位字样里面不动");
  assert.equal(asWritten("签订合同（事实 1），确认欠款（事实 2）", ["双方签订合同（事实1），确认欠款（事实 2）。"]), "签订合同（事实1），确认欠款（事实 2）", "有没有空格都算同一处");
  assert.equal(asWritten("第 5 条", ["第5条、第 5 条"]), null, "两种写法都有：不猜");
  const s = tidySections([{ heading: "一、", paragraphs: ["按工具返回"], table: { rows: [["退位测算", 3]] } }]);
  assert.deepEqual([s[0]!.paragraphs, s[0]!.table!.rows], [["按计算结果"], [["退一步测算", 3]]]);
});

test("微信公众号、小程序不是聊天记录", () => {
  const doc = [{ filename: "民事答辩状.docx", kind: "docx", paragraphs: [{ where: "第 1 段", text: "2026年1月20日，原告在微信公众号上表示同意降价。" }], rows: [] }] as unknown as AmountDoc[];
  assert.deepEqual(checkOwnRecord(doc, "", [{ filename: "05-微信聊天记录.txt", content: "2026年1月20日 09:10 对方：年后再说\n2026年1月22日 10:00 我方：收到" }]).filter((x) => /聊天|微信/.test(x.problem)), []);
});

test("经济补偿：平均工资是除出来的，直接用合计乘除、最后取整一次", () => {
  const wages = [16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.33, 16_653.37];
  const r = calcLabor({ kind: "compensation", start_date: "2020-01-01", end_date: "2025-12-31", monthly_wages_yuan: wages } as unknown as Parameters<typeof calcLabor>[0]) as unknown as Record<string, unknown>;
  assert.match(JSON.stringify(r), /99920/);
  assert.doesNotMatch(JSON.stringify(r), /99919\.98/);
});

test("V56 第三次评分：与底线冲突的条款不能标成可以让的；替换条文里不写自己人的话；同一问题只留一份条文", async () => {
  const { checkReviewOpinion } = await import("../src/services/review-opinion-check.ts");
  const { twinTermIssues } = await import("../src/services/twin-text-check.ts");
  const doc = (tier: string, clause: string, state = "严重冲突") =>
    ({
      filename: "审查意见书（内部稿）-厂房租赁合同.docx",
      kind: "docx",
      paragraphs: [
        { where: "问题 35　第 7.4 条（所有权变动） 第 1 段", text: `第 7.4 条｜一般｜建议修改（优先级：${tier}）` },
        { where: "问题 35　第 7.4 条（所有权变动） 第 2 段", text: `首选修改：${clause}` },
        { where: "问题 35　第 7.4 条（所有权变动） 第 3 段", text: "可退让：我方可以接受提前六个月通知。" },
      ],
      rows: [{ where: "底线核对表 第 4 行", columns: ["客户底线", "合同现状", "是否冲突"], cells: ["底线 4：装修不白投", "第 7.4 条受让人可以不履行", state] }],
    }) as unknown as Parameters<typeof checkReviewOpinion>[0][number];
  const keys = (d: ReturnType<typeof doc>) => checkReviewOpinion([d], []).map((x) => x.key.split("|")[0]);
  const fine = "租赁物业所有权发生变动的，本合同对受让人继续有效，甲方应当在转让前书面告知受让人本合同的全部内容。";
  assert.deepEqual(keys(doc("可换，建议尽量争取", fine)), ["review-redline"]);
  assert.deepEqual(keys(doc("必争", fine)), []);
  assert.deepEqual(keys(doc("可换", fine, "无冲突")), []);
  assert.deepEqual(keys(doc("必争", `${fine}（距旧厂到期尚有 20 日衔接窗口）`)), ["review-clause-talk"]);
  assert.deepEqual(keys(doc("必争", "首选口径为宽限 5 日后每日 5,000 元；")), ["review-clause-talk"]);
  assert.ok(checkReviewOpinion([doc("可换", "首选口径为宽限 5 日。")], []).every((x) => x.judge));

  const long = "因甲方原因停水、停电影响乙方正常生产经营的，甲方应当按照实际影响的日数减免当期租金及物业服务费，免租期和起租日相应顺延，并赔偿乙方因此遭受的原材料损失、在产品报废损失与合理的停工人工费用。";
  const other = "停水停电累计超过三十日的，乙方有权解除本合同，甲方退还全部保证金，并按装饰装修未摊销部分赔偿；高压侧设施的产权归属双方另行约定，费用由甲方承担，乙方不承担任何增容费用；甲方未按期完成增容的，乙方有权自行委托施工。";
  const word = (t: string) => ({ filename: "审查意见书.docx", kind: "docx", rows: [], paragraphs: [1, 2, 3].flatMap((n) => [{ where: `问题 ${n}`, text: `问题 ${n}：第 ${n} 条` }, { where: `问题 ${n}`, text: `首选修改：${n === 2 ? t : long}` }]) }) as unknown as Parameters<typeof twinTermIssues>[0][number];
  const list = { filename: "问题清单.xlsx", kind: "xlsx", paragraphs: [], rows: [1, 2, 3].map((n) => ({ where: `第 ${n} 行`, columns: ["序号", "首选修改"], cells: [String(n), long] })) } as unknown as Parameters<typeof twinTermIssues>[0][number];
  assert.deepEqual(twinTermIssues([word(long), list]), []);
  const got = twinTermIssues([word(other), list]);
  assert.equal(got.length, 1);
  assert.match(got[0]!.problem, /问题 2。/);
  assert.deepEqual(twinTermIssues([word(`${other}（替换文字见问题清单第 2 项）`), list]), []);
});

test("V56 第三次评分：一句话写出来的百分比要复算；带“约”的、四舍五入的不报", async () => {
  const { equationIssues } = await import("../src/services/amount-check.ts");
  const of = (text: string) => equationIssues({ paragraphs: [{ where: "第 1 段", text }], rows: [] } as unknown as Parameters<typeof equationIssues>[0]);
  const bad = of("拟由甲转让40%股权（对应认缴1,400万元的40%即800万元出资额）。");
  assert.equal(bad.length, 1);
  assert.match(bad[0]!.fix, /是 5,600,000/);
  for (const ok of ["对应注册资本2,000万元的40%，即800万元出资额", "合同总价 48.6 万元的 5%，即 2.43 万元", "上年度交易额3,317万元的10%即331.7万元", "3,317万元的10%即332万元", "约1,400万元的40%即600万元", "1,000元的 30%，即300元", "占1,400万元的40%，800万元另行支付"]) assert.deepEqual(of(ok), [], ok);
});

test("V56 第三次评分：“代号”不进成果；库里有的法律不写“条文原文待核”", async () => {
  const { checkDeliverable } = await import("../src/services/deliverable-check.ts");
  const lawdb = { findLawVersions: (n: string) => (n === "公司法" ? [{}] : []) } as unknown as NonNullable<NonNullable<Parameters<typeof checkDeliverable>[2]>["lawdb"]>;
  const texts = (t: string) => checkDeliverable("尽职调查报告", [{ heading: "核查受限", paragraphs: [t] }], { lawdb, docx: Buffer.from(""), asOf: "2026-12-23" }).issues.map((i) => i.text);
  for (const t of ["访谈中出现的不同代号称呼与登记人名的身份对应文件未提供。", "澄清访谈代号与主体的对应关系。"]) assert.ok(texts(t).some((x) => /代号/.test(x)), t);
  assert.deepEqual(texts("设备代号为 HX-200，货物代号见装箱单。").filter((x) => /代号/.test(x)), []);
});

test("V56 第三次评分：意见书、报告改稿后也逐句看读不读得通；清单、复核意见不看", async () => {
  const { ADDED_DOC, addedCheckMessages } = await import("../src/services/added-check.ts");
  assert.deepEqual(["法律尽职调查报告.docx", "法律意见书（内部稿）.docx", "民事答辩状.docx", "问题清单.xlsx", "独立复核意见.docx", "修订对照说明.docx"].map(ADDED_DOC), [true, true, true, false, false, false]);
  const ask = (filename: string) => addedCheckMessages({ added: [{ filename, text: "以核定应检人数分级理由：涉及人身损害" }], docs: [{ filename, text: "以核定应检人数分级理由：涉及人身损害" }], orders: [], stance: "买方" })![0]!.content;
  assert.match(ask("法律尽职调查报告.docx"), /第 3 件不用问/);
  assert.doesNotMatch(ask("民事答辩状.docx"), /第 3 件不用问/);
});

test("重复表述：只差是谁的，是两件事，两句都留（D-578）", async () => {
  const { repeatIssues } = await import("../src/services/repeat-check.ts");
  const para = (...t: string[]) => t.map((text, i) => ({ where: `第 ${i + 1} 段`, text }));
  for (const t of [
    ["〔机构·ABC123〕对上述全部债务向贷款人承担连带保证责任直至清偿完毕。〔机构·DEF456〕对上述全部债务向贷款人承担连带保证责任直至清偿完毕。"],
    ["甲方代表对上述全部债务向贷款人承担连带保证责任直至清偿完毕。乙方代表对上述全部债务向贷款人承担连带保证责任直至清偿完毕。"],
  ]) assert.deepEqual(repeatIssues(para(...t)), [], String(t[0]));
  assert.equal(repeatIssues(para("〔机构·ABC123〕对上述全部债务向贷款人承担连带保证责任直至清偿完毕。〔机构·ABC123〕对上述全部债务向贷款人承担连带保证责任直至清偿完毕。")).length, 1);
});
