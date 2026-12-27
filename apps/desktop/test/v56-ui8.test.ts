// V56 第八轮界面评审：改稿找对那一份、问句先直接答、排着的下一件、立场别填反（D-617～D-619）
import assert from "node:assert/strict";
import { splitPlan } from "../src/lib/plan-sections.ts";
import { draftText } from "../src/lib/home-inbox.ts";
import { runName } from "../src/lib/labels.ts";
import { decidedWords, planDecisions } from "../src/lib/plan-decisions.ts";
import { test } from "node:test";
import { asksOnly, askPlaceholder, compareHref, draftChoice, queuedNote, queueLine } from "../src/lib/matter-ask.ts";
import { directPlan } from "../src/lib/ask-direct.ts";
import { suggestStance } from "../src/lib/matter-place.ts";
import { beyondAsked, revisionLine } from "../src/lib/run-conclusion.ts";
import { lengthText } from "../src/lib/length-target.ts";
import { preselectDocs, SCENARIOS } from "../src/lib/scenarios.ts";

const f1 = { run_id: "run_1", document_version_ids: ["d1"], title: "起草起诉状" };
const f2 = { run_id: "run_2", document_version_ids: ["d2"], title: "写答辩状" };
const all = [
  { title: "民事起诉状", version: 4, artifact_version_id: "a4", follow: f1, main: true },
  { title: "提交前核对清单", version: 2, artifact_version_id: "a5", follow: f1, main: false },
];

test("上一件是问一句：照这个改稿，改的是本事项写出来的那份；几份都像又没点名，列出来让律师点", () => {
  assert.equal(draftChoice("照这个改稿，只改用到这个数的地方，其他不动", [], all)?.title, "民事起诉状");
  assert.equal(draftChoice("把起诉状第三项改掉", [], all)?.title, "民事起诉状");
  const two = [...all, { title: "民事答辩状", version: 1, artifact_version_id: "b1", follow: f2, main: true }];
  const c = draftChoice("照这个改稿", [], two);
  assert.equal(c?.title, null);
  assert.deepEqual(c?.options.map((d) => d.title), ["民事起诉状", "民事答辩状"]);
  assert.equal(draftChoice("把答辩状第二部分改短一点", [], two)?.title, "民事答辩状");
  // 接着的那件事自己写过稿子的，照旧先认它的
  assert.equal(draftChoice("把第二部分改短", [{ title: "律师函", version: 1 }], two)?.title, "律师函");
  // 点的名哪份都对不上：不是在说它们
  assert.equal(draftChoice("把租赁合同第五条改一下", [], all), null);
  assert.equal(draftChoice("照这个改稿", [], []), null);
});

test("要改的稿子是别的事写的：接着写它的那件事做，刚才的问答一起带过去", () => {
  const ctx = { follow: { run_id: "run_q", document_version_ids: ["d1", "d2"], title: "问还欠多少" }, last_run: "run_q" };
  const base = { docs: [], fresh: false, answer: false, viewing: null, length: null };
  const p = directPlan({ ...base, words: "照这个改稿", target: all[0]! }, ctx, new Set(["d1", "d2"]));
  assert.equal(p.followOf, "run_1");
  assert.equal(p.replyOf, "run_q");
  assert.deepEqual(p.documentIds, ["d1"]);
  assert.deepEqual(p.viewing, { kind: "artifact", id: "a4" });
  assert.match(p.goal, /要改的是《民事起诉状》第 4 版/);
  // 没说“这个”“刚才”的，不带
  assert.equal(directPlan({ ...base, words: "把起诉状第三项改掉", target: all[0]! }, ctx, new Set()).replyOf, undefined);
  // 接着的就是那件事：照旧
  const same = directPlan({ ...base, words: "再短一点", target: { title: "民事起诉状", version: 4 } }, { follow: { run_id: "run_1", document_version_ids: ["d1"], title: "起草起诉状" }, last_run: "run_1" }, new Set(["d1"]));
  assert.equal(same.followOf, "run_1");
  assert.equal(same.replyOf, undefined);
  // 写它的那件事接不上了：到文书页改
  assert.equal(directPlan({ ...base, words: "照这个改稿", target: { ...all[0]!, follow: null } }, ctx, new Set()).openDoc, "a4");
  // 另开一件，不接
  assert.equal(directPlan({ ...base, words: "算一下利息", fresh: true, target: null }, ctx, new Set()).followOf, undefined);
});

test("问一句的先直接答；要写、要审、要改的不算问一句", () => {
  for (const t of ["对方说漏水停业三天要扣房租，按材料能扣吗，最多扣多少", "保证金先抵违约金、物业费、占用费，还欠多少", "诉讼时效过了没有？", "这份合同的违约金约定怎么算", "对方的抗辩站得住吗", "什么时候到期？"]) assert.equal(asksOnly(t), true, t);
  for (const t of ["写一份起诉状，要多少违约金你来定", "帮我审一下这份合同，能签吗", "把违约金改成多少合适？改好给我", "起草律师函", "整理一份证据目录，看看有没有漏的", "出一份意见书，说明能不能解除", "检索一下类似案例怎么判"]) assert.equal(asksOnly(t), false, t);
});

test("排着的下一件：什么时候开始说清楚，和上一件在等律师的情况对得上", () => {
  const q = (o: object) => ({ mode: "go" as const, state: "waiting" as const, note: null, ...o });
  assert.match(queueLine(q({}), "running", true), /做完就开始，离开这一页也算数/);
  assert.match(queueLine(q({ mode: "card" }), "running", true), /给你确认卡再开始/);
  assert.match(queueLine(q({}), "waiting_input", true), /上一件在等你处理/);
  assert.equal(queueLine(q({}), "running", false), "排在后面");
  assert.match(queueLine(q({ state: "ready", note: "上一件没有做成" }), null, true), /上一件没有做成，这件等你看一眼/);
  assert.match(queuedNote("running"), /先排上/);
  assert.match(queuedNote("waiting_input"), /在等你处理/);
  assert.doesNotMatch(askPlaceholder(null, false, true), /做完再说/);
});

test("帮员工申请仲裁是劳动者一边；公司被员工申请仲裁、公司给员工写通知的不变", () => {
  const S = ["原告", "被告", "用人单位", "劳动者", "申请人", "被申请人"];
  for (const t of ["老板不给加班费，帮员工申请仲裁", "帮员工申请仲裁，要加班费", "替被辞退的员工要经济补偿", "代理离职人员申请劳动仲裁"]) assert.equal(suggestStance(t, S), "劳动者", t);
  for (const t of ["员工申请仲裁要加班费", "员工提了仲裁，帮公司写答辩书", "帮公司应对员工申请的劳动仲裁"]) assert.equal(suggestStance(t, S), "用人单位", t);
  assert.notEqual(suggestStance("公司要给员工写解除劳动合同通知书", S), "劳动者");
});

test("字数和律师上次看的那一版比，写明第几版；“按你的意见修改”点了名材料里没有的，不拿别的合同顶上", () => {
  assert.equal(lengthText({ chars: 3700, delta: 161, check: null }, { short: true, since: 2 }), "3,700 字 · 比第 2 版多 161 字");
  assert.equal(lengthText({ chars: 3700, delta: 0, check: null }, { short: true, since: 2 }), "3,700 字 · 和第 2 版一样长");
  assert.equal(compareHref("a4", "a2"), "/doc/a4?from=a2");
  const card = SCENARIOS.find((c) => c.skill === "doc-revise")!;
  const docs = [{ document_version_id: "c1", filename: "服务合同B.docx" }];
  assert.deepEqual(preselectDocs(card, docs, "把答辩状第二部分改短一点"), []);
  assert.deepEqual(preselectDocs(card, docs, "把服务合同第五条改一下"), ["c1"]);
  assert.deepEqual(preselectDocs(card, docs, "语气再客气一点"), ["c1"]);
});

test("改稿的结论头一句：改了几段、在哪几节、请求动没动；助手交代的多改的地方单列", () => {
  const from = { version: 2 };
  assert.equal(revisionLine({ from, changes: [{ kind: "changed" }, { kind: "changed" }, { kind: "added" }], places: ["事实与理由"], asks: "same" }, "民事起诉状"), "《民事起诉状》比第 2 版改了 2 段、加了 1 段，在“事实与理由”。请求事项没有变。");
  assert.match(revisionLine({ from, changes: [{ kind: "changed" }], places: ["诉讼请求"], asks: "changed" }, "民事起诉状")!, /请求事项有改动，请逐项看/);
  assert.match(revisionLine({ from, changes: [], places: [], asks: "same" }, "民事起诉状")!, /没有改动/);
  assert.equal(revisionLine({ from: null, changes: [] }, "民事起诉状"), null);
  assert.equal(beyondAsked("改了两段。\n\n**超出要求的改动：** 抵扣改为自副本送达起生效，因为合同没有约定。\n"), "抵扣改为自副本送达起生效，因为合同没有约定。");
  for (const none of ["超出要求的改动：无", "超出要求的改动：没有。", "改了两段。"]) assert.equal(beyondAsked(none), null);
});

test("计划卡：“需要你决定的事”逐条拆出来，建议单列；只把另外写了的带回去（S9）", () => {
  const plan = "## 怎么审\n代表原告。\n\n## 步骤\n1. 算欠租\n\n## 需要你决定的事\n1. **保证金先抵哪一笔**：先抵租金，违约金基数剩 25,000 元；先抵费用，剩 91,240 元。建议先抵租金。\n2. 解除日期写哪一天（建议：12 月 7 日）\n3. 要不要列担保人\n   他签过一份承诺\n\n## 会交出什么\n起诉状。";
  const { items, rest } = planDecisions(plan);
  assert.deepEqual(items.map((x) => x.advice), ["先抵租金", "12 月 7 日", ""]);
  assert.equal(items[0]!.ask, "保证金先抵哪一笔：先抵租金，违约金基数剩 25,000 元；先抵费用，剩 91,240 元。".replace(/。$/, "。"));
  assert.equal(items[1]!.ask, "解除日期写哪一天");
  assert.match(items[2]!.ask, /担保人 他签过一份承诺/);
  assert.doesNotMatch(rest, /需要你决定/);
  assert.match(rest, /会交出什么/);
  assert.equal(decidedWords(items, {}), "", "都没另外写，就是按建议办");
  assert.equal(decidedWords(items, { 1: " 12 月 10 日 " }), "- 解除日期写哪一天\n  律师定：12 月 10 日");
  const loose = "## 怎么审\n一\n## 需要你决定的事\n没有。";
  assert.deepEqual(planDecisions(loose), { items: [], rest: loose }, "没有逐条列的照原样显示");
});

test("任务短名、任务列表里的复核意见、露出的计划编号（小毛病 5、9、11）", () => {
  assert.equal(runName({ goal: "保证金改成先抵违约金、物业费、占用费，剩下的再抵租金。只改用到这几个数的地方，其他不动" }), "保证金改成先抵违约金、物业费、占用费，剩下的再抵租金");
  assert.equal(runName({ goal: "请把第三项请求的违约金起算日改成十二月八日，并且把后面每一处用到这个日期的地方都一起改掉" }), "请把第三项请求的违约金起算日改成十二月八日…", "截在半路的带省略号");
  const base = { fresh: false, created_at: "2026-12-23T10:00:00Z", saved_by_name: null, ai: 0, others: 0 } as any;
  const now = Date.parse("2026-12-23T10:05:00Z");
  assert.equal(draftText({ ...base, requests: [{ by: null, by_name: "独立复核", n: 6, reviewer: true, must: 2 }] }, now), "5 分钟前 · 独立复核有 2 条要你处理，另有 4 条建议");
  assert.equal(draftText({ ...base, requests: [{ by: null, by_name: "独立复核", n: 15, reviewer: true, must: 0 }] }, now), "5 分钟前 · 没有要你处理的意见，独立复核另有 15 条建议");
  const long = "字".repeat(300);
  const { head, restTitles } = splitPlan(`## 一、怎么审\n${long}\n## 二、步骤\n1. 算\n## 三、会交出什么\n${long}\n## 四、需要你决定的事\n${long}`);
  assert.deepEqual(restTitles, ["二、步骤"]);
  assert.doesNotMatch(head, /[一三四]、/);
});

test("下一步按我方立场：被告的案情分析做完不推荐起诉状；没改好的复核意见带原话（第九轮走查）", async () => {
  const { nextForStance } = await import("../src/lib/card-layout.ts");
  assert.deepEqual(nextForStance(["issues", "pleading", "defense"], "被告"), ["issues", "defense"]);
  assert.deepEqual(nextForStance(["issues", "pleading"], "被告（承租方）"), ["issues", "defense"], "换成我方对应的那一份");
  assert.deepEqual(nextForStance(["case-analysis", "defense"], "原告"), ["case-analysis", "pleading"]);
  assert.deepEqual(nextForStance(["preservation", "hearing-outline"], "被告"), ["hearing-outline"], "没有对应的就不列");
  assert.deepEqual(nextForStance(["redraft", "audience-pack"], "买方"), ["redraft", "audience-pack"]);
  const { pendingReviewSuggestions } = await import("../src/lib/review-suggestions.ts");
  const ev = (type: string, payload: any) => ({ type, payload }) as any;
  const first = ev("review.completed", { items: [{ no: 1, level: "must", where: "三", problem: "甲", fix: "" }] });
  const got = pendingReviewSuggestions([first, ev("review.followup", { open: [16], open_items: [{ no: 16, level: "must", where: "第四部分", problem: "正文已经改成 5 元，这里还写着 6 元", fix: "改" }] })]);
  assert.deepEqual(got!.items.map((x) => [x.no, x.where, x.problem]), [[16, "第四部分", "正文已经改成 5 元，这里还写着 6 元"]]);
  assert.match(pendingReviewSuggestions([first, ev("review.followup", { open: [16] })])!.items[0]!.problem, /原文见/, "以前的记录没有原话");
});

test("还没做完的地方：回看过两次只看最后一次；内核清单里写了的不再列第二遍（第九轮走查）", async () => {
  const { problemSteps } = await import("../src/lib/timeline.ts");
  const step = (key: string, title: string, extra: object = {}) => ({ key, level: "lawyer", icon: "fail", title, ...extra }) as any;
  const first = step("1", "复核人回看：必须改的意见里，第 5 条没有落实到文件");
  const second = step("2", "复核人回看：必须改的意见里，第 12 条没有落实到文件");
  assert.deepEqual(problemSteps([first, second]).map((s) => s.key), ["2"]);
  assert.deepEqual(problemSteps([first, step("3", "复核人回看：必须改的意见都已处理", { icon: "ok" })]), []);
  const end = step("4", "部分完成", { icon: "dot", remaining: ["独立复核标为必须改的意见里，第 12 条没有落实到最新版文件：详见《独立复核意见》末尾的“回看”一节"] });
  assert.deepEqual(problemSteps([first, second, end]).map((s) => s.key), ["left:0"]);
});

test("任务名跳过只说立场的开头句", () => {
  assert.equal(runName({ goal: "我们代表买方（云州澄岚数据科技有限公司）。这是卖方发来的服务器采购合同，请从买方立场审查，直接在原件上用修订模式改，附一份审查意见。" }), "这是卖方发来的服务器采购合同，请从买方立场审查…");
  assert.equal(runName({ goal: "我们代表被告（承租人禾味餐饮）。请根据起诉状和材料起草民事答辩状，逐项回应原告的诉讼请求。" }), "请根据起诉状和材料起草民事答辩状，逐项回应原告的诉讼请求");
  assert.equal(runName({ goal: "我们代表买方（云州澄岚数据科技有限公司，注册地在云州市江北区）。看看。" }).startsWith("我们代表买方"), true, "后面没有别的话时照原样");
});
