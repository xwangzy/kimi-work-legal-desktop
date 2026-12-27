/** V57 第八轮律师评审（D-919～D-922）：附送有错的文件、没核过的事写成事实、有争议的钱没写理由、材料里没用到的金额、答复的写法与条数。案情、名称均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAskCheck } from "../src/services/ask-check.ts";
import { fixPrompt, reviewMessages } from "../src/services/independent-review.ts";
import { KEY_REASON } from "../src/services/improve-codes.ts";
import { insiderClashMessages, parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { decisionIssues } from "../src/services/reply-decisions.ts";
import { splitHandling } from "../src/services/reply-handling.ts";
import { unusedAmountLines, unusedAmounts } from "../src/services/unused-amounts.ts";

const reasonOf = (key: string): unknown => KEY_REASON[key.split("|")[0]!];

test("附送的文件内部说过有错、内部稿承认没核的事写成事实：各出一条必须改；内部稿里没有那句的不收", () => {
  const inside = [{ filename: "03-内部沟通.docx", role: "internal", text: "财务经理：“那笔货款 2025 年报表里没有列收入，也没有报税。”" }];
  const docs = [
    { filename: "回函.docx", text: "2025年度财务会计报告随本函一并送交。该公司经营范围与我司主营业务存在实质性竞争关系，我司拒绝查阅。" },
    { filename: "内部意见（致董事长）.docx", text: "本次材料未包含我司主营业务范围及与该公司产品重合的直接证据，发函前应补。" },
  ];
  const m = insiderClashMessages({ docs, materials: inside })!;
  assert.match(m[1]!.content, /我方自己写的内部稿[\s\S]*未包含我司主营业务范围/);
  const got = parseInsiderClash(
    [
      "附送｜2025 年报表里没有列收入，也没有报税｜回函.docx｜2025年度财务会计报告随本函一并送交｜正在复核",
      "没核｜本次材料未包含我司主营业务范围及与该公司产品重合的直接证据｜回函.docx｜与我司主营业务存在实质性竞争关系｜【待核】",
      "没核｜内部稿里没有这一句话｜回函.docx｜我司拒绝查阅｜删去这一句",
    ].join("\n"),
    docs,
    inside,
  );
  assert.deepEqual(got.map((x) => x.key.split("|")[0]), ["insider-enclosed", "insider-unproven"]);
  assert.ok(got.every((x) => x.must && x.judge && x.regress && reasonOf(x.key)));
  assert.match(got[0]!.fix, /不附送、不引用[\s\S]*不写错在哪里[\s\S]*没有单独说过要送的，不算律师定了/);
  assert.match(got[1]!.problem, /《内部意见（致董事长）》写着没有依据/);
});

test("自己标着有争议的一笔，起诉状没写为什么该得：补一两句理由；律师函不查；原句对不上的不收", () => {
  const docs = [{ filename: "民事起诉状.docx", text: "原告向收货人支付的逾期交货违约金亦应由被告赔偿。" }];
  const reply = "48,600元存在订约时可预见性争议，可能只支持一部分。";
  const row = "没写理由｜48,600元存在订约时可预见性争议｜逾期交货违约金 48,600 元｜原告向收货人支付的逾期交货违约金亦应由被告赔偿｜运单载明收货人与约定到达日，被告应当预见";
  const [x, ...rest] = parseAskCheck(row, { goal: "写起诉状", docs, reply });
  assert.equal(rest.length, 0);
  assert.ok(x!.key.startsWith("dispute-reason|") && x!.must && x!.judge && reasonOf(x!.key));
  assert.match(x!.text, /亦应由被告赔偿/);
  assert.match(x!.fix, /运单载明收货人[\s\S]*对方可能怎么争[\s\S]*不写进正文/);
  assert.deepEqual(parseAskCheck(`${row}\n要求｜写起诉状｜做到了｜民事起诉状.docx：原告｜无`, { goal: "写起诉状", docs: [{ ...docs[0]!, filename: "律师函.docx" }], reply }), []);
  assert.deepEqual(parseAskCheck(`${row.replace("48,600元存在订约时可预见性争议", "成品和答复里都没有的话")}\n要求｜写起诉状｜做到了｜民事起诉状.docx：原告｜无`, { goal: "写起诉状", docs, reply }), []);
});

test("材料里有、成果一次没用到的金额：万元与元互认；用到了的、几十元的不列；没有交付件不列", () => {
  const materials = [{ filename: "02-保险.docx", text: "保险金额 486,000 元，免赔额 10,000 元。保险公司赔付 100,000 元。邮费 12 元。" }, { filename: "03-登记.docx", text: "注册资本 100 万元，实缴 0 元。" }];
  assert.deepEqual(unusedAmounts(materials, ["货物总价48.6万元，已获赔100000.00元"]).map((x) => x.value), [10_000, 1_000_000]);
  assert.deepEqual(unusedAmounts(materials, ["486,000.00 元、100,000 元、免赔额 1 万元、注册资本 1,000,000 元"]), []);
  // 110,000 不是 10,000
  assert.equal(unusedAmounts([{ filename: "a", text: "免赔额 10,000 元" }], ["合计 110,000 元"]).length, 1);
  const lines = unusedAmountLines(materials, ["货物总价48.6万元，已获赔100000元"]).join("\n");
  assert.match(lines, /免赔额 10,000 元/);
  assert.deepEqual(unusedAmountLines(materials, ["", " "]), []);
  const msg = reviewMessages({ kind: "pleading", stance: "原告", jurisdiction: "中国大陆", asOf: "2026-12-24", goal: "写起诉状", materials, docs: [{ filename: "民事起诉状.docx", text: "x" }], unused: [lines] });
  assert.match(msg[1]!.content, /待复核交付件[\s\S]*一次都没有出现的金额/);
});

test("答复：和上一版比的话、拿字母当数的点出来；讲独立复核的那一段不算；平常的话不点", () => {
  const keys = (t: string): string[] => decisionIssues(t).map((x) => x.key);
  assert.deepEqual(keys("现在不能签。最新资金口径仍包括押金 45,600 元，行动顺序不变。"), ["reply-versus"]);
  assert.deepEqual(keys("设应补税款为 T：须补税 T、另处 0.5T 至 5T 罚款。"), ["reply-letter"]);
  assert.deepEqual(keys("现在不能签。现金付完合同款只剩 6.6 万元。\n\n**独立复核**：提了 8 条意见，本轮已改 7 条。"), []);
  assert.deepEqual(keys("对方应先补齐备案证明，再谈签约；设备款 23.6 万元分两次付，A 设备先付。"), []);
  for (const k of ["reply-versus", "reply-letter"]) assert.ok(reasonOf(k), k);
});

test("答复里写的条数和《独立复核意见》一致：改稿后系统又补列的也算进去", () => {
  const text = "起诉状写好了。\n\n**独立复核处理情况**\n1. 已改：补了保险赔付。\n2. 已改：改了被告名称。";
  const said = (t: string): string | undefined => /提了 (\d+) 条意见/.exec(t)?.[1];
  assert.equal(said(splitHandling(text, { asked: [1, 2], settled: [1, 2] }).reply), "2");
  const more = splitHandling(text, { asked: [1, 2], settled: [1, 2], total: 3 }).reply;
  assert.equal(said(more), "3");
  assert.match(more, /其中 1 条是改稿以后系统补列的/);
});

test("改稿口径：审合同的有依据的先写进修订稿，不拿“待客户决定”放过；只有答的才算律师定的；补进正文之前先想对方会不会引用", () => {
  const f = [{ no: 1, where: "第 1.1 条", problem: "授权期从签约起算", basis: "", fix: "改为开业起算", level: "must" }] as unknown as Parameters<typeof fixPrompt>[1];
  assert.match(fixPrompt("review", f, "x"), /不能以“待客户决定”为由不动合同[\s\S]*首选与底线/);
  assert.doesNotMatch(fixPrompt("pleading", f, "x"), /不能以“待客户决定”为由不动合同/);
  assert.match(fixPrompt("pleading", f, "x"), /对方会不会原样引用来对付委托人/);
  const msg = reviewMessages({ kind: "letter" as never, stance: "公司", jurisdiction: "中国大陆", asOf: "2026-12-24", goal: "写回函", materials: [], docs: [{ filename: "回函.docx", text: "x" }], answers: ["问：账簿怎么写？　答：拒绝查阅"] });
  assert.match(msg.map((m) => m.content).join("\n"), /只有“答：”后面的才是律师定的/);
});
