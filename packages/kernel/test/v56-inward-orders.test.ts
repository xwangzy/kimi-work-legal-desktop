/** V56 真实模型跑出来的四处误判：写给助手的交代被当成正文漏写、正文里明明有的字判成没写、断句把右引号切给下一句、编号问题只报第一处。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPLY_DOC, bodyPart, isInward, listCheckMessages, listOrders, orderCheckMessages, orderIssues, parseListCheck, parseOrderCheck, parseOrderRecheck } from "../src/services/lawyer-order-check.ts";
import { addedSentences } from "../src/services/added-check.ts";
import { changedFigures } from "../src/services/rewrite-check.ts";
import { checkAnswerGaps } from "../src/services/answer-gap-check.ts";
import type { AmountDoc } from "../src/services/amount-check.ts";

const ORDERS = [
  { at: "扣发工资", text: "承认未发的数额；系未出勤未付工资与考核结果，不是罚款" },
  { at: null, text: "竞业违约金反申请评估与时机：公司还想反申请竞业违约金50万元，证据只有一张截图，请评估后告诉我要不要提、什么时候前提。" },
  { at: null, text: "答辩期与期满前事项：请算出答辩期届满日，管辖异议与反申请须在期满前提出" },
  { at: null, text: "程序补正：立即补正工会通知与离职证明（推荐）" },
  { at: null, text: "反申请取舍：本次不提反申请，先补证（推荐）" },
  { at: null, text: "正文先算出每月差额再写合计，并写明不代表认可应付" },
];
const DOCS = [{ filename: "劳动仲裁答辩书.docx", text: "核减未出勤期间工资系对未提供劳动期间劳动报酬的核减，不是罚款，亦不属于克扣。" }, { filename: "提交前核对清单.xlsx", text: "核对项" }];

test("让助手评估、算给律师看、先去补什么、决定不提什么：不当成正文漏写，不会叫助手写进答辩书", () => {
  assert.deepEqual(ORDERS.map((o) => isInward(o.text.replace(/^[^：]{2,14}：/, "").slice(0, 20), o.text)), [false, true, true, true, true, false]);
  const { items } = parseOrderCheck(
    [
      "2｜公司还想反申请竞业违约金50万元，证据只有一张截图｜没写｜无｜在正文后另附专项评估意见",
      "2｜请评估后告诉我要不要提、什么时候前提｜没写｜无｜另附评估",
      "3｜管辖异议与反申请须在期满前提出｜没写｜无｜另附程序说明",
      "4｜立即补正工会通知与离职证明（推荐）｜没写｜无｜另附提示",
      "5｜本次不提反申请，先补证（推荐）｜没写｜无｜写明不提",
      "6｜写明不代表认可应付｜没写｜无｜补在合计后面",
    ].join("\n"),
    ORDERS,
    DOCS,
  );
  assert.deepEqual(items.map((i) => i.asked), ["写明不代表认可应付"]);
  assert.deepEqual(orderIssues(items, ORDERS, DOCS).map((i) => i.key), ["order-missing|6"]);
  assert.match(orderCheckMessages({ orders: ORDERS, docs: DOCS })![0]!.content, /写进正文等于把我方的盘算告诉对方/);
});

test("AI 说“不进正文”：本案指示听它的，争点页写的回应范围不听", () => {
  const orders = [{ at: "扣发工资", text: "绩效按考核结果发放，不是固定必发" }, { at: null, text: "这几项先由客户确认付款时间" }];
  const { items } = parseOrderCheck("1｜绩效按考核结果发放｜不进正文｜无｜无\n2｜先由客户确认付款时间｜不进正文｜无｜无", orders, DOCS);
  assert.deepEqual(items.map((i) => [i.order, i.met]), [[1, false]]);
});

test("律师要的那几个字正文里一字不差就有：原句抄得不准也算写到了", () => {
  const { items } = parseOrderCheck("1｜不是罚款｜写到了｜核减工资不是对申请人的处罚性扣款措施｜无", ORDERS, DOCS);
  assert.equal(items[0]!.met, true);
  assert.equal(parseOrderRecheck("1｜写到了｜不是罚款｜无", [{ order: 1, asked: "不是罚款" }], DOCS).items[0]!.met, true);
  assert.equal(parseOrderRecheck("1｜没写｜无｜没写", [{ order: 1, asked: "不是罚款" }], DOCS).items[0]!.met, false, "AI 说没写的仍听它的");
});

test("让助手评估、算给律师看的：到清单和最终答复里找有没有答", () => {
  const asks = listOrders(ORDERS);
  assert.deepEqual(asks.map((a) => a.asked.slice(0, 12)), ["竞业违约金反申请评估与时", "答辩期与期满前事项：请算"]);
  const docs = [...DOCS, { filename: REPLY_DOC, text: "反申请本次不建议提出：截图未经核实，胜算低；如要提，最迟11月12日前提出。" }];
  const user = listCheckMessages({ asks, docs })![1]!.content;
  assert.ok(user.includes("最终答复") && user.includes("不建议提出") && !user.includes("不是罚款，亦不属于"), "正文不拿来对");
  assert.equal(parseListCheck("1｜写到了｜反申请本次不建议提出：截图未经核实，胜算低｜无\n2｜没写｜无｜写出届满日和算法", asks, docs)[0]!.filename, "提交前核对清单.xlsx");
  const only = parseListCheck("1｜没写｜无｜给出意见和理由", asks, [{ filename: REPLY_DOC, text: "已完成。" }]);
  assert.ok(only[0]!.where === REPLY_DOC && /写进最终答复，不写进对外文书/.test(only[0]!.fix));
});

test("断句：右引号、右括号和“（证据四）”跟着上一句，不切给下一句", () => {
  const before = ["依《竞业限制协议》第三条的约定，每月支付经济补偿2,500元。"];
  const after = ["《竞业限制协议》第三条约定：“甲方按月向乙方支付竞业限制经济补偿，于每月15日前支付上一月度的补偿。”（证据四）对双方约定的月补偿标准这一事实，答辩人没有异议，该补偿尚未支付。"];
  const added = addedSentences(before, after);
  assert.ok(added.length === 2 && added[0]!.endsWith("”（证据四）") && added[1]!.startsWith("对双方约定"), JSON.stringify(added));
  // 金额、日期变动照样比得出来
  assert.equal(changedFigures(["赔偿金应为418,637.88元，按十二个月平均工资计算得出。（证据三）"], ["赔偿金应为418,600.00元，按十二个月平均工资计算得出。（证据三）"]).length, 1);
});

test("证据编号超出目录的几处一次报全", () => {
  const word = (filename: string, text: string): AmountDoc => ({ filename, kind: "docx", text, paragraphs: text.split("\n").map((t, i) => ({ where: `第 ${i + 1} 段`, text: t })), rows: [] }) as unknown as AmountDoc;
  const sheet = (filename: string, rows: string[][]): AmountDoc => ({ filename, kind: "xlsx", text: "", rows: rows.map((cells, i) => ({ where: `第 ${i + 1} 行`, cells })) }) as unknown as AmountDoc;
  const catalog = sheet("证据目录.xlsx", [["1", "劳动合同", "关系"], ["2", "通知书", "解除"], ["3", "考勤表", "旷工"]]);
  const got = checkAnswerGaps([word("劳动仲裁答辩书.docx", "答辩人依法解除劳动合同，解除合法。"), catalog, sheet("提交前核对清单.xlsx", [["1", "证据七原件", "递交前"], ["2", "证据二原件", ""], ["3", "除第一批外，证据三、五、六、八均单列编号", ""]])], [], [], []).filter((x) => x.key.startsWith("exhibit-beyond"));
  assert.equal(got.length, 1);
  assert.match(got[0]!.problem, /证据7”（同一份文件里还有：第 3 行）/);
});

test("告诉起草人的案件情况与日程，不当成要写进正文的话（V56 新案：代理词被要求补“法庭要求12月28日前提交”）", () => {
  const src = "我方是原告霁川公司的代理人，12月18日已经开完庭，法庭要求12月28日前交书面代理意见，货损金额的计算过程要写明。";
  for (const t of ["我方是原告霁川公司的代理人", "12月18日已经开完庭", "法庭要求12月28日前交书面代理意见"]) assert.equal(isInward(t, src), true, t);
  for (const t of ["货损金额的计算过程要写明", "写明法庭要求12月28日前提交，我方按期提交", "对方要求三日内交货没有依据", "我方已经在6月30日交付"]) assert.equal(isInward(t, t), false, t);
});

test("开始面板自带的固定话不算律师说的；填进去的内容照算", async () => {
  const { withoutCardText } = await import("../src/services/write-back.ts");
  const card = "请起草代理词。法庭归纳的争议焦点：{focus}。事实以我确认过的与已质证的证据为准，未确认的正文用附条件或保守写法，不评估胜诉率。";
  const goal = "请起草代理词。法庭归纳的争议焦点：背面条款有没有约束力。事实以我确认过的与已质证的证据为准，未确认的正文用附条件或保守写法，不评估胜诉率。\n纸箱的事不要主动提。";
  const own = withoutCardText(goal, card);
  assert.doesNotMatch(own, /不评估胜诉率|事实以我确认过/);
  assert.match(own, /背面条款有没有约束力[\s\S]*纸箱的事不要主动提/);
  assert.equal(withoutCardText(goal, ""), goal);
});


test("“……写进核对清单”只归清单那一道管：不再要求补进正文（真实任务里一道叫补、一道叫删）", () => {
  assert.equal(bodyPart("转账写明“不用还”的风险写进核对清单"), "");
  assert.equal(bodyPart("2,000元仍按当庭意见请求扣除，转账写明“不用还”的风险写进核对清单"), "2,000元仍按当庭意见请求扣除");
  assert.equal(bodyPart("不要写“从未投入生产”；1号、2号烘房烘过货只写进核对清单"), "不要写“从未投入生产”");
  assert.equal(bodyPart("验收单写进证据清单，证明已经交付"), "验收单写进证据清单，证明已经交付");
  const orders = [{ at: "2,000元", text: "2,000元仍按当庭意见请求扣除，转账写明“不用还”的风险写进核对清单" }] as never;
  const docs = [{ filename: "代理词.docx", text: "32,000元均系被告支付，2,000元亦应一并扣除。" }] as never;
  const r = parseOrderCheck("1｜2,000元仍按当庭意见请求扣除｜写到了｜2,000元亦应一并扣除｜无\n1｜转账写明“不用还”的风险写进核对清单｜没写｜无｜正文没有写", orders, docs);
  assert.deepEqual(r.items.map((x) => [x.asked, x.met]), [["2,000元仍按当庭意见请求扣除", true]]);
});

test("V56（D-580）：告诉起草人怎么取舍、怎么分工的，不要求写进正文", async () => {
  const { isInward } = await import("../src/services/lawyer-order-check.ts");
  const src = "站不住的请求和不该列的被告，不要写进起诉状，在提交前核对清单里说明理由，客户那边我来解释；法院以能立上案为准。";
  for (const t of ["法院以能立上案为准", "客户那边我来解释"]) assert.equal(isInward(t, src), true, t);
  // V57 真实任务：选定“主位口径”、诉讼请求照着算了，仍被判“正文没写到”，任务记成部分完成
  assert.equal(isInward("诉讼请求金额口径：主位口径", "诉讼请求金额口径：主位口径；受诉法院：原告住所地法院"), true);
  assert.equal(isInward("受诉法院：原告住所地法院", "诉讼请求金额口径：主位口径；受诉法院：原告住所地法院"), false);
  assert.equal(isInward("写明按实际使用天数口径计算", "写明按实际使用天数口径计算"), false);
  for (const t of ["经过以录像、他本人签字的笔录和病历为准", "数额以对账单为准", "写明本院有管辖权", "按月租金标准计算占用费"]) assert.equal(isInward(t, `${t}。`), false, t);
});
