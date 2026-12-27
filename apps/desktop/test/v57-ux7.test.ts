/** V57 第六轮界面评审：表格里跳不到不说跳到了、待填写在谁名下、提问不切成半句、跳过的题留记录、事实四档与条数一致。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decisionsLeft, factMarksSummary, factStateOf, lawGroups, listedOnly, type CitationItem, openFactCount, previewFactMarks, unlistedText, type FactMarkView } from "../src/lib/citation-review.ts";
import { notThere } from "../src/lib/doc-layout.ts";
import { startsAnew } from "../src/lib/matter-ask.ts";
import { articleIn, blockOfCite } from "../src/lib/doc-page.ts";
import { goalRows, ownWords, saidText } from "../src/lib/goal-brief.ts";
import { longStep } from "../src/lib/progress.ts";
import { reviewLeft, withoutCheckNote } from "../src/lib/run-pane.ts";
import { SCENARIOS } from "../src/lib/scenarios.ts";
import { markRows, marksLine } from "../src/lib/office-view.ts";
import { askedLine, boxName, needsWords, splitQuestion } from "../src/lib/question-answers.ts";
import { blankWhere, factsLeftLine, factsUnlistedLine } from "../src/lib/signoff-page.ts";
import { oneRowEach, taskName } from "../src/lib/tasks-page.ts";
import { buildSteps } from "../src/lib/timeline.ts";

test("题目不切成读不懂的半句：离开前一句不知道在问什么的，连前一句一起放大", () => {
  const q = "银行已在收到函件的二月十日出具证明，但申请书里没有随附该证明的复印件，也没有说明原因。是否立即补正？";
  assert.deepEqual(splitQuestion(q), { ask: q, lead: "" });
  const both = "对方的回函里说货已经收到，只是对数量有异议，仓库的签收单上也只写了件数。没有原件时如何选择？";
  assert.equal(splitQuestion(both).lead, "", "前一句就是要问的事");
  const quoted = "材料里有两份说法不同的记录，仓库写的是三十箱，物流公司写的是二十八箱，都没有盖章。是否把“少了两箱。这算不算违约？”写进函里？";
  assert.equal(splitQuestion(quoted).ask, "是否把“少了两箱。这算不算违约？”写进函里？", "引号里不断句");
  assert.equal(askedLine("合同约定验收后三十日内付款，材料里没有写验收日期，也没有验收单，付款期限因此算不出来。验收是哪一天？"), "验收是哪一天？", "短问句自己说得清的照旧");
});

test("要自己填的选项停在这一题；引擎说的“其他”在卡上叫补充说明", () => {
  for (const o of [{ label: "我来补充数值" }, { label: "另外提供一份清单" }, { label: "按实际发生", description: "请在“其他”中写明金额" }, { label: "其他日期" }]) assert.equal(needsWords(o), true, o.label);
  for (const o of [{ label: "按合同约定的 30 日" }, { label: "请求对方提供发票" }, { label: "不写", description: "函里不提这一笔" }]) assert.equal(needsWords(o), false, o.label);
  assert.equal(boxName("请在“其他”中写明金额"), "请在“补充说明”中写明金额");
  assert.equal(boxName("主张其他损失"), "主张其他损失");
});

test("几道题只答了一部分：题号照卡上的，没答的写明哪几题、助手怎么处理", () => {
  const steps = buildSteps([
    { event_id: 1, type: "agent.question", payload: { question_id: "q1" }, created_at: "2026-12-18T00:00:00Z" },
    { event_id: 2, type: "agent.question_answered", payload: { question_id: "q1", answer_lines: ["问：给几天宽限？　答：7 天", "问：抬头写谁？　答：公司全称"], skipped: [{ no: 2, q: "要不要抄送？" }, { no: 4, q: "用哪种快递？" }] }, created_at: "2026-12-18T00:00:01Z" },
  ] as never);
  assert.deepEqual(steps.map((s) => [s.title, s.asked]), [
    ["问你：1. 给几天宽限？ 2. 要不要抄送？ 3. 抬头写谁？ 4. 用哪种快递？", undefined],
    ["你的回答", "1. 7 天\n3. 公司全称"],
    ["第 2、4 题没答：助手按自己的判断往下写，在答复里写明是怎么处理的", undefined],
  ]);
});

const fact = (id: string, status: "confirmed" | "proposed") => ({ fact_id: id, statement: `事实${id}`, status, filename: null, quote: null });
const mark = (raw: string, status: "confirmed" | "proposed", facts: FactMarkView["facts"], more: Partial<FactMarkView> = {}): FactMarkView => ({ raw, nth: 1, status, facts, ...more });

test("事实四档：橙字只给还没确认的；材料里写着的说在哪一份；写得更多的只提一句", () => {
  const open = mark("a", "proposed", [fact("1", "confirmed"), fact("2", "proposed"), fact("3", "proposed")], { unmatched: ["9日"] });
  const sourced = mark("b", "proposed", [fact("1", "confirmed")], { unmatched: ["4,800元"], sourced: [{ value: "4,800元", filename: "对账单.xlsx" }] });
  const calc = mark("c", "proposed", [], { unmatched: ["334,950元"] });
  const more = mark("d", "proposed", [fact("1", "confirmed")], { other: true });
  const same = mark("e", "proposed", [fact("1", "confirmed")], { elsewhere: ["2026年3月1日"] });
  const marks = [open, sourced, calc, more, same, mark("f", "confirmed", [fact("1", "confirmed")])];
  assert.deepEqual(marks.map(factStateOf), ["proposed", "unlisted", "unlisted", "wider", "wider", "confirmed"]);
  const cites = previewFactMarks(marks);
  assert.deepEqual(cites.map((c) => c.tone), ["orange", "gray", "gray", "gray", "gray", "confirmed"]);
  assert.equal(cites[1]!.label, "“4,800元”，对账单里写着");
  assert.match(cites[1]!.title, /《对账单\.xlsx》里写着，没进事实清单/);
  assert.match(cites[2]!.title, /常是算出来的/);
  // 任务页、下拉、签发页同一个数
  const line = marksLine(cites)[0]!;
  assert.equal(openFactCount(marks), 2);
  assert.equal(markRows(line.list).filter((r) => r.hint.endsWith("未确认")).length, 2);
  assert.equal(line.label, "案件事实 6 处，2 条待你确认，2 处写了清单里没有的日期或金额，2 处和清单不全一样");
  assert.deepEqual([line.warn, markRows(line.list)[0]!.label], [true, "事实2"]);
  assert.equal(factsLeftLine(marks), "稿子里写到的案件事实，有 2 条你们还没有确认过。");
  assert.equal(factsUnlistedLine(marks), "稿子里有 2 处写了事实清单里没有的日期或金额，1 处材料里写着，其余多是算出来的，对照原件或计算明细看一眼。");
  assert.match(factMarksSummary(marks), /已确认 1 处 · 未确认 2 条 · 清单里没有 2 处 · 和清单不全一样 2 处/);
  assert.equal(unlistedText([sourced]), "1 处写了事实清单里没有的日期或金额，材料里都写着，对照原件或计算明细看一眼。");
  // 一条要确认的都没有：不挂橙字
  const quiet = marksLine(previewFactMarks([sourced, more]))[0]!;
  assert.deepEqual([quiet.warn, quiet.info], [false, true]);
});

test("待填写在谁名下；认不出是谁的，给上一行原文", () => {
  assert.match(blankWhere({ near: "身份证号", whose: "乙方二", no: 3 } as never), /乙方二/);
  assert.match(blankWhere({ near: "开户行", above: "6.1 甲方应将借款汇入下列账户：", no: 3 } as never), /下列账户/);
});

test("没跳到就说没跳到，告诉他是哪几个字", () => {
  assert.match(notThere([{ key: "b1", text: "不动产权证书号：【待填】", cell: { table: 1, row: 2 } }] as never, "b1", "【待填】"), /没能跳到这一处：表格里的“不动产权证书号：”/);
});

test("依据→看这一段：法名和条号分在两格的、同一段里法名只写一次的，都落到写着条号的那一处", () => {
  const cell = (key: string, row: number, col: number, text: string) => ({ key, text, cell: { table: 1, row, col, header: "", lead: 0 } });
  const p = (key: string, text: string) => ({ key, text, cell: null });
  const blocks = [
    p("a", "可以依据《中华人民共和国民事诉讼法》第一百零三条、第一百零五条申请冻结。"),
    p("b", "违约责任依《民法典》第五百八十五条、第五百八十四条处理。"),
    cell("t1", 1, 1, "《中华人民共和国民事诉讼法》（2024年1月1日施行）"),
    cell("t2", 1, 2, "第五十九条、第一百零三条、第一百零五条"),
    cell("t3", 1, 3, "第三人参加诉讼、保全"),
    p("c", "民法典第五百八十五条及合同编通则解释第六十四条、第六十五条可以一并考虑。"),
  ] as never;
  const at = (raw: string, nth = 1, claim = "") => blockOfCite(blocks, { raw, nth }, claim);
  assert.equal(at("《中华人民共和国民事诉讼法》第一百零三条"), "a");
  assert.equal(at("《中华人民共和国民事诉讼法》第一百零五条"), "a", "法名只在前半句写了一次");
  assert.equal(at("《中华人民共和国民事诉讼法》（2024年1月1日施行）第一百零三条"), "t2", "带日期的是依据表里那一行，落在条号那一格");
  assert.equal(at("《中华人民共和国民事诉讼法》第一百零三条", 2), "t2", "第二处在表里");
  assert.equal(at("《民法典》第五百八十四条"), "b");
  assert.equal(at("民法典第五百八十五条"), "c", "没有书名号的也认");
  assert.equal(at("《最高人民法院关于适用〈中华人民共和国民法典〉合同编通则若干问题的解释》第六十五条", 1, "民法典第五百八十五条及合同编通则解释第六十四条、第六十五条可以一并考虑。"), "c", "正文写的是简称，照引它的那句话找");
  assert.equal(at("《公司法》第八十八条"), null, "真没有的不猜");
  assert.equal(articleIn("《中华人民共和国民事诉讼法》（2024年1月1日施行）第一百零三条第二款"), "第一百零三条第二款");
});

test("合不合用：依据表里只列条号的、同一句重复写的，跟着正文那一句一起定", () => {
  const it = (key: string, claim: string, raw = "《民法典》第五百三十五条"): CitationItem => ({ key, raw, claim, state: "support_pending", kind: "ok", reason: null, law_name: "中华人民共和国民法典", effective: "2021-01-01", article_text: "……", decision: null }) as never;
  assert.ok(listedOnly("《中华人民共和国民法典》（2021年1月1日施行）第五百三十五条、第五百三十七条 规定到期债权受影响时的代位行使。"));
  assert.ok(listedOnly("第一百八十八条、第二百零一条、第三百一十一条"));
  assert.ok(listedOnly("其中原引民事诉讼法旧条号，现对应第一百零三条。"));
  assert.ok(!listedOnly("《民法典》第五百三十五条规定，债务人怠于行使债权的，债权人可以代位行使。"), "正文里说条文内容的，仍要单独看");
  assert.ok(!listedOnly("可以依据《民法典》第五百三十五条另行起诉。"));
  const items = [it("k1", "可以依据《民法典》第五百三十五条另行起诉。"), it("k2", "《民法典》（2021年1月1日施行）第五百三十五条、第五百三十七条"), it("k3", "代位权的范围以到期债权为限，见《民法典》第五百三十五条。"), it("k4", "可以依据《民法典》第五百三十五条另行起诉。"), it("k5", "《民法典》第五百四十一条 规定撤销权期间。", "《民法典》第五百四十一条")];
  const uses = lawGroups(items).groups.flatMap((g) => g.articles.flatMap((a) => a.uses.map((u) => [u.item.key, ...u.also.map((x) => x.key)])));
  assert.deepEqual(uses, [["k1", "k4", "k2"], ["k3"], ["k5"]], "每一处都在里面，一处不少");
  assert.equal(decisionsLeft(items), 3);
});

test("气泡只放他打的字：卡片的引子、系统补的交代不算；后面几格另排", () => {
  const card = "请就以下问题出具正式的法律意见书（Word），签署栏留空：{question}。致送对象：{addressee}。用途：{purpose}。";
  assert.deepEqual(goalRows("请就以下问题出具正式的法律意见书（Word），签署栏留空：四个问题：一、能不能不签；二、能不能撤销。致送对象：某公司董事会。用途：内部参考。", card), [{ text: "四个问题：一、能不能不签；二、能不能撤销" }, { label: "致送对象", text: "某公司董事会" }, { label: "用途", text: "内部参考" }]);
  assert.deepEqual(goalRows(ownWords("请答复以下问题：请写一份答复：该不该签？拿不准的先问我。\n读者是本公司的业务部门与管理层：按企业法务的口径写。")), [{ text: "请写一份答复：该不该签？拿不准的先问我" }], "他的话里有冒号、句号也不拆开");
  // 凡是卡片说明“……：{他打的字}”开头的，引子都认得出来
  for (const c of SCENARIOS) {
    const m = /^([^{]*：)\{(\w+)\}/.exec(c.goal ?? "");
    if (!m || c.fields.find((f) => f.key === m[2])?.kind !== "long") continue;
    assert.equal(saidText(`${m[1]}他打的话。`), "他打的话", `${c.id} 的引子没认出来：${m[1]}`);
  }
});

test("复核、改稿这两步写已经多久、一般多久；过了二十分钟才按“没有进展”提示", () => {
  const e = (type: string, at: string) => ({ type, created_at: at });
  const t = (hm: string) => Date.parse(`2026-12-25T${hm}:00Z`);
  const on = [e("review.started", "2026-12-25T10:00:00Z")];
  assert.match(longStep(on, t("10:11"))!, /正在独立复核，已经 11 分钟（一般 5 分钟左右，文件多的要十来分钟）/);
  assert.equal(longStep(on, t("10:21")), null);
  assert.equal(longStep([...on, e("review.completed", "2026-12-25T10:05:00Z")], t("10:06")), null);
  assert.match(longStep([...on, e("review.completed", "2026-12-25T10:05:00Z"), e("review.fix_started", "2026-12-25T10:05:10Z")], t("10:05"))!, /正在按复核意见改稿（一般/);
  // 改完又核一遍的写第几次；上一次复核完了、改稿还没收尾的不出错（架构第十四轮小项）
  const again = [...on, e("review.completed", "2026-12-25T10:05:00Z"), e("review.fix_started", "2026-12-25T10:05:10Z"), e("review.fix_outcome", "2026-12-25T10:08:00Z"), e("review.started", "2026-12-25T10:08:10Z")];
  assert.match(longStep(again, t("10:10"))!, /正在独立复核（第 2 次），已经 1 分钟/);
});

test("收尾只说一遍：黄框列了没做完的，答复里不再重复；核过不用改的不说成都改过了", () => {
  const reply = "写好了一份律师函。\n\n> **系统核对**：第 3 条还没改好：期限没写。\n\n**独立复核**：提了 4 条意见，改了 3 条；1 条还没改好（见上面“系统核对”）。见《独立复核意见》。";
  assert.doesNotMatch(withoutCheckNote(reply), /系统核对/);
  assert.match(withoutCheckNote(reply), /写好了一份律师函。\n\n\*\*独立复核\*\*/);
  assert.match(reviewLeft("**独立复核**：提了 4 条意见，助手逐条核过，文件没有再改，见《独立复核意见》。", 2), /助手逐条核过，文件没有再改，还有 2 条等你看。/);
  const steps = (back: Record<string, unknown>) =>
    buildSteps([
      { event_id: 1, type: "review.fix_outcome", payload: { status: "succeeded", must: 3, revised: 0 }, created_at: "2026-12-25T10:00:00Z" },
      { event_id: 2, type: "review.followup", payload: back, created_at: "2026-12-25T10:01:00Z" },
    ] as never).map((s) => s.title);
  assert.ok(steps({ must: 3, open: [], unknown: [], justified: 3 }).includes("助手逐条核过复核意见，文件没有再改"));
  assert.ok(steps({ must: 3, open: [2], unknown: [], justified: 0 }).some((x) => /3 条必须改的意见，助手没有改动文件/.test(x)));
});

test("侧栏、任务页一件事只占一行；同一张卡片做过几回的，名字前面写这一回写的是什么", () => {
  const r = (run_id: string, over: Record<string, unknown> = {}) => ({ run_id, thread: run_id, matter_id: "m", goal: "请起草：催款律师函。", title: "律师函 / 催告函", scenario: "a1.agent_task", updated_at: "2026-12-25T02:09:00Z", ...over }) as never;
  const runs = [r("r3", { thread: "r2", about: "2026年10月花材款" }), r("r2", { about: "2026年10月花材款" }), r("r1", { about: "花材供应货款" }), r("r0", { about: "" })];
  assert.deepEqual(oneRowEach(runs).map((x: any) => x.run_id), ["r3", "r1", "r0"], "追问和它接着的那次合成一行，点进去是最近的一次");
  assert.deepEqual(oneRowEach(runs).slice(0, 2).map(taskName as never), [`${new Date().getFullYear() === 2026 ? "" : "2026年"}10月花材款 · 律师函 / 催告函`, "花材供应货款 · 律师函 / 催告函"]);
  assert.match(taskName(r("r0", { about: "" })), /^律师函 \/ 催告函 · .*\d/, "还没有成果的带时间");
  assert.equal(taskName(r("r9")), "律师函 / 催告函", "没有重名的不加");
});

test("点过去停在清单里没有的那个日期、金额上；一处对上几条事实的，写和这几个字最像的那一条", () => {
  const facts = [fact("甲方在9月10日发货", "confirmed"), fact("LC-03于2026年9月12日交付石禾公司", "confirmed"), fact("数控铣床途中侧翻", "confirmed")];
  const none = mark("2026年10月13日", "proposed", facts, { unmatched: ["2027年10月13日"], spots: [{ value: "2027年10月13日", nth: 2 }] });
  const [c] = previewFactMarks([none]);
  assert.deepEqual([c!.go, c!.label], [{ raw: "2027年10月13日", nth: 2 }, "“2027年10月13日”"]);
  const [w] = previewFactMarks([mark("数控铣床途中侧翻", "proposed", facts, { other: true })]);
  assert.deepEqual([w!.go, w!.label], [undefined, "清单里写的是：事实数控铣床途中侧翻"]);
  const [e] = previewFactMarks([mark("石禾公司", "proposed", facts, { elsewhere: ["9月12日"], spots: [{ value: "9月12日", nth: 1 }] })]);
  assert.deepEqual([e!.go?.raw, e!.label], ["9月12日", "“9月12日”清单里也有，说的可能是另一件事"]);
});

test("再写一份点了名的文书，是另写一份；改样子的、照刚才说的，还是接着这一份", () => {
  for (const t of ["再写一份催款律师函，这次催第三笔", "再写一封律师函，催8月的绿植租摆费", "再起草一份答辩状", "帮我再写一份保全申请书"]) assert.equal(startsAnew(t), true, t);
  for (const t of ["再写一份简短一点的律师函", "再写一份律师函，语气硬一点", "再写一份英文的律师函", "再写一份更正式的合同", "照刚才说的再写一份律师函", "再写一份给客户看的"]) assert.equal(startsAnew(t), false, t);
});

test("同一张卡片做过几回的，先写这一回写的是什么，今年的年份不写", () => {
  const r = { title: "律师函 / 催告函", goal: "", scenario: "a1.agent_task", updated_at: "2026-12-25T00:00:00Z" };
  assert.equal(taskName({ ...r, about: "2026年8月绿植租摆费" }), "8月绿植租摆费 · 律师函 / 催告函");
  assert.equal(taskName({ ...r, about: "2025年8月租金" }), "2025年8月租金 · 律师函 / 催告函");
  assert.match(taskName({ ...r, about: "" }), /^律师函 \/ 催告函 · /);
  assert.equal(taskName(r), "律师函 / 催告函");
});
