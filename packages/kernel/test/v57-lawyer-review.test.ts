/** V57 律师评审之后补的核对（D-819～）：委托原话当验收单、我方认下来的话谁定的、否认与“都做到了”、逐条处理搬进复核意见。人名公司名都是虚构的。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { onePerSentence, type DocIssue } from "../src/executor/doc-reconcile.ts";
import { askCheckMessages, pagesIssue, parseAskCheck } from "../src/services/ask-check.ts";
import { concessionMessages, concessionSentences, parseConcession } from "../src/services/concession-check.ts";
import { followUpMessages } from "../src/services/independent-review.ts";
import { handlingSection, plainOpening, splitHandling, splitPreamble } from "../src/services/reply-handling.ts";
import { sweepingMessages, sweepingSentences } from "../src/services/sweeping-check.ts";

const LETTER = { filename: "回函.docx", text: ["回函", "三、付款条件尚未成就，不存在逾期付款；此前各期款项我司均已支付。", "贵函所称“长期、多次使用”亦与事实不符。", "我司已于2026年3月11日支付720,000元。", "请贵司在收到本函后10日内按约履行更换义务。", "本函不视为对贵函任何主张的承认。"].join("\n") };
const NOTE = { filename: "来函应对（内部稿）-甲公司.docx", text: "仅第二期到货款差额80,000元曾逾期74日。" };

test("否认的话、说都做到了的话排在前面；要对方去做的、认下来的不归这一道", () => {
  const s = sweepingSentences([LETTER, NOTE]).map((x) => x.text);
  assert.ok(s.some((x) => x.includes("不存在逾期付款")));
  assert.ok(s.some((x) => x.includes("均已支付")));
  assert.ok(s.some((x) => x.includes("与事实不符")));
  assert.ok(!s.some((x) => x.startsWith("请贵司")));
  assert.deepEqual(sweepingSentences([{ filename: "民事答辩状.docx", text: "答辩人对工程已交付使用无异议。" }]), []);
});

test("否认的话拿这一次写给律师自己的稿子来对；复核意见不当依据", () => {
  const m = sweepingMessages({ docs: [LETTER, NOTE, { filename: "独立复核意见-回函.docx", text: "复核意见正文" }], materials: [{ filename: "合同.docx", text: "第六条 付款" }] })!;
  const u = m.messages[1]!.content;
  assert.match(u, /写给律师自己的稿子[\s\S]*曾逾期74日/);
  assert.doesNotMatch(u, /复核意见正文/);
  assert.match(m.messages[0]!.content, /拆成几项/);
  // 给客户的意见书：不当成对外文书来查否认
  assert.deepEqual(sweepingSentences([{ filename: "法律意见书-甲公司.docx", text: "对方不存在逾期付款的情形，这一点对我们不利。" }]), []);
});

const ANSWER = { filename: "劳动仲裁答辩书.docx", text: ["答辩书", "申请人称年休假从未安排，对此不予认可。申请人认为公司未支付加班费。", "关于通知工会程序，答辩人确认解除前未事先通知工会。", "该制度能否作为依据，请仲裁庭依法审查。", "答辩人认可未休年休假工资报酬6,620.64元，其余请求驳回。", "2026年3月1日双方签订合同。"].join("\n") };
test("挑出我方认下来的话、推给仲裁庭去判的话；不予认可、普通事实不挑", () => {
  const s = concessionSentences([ANSWER, { filename: "提交前核对清单.xlsx", text: "公司确认未通知工会。" }]).map((x) => x.text);
  assert.equal(s.length, 3, s.join("\n"));
  assert.match(s[0]!, /未事先通知工会/);
  assert.match(s[1]!, /请仲裁庭/);
  assert.match(s[2]!, /6,620\.64/);
});

test("没人定过的、和别处相反的各出一条必须改；律师定过、认得对的不出；改稿时只看新写的几句", () => {
  const p = { docs: [ANSWER], materials: [{ filename: "人事部内部说明.docx", text: "解除前没有通知工会。" }], orders: [], answers: ["问：年休假认多少　答：认可6,620.64元"], goal: "写一份答辩书", stance: "用人单位" };
  const m = concessionMessages(p)!;
  assert.match(m.messages[1]!.content, /认可6,620\.64元/);
  const out = parseConcession("1｜不该认｜人事部内部说明：解除前没有通知工会｜删除本句\n2｜自相矛盾｜另一处写“制度合法有效”｜写成主张制度有效并列出依据\n3｜律师定过｜认可6,620.64元｜无\n7｜不该认｜无｜x\n胡乱一行", m.points);
  assert.equal(out.length, 2);
  assert.ok(out.every((i) => i.must && i.judge));
  assert.match(out[0]!.problem, /没有人定过要认/);
  assert.match(out[1]!.problem, /另一处的主张却相反/);
  assert.equal(concessionMessages({ ...p, only: ["关于通知工会程序，答辩人确认解除前未事先通知工会。"] })!.points.length, 1);
  assert.equal(concessionMessages({ ...p, only: ["双方签订合同。"] }), null);
});

const GOAL = "写一份《催告函》。任一批逾期超过 60 日的，我方有权解除并要求双倍返还定金。先催他交货，保留解除权。控制在两页以内。";
test("委托原话逐条对成品：没做全的必须改；委托里没有的要求、答复里没有的自述不认；一条都没答就算没核成", () => {
  const docs = [{ filename: "催告函.docx", text: "如届期仍未交付，我司将依据合同约定行使解除权。" }, { filename: "独立复核意见-催告函.docx", text: "x" }];
  const reply = "《催告函》写好了，函中保留了解除全部未履行部分的权利。";
  const m = askCheckMessages({ goal: GOAL, docs, reply, stance: "买方" })!;
  assert.match(m[0]!.content, /保留/);
  assert.doesNotMatch(m[1]!.content, /独立复核意见-/);
  const text = [
    "要求｜保留解除权｜没做全｜催告函.docx：我司将依据合同约定行使解除权｜第三段补写：逾期超过六十日即可解除，第一批现已满足",
    "要求｜写一份《催告函》｜做到了｜催告函.docx：催告函｜无",
    "要求｜三天内寄出｜没做到｜无｜寄出",
    "自述｜函中保留了解除全部未履行部分的权利｜说反了｜写的是届期后才行使｜补成品",
    "自述｜已经附上快递单｜找不到｜无｜删掉",
  ].join("\n");
  const out = parseAskCheck(text, { goal: GOAL, docs, reply });
  assert.equal(out.length, 2, JSON.stringify(out));
  assert.match(out[0]!.problem, /“保留解除权”没有做全，现在写的是/);
  assert.equal(out[1]!.filename, "最终答复");
  assert.throws(() => parseAskCheck("看起来都做到了", { goal: GOAL, docs, reply }), /没有逐条回答/);
});

test("页数超了就是没做到：不听“必要依据不能删”", () => {
  assert.equal(pagesIssue("研究备忘录.docx", 4, 4), null);
  const i = pagesIssue("研究备忘录.docx", 4, 5)!;
  assert.ok(i.must && !i.judge);
  assert.match(i.fix, /不能自己决定保留|也不能自己决定/);
});

test("几道核对点到同一句话只出一条，另一道的说法接在后面", () => {
  const one = (key: string, problem: string): DocIssue => ({ key, filename: "回函.docx", where: "正文", text: "此前各期款项我司均已支付。", problem, fix: "改", must: true, judge: true });
  const out = onePerSentence([one("sweeping|1", "材料写着相反的情况"), one("counter|1", "自己表里写着逾期"), { ...one("counter|2", "别的"), text: "另外一句完全不同的话在这里" }]);
  assert.equal(out.length, 2);
  assert.match(out[0]!.problem, /另一道核对也点到这句：自己表里写着逾期/);
});

test("最终答复里的逐条处理搬走：只留一句，没照改的写明是哪条、为什么；“已改……不依赖”不算没改", () => {
  const reply = ["《民事答辩状》写好了。", "", "**独立复核处理情况**", "1. **已改**：正文第二段；不依赖律所转交。", "2. 未改：这是律师已定的内容，请律师决定。补充说明一句", "   接着上一条的第二行", "3｜已改：清单第 4 行。", "", "范围：4 份材料全部读到。", "", "通用辅助 · 未经本所质量验收"].join("\n");
  const r = splitHandling(reply);
  assert.equal(r.items.length, 3);
  assert.match(r.reply, /提了 3 条意见，改了 2 条；第 2 条，未改：这是律师已定的内容，请律师决定。逐条说明在成果《独立复核意见》末尾。/);
  assert.match(r.reply, /范围：4 份材料全部读到/);
  assert.doesNotMatch(r.reply, /清单第 4 行/);
  assert.match(handlingSection(r.items), /接着上一条的第二行/);
  assert.deepEqual(splitHandling("没有这一节的答复"), { reply: "没有这一节的答复", items: [] });
  assert.match(splitHandling("好了\n\n## 独立复核处理情况\n\n1. 已改：甲\n").reply, /助手都改过了/);
});

test("处理说明的条数按复核意见算：助手漏说的、说了一半的、回看说没改好的，都不写“都处理了”（架构复评 A3）", () => {
  const text = (items: string): string => `> **系统核对**：第 2 条没有落实到文件里。\n\n写好了。\n\n**独立复核处理情况**\n${items}\n`;
  const line = (items: string, seen: object): string => splitHandling(text(items), seen).reply.split("\n").find((l) => l.startsWith("**独立复核**"))!;
  assert.match(line("1. 已改：第一条", { asked: [1, 2], open: [2], settled: [1] }), /提了 2 条意见，改了 1 条；1 条还没改好（见上面“系统核对”）。/);
  assert.match(line("1. 已改：第一条", { asked: [1, 2] }), /第 2 条助手没有说明怎么处理/);
  for (const half of ["维持原写法", "暂未改，等律师定", "已改一半，附表没动", "经核对，不采纳", "核对过了"]) assert.doesNotMatch(line(`1. ${half}`, { asked: [1] }), /助手都改过了/, half);
  for (const done of ["已改：未到期的部分也写了", "已按意见补充第五条", "已删除", "按意见改为 30 日"]) assert.match(line(`1. ${done}`, { asked: [1] }), /提了 1 条意见，助手都改过了，/, done);
  assert.match(line("1. 已改\n2. 已改", { asked: [1, 2], unknown: [2] }), /改了 1 条；第 2 条没有核对出改没改好/);
});

test("风险卡：底线写了“不得、必须”，级别却是尽量争的点出来；级别是必须改、底线能让的不点", async () => {
  const { floorMismatch } = await import("../src/tools/tools/review.ts");
  assert.deepEqual(floorMismatch([
    { nature: "should", bottom_line: "使用权不得随合同期满终止" },
    { nature: "must", bottom_line: "首付款不得超过百分之二十" },
    { nature: "negotiable", bottom_line: "保修期可以缩到十二个月" },
    { nature: "should" },
  ]), [{ index: 1, nature: "尽量争", bottom_line: "使用权不得随合同期满终止" }]);
});

test("验收与回看都认得带痕迹的修订稿已经交了：“修订后全文”只是系统接受全部修改得到的文字（V57 经销合同真实任务）", async () => {
  const { askCheckMessages, parseAskCheck } = await import("../src/services/ask-check.ts");
  const { followUpMessages } = await import("../src/services/independent-review.ts");
  const docs = [{ filename: "01-区域经销合同（供方稿）（修订后全文）.docx", text: "2.1 乙方年度进货额不得低于4,500,000元。" }];
  const q = { goal: "出一份审查意见，在合同原件上出修订稿，带修订痕迹，对方会看到，再给老板写一页纸。", docs, reply: "", stance: "乙方" };
  const user = askCheckMessages(q)!.at(-1)!.content;
  assert.match(user, /《01-区域经销合同（供方稿）（修订稿）\.docx》/);
  assert.doesNotMatch(user, /修订后全文/);
  const [hit] = parseAskCheck("要求｜在合同原件上出修订稿｜没做全｜《01-区域经销合同（供方稿）（修订稿）.docx》：无｜第2.1条没有改到｜补改", q);
  assert.equal(hit?.filename, "01-区域经销合同（供方稿）（修订稿）.docx");
  const f = { no: 1, where: "第2.1条", problem: "p", basis: "b", fix: "x", level: "must" } as unknown as Parameters<typeof followUpMessages>[0]["findings"][number];
  assert.match(followUpMessages({ findings: [f], handling: "", docs, hints: [] }).at(-1)!.content, /带痕迹的那一份已经另外交出/);
});

test("回看已经说落实的不看助手用哪个词；“无需修改”“只改了第二处”“待补证据”不算改了（架构第五轮 A3）", () => {
  const line = (items: string[], seen = {}): string => splitHandling(["结论。", "", "独立复核处理情况：", ...items].join("\n"), seen).reply.split("\n").find((l) => l.startsWith("**独立复核**"))!;
  assert.match(line(["1. 已注明来源｜证据3", "2. 已改｜金额"], { asked: [1, 2], settled: [1] }), /提了 2 条意见，助手都改过了/);
  for (const t of ["无需修改：原文正确", "没照改｜会改变论点", "拒绝修改", "待律师补充证据", "只改了第二处，第一处没动"]) assert.match(line([`1. ${t}`, "2. 已改｜金额"]), /改了 1 条；第 1 条，/, t);
});

test("律师逐条确认过的论点给验收和回看：照确认的写不算没做到", () => {
  const p = { goal: "请起草民事起诉状和证据目录，把损失一笔一笔算清楚，当事人想按销售价算", docs: [{ filename: "民事起诉状.docx", text: "三倍仓储费的上限不适用于本案。" }], reply: "写好了。".repeat(120), stance: "原告", confirmed: ["三倍仓储费的上限因重大过失不适用"] };
  assert.match(askCheckMessages(p)!.at(-1)!.content, /律师逐条确认过的论点与事实[\s\S]*三倍仓储费的上限因重大过失不适用/);
  const f = followUpMessages({ findings: [], handling: "", docs: p.docs, hints: [], confirmed: p.confirmed });
  assert.match(f.at(-1)!.content, /律师逐条确认过的论点与事实[\s\S]*理由成立[\s\S]*三倍仓储费的上限/);
});

test("答复第一句写给复核人的话换成“已写好”，结论、金额、日子一个字不动", () => {
  const cases: [string, string][] = [
    ["《债权申报书》已按复核意见完善。按主口径申报债权 **1,018,032.00 元**", "《债权申报书》已写好。按主口径申报债权 **1,018,032.00 元**"],
    ["《民事答辩状》及三份附件已完成复核修改：本期认可 **205,140 元**", "《民事答辩状》及三份附件已写好：本期认可 **205,140 元**"],
    ["《答辩书》及《证据目录》已按复核意见修订，检查均通过。**答辩期 12 月 28 日届满**", "《答辩书》及《证据目录》已写好。**答辩期 12 月 28 日届满**"],
  ];
  for (const [was, now] of cases) assert.equal(plainOpening(`> AI 辅助 · 内部稿\n\n${was}\n\n后面照旧，已按复核意见修订。`), `> AI 辅助 · 内部稿\n\n${now}\n\n后面照旧，已按复核意见修订。`);
  for (const same of ["复核意见第 3 条还没改好，请你定。", "《回函》已写好。已按复核意见补了一句。", "客户的意见已逐条回应。", "# 标题"]) assert.equal(plainOpening(same), same);
});

test("答复开头只讲“意见都改好了”的那一段：搬进《独立复核意见》；说了结论、金额、日子、还差什么的不动", () => {
  const body = "《回函》写好了。\n\n- 今天做什么";
  for (const p of ["六条意见全部处理完，两份文书共改 9 处，交付前检查通过。最终答复如下。", "两份文书都已按成立的意见改好，检查通过。表格里两行说法相同，是分别回应对方两项说法，属有意保留。"]) {
    assert.deepEqual(splitPreamble(`${p}\n\n${body}`), { reply: body, aside: p });
    assert.equal(splitPreamble(`> **系统核对**：第 8 条还没改好\n\n${p}\n\n${body}`).reply, `> **系统核对**：第 8 条还没改好\n\n${body}`);
    assert.equal(splitPreamble(p).aside, null, "后面没有正文的不搬");
  }
  for (const p of ["《劳动仲裁答辩书》及证据目录已按复核意见改好。**答辩期 12 月 28 日届满**", "意见都已处理完，应付 205,140 元。", "五条意见改好了四条，第 3 条尚待你定。", "客户的三点意见都已落实，请律师核对第二点。", "回函写好了，今天寄出。"]) assert.equal(splitPreamble(`${p}\n\n${body}`).aside, null, p);
});
