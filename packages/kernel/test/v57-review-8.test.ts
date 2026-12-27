// V57 隐私第六轮（G1～G3 与小项）、架构第八轮：到点停下的要说没写完；改法不带内部说明里的话；公文抬头少见写法；对外文书留空提醒
import assert from "node:assert/strict";
import { test } from "node:test";
import { BRIEF_CUT, halfBrief, offerBrief, startBrief, takeBrief } from "../src/services/argument-brief.ts";
import { briefPoints } from "../src/services/brief-check.ts";
import { parseAskCheck } from "../src/services/ask-check.ts";
import { typedMark } from "../src/services/classified-typed.ts";
import { exportChecks } from "../src/services/delivery-checks.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { keptOriginal } from "../src/services/redline-kept.ts";
import { decisionIssues } from "../src/services/reply-decisions.ts";
import { splitHandling } from "../src/services/reply-handling.ts";
import { tellsInside } from "../src/services/insider-clash-check.ts";
import { blanksIn, emptySlots, placeholdersOf } from "../src/services/placeholders.ts";
import { answeredCheck, answerNote, partlyChecked } from "../src/services/question-check.ts";

const saved = (cut: boolean, text: string): Promise<string> => new Promise((r) => startBrief(`cut-${cut}-${text.length}`, async () => ({ text, cut, sweep: [], queries: [] }), r));

test("推演写到一半停下的：末尾写明后面几节可能缺；写长了再截，这句也在；不当成一条提醒去核", async () => {
  const body = "【逐项说理】\n1. 迟延交货：对方当天签收没有提异议。\n【不要写进对外文件】\n1. 仓库说明写着晚了九天，对方会拿来抵违约金。";
  assert.ok((await saved(true, body)).endsWith(BRIEF_CUT));
  assert.ok((await saved(true, `【逐项说理】\n${"很长的说理。".repeat(2000)}`)).endsWith(BRIEF_CUT));
  assert.ok(!(await saved(false, body)).includes("没写完"));
  assert.deepEqual(briefPoints(`${body}\n${BRIEF_CUT}`).map((x) => x.kind), ["keep_out"]);
  assert.doesNotMatch(briefPoints(`${body}\n${BRIEF_CUT}`)[0]!.text, /没写完/);
});

test("核题到点停下：写出来的照给，第一题另说一句只对了一部分", () => {
  const got = partlyChecked(new Map([[1, { untold: [{ file: "a.docx", quote: "原话", why: "漏了" }] }]]));
  assert.equal(got.get(0)?.unchecked, "part");
  assert.equal(got.get(1)?.untold?.length, 1);
});

test("有争议的钱要写理由：建议的话里带着内部说明才有的事，不照抄进改法", () => {
  const docs = [{ filename: "民事起诉状.docx", text: "三、清点误工费 6,000 元。" }, { filename: "计算明细.docx", text: "清点误工费 6,000 元（有争议）" }];
  const materials = [{ filename: "内部说明.docx", text: "仓库经理承认当天没有清点。" }, { filename: "送货单.docx", text: "收货人何某签字，注明待清点。" }];
  const fix = (gap: string) => parseAskCheck(`没写理由｜清点误工费 6,000 元（有争议）｜清点误工费｜清点误工费 6,000 元｜${gap}`, { goal: "起诉要货款和误工费", docs, reply: "已起草。", inside: (t) => tellsInside(t, materials, "") })[0]?.fix ?? "";
  assert.doesNotMatch(fix("我方仓库经理承认当天没有清点，但仍有人到场"), /仓库经理/);
  assert.match(fix("收货人何某在送货单注明待清点，我方派人到场配合"), /何某/);
});

test("公文抬头：标题后面多一个句号、日期，或复制时丢了换行，照样拒；在问这个标志的放行", () => {
  const body = "\n一、项目进展情况。目前已完成第一阶段。";
  const bad = [`关于某项目的情况报告（机密★1年）。${body}`, `某项目情况报告（机密★1年）2026年3月2日${body}`, `某单位密级文件管理办法（机密★1年）${body}`, "关于某项目的情况报告（机密★1年）一、基本情况。该项目由某单位牵头，目前已经完成第一阶段的全部工作，下一步准备开展现场勘察。"];
  for (const t of bad) assert.equal(typedMark(t)?.mentioned, false, t.slice(0, 24));
  const ok = ["律师函上有没有必要写“机密★1年”\n请给个意见", "关于这个标志：“机密★1年”\n是什么意思", "对方来函抬头写了“机密★1年”。\n我们怎么回？", "“机密★1年”是什么意思？", "我收到一份情况报告“机密★1年”这样的字样能不能放进来，是不是要先问过保密办公室再决定怎么处理，请告诉我流程"];
  for (const t of ok) assert.equal(typedMark(t)?.mentioned, true, t.slice(0, 24));
});

test("写着待核、待确认的不论多长都算没补完；对外文书里空着的【】提一句，合同不提", () => {
  const n = (t: string) => blanksIn([{ key: null, no: null, text: t }]).length;
  assert.equal(n("【此处待核：看内部沟通记录第三页，仓库经理说当天没有清点，先不要写进正文】"), 1);
  assert.equal(n("【核：看内部沟通记录】"), 1);
  assert.equal(n("（待核：内部沟通记录第三页写着仓库经理承认没有清点，和正文对不上）"), 1);
  assert.equal(n("双方于【】年【】月【】日签订"), 0);
  assert.equal(emptySlots("将于【】年【 】月【】日前送交"), 3);
  assert.equal(placeholdersOf("将于【】年").total, 0);
  const row = (filename: string) => exportChecks({ docType: "other" as never, text: "我司将于【】年【】月【】日前送交。", filename, stance: "", client: null, counterparty: null }).find((x) => x.key === "blanks")!;
  assert.deepEqual([row("回函.docx").state, /3 处空着/.test(row("回函.docx").detail ?? "")], ["ok", true]);
  assert.equal(row("供货合同.docx").detail, null);
});

// —— 架构第八轮（N1、N2、N4 与小项）——
test("必查规定：日常用词单独一个不认；委托里点到的，不因为材料顺带一句就不给；常见说法认得出", () => {
  const ids = (goal: string, text = ""): string[] => topicsOf(goal, text ? [{ filename: "a.docx", text }] : []).map((t) => t.id);
  for (const g of ["审查公众号代运营合同", "起草平台用户协议，我方是网站运营者", "预售商品七天没发货", "股权付了款不过户", "车辆没过户，要求退车", "返还租赁物", "追讨销售佣金", "借款加速到期怎么写函", "离职协议里的会员卡提成怎么算"]) assert.deepEqual(ids(g), [], g);
  assert.deepEqual(ids("培训机构拖欠老师课时费，要求劳动仲裁"), ["labor-termination"]);
  assert.ok(!ids("审查这份增资协议", "投资方：云州某股权投资合伙企业（有限合伙）。执行事务合伙人：某某。普通合伙人。合伙协议。增资协议。投资款 500 万元。").includes("partnership"));
  assert.ok(!ids("写一份律师函催货款", "律师事务所（特殊的普通合伙）。合伙人：某某。合伙协议约定。合伙人签字。").includes("partnership"));
  assert.deepEqual(ids("总经理把公司的钱转到私人账户，怎么追", "总经理正在离婚，夫妻共同财产还没分。"), ["company-funds"]);
  assert.deepEqual(ids("催货款", "法院裁定受理本案管辖权异议。货款 80 万元。"), ["payment"]);
  assert.deepEqual(ids("催货款", "云州中院裁定受理债权人对买方的破产清算申请。货款 80 万元。"), [], "真的进了破产的，照旧不谈怎么催");
  assert.ok(ids("施工单位起诉开发商要工程款", "建设工程施工合同。开发商以商品房买卖合同抵付进度款。").includes("construction"));
  for (const [g, id] of [["投资人要求创始人回购股权", "vam"], ["上班路上被车撞，公司没交社保", "work-injury"], ["大股东把业务转给自己另一家公司", "directors-duty"], ["公司注销了，欠我的钱找谁要", "dissolution"], ["三个人合伙开店，一个要退出", "partnership"], ["健身房闭店，年卡的钱不退", "prepaid-card"], ["卖方收了首付不过户，房子涨价了", "house-resale"], ["开发商晚交房半年，业主要违约金", "housing-presale"], ["股东出资加速到期", "shareholder-enforcement"]] as const) assert.ok(ids(g).includes(id), `${g} → ${ids(g).join(",")}`);
});

test("核题：说“无法核对”的不算核过；真答“无”的各种写法都认", () => {
  for (const t of ["这几道题的材料无法核对。", "抱歉，我无法完成这项任务。"]) assert.equal(answeredCheck(t), false, t);
  for (const t of ["无", "无。", "**无**", "- 无", " 无 ", "漏说｜1｜a.docx｜原话｜原因"]) assert.equal(answeredCheck(t), true, t);
});

test("先想好的一半先交，后一半写好再交一次，不重复给", async () => {
  const seen: string[] = [];
  let finish!: (t: string) => void;
  const rest = new Promise<string>((r) => (finish = r));
  const db = { rows: [] as string[], get: () => ({ body: seen.at(-1)! }) };
  startBrief("half-1", async (early) => {
    early({ text: "", sweep: ["1. 甲：前提不成立"], queries: [] });
    return { text: await rest, sweep: ["1. 甲：前提不成立"], queries: [] };
  }, (t) => (seen.push(t), offerBrief("half-1")));
  assert.equal(seen.length, 1, "不等另一半");
  assert.ok(halfBrief(seen[0]!));
  assert.match(takeBrief(db as never, "half-1")!.advance_notes, /前提不成立[\s\S]*写好了会再给你一次/);
  finish("【逐项说理】\n1. 理由甲");
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!halfBrief(seen[1]!) && seen[1]!.includes("前提不成立") && seen[1]!.includes("理由甲"), "存下来的是完整的一份");
  const second = takeBrief(db as never, "half-1")!.advance_notes;
  assert.match(second, /理由甲/);
  assert.doesNotMatch(second, /前提不成立/);
});

test("补列的意见里改好了的也算进“改了几条”；和上一版比的话认得出，比对方两版合同的不算", () => {
  const reply = "## 独立复核处理情况\n1. 已改：第三段。\n";
  const said = splitHandling(reply, { asked: [1], open: [3], unknown: [], settled: [1, 2], total: 3 }).reply;
  assert.match(said, /提了 3 条[\s\S]*改了 2 条；第 3 条核对下来还没改好/);
  const versus = (t: string) => decisionIssues(t).some((x) => x.key === "reply-versus");
  assert.ok(versus("和上一版相比，删掉了第二项请求。") && versus("起诉状已写好，这一版补上了利息。"));
  assert.ok(!versus("和上一版合同相比，对方删掉了付款条件。") && !versus("本轮新增 200 万元注册资本。") && !versus("本轮补充协议约定回购价。"));
});

test("我方首选写法因为“律师还没定”没写进修订稿的，列必须改；说清楚原因的、没出修订稿的不列", () => {
  const redline = { filename: "补充协议（修订稿）.docx", text: "第2.2条 回购价款＝投资款×（1＋12%）的n次方。" };
  const note = (text: string) => ({ filename: "审查意见书（内部稿）.docx", text });
  const got = keptOriginal([redline, note("首选年化 6% 单利。上述数字尚未确定，本次修订未写入。")], "未定前修订稿保留 12% 复利和不抵扣。");
  assert.equal(got.length, 1);
  assert.equal(got[0]!.must, true);
  assert.match(got[0]!.fix, /首选写法的，直接写进修订稿/);
  assert.deepEqual(keptOriginal([note("上述数字尚未确定，本次修订未写入。")], ""), []);
  assert.deepEqual(keptOriginal([redline, note("首选年化 6% 单利，已写入修订稿第 2.2 条，待客户确认。保留发送记录，待确认后归档。")], "回购利率按 6% 单利写进修订稿，请客户确认，最低可以让到 8%。"), []);
  assert.match(answerNote({ notes: { assumed: ["补偿、分红抵扣回购价"] } }, true), /不要因为律师没定，就把对方那条对我方不利的原文留着/);
});
