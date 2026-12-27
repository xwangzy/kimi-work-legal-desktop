/** V57 第十二轮律师评审归纳的七类毛病里，能由程序拦的几类。案情虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { forLawyerToDecide, type ReviewFinding } from "../src/services/independent-review.ts";
import { askedToWrite, dropAbsent, keepAnswered, settleSameRound } from "../src/services/review-guard.ts";
import { freezeOverClaim, halfQuotes, rateBothWays } from "../src/services/half-quote-check.ts";
import { askCheckMessages, clientLongIssue, parseAskCheck } from "../src/services/ask-check.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { addedCheckMessages } from "../src/services/added-check.ts";
import { clientNotes, clientPages, pageLimitTarget } from "../src/services/page-limit.ts";
import { skippedQuestionsOf } from "../src/services/run-answers.ts";
import { makeKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { clientReadDocs, counterReadDocs, counterReadMessages, parseCounterRead } from "../src/services/counter-read.ts";

const f = (no: number, problem: string, fix: string, extra: Partial<ReviewFinding> = {}): ReviewFinding => ({ no, where: "《民事起诉状.docx》正文", problem, basis: "", fix, must: true, level: "must", ...extra });

test("照律师追问新写的句子，复核叫删的不自动删；泄密、编造的照删", () => {
  const added = ["知悉打赏事实不等于同意以共同财产进行大额处分，原告对该处分不予认可。"];
  const cut = f(1, "这句话等于替对方说话：“知悉打赏事实不等于同意以共同财产进行大额处分”。先认了知情", "删掉这句，改成“原告不予认可”", { hint_key: "counter|x" });
  const [kept] = keepAnswered([cut], added);
  assert.equal(kept!.must, false);
  assert.ok(forLawyerToDecide(kept!), "改稿提示里标成留给律师定，不会被当成“建议改”顺手改掉");
  assert.match(kept!.problem, /照你的话新写/);
  assert.equal(keepAnswered([{ ...cut, hint_key: "insider-said|x" }], added)[0]!.must, true, "内部的话照删");
  assert.equal(keepAnswered([{ ...cut, problem: `材料里没有这件事，属于编造：“${added[0]!.slice(0, 30)}”` }], added)[0]!.must, true, "编的照删");
  assert.equal(keepAnswered([cut], ["被告应于每月五日前支付抚养费三千元，至孩子年满十八周岁止。"])[0]!.must, true, "不是这一轮写的照旧");
  assert.equal(keepAnswered([cut], [])[0]!.must, true);
  // 架构第十五轮 K1：通读报上来的漏内部话、说反、读不通，编出来的事，写进来的时间再近也照改；只嫌写多了的才留给律师
  const bad = "【第 4 项：AI 建议否认，待你确定】被告已于2026年3月付清全部货款，故应承担违约责任。";
  for (const p of ["这句话是写给律师或内部看的，不该出现在发出去的文书里", "这句话的意思说反了", "这句话读不通"])
    assert.equal(keepAnswered([f(1, `${p}：“${bad.slice(0, 40)}”`, "删掉", { hint_key: "counter|y" })], [bad])[0]!.must, true, p);
  for (const p of ["材料里没有写过这件事", "案卷中没有任何材料能印证", "只有口头说法，没有证据", "这是内部备忘里的话"])
    assert.equal(keepAnswered([f(1, `${p}：“${added[0]!.slice(0, 30)}”`, "删去这句")], added)[0]!.must, true, p);
  assert.equal(keepAnswered([f(1, `这句与上文重复，啰嗦：“${added[0]!.slice(0, 30)}”`, "删去这句")], added)[0]!.must, false);
});

test("同一轮一条叫写上、一条叫删掉同一句：都留给律师定；有硬伤的那条照办", () => {
  const add = f(1, "正文没有写被告长期不开股东会", "补一句“被告自2022年以来未召开股东会、未分配利润”");
  const del = f(2, "这句内部清单写着还没核实：“被告自2022年以来未召开股东会、未分配利润”", "删去这句", { hint_key: "insider-unproven|x" });
  const both = settleSameRound([add, del]);
  assert.deepEqual(both.map((x) => [x.must, forLawyerToDecide(x)]), [[false, true], [false, true]]);
  assert.match(both[0]!.problem, /与第 2 条正好相反/);
  const hard = settleSameRound([add, { ...del, hint_key: "insider-said|x" }]);
  assert.deepEqual(hard.map((x) => x.must), [false, true]);
  assert.deepEqual(settleSameRound([add, f(3, "“诉讼费由被告承担”写重了", "删去一处")]).map((x) => x.must), [true, true], "说的不是同一句，互不影响");
});

test("前几轮交过、仍然有效的文件，不说成没有交", () => {
  const names = ["债权申报书-云溪公司.docx", "债权金额计算表.xlsx"];
  const r = dropAbsent([f(1, "成果中没有债权申报书，无法提交管理人", "补交一份"), f(2, "债权申报书的利息算到了受理日之后", "改到受理日止"), f(3, "没有写明取回的依据", "补一句")], names);
  assert.deepEqual(r.kept.map((x) => x.no), [2, 3]);
  assert.match(r.misread[0]!, /前几轮已经交过/);
  // 架构第十五轮 K2：说的是内容写错了，不是没有交
  const wrong = ["本金未按《债权金额计算表》扣除 3 月已付的 20 万元", "利息起算日没有与《债权申报书》对齐", "未说明《债权申报书》何时送达", "没有引用《债权申报书》作为证据", "收款账号没有照《债权申报书》写"].map((p, i) => f(i + 1, p, "改对"));
  assert.equal(dropAbsent(wrong, names).kept.length, wrong.length);
  assert.equal(dropAbsent([f(1, "没有提交《债权申报书》", "补交"), f(2, "本次缺少单独的《债权金额计算表》", "补交")], names).kept.length, 0);
});

test("改稿后新报的叫删，正是前面意见叫写上的：认出来；没关系的照旧", () => {
  const asked = [f(4, "漏了一件事", "在第三段补“被告自2022年以来未召开股东会、未分配利润”")];
  assert.equal(askedToWrite("insider-unproven|x", "被告自2022年以来未召开股东会、未分配利润", asked, "删去这句")?.no, 4);
  assert.equal(askedToWrite("evref|x", "被告自2022年以来未召开股东会、未分配利润（证据9）", asked, "改成“证据7”"), null, "照意见补的那句编号错了，照改");
  assert.equal(askedToWrite("insider-said|x", "被告自2022年以来未召开股东会、未分配利润", asked, "删去这句"), null, "泄密的照删");
  assert.equal(askedToWrite("sweeping|x", "原告多次催要均无结果", asked, "删去这句"), null);
});

test("引对方的话只引前半句：提醒后半句；引全的、后半句别处写了的不提", () => {
  const M = [{ filename: "03-沟通.docx", text: "2026 年 12 月 8 日，对方：“账是公司机密，章程写了要我同意，不给。你自己在外面干什么你清楚。”" }];
  const doc = (text: string) => [{ filename: "民事起诉状.docx", text }];
  const [i] = halfQuotes(doc("被告答复：“账是公司机密，章程写了要我同意，不给。”"), M);
  assert.match(i!.problem, /后面还有“你自己在外面干什么你清楚。”/);
  assert.equal(i!.must, false);
  assert.equal(halfQuotes(doc("被告答复：“账是公司机密，章程写了要我同意，不给。你自己在外面干什么你清楚。”"), M).length, 0);
  assert.equal(halfQuotes([{ filename: "顾问答复.docx", text: "他说“账是公司机密，章程写了要我同意，不给。”" }], M).length, 0, "给当事人看的不管");
});

test("批注说对方的比例过高，自己又用了同一个比例", () => {
  const T = { filename: "合同（修改对照表）.docx", text: "日千分之五折合年化约180%，明显过高，调整为日万分之五；" };
  const own = { filename: "合同（修订后全文）.docx", text: "每迟延一日按月租金的千分之五向乙方支付违约金；\n逾期付款的，按日万分之五支付违约金。" };
  const [i, ...rest] = rateBothWays([T, own]);
  assert.equal(rest.length, 0, "调整后的那个比例、换算出来的年化都不算被批的");
  assert.match(i!.key, /千分之五/);
  assert.equal(rateBothWays([T, { ...own, text: "逾期付款的，按日万分之五支付违约金。" }]).length, 0);
});

test("申请冻结的数远大于同一份文书写明的债权；写明组成的不提", () => {
  const D = (text: string) => [{ filename: "追加被执行人申请书.docx", text }];
  const [i] = freezeOverClaim(D("生效判决债权暂计为2,181,388.08元至2,182,342.44元。\n对焦某名下财产在5,900,000元范围内采取查封、扣押、冻结措施。"));
  assert.match(i!.problem, /2,182,342\.44/);
  assert.equal(freezeOverClaim(D("债权合计186,000元。\n在1,191,000元限额内冻结，保全数额由以下各项组成：补偿465,000元＋股权726,000元。")).length, 0);
  assert.equal(freezeOverClaim(D("债权合计2,000,000元。\n在2,000,000元范围内冻结。")).length, 0);
  assert.equal(freezeOverClaim(D("尚欠货款合计500,000元。\n违约金暂计200,000元。\n请求在700,000元范围内冻结被告银行存款。")).length, 0, "两笔请求加起来够得着");
});

test("叫人这几天去交的文书自己没写也没说：必须改；写了的、现成的材料、已经说明没写的不提", () => {
  const docs = [{ filename: "顾问答复.docx", text: "今天先提交人身安全保护令申请，不等离婚立案。\n2026年12月25日\n向监事发书面起诉请求" }, { filename: "民事起诉状.docx", text: "民事起诉状\n此致" }];
  const goal = "写起诉状；写给她的说明；算清楚钱；说清楚先后";
  const ok = "要求｜写起诉状｜做到了｜《民事起诉状.docx》：此致｜无";
  const keys = (line: string, kept: { filename: string; text: string }[] = []) => parseAskCheck(`${ok}\n${line}`, { goal, docs, reply: "", kept }).map((x) => x.key.split("|")[0]);
  assert.deepEqual(keys("没起草｜今天先提交人身安全保护令申请，不等离婚立案。｜人身安全保护令申请书｜今天｜够"), ["not-drafted"]);
  assert.deepEqual(keys("没起草｜2026年12月25日；向监事发书面起诉请求｜致监事的书面起诉请求函（追责）｜2026年12月25日｜够"), ["not-drafted"], "抄的话跨了两格也认");
  assert.deepEqual(keys("没起草｜今天先提交人身安全保护令申请，不等离婚立案。｜人身安全保护令申请书｜今天｜够", [{ filename: "人身安全保护令申请书.docx", text: "" }]), [], "前几轮交过");
  assert.deepEqual(keys("没起草｜今天先提交人身安全保护令申请，不等离婚立案。｜身份证复印件｜今天｜够"), []);
  assert.match(askCheckMessages({ goal, docs, reply: "", stance: "原告" })![0]!.content, /没起草｜/);
});

test("内部清单写“发出后补填”的，诉状里那句不删；材料里写着的“没有”不算没核", () => {
  const docs = [{ filename: "民事起诉状.docx", text: "被告自2022年以来未召开股东会、未分配利润。\n2026年12月25日，原告再次向被告发出请求函，请求查阅。" }, { filename: "提交前核对清单.xlsx", text: "没有核实后续修订和全体股东书面决定\n12月25日函发出与妥投事实于发函后补充确认" }, { filename: "股东查账函.docx", text: "本函通过特快专递同时送达，寄送凭证由本人留存。" }];
  const M = [{ filename: "02-线索.docx", text: "2022 年起没有开过股东会，也没有分过。" }];
  const run = (line: string, m = M) => parseInsiderClash(line, docs, m);
  assert.deepEqual(run("没核｜没有核实后续修订和全体股东书面决定｜民事起诉状.docx｜被告自2022年以来未召开股东会、未分配利润｜删去"), []);
  assert.equal(run("没核｜没有核实后续修订和全体股东书面决定｜民事起诉状.docx｜被告自2022年以来未召开股东会、未分配利润｜删去", []).length, 1, "材料里没写的照旧报");
  const [i] = run("没核｜12月25日函发出与妥投事实于发函后补充确认｜民事起诉状.docx｜2026年12月25日，原告再次向被告发出请求函｜删去");
  assert.equal(i!.must, false);
  assert.match(i!.fix, /留着，不删/);
  assert.deepEqual(run("没核｜12月25日函发出与妥投事实于发函后补充确认｜股东查账函.docx｜本函通过特快专递同时送达，寄送凭证由本人留存｜留着"), [], "要发的那封函说的是它自己");
});

test("改稿新写的句子：带上证据目录，问拿不拿得出证据；没有目录的不问", () => {
  const docs = [{ filename: "民事起诉状.docx", text: "被告共支付146万元。" }];
  const ask = (d: { filename: string; text: string }[]) => addedCheckMessages({ added: [{ filename: "民事起诉状.docx", text: "被告共支付146万元。" }], docs: d, orders: [], asked: [], stance: "原告" })!;
  const m = ask([...docs, { filename: "证据目录.xlsx", text: "1｜公司登记信息" }]);
  assert.match(m[0]!.content, /拿得出证据吗/);
  assert.match(m[1]!.content, /公司登记信息/);
  assert.doesNotMatch(ask(docs)[0]!.content, /拿得出证据吗/);
});

test("“不超过两页的说明”认到给老板的那一份；没说页数的客户说明超过四页提醒、六页必须压", () => {
  const files = ["房屋租赁合同（修改对照表）.docx", "房屋租赁合同（修订稿）.docx", "房屋租赁合同签约说明（致滕总）.docx"];
  assert.deepEqual(pageLimitTarget("请在合同上直接出修订稿；再给滕总写一份不超过两页的说明：能不能签。", files), { filename: files[2], limit: 2 });
  assert.equal(pageLimitTarget("请写一份不超过三页的答辩状", ["民事答辩状.docx", "情况说明.docx"])?.filename, "民事答辩状.docx");
  assert.deepEqual(clientNotes([...files, "法律意见书.docx", "顾问答复-离婚.docx"], "写给她本人看"), [files[2], "顾问答复-离婚.docx"]);
  // 架构第十五轮 K3：给公司、法务部的答复不套四页；律师说了大概几页、不限页数的照律师说的
  const four = (name: string, goal: string): boolean => clientNotes([name], goal).length > 0;
  for (const [n, g, want] of [
    ["顾问答复-供货合同五问.docx", "就这份供货合同的五个问题写顾问答复，给公司法务部，依据和相反意见都要写", false],
    ["顾问答复-供货合同五问.docx", "写一份答复给他看，他不懂法", true],
    ["给董事会的说明.docx", "写一份说明给公司董事会", false],
    // 架构第十六轮 K3：收件人是部门、总监的，话里带“看得懂”“老板”也不套；文件名后面带着对方公司名的照样算
    ["顾问答复-供货合同五问.docx", "给公司法务部写顾问答复，写得让业务部门也看得懂", false],
    ["顾问答复-员工解除.docx", "给人事总监写一份顾问答复，讲清楚能不能解除", false],
    ["顾问答复-货款争议.docx", "写一份顾问答复，对方公司向老板催款三次，问能不能不付", false],
    ["给陈总的说明-星河公司欠款.docx", "给陈总写一份说明，讲清楚跟星河公司的账怎么算", true],
    ["给周某的说明.docx", "证据部分写细一点。再写一封信告诉他最坏赔多少", true],
    ["给滕总的说明.docx", "给滕总写份说明，不限页数", false],
    ["给阮某的说明.docx", "起诉状写详细一点。另外给她本人写一份说明", true],
    ["给阮某的说明.docx", "再给她本人写一份说明，写详细点没关系", false],
  ] as const)
    assert.equal(four(n, g), want, `${n}｜${g}`);
  // 第十六轮 M1：说了“两页左右”的，按他说的数提醒，不能比没说更松
  assert.deepEqual([clientPages("两页左右的说明"), clientPages("给老板写一份说明，三页左右"), clientPages("起诉状八页左右。另给他写份说明"), clientPages("写一份说明")], [{ fine: 3, max: 4 }, { fine: 4, max: 5 }, { fine: 4, max: 6 }, { fine: 4, max: 6 }]);
  assert.equal(clientLongIssue("顾问答复.docx", 4, 4, 6), null);
  assert.deepEqual([clientLongIssue("顾问答复.docx", 5, 4, 6)!.must, clientLongIssue("顾问答复.docx", 8, 4, 6)!.must], [false, true]);
});

test("有对外文书又有给当事人的说明：两头各读一遍；客户那一遍问办不成怎么办", () => {
  const docs = [{ filename: "民事起诉状.docx", text: "请求判令离婚。" }, { filename: "顾问答复-离婚.docx", text: "先让他搬出去，再谈孩子的事情。" }];
  assert.equal(counterReadDocs(docs)!.to, "opponent");
  assert.deepEqual(clientReadDocs(docs)!.main.map((d) => d.filename), ["顾问答复-离婚.docx"]);
  assert.equal(clientReadDocs([docs[0]!]), null);
  const only = [{ filename: "签约说明（致滕总）.docx", text: "先拿到业主同意再签。" }];
  assert.equal(counterReadDocs(only)!.to, "client", "只有给老板的说明，也有人替他读");
  assert.equal(clientReadDocs(only), null, "已经照客户读过，不读第二遍");
  const q = { docs, materials: [], orders: [], goal: "", stance: "原告" };
  assert.match(counterReadMessages({ ...q, client: true })!.messages[0]!.content, /没有退路/);
  assert.doesNotMatch(counterReadMessages(q)!.messages[0]!.content, /没有退路/);
  const [i] = parseCounterRead("没有退路｜先让他搬出去，再谈孩子的事情。｜他不搬怎么办没有写｜写明十天不搬就申请保护令", [docs[1]!]);
  assert.equal(i!.must, true);
  assert.match(i!.problem, /办不成/);
});

test("律师跳过没答的题：答复没写按什么处理的，交回去补一句；写了的、不是这几题的不报", () => {
  const goal = "起草一封律师函，写明欠款金额和付款期限，落款写今天的日期，抬头写对方公司全称";
  const docs = [{ filename: "律师函.docx", text: "请贵司于收到本函之日起七日内支付欠款 4,800 元。" }];
  const p = { goal, docs, reply: "律师函已写好。", answers: [], skipped: ["要不要同时抄送对方母公司？", "用哪种快递寄出？"] };
  const m = askCheckMessages({ ...p, stance: "卖方" })!;
  assert.match(String(m[0]!.content), /没答的题｜题目/);
  assert.match(String(m[1]!.content), /跳过没答的题[\s\S]*要不要同时抄送对方母公司/);
  assert.doesNotMatch(String(askCheckMessages({ ...p, skipped: [], stance: "卖方" })![0]!.content), /没答的题/);
  const out = parseAskCheck([
    "要求｜写明欠款金额和付款期限｜做到了｜律师函.docx：请贵司于收到本函之日起七日内支付欠款 4,800 元｜无",
    "没答的题｜要不要同时抄送对方母公司？｜没写｜无｜这一题你没答，函里没有抄送母公司，要抄送告诉我一声",
    "没答的题｜用哪种快递寄出？｜写了｜按邮政特快专递写的｜无",
    "没答的题｜要不要起诉？｜没写｜无｜编出来的题",
  ].join("\n"), p);
  assert.deepEqual(out.map((x) => [x.key.split("|")[0], x.filename, x.must]), [["skipped-silent", "最终答复", true]]);
  assert.match(out[0]!.fix, /最终答复加一句：这一题你没答，函里没有抄送母公司/);
});

test("跳过的题从账本里读，只读这一次任务的", async () => {
  const tk = await makeKernel({});
  try {
    const M = await newMatter(tk);
    for (const r of ["run_x", "run_y"]) tk.kernel.db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by) VALUES (?,?,?,?,?,?,?,?)`, [r, "ten_test-firm", M, "a1.agent_task", "1", "succeeded", `k_${r}`, "usr_test-firm_test-lawyer"]);
    const add = (run: string, seq: number, payload: unknown): void => {
      tk.kernel.db.run(`INSERT INTO run_events (run_id, attempt_id, seq, type, payload, created_at) VALUES (?, NULL, ?, 'agent.question_answered', ?, '2026-12-25T00:00:00Z')`, [run, seq, JSON.stringify(payload)]);
    };
    add("run_x", 1, { answer_lines: ["问：甲　答：乙"], skipped: [{ no: 2, q: "要不要抄送？" }, { no: 4, q: "用哪种快递？" }] });
    add("run_x", 2, { answer_lines: ["问：丙　答：丁"] });
    add("run_x", 5, { skipped: [{ no: 1, q: "写给谁？" }] });
    add("run_x", 6, { answer_lines: ["问：写给谁？　答：公司"] }); // 后来又问了一次并答了
    add("run_y", 1, { skipped: [{ no: 1, q: "别的任务的题" }] });
    assert.deepEqual(skippedQuestionsOf(tk.kernel.db, "run_x"), ["要不要抄送？", "用哪种快递？"]);
  } finally {
    await tk.kernel.close();
  }
});

test("给客户的审查意见书：默认五页以内，超过八页必须压；律师定了页数、说了不限的照他的（V57 产品负责人评审：两页的合同写了 19 页）", () => {
  const f = "审查意见书（致客户，待律师定稿）-展厅设计施工合同.docx";
  const goal = "审这份合同，我们是施工方。给客户一份审查意见，再出一份能直接发给甲方的修订稿。";
  assert.deepEqual(clientNotes([f, "审查意见书（内部稿）-展厅设计施工合同.docx", "展厅设计施工合同（修订稿）.docx", "问题清单-展厅.xlsx"], goal), [f]);
  assert.deepEqual(clientPages(goal, f), { fine: 5, max: 8 });
  assert.equal(clientLongIssue(f, 5, 5, 8), null);
  const long = clientLongIssue(f, 19, 5, 8)!;
  assert.equal(long.must, true);
  assert.match(long.fix, /《问题清单》/);
  assert.equal(clientLongIssue(f, 7, 5, 8)!.must, false);
  assert.deepEqual(clientPages("给客户写一份审查意见，大概两页", f), { fine: 3, max: 4 });
  assert.deepEqual(clientNotes([f], "审查意见写得详细一点，不限页数"), []);
  // 当事人看的说明口径不变
  assert.deepEqual(clientPages("给她写一份说明", "给当事人的说明.docx"), { fine: 4, max: 6 });
});
