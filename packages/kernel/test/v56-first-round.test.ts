/** V56 第六组评分归纳的共通原因：该引没引、没人换到对方那头通读、表格数字不能重算（D-593～D-596）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleHits, splitRules, takeRuleQueries, withRules, briefMessages } from "../src/services/argument-brief.ts";
import { counterReadDocs, counterReadMessages, parseCounterRead } from "../src/services/counter-read.ts";
import { derivedFormulas } from "../src/services/sheet-formulas.ts";
import { reviewMessages, FOLLOW_UP_SYSTEM } from "../src/services/independent-review.ts";
import { briefPoints } from "../src/services/brief-check.ts";
import { amountsAsNumbers } from "../src/tools/tools/review.ts";

const BODY = `【逐问要点】
1. 合同已经成立，不签要赔。
【该问清楚的】
1. 中标通知书哪天收到的？影响第一问。
【要查的规则】
1. 招标方式订立合同 中标通知书 合同成立
- 《民法典》“违约金” 过高 调减
无
原用人单位 新用人单位 工作年限 合并计算`;

test("要查的词从推演里取出来，不进正文；法名号、代号去掉", () => {
  const { body, queries } = takeRuleQueries(BODY);
  assert.deepEqual(queries, ["招标方式订立合同 中标通知书 合同成立", "民法典 违约金 过高 调减", "原用人单位 新用人单位 工作年限 合并计算"]);
  assert.ok(!body.includes("要查的规则") && body.endsWith("影响第一问。"));
  assert.deepEqual(takeRuleQueries("【逐项说理】没有要查的").queries, []);
});

test("每行只取最对得上的一两条，对不上两个词的不要，重复的只留一次", () => {
  const found: Record<string, { law_name: string; article_no: number; score: number }[]> = {
    "甲 乙 丙": [{ law_name: "A法", article_no: 4, score: 3 }, { law_name: "B法", article_no: 9, score: 2 }],
    "丁 戊": [{ law_name: "C法", article_no: 1, score: 1 }],
    "己 庚 辛 壬 癸": [{ law_name: "D法", article_no: 7, score: 2 }],
    "甲 乙": [{ law_name: "A法", article_no: 4, score: 2 }, { law_name: "E法", article_no: 2, score: 2 }, { law_name: "E法", article_no: 3, score: 2 }],
  };
  assert.deepEqual(ruleHits(Object.keys(found), (q) => found[q]!).map((h) => `${h.law}${h.article}`), ["A法4", "B法9", "E法2"]);
});

test("查到的条文接在推演后面，复核时分开给；推演提醒不把条文当成一条提醒", () => {
  const { body } = takeRuleQueries(BODY);
  const saved = withRules(body, ["【《合同编通则解释》第四条】（2023-12-05 起施行的版本）\n采取招标方式订立合同……"]);
  const { notes, rules } = splitRules(saved);
  assert.equal(notes, body);
  assert.match(rules, /第四条/);
  assert.equal(briefPoints(saved).length, 1);
  assert.deepEqual(splitRules("没有条文"), { notes: "没有条文", rules: "" });
  const user = reviewMessages({ kind: "opinion", stance: "公司", jurisdiction: "中国大陆", asOf: "2026-12-23", goal: "能不能不签", materials: [], docs: [{ filename: "意见书.docx", text: "预约合同" }], argumentNotes: saved })[1]!.content;
  assert.match(user, /文书引了没有[\s\S]*写反了的/);
  assert.ok(user.indexOf("【起草前的推演】") < user.indexOf("【可能该引的条文】"));
  const none = reviewMessages({ kind: "opinion", stance: "公司", jurisdiction: "中国大陆", asOf: "2026-12-23", goal: "能不能不签", materials: [], docs: [], argumentNotes: body })[1]!.content;
  assert.ok(!none.includes("可能该引的条文"));
});

test("两类推演都要写出要查的词；诉讼文书也列该问律师的取舍", () => {
  const p = { stance: "被告", jurisdiction: "中国大陆", asOf: "2026-12-23", goal: "写答辩状", materials: [{ filename: "a", text: "b" }] };
  for (const k of ["litigation", "opinion"] as const) assert.match(briefMessages(p, k)[0]!.content, /【要查的规则】/);
  assert.match(briefMessages(p, "litigation")[0]!.content, /【该问清楚的】/);
});

const REPLY = { filename: "民事答辩状.docx", text: "原告主张的扣款应当完全剔除。合并回应第8、9、10项。被告一直按约履行。" };
test("要递交的文书换到对方那头读；没有的，看给客户的意见书；核对清单不读", () => {
  assert.equal(counterReadDocs([REPLY, { filename: "法律意见书.docx", text: "" }])!.to, "opponent");
  const c = counterReadDocs([{ filename: "法律意见书（草稿）.docx", text: "" }, { filename: "提交前核对清单.docx", text: "" }])!;
  assert.equal(c.to, "client");
  assert.deepEqual(c.main.map((d) => d.filename), ["法律意见书（草稿）.docx"]);
  assert.equal(counterReadDocs([{ filename: "问题清单.xlsx", text: "" }]), null);
  const m = counterReadMessages({ docs: [REPLY, { filename: "证据目录.docx", text: "证据一" }], materials: [{ filename: "合同", text: "约定" }], orders: [], goal: "", stance: "被告" })!;
  assert.match(m.messages[0]!.content, /对方的代理律师/);
  assert.match(m.messages[1]!.content, /证据一/);
});

test("只收文书里找得到原句的；补证、差额只作建议", () => {
  const out = parseCounterRead(
    [
      "说反了｜原告主张的扣款应当完全剔除｜材料写的是完全没有扣除｜改成“完全没有扣除”",
      "内部的话｜“合并回应第8、9、10项”｜这是内部清单的编号｜删掉",
      "没交代差额｜被告一直按约履行｜尾款 50,000 元没付｜补一句",
      "前后矛盾｜文书里没有的一句话在这里｜对不上｜改",
      "语气｜被告一直按约履行｜不好听｜改",
      "说反了｜原告主张的扣款应当完全剔除｜重复｜改",
    ].join("\n"),
    [REPLY],
  );
  assert.deepEqual(out.map((x) => [x.must, x.judge]), [[true, true], [true, true], [false, true]]);
  assert.match(out[2]!.fix, /请律师定/);
  assert.deepEqual(parseCounterRead("无", [REPLY]), []);
  // 标着“内部稿”的意见书本来就写着给律师的底线
  const memo = { filename: "审查意见书（内部稿）.docx", text: "本稿含谈判底线，不得发送对方；发给委托人之前由律师定稿。" };
  assert.doesNotMatch(counterReadMessages({ docs: [memo], materials: [], orders: [], goal: "", stance: "甲方" })!.messages[0]!.content, /内部的话/);
  assert.deepEqual(parseCounterRead("内部的话｜本稿含谈判底线，不得发送对方｜写给律师看的｜删掉", [memo]), []);
});

test("留着与材料相反的对外说法，回看要写明请律师再定", () => assert.match(FOLLOW_UP_SYSTEM, /请律师再定/));

test("说明里写了算式的格子带公式，数在上面的引用那一格", () => {
  const rows = [
    ["项目", "数值（万元）", "算式"],
    ["服务费收入", 395.64, "942万千瓦时×0.42元/千瓦时=395.64"],
    ["利润", 145.3616, "183.3616−38=145.3616（补贴到期）"],
    ["估值", 726.808, "145.3616×5=726.808；较意向书1,280万元低553.192万元"],
    ["欠电费", 27.6, "2号11.20万元+4号16.40万元=27.60万元"],
    ["对不上", 100, "30+40=100"],
    ["没有算式", 63.4, "2026-11-30账面63.40万元"],
  ];
  assert.deepEqual(derivedFormulas(rows), { B2: "942*0.42", B3: "183.3616-38", B4: "B3*5" });
});

test("合计写成求和，未付写成应付减已付；对不上的不写", () => {
  const rows = [
    ["月份", "应付（元）", "已付（元）", "未付（元）"],
    ["1 月", 1000, 400, 600],
    ["2 月", 2000, 500, 1500],
    ["3 月", 3000, 3000, 0],
    ["合计", 6000, 3900, 2100],
  ];
  const f = derivedFormulas(rows);
  assert.equal(f.B5, "SUM(B2:B4)");
  assert.equal(f.D5, "SUM(D2:D4)");
  assert.equal(f.D3, "B3-C3");
  assert.deepEqual(derivedFormulas([["a", "b（元）"], ["x", 1], ["y", 2], ["合计", 4]]), {});
  assert.deepEqual(derivedFormulas([["证据", "页码"], ["一", 1], ["二", 2]]), {});
});

test("表头写着万元的一列，带小数点的文字存成数字，说明文字不动", () => {
  const body = [["a", "395.64"], ["b", "17.20 / 25.80"], ["c", "1,280.00"]] as (string | number | null)[][];
  assert.deepEqual(amountsAsNumbers(["项目", "数值（万元，另注明者除外）"], body), ["项目", "数值（万元，另注明者除外）"]);
  assert.deepEqual(body.map((r) => r[1]), [395.64, "17.20 / 25.80", 1280]);
});
