/** V57 架构第七轮（D1～D5）与隐私第五轮（F1～F6）指出的问题：每条留一个反例。案情、名称均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readAnswer } from "../src/executor/read-answer.ts";
import { parseAskCheck } from "../src/services/ask-check.ts";
import { typedMark } from "../src/services/classified-typed.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { itemsForLawyer, problemForLawyer } from "../src/services/lawyer-words.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { ownSentences } from "../src/services/own-sentences.ts";
import { checkPartyNames } from "../src/services/party-name-check.ts";
import { blanksIn } from "../src/services/placeholders.ts";
import { answeredCheck, answerNote, askedNote } from "../src/services/question-check.ts";
import { decisionIssues } from "../src/services/reply-decisions.ts";
import { unwrittenFiles } from "../src/services/reply-files.ts";
import { splitHandling } from "../src/services/reply-handling.ts";
import { sweepingSentences } from "../src/services/sweeping-check.ts";
import { unusedAmountLines } from "../src/services/unused-amounts.ts";

const keys = (t: string): string[] => decisionIssues(t).map((x) => x.key);

test("答复的字样：讲案子的话不算“和上一版比”，型号等级不算“用字母代替数”；真有的照报，由回看判断", () => {
  for (const t of [
    "可以签。本轮新增注册资本 200 万元，投资人持股 10%。",
    "税务局最新口径是按差额征税。",
    "补查执行法院最新口径。",
    "抵押权的受偿顺序不变。",
    "注册资本已补齐。证据原件已补齐，可以立案。",
    "本轮已到账 500 万元。",
    "设备型号为 K3，验收等级为 A 级。",
    "设计资质为 B 级，公司设立类型为 A 类。",
  ])
    assert.deepEqual(keys(t), [], t);
  const got = decisionIssues("最新资金口径：现金还剩 20 万元。办理顺序不变。\n设应补税款为 T：须补税 T，另处 0.5T 至 5T 罚款。");
  assert.deepEqual(got.map((x) => x.key), ["reply-versus", "reply-letter"]);
  assert.ok(got.every((x) => x.judge === true), "由回看判断，理由说得通可以不改");
});

test("请律师定的事：写着步骤、问句的不算只写了题目", () => {
  for (const t of ["请你确定后按下面几步寄出：\n1. 打印两份\n2. 盖公章", "请客户确定的事实：\n1. 首次发现质量问题的日期\n2. 验收单在谁手里", "请你定：\n1. 要不要把第二股东列为第二被告？\n2. 保全先做还是起诉后做？"]) assert.deepEqual(keys(t), [], t);
  assert.deepEqual(keys("需公司决定的事项：\n1. 上线迟延违约金\n2. 续期方式"), ["decision-bare"]);
});

test("改稿以后补列的一条没改好：不写“都处理了”；意见正文不会被拿空", () => {
  const { reply } = splitHandling("可以寄出。\n\n## 独立复核处理情况\n1. 已改为三年", { asked: [1], settled: [1], open: [2], total: 2 });
  assert.match(reply, /提了 2 条意见（其中 1 条是改稿以后系统补列的/);
  assert.match(reply, /改了 1 条；第 2 条核对下来还没改好/);
  assert.doesNotMatch(reply, /都处理了|都改过了/);
  const unknown = splitHandling("可以寄出。\n\n## 独立复核处理情况\n1. 已改为三年", { asked: [1], settled: [1], unknown: [2], total: 2 }).reply;
  assert.match(unknown, /第 2 条没有核对出改没改好/);
  // 每条写给律师的问题，过一遍“拿掉写给模型的话”以后都还有字
  const ask = parseAskCheck("自述｜送达回执已经放进证据目录｜找不到｜证据目录里没有｜补进证据目录", { goal: "写起诉状", docs: [{ filename: "起诉状.docx", text: "事实与理由。" }], reply: "送达回执已经放进证据目录。" });
  const all = [...decisionIssues("最新计算口径为 3 万元。\n需公司决定的事项：\n1. 上线迟延违约金\n2. 续期方式"), ...ask];
  assert.equal(all.length, 3);
  for (const x of itemsForLawyer(all) as { problem: string }[]) assert.ok(x.problem.length > 10, JSON.stringify(x));
  assert.equal(problemForLawyer("最终答复里没有写金额"), "最终答复里没有写金额");
});

test("题目顺带写的安排：律师写了补充说明的，以说明为准，不再说“没有定过”", () => {
  const it = { question: "账簿怎么答？年度报告随函补送。", notes: { assumed: ["年度报告随函补送。"], untold: [{ file: "03-内部沟通.docx", quote: "有一笔收入没有列进去", why: "送出去就是把错的交给对方" }] } };
  assert.match(askedNote(it), /律师没有单独定过/);
  assert.match(askedNote(it, true), /以律师的补充说明为准；说明里没提到的，不算律师定的/);
  assert.doesNotMatch(askedNote(it, true), /没有单独定过/);
  assert.match(answerNote(it, true), /以律师上面写的话为准/);
  assert.match(answerNote(it), /来自我方内部说明的，不写进给对方、法院的文书/);
  assert.ok(answeredCheck("无") && answeredCheck("漏说｜1｜a｜b｜c") && !answeredCheck("我看了一遍，题目写得很清楚。"));
});

test("到点断开：写完的整行留用；律师取消的不留；上游自己出错的照抛", async () => {
  const chunk = (t: string): string => JSON.stringify({ choices: [{ delta: { content: t } }] });
  async function* cut(): AsyncGenerator<string> {
    yield chunk("1. 停工是被处罚造成的，不能顺延。\n2. 面积差");
    throw new Error("aborted");
  }
  assert.equal(await readAnswer(cut(), () => null).catch((e: Error) => e.message), "aborted");
  let why: "late" | "cancelled" | null = null;
  const stream = (w: "late" | "cancelled") =>
    (async function* () {
      yield chunk("1. 停工是被处罚造成的，不能顺延。\n2. 面积差");
      why = w;
      throw new Error("aborted");
    })();
  assert.equal(await readAnswer(stream("late"), () => why), "1. 停工是被处罚造成的，不能顺延。");
  why = null;
  assert.equal(await readAnswer(stream("cancelled"), () => why), "");
});

test("“企业类型：股份有限公司”与写明的简称不算公司名少了字；真少了字的照报", () => {
  const src = ["甲方：云州翊驰数控装备股份有限公司"];
  const doc = (text: string) => [{ filename: "尽调报告.docx", text, paragraphs: [{ where: "第 1 段", text }] }] as never;
  assert.deepEqual(checkPartyNames(doc("企业类型：股份有限公司"), src), []);
  assert.deepEqual(checkPartyNames(doc("云州翊驰数控装备股份有限公司（下称“数控装备股份有限公司”）"), src), []);
  assert.equal(checkPartyNames(doc("甲方：翊驰数控装备股份有限公司"), src).length, 1);
});

test("必查规定：合同里的破产解除条款不挡欠款；只写“已充分了解”、工资发到个人微信的不算招商、不算公司的钱", () => {
  const ids = (goal: string, text: string): string[] => topicsOf(goal, [{ filename: "合同.docx", text }]).map((t) => t.id);
  const contract = "付款期限三十日，逾期付款按日万分之三支付违约金。任一方被受理破产的，对方可以解除合同。";
  assert.ok(ids("帮我起草催款函，对方欠货款 80 万元，逾期付款违约金一起要", contract).includes("payment"));
  assert.ok(!ids("帮我申报，对方欠货款 80 万元", "云溪法院已裁定受理其破产清算申请，请于三十日内申报债权。").includes("payment"));
  assert.ok(!ids("", "受让方已充分了解目标公司状况，愿意受让股权。").includes("before-signing"));
  assert.ok(ids("", "加盟商已充分了解经营风险。加盟费 8 万元，另收意向金 2 万元。").includes("before-signing"));
  assert.ok(!ids("", "工资收入一直发到本人微信，没有签劳动合同。").includes("company-funds"));
});

test("材料里没用到的金额：几十笔流水不会挤掉免赔额", () => {
  const flow = Array.from({ length: 30 }, (_, i) => `11 月 ${i + 1} 日转入 ${1_000 + i * 37} 元。`).join("\n");
  const lines = unusedAmountLines([{ filename: "银行流水.docx", text: flow }, { filename: "保险单.docx", text: "每次事故免赔额 10,000 元。" }], ["请赔偿 50,000 元。"]);
  assert.ok(lines.some((l) => l.includes("免赔额 10,000 元")));
  assert.equal(lines.filter((l) => l.startsWith("- 《银行流水")).length, 3);
});

test("“没写理由”落在起诉状上，不挂到保全申请书、核对清单；说到的公告、补充协议不当成漏写的成果", () => {
  const docs = ["财产保全申请书.docx", "起诉状核对清单.docx", "民事起诉状.docx"].map((filename) => ({ filename, text: "逾期交货违约金亦应由被告赔偿。" }));
  const row = "没写理由｜48,600元存在订约时可预见性争议｜逾期交货违约金 48,600 元｜逾期交货违约金亦应由被告赔偿｜运单载明收货人与约定到达日，被告应当预见";
  const got = parseAskCheck(row, { goal: "写起诉状", docs, reply: "48,600元存在订约时可预见性争议，可能只支持一部分。" });
  assert.deepEqual(got.map((x) => x.filename), ["民事起诉状.docx"]);
  assert.deepEqual(unwrittenFiles("补充协议已写明价款。公告通知已载明时间。微信通知已载明地点。", ["起诉状.docx"]), []);
});

test("改法不叫人把“待核”和内部文件名写进对外文书；写长了的占位也导不出对外版", () => {
  const got = parseInsiderClash("没核｜本次材料未包含两家公司产品重合的直接证据｜回函.docx｜与我司主营业务存在实质性竞争关系｜删去", [
    { filename: "回函.docx", text: "该公司与我司主营业务存在实质性竞争关系，我司拒绝查阅。" },
    { filename: "内部意见（致董事长）.docx", text: "本次材料未包含两家公司产品重合的直接证据，发函前应补。" },
  ], []);
  assert.match(got[0]!.fix, /^删去这一句，或者收到材料站得住的范围[\s\S]*只写进给律师的清单/);
  assert.doesNotMatch(got[0]!.fix, /【/);
  const marks = (text: string): number => blanksIn([{ key: null, no: 1, text }]).length;
  assert.equal(marks("【待核：财务经理说那笔货款年报里没有列收入也没有报税，先看总账与报税记录】"), 1);
  assert.equal(marks("正在复核，将于【待填】年【待填】月【待填】日前送交。"), 3);
  assert.equal(marks("签订日期：【】年【】月【】日"), 0, "范本里留给双方签约时填的空，不算没写完");
});

test("公文标题里有“是否、不同、标识”的照样算抬头；标志后面跟着份号也算；问标志的照放", () => {
  const refused = (t: string): boolean => typedMark(t)?.mentioned === false;
  for (const t of ["关于是否同意某单位出资的请示（秘密★5年）\n现将有关情况报告如下。", "关于不同标识系统建设的方案（机密★1年）\n一、背景", "某项目情况报告（机密★1年）第3份\n一、基本情况", "份号000012【机密★1年】特急\n关于某项目的情况"]) assert.ok(refused(t), t);
  for (const t of ["附件上写“机密★10年”，这个标志是不是有效？", "“秘密★启封前”和“绝密★长期”有什么区别\n请分开说明", "这份请示（秘密★5年）能不能发给我看？\n请告诉我怎么处理"]) assert.ok(!refused(t), t);
});

test("对方回函里的话有几句，也不拆开当成我方说的；我方自己说满了的照核", () => {
  assert.deepEqual(ownSentences("被告称：“停工应予顺延。此后逾期与我司无关。”原告不认可。没闭合的“引号。照旧切"), ["被告称：“停工应予顺延。此后逾期与我司无关。”原告不认可。", "没闭合的“引号。", "照旧切"]);
  const docs = (text: string) => [{ filename: "民事起诉状.docx", text }];
  assert.deepEqual(sweepingSentences(docs("被告回函称：“停工四十五日应予顺延。我司已依约通知交付，此后不存在逾期交付。请勿再行主张。”")), []);
  assert.equal(sweepingSentences(docs("原告已依约履行全部付款义务，不存在任何逾期付款的情形。")).length, 1);
});
