/** V57 D-696：律师按页说篇幅——认得出说的是几页；写完排一遍数实际页数，超了告诉助手。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createDocx } from "@zr-legal/docx-engine";
import { clientLongIssue } from "../src/services/ask-check.ts";
import { assertNotRewritten } from "../src/services/rewrite-check.ts";
import { docxPages, pageLimitOf, pageLimitTarget, pagesNote, pdfPageCount } from "../src/services/page-limit.ts";
import { pageCountNote } from "../src/tools/tools/length-note.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, newMatter, putArtifact } from "./v55-helpers.ts";

test("认出页数上限：各种说法；材料页码、分页说明不算；说了两个不同的不猜", () => {
  for (const [s, n] of [
    ["篇幅控制在三页以内，结论先行。", 3],
    ["不超过两页：不认可解除", 2],
    ["不要超过 5 页", 5],
    ["写成一张纸以内", 1],
    ["最多十二页", 12],
    ["压缩到2页，2 页以内为准", 2],
    ["请看合同第三页", null],
    ["第 3 页以内的内容别改", null],
    ["正文三页以内，附件不超过五页", null],
    ["每页内不超过二十行", null],
    ["写一份催告函", null],
  ] as const)
    assert.equal(pageLimitOf(s), n, s);
});

test("页数上限对准说的那一份：摘要、证据目录、附件的上限不套到正文上；没提文件而有几份的不猜（架构复评 A4）", () => {
  const A = ["民事答辩状.docx", "证据目录.docx"];
  const t = (goal: string, files: string[]): string => ((x) => (x ? `${x.filename ?? "认不出"}:${x.limit}` : "不核"))(pageLimitTarget(goal, files));
  assert.equal(t("起草尽调报告，另附一页以内的摘要给客户", ["尽职调查报告.docx"]), "认不出:1");
  assert.equal(t("起草尽调报告，另附一页以内的摘要给客户", ["尽职调查报告.docx", "摘要（给客户）.docx"]), "摘要（给客户）.docx:1");
  assert.equal(t("证据目录两页以内，答辩状写透", A), "证据目录.docx:2");
  assert.equal(t("附件清单不超过3页，正文不限", A), "认不出:3");
  assert.equal(t("请写一份备忘录给我，限三页，结论写在最前面", ["研究备忘录-担保.docx"]), "研究备忘录-担保.docx:3");
  assert.equal(t("出一份审查意见，再给客户的老板写一页纸，只讲三件事", ["审查意见书.docx", "给老板的一页纸.docx"]), "给老板的一页纸.docx:1");
  assert.equal(t("控制在两页以内", ["回函.docx"]), "回函.docx:2");
  assert.equal(t("控制在两页以内", ["回函.docx", "来函应对.docx"]), "认不出:2");
  assert.equal(t("这份三页纸的合同帮我审一下，质保期限三年", ["意见书.docx"]), "不核");
  // 说材料的不当成要求（架构第五轮 B1）
  assert.equal(t("被告当时写了一张纸条承认欠款，帮我起草起诉状", ["民事起诉状.docx"]), "不核");
  assert.equal(t("对方只给出两页纸的合同，写一份审查意见", ["审查意见书.docx"]), "不核");
  assert.equal(t("当时双方就写了一页纸，没有约定违约金，写一份法律意见书", ["法律意见书.docx"]), "不核");
  // 说了页数、名字差几个字或提到了别的文书，照样核
  assert.equal(t("写一封催告函，说明对方违约的经过，控制在两页以内", ["催告函.docx"]), "催告函.docx:2");
  assert.equal(t("帮我写一封律师函，不超过两页", ["催款函.docx"]), "催款函.docx:2");
  assert.equal(t("写答辩状，针对起诉状的三点理由逐条回应，控制在五页以内", ["民事答辩状.docx"]), "民事答辩状.docx:5");
  assert.equal(t("写一份答辩意见，控制在三页以内，证据目录另附", A), "民事答辩状.docx:3");
  assert.equal(t("出一份审查意见，在合同原件上出修订稿，再给客户的老板写一页纸，只讲最要紧的三件事", ["审查意见书（内部稿）-经销合同.docx", "经销合同审查汇报（致管理层）.docx"]), "经销合同审查汇报（致管理层）.docx:1");
});

test("数页：页目录不算一页；引擎不在、排不出来返回空，不编数", async () => {
  const pdf = Buffer.from("1 0 obj <</Type /Pages /Count 2>> 2 0 obj <</Type /Page /Parent 1 0 R>> 3 0 obj <</Type/Page/Parent 1 0 R>>");
  assert.equal(pdfPageCount(pdf), 2);
  const engine = (f: () => Promise<any>, available = true) => ({ available, convert: f }) as any;
  assert.equal(await docxPages(engine(async () => ({ bytes: pdf })), Buffer.alloc(1)), 2);
  assert.equal(await docxPages(engine(async () => { throw new Error("坏了"); }), Buffer.alloc(1)), null);
  assert.equal(await docxPages(engine(async () => ({ bytes: pdf }), false), Buffer.alloc(1)), null);
  assert.equal(await docxPages(undefined, Buffer.alloc(1)), null);
  assert.match(pagesNote(2, 3).note, /实际 3 页，律师要的是 2 页以内/);
  assert.equal(pagesNote(3, 3).over, 0);
});

let k: TestKernel;
before(async () => { k = await makeKernel(); });
after(() => k.kernel.close());

test("随工具结果带回：任务里说了页数才数；没有排版引擎时不带", async () => {
  const M = await newMatter(k);
  const who = { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer" };
  const A = putArtifact(k, M, answerDocx(), { ...who, lineage: "p1" });
  const db = k.kernel.db;
  let goal = "写一份答辩状，两页以内";
  const ctx = (pages?: (b: Buffer) => Promise<number | null>): any => ({ claims: { rid: "run_x" }, db: { all: () => [], get: (sql: string, args: unknown[]) => (/FROM runs/.test(sql) ? { g: goal } : db.get(sql, args as any)) }, blobs: k.kernel.blobs, ...(pages ? { pages } : {}) });
  let asked = 0;
  const three = async (b: Buffer): Promise<number> => (asked++, assert.ok(b.length > 1000), 3);
  assert.deepEqual(await pageCountNote(ctx(three), A), { page_count: pagesNote(2, 3) });
  assert.deepEqual(await pageCountNote(ctx(), A), {});
  assert.deepEqual(await pageCountNote(ctx(async () => null), A), {});
  goal = "写一份答辩状";
  assert.deepEqual(await pageCountNote(ctx(three), A), {});
  assert.equal(asked, 1, "没说页数就不排");
});

test("给当事人本人看的说明：律师没说几页，写完超过四页就叫重写短的；四页以内、顾问意见书不提", async () => {
  const M = await newMatter(k);
  const who = { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer" };
  const note = putArtifact(k, M, answerDocx(), { ...who, lineage: "c1", filename: "给阮某的说明.docx" });
  const opinion = putArtifact(k, M, answerDocx(), { ...who, lineage: "c2", filename: "法律意见书（草稿）.docx" });
  const db = k.kernel.db;
  const ctx = (n: number): any => ({ claims: { rid: "run_x" }, db: { all: () => [], get: (sql: string, args: unknown[]) => (/FROM runs/.test(sql) ? { g: "发一封回函，再给她本人写一份说明" } : db.get(sql, args as any)) }, blobs: k.kernel.blobs, pages: async () => n });
  const long = (await pageCountNote(ctx(7), note)).page_count!;
  assert.deepEqual([long.pages, long.limit, long.over], [7, 4, 3]);
  assert.match(long.note, /排出来 7 页[\s\S]*压到 4 页以内[\s\S]*同一标题整份重写一份短的/);
  assert.deepEqual(await pageCountNote(ctx(4), note), {});
  assert.deepEqual(await pageCountNote(ctx(7), opinion), {});
});

test("复核叫把这一份压短的，改稿时可以整份重写；没叫压的照旧退回", async () => {
  const M = await newMatter(k);
  const db = k.kernel.db;
  const line = (i: number): string => `第${i}件事，${["协议约定逾期满三十日可以书面通知解除", "八月份的分成只到账六千元", "推广费没有任何单据", "表妹的账号先停下来不要播", "公司的来函十日内要答复", "一月份开播要先拿到书面同意", "微信记录和后台截图都不要删"][i % 7]}，请照着办。`;
  const long = createDocx("给阮某的说明", [{ heading: "一、你问的几件事", paragraphs: Array.from({ length: 7 }, (_, i) => line(i)) }]);
  const run = "run_shorten";
  db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by) VALUES (?,?,?,?,?,?,?,?)`, [run, "ten_test-firm", M, "a1.agent_task", "1", "running", "k_shorten", "usr_test-firm_test-lawyer"]);
  for (const f of ["给阮某的说明.docx", "回函.docx"]) db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [run, putArtifact(k, M, long, { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer", lineage: f, filename: f })]);
  const ev = (seq: number, type: string, payload: unknown): void => void db.run(`INSERT INTO run_events (run_id, seq, type, payload) VALUES (?,?,?,?)`, [run, seq, type, JSON.stringify(payload)]);
  const issue = clientLongIssue("给阮某的说明.docx", 7, 4, 6)!;
  ev(1, "review.completed", { items: [{ no: 4, level: "must", where: `《${issue.filename}》${issue.where}`, problem: issue.problem, fix: issue.fix }] });
  ev(2, "review.fix_started", {});
  const short = [{ heading: "", paragraphs: ["今天发通知，先不要播。"] }];
  const brief = [{ heading: "", paragraphs: ["能不能解除：逾期满三十日就可以。", "八月只到账六千，差一万四。", "微信记录和后台截图都不要删，十日内要回公司的函，最晚十二月三十日。", "一月开播先要拿到书面同意，表妹的账号先停。", "推广费没有单据，对方拿不出来就不用给。"] }];
  const put = (title: string, s: typeof short) => () => assertNotRewritten({ db, blobs: k.kernel.blobs }, run, title, s);
  assert.doesNotThrow(put("给阮某的说明", brief));
  assert.throws(put("给阮某的说明", short), /不是重写/, "叫压短不是删到只剩一句");
  assert.throws(put("回函", brief), /不是重写/);
  // 架构第十五轮 S6：顺带提到的、写着不必压缩的、留给律师定的，不算叫这一份压短；最近一次回看里已经没有这一条的，也不再放行
  let seq = 3;
  for (const i of [
    { level: "must", where: "《回函.docx》正文", problem: "《给阮某的说明》也太长", fix: "《给阮某的说明》压到 4 页以内" },
    { level: "must", where: "《给阮某的说明.docx》全文", problem: "篇幅不短", fix: "不必压缩篇幅，补一句日期" },
    { level: "should", where: "《给阮某的说明.docx》全文", problem: issue.problem, fix: issue.fix },
  ]) {
    ev(seq++, "review.followup", { open_items: [{ no: 1, ...i }] });
    assert.throws(put("给阮某的说明", brief), /不是重写/, i.fix);
  }
  ev(seq++, "review.followup", { open_items: [{ no: 4, level: "must", where: `《${issue.filename}》${issue.where}`, problem: issue.problem, fix: issue.fix }] });
  assert.doesNotThrow(put("给阮某的说明", brief));
  ev(seq++, "review.followup", { open_items: [] });
  assert.throws(put("给阮某的说明", brief), /不是重写/, "压好以后不再放行");
});

test("“再给某人写一页纸：……”后面没写是什么文件，认给这个人看的那一份；认不出就说没认出，不拿律师函顶（V57 第十四轮新案）", () => {
  const files = ["服务协议（修改对照表）.docx", "服务协议（修订稿）.docx", "给权知夏的说明：1 月 18 日上线怎么安排.docx"];
  const goal = "在对方发来的稿子上直接改，带修订痕迹；对方可能不答应的条款另给我一张谈判用的表；再给权知夏写一页纸：1 月 18 日能不能上线、谁来办，问的几句话一句一句答。";
  assert.deepEqual(pageLimitTarget(goal, files), { filename: files[2], limit: 1 });
  assert.deepEqual(pageLimitTarget("起草律师函，再给顾总写两页纸，讲清楚要不要起诉", ["律师函-致霁蓝.docx", "致顾总：要不要起诉.docx"]), { filename: "致顾总：要不要起诉.docx", limit: 2 });
  assert.deepEqual(pageLimitTarget("给某行长写一页纸说清楚能不能放款", ["法律意见书.docx", "一页纸-能不能放款.docx"]), { filename: "一页纸-能不能放款.docx", limit: 1 });
  assert.deepEqual(pageLimitTarget("给老板写一页纸，再写起诉状", ["起诉状.docx", "证据目录.docx"]), { filename: null, limit: 1 });
  // 没有“写”字的：“另给某人一页纸”
  const quit = ["律师函.docx", "退伙结算协议.docx", "起草说明与待定事项-退伙结算协议.docx", "给翟闻笛的说明.docx"];
  assert.deepEqual(pageLimitTarget("先写一封律师函，再起草退伙结算协议，拿不准的数先留空；另给翟闻笛一页纸：现在退不退得了、大概能拿多少。", quit), { filename: "给翟闻笛的说明.docx", limit: 1 });
  assert.deepEqual(pageLimitTarget("起草起诉状，再给老板两页纸讲清楚利弊", ["民事起诉状.docx", "给老板的说明.docx"]), { filename: "给老板的说明.docx", limit: 2 });
  for (const g of ["对方只给了我们一页纸，帮我写起诉状", "他当时给我一页的收据，帮我写起诉状", "请给出合同第一页的问题", "对方给三页合同让我签，帮我审"]) assert.equal(pageLimitTarget(g, ["民事起诉状.docx", "说明.docx"]), null, g);
});

test("架构第十九轮 N3、S7：说现在是几页的不当成要求；给谁看的那一份认不准就说认不出", () => {
  const A = ["给老板的说明.docx", "律师函.docx"];
  for (const [g, files, want] of [
    ["给老板的说明现在是两页，压到一页", A, "给老板的说明.docx:1"],
    ["给老板的说明排出来四页，压到两页以内", A, "给老板的说明.docx:2"],
    ["把给老板的说明从两页压到一页。别的文件不动。", A, "给老板的说明.docx:1"],
    ["律师函压到两页以内，给老板的说明不动", A, "律师函.docx:2"],
    ["起草协议，再给老板两页纸", ["退伙协议.docx", "给老板的说明.docx"], "给老板的说明.docx:2"],
    ["起草尽调报告，给投资人另写一页纸", ["尽职调查报告.docx"], "认不出:1"],
    ["给法官两页纸就行", ["致沈某某的说明.docx", "答辩状.docx"], "认不出:2"],
  ] as const) {
    const r = pageLimitTarget(g, files);
    assert.equal(r ? `${r.filename ?? "认不出"}:${r.limit}` : null, want, g);
  }
  assert.equal(pageLimitTarget("上次给法务部的意见是六页，这次写短", ["法律意见书.docx"]), null);
});
