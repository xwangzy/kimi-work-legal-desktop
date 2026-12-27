/**
 * V57 第二十三轮架构评审的回归：同一类错——看到一个相似的迹象就当成“改好了”或“有依据”，没有核对是不是那一处、那个数、那件事。
 * 每条都有反面的一例。案情、公司名、人名全部虚构。
 */
process.env.ZR_INTERNAL_SECRET = "v57-arch-23-secret-0123456789abcdef";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx } from "@zr-legal/docx-engine";
import { notPicked, stillHeld } from "../src/executor/review/scope.ts";
import { appendLost } from "../src/services/append-only.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import type { ReviewItem } from "../src/services/independent-review.ts";
import { listRequests } from "../src/services/doc-page.ts";
import { pageLimitTarget } from "../src/services/page-limit.ts";
import { filesNamed, fixCheck } from "../src/services/review-items.ts";
import { declineReviewItem, recordReviewerRequests, settledReviewItems } from "../src/services/reviewer-requests.ts";
import { worstIssues } from "../src/services/worst-check.ts";
import { liveTaskIdentity, makeKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let tk: any;
before(async () => { tk = await makeKernel({}, "v57-arch-23"); });
after(async () => { await tk.kernel.close(); });

const HELD = "（复核人认为必须改；因为你说了别的不动，没有改）";
type E = { file: string; was: string; wrote: string };
const listed = (i: { where: string; problem: string; fix: string }, docs: { filename: string; text: string }[], edits: E[]): [boolean, boolean] => [
  notPicked([{ no: 2, level: "must", ...i } as ReviewItem], [1], docs, edits).length > 0,
  stillHeld([{ no: 2, level: "should", ...i, problem: HELD + i.problem } as ReviewItem], docs, [], edits).length > 0,
];
const L = "律师函.docx";

test("M1：两处都要改成同一句，只改了一处的，另一处照旧列着", () => {
  const seven = { where: "《发送前核对》第 3 行", problem: "“付款期限为自本函送达之日起七日内”和律师说的不一致", fix: "改成“自本函送达之日起十五日内”" };
  const docs = [{ filename: L, text: "请贵司自本函送达之日起十五日内付清。" }, { filename: "发送前核对.xlsx", text: "3｜付款期限为自本函送达之日起七日内｜已核" }];
  assert.deepEqual(listed(seven, docs, [{ file: L, was: "请贵司自本函送达之日起七日内付清。", wrote: "请贵司自本函送达之日起十五日内付清。" }]), [true, true], "表没有动过");
  const same = { where: "《律师函》第3段", problem: "“请贵司自收到本函之日起三日内付清全部货款”期限太短", fix: "改成“自收到本函之日起十五日内”" };
  assert.deepEqual(listed(same, [{ filename: L, text: "请贵司自收到本函之日起三日内付清全部货款。\n请贵司自收到本函之日起十五日内提供对账单。" }], [{ file: L, was: "请贵司自收到本函之日起三日内提供对账单。", wrote: "请贵司自收到本函之日起十五日内提供对账单。" }]), [true, true], "同一份里改的是另一段");
  // 反面：说的那一处真改了
  assert.deepEqual(listed(seven, [docs[0]!, { filename: "发送前核对.xlsx", text: "3｜付款期限为自本函送达之日起十五日内｜已核" }], [{ file: "发送前核对.xlsx", was: "付款期限为自本函送达之日起七日内", wrote: "付款期限为自本函送达之日起十五日内" }]), [false, false]);
});

test("M1：漏写两样只补一样的、写到别的文件里的，照旧列着；真写上的不列", () => {
  const two = { where: "《律师函》", problem: "没有写“收款账号”和“开户银行名称”，对方想付也没处付", fix: "补上“收款账号”“开户银行名称”" };
  const one = "请付至我司账户，收款账号6200 0000 0000 0001。";
  assert.deepEqual(listed(two, [{ filename: L, text: one }], [{ file: L, was: "请付至我司账户。", wrote: one }]), [true, true]);
  const both = `${one}开户银行名称：云溪银行望江支行。`;
  assert.deepEqual(listed(two, [{ filename: L, text: both }], [{ file: L, was: "请付至我司账户。", wrote: both }]), [false, false]);
  const omitted = { where: "《律师函》", problem: "律师交代要写的“逾期付款的，按日万分之五支付违约金”，函里没有写", fix: "在末段前补写这一句" };
  const S = "逾期付款的，按日万分之五支付违约金";
  assert.deepEqual(listed(omitted, [{ filename: L, text: "请贵司七日内付款。" }, { filename: "核对表.xlsx", text: `6｜${S}｜函里还没有写` }], [{ file: "核对表.xlsx", was: "", wrote: `6｜${S}｜函里还没有写` }]), [true, true]);
  assert.deepEqual(listed(omitted, [{ filename: L, text: `请付款。${S}。` }], [{ file: L, was: "请付款。", wrote: `请付款。${S}。` }]), [false, false]);
  assert.deepEqual(filesNamed("《律师函》第3段", ["致石桥重工的律师函（定稿）.docx", "核对表.xlsx"]), ["致石桥重工的律师函（定稿）.docx"], "只写了简称");
  assert.deepEqual(filesNamed("《律师函》第3段", ["律师函-八月.docx", "律师函-十月.docx"]), [], "两份都像，不猜");
});

const at = (before: string, after: string) => [{ before, after }];
test("M2：改法叫写成的数和话写上了才算照改", () => {
  const Q = "判令被告支付货款128,600元";
  const F = "改成“126,800元”";
  assert.equal(fixCheck(F, Q, at(`${Q}。`, "判令被告支付货款126,800元。")), "done");
  assert.equal(fixCheck("金额改成126800元", Q, at(`${Q}。`, "判令被告支付货款126,800元。")), "done", "改法里没有引号、没有千分位");
  assert.equal(fixCheck(F, Q, at(`${Q}。`, "判令被告支付货款128,000元。")), "off", "改成了别的数");
  assert.equal(fixCheck(F, Q, at(`${Q}。`, "判令被告向原告支付货款128,600元。")), "off", "只动了旁边的字");
  assert.equal(fixCheck(F, Q, at(`${Q}。`, "判令被告支付货款128,600元（应为126,800元）。")), "off", "错的那个还留着");
  assert.equal(fixCheck(F, Q, []), "untold", "不知道动了哪里");
  const D = "被告于2026年3月2日收货128,600元未付";
  const both = "日期改成“2026年3月12日”，金额改成“126,800元”";
  assert.equal(fixCheck(both, D, at(D, "被告于2026年3月12日收货128,600元未付")), "off", "两处只改了一处");
  assert.equal(fixCheck(both, D, at(D, "被告于2026年3月12日收货126,800元未付")), "done");
  assert.equal(fixCheck("将对应的“2026年11月16日”统一改为“2026年11月14日”，结论不变", "至2026年10月15日、11月16日均已逾期满三十日", at("至2026年10月15日、11月16日均已逾期满三十日。", "至2026年10月15日、11月14日均已逾期满三十日。")), "more", "写着“统一改为”：这一处对了，别处看不到，请律师看一眼（架构第二十五轮 M3）");
  assert.equal(fixCheck("将“2026年11月16日”改为“2026年11月14日”，结论不变", "至2026年10月15日、11月16日均已逾期满三十日", at("至2026年10月15日、11月16日均已逾期满三十日。", "至2026年10月15日、11月14日均已逾期满三十日。")), "done", "同一句里别的日期本来就不改");
  assert.equal(fixCheck("删去这一句，或者写成“【待核：要核什么】”", "被告至今未退", at("被告至今未退。", "")), "done", "说了可以删");
  assert.equal(fixCheck("把底线改成“退还甲方累计已付款扣除已履行服务应付对价后的余额”，一次性费用按月摊销", "退还未履行期间的已收预付款", at("退还未履行期间的已收预付款。", "退还甲方已付款项中扣除已履行服务对价后的余额，实施费按月摊销。")), "off", "用自己的话写的，系统对不上，请律师看一眼");
  assert.equal(fixCheck("语气改平一些", "请贵司立即付款否则后果自负", at("请贵司立即付款否则后果自负。", "请贵司依约付款。")), "untold", "改法没写明写成什么");
  assert.equal(fixCheck("把“自2026年3月2日起计息”改成“自2026年3月2日起至实际付清之日止”", "自2026年3月2日起计息", at("自2026年3月2日起计息。", "自2026年3月2日起至实际付清之日止。")), "done", "原来的数本来就要留");
});

const put = (rid: string, type: string, p: unknown): void => { const n = tk.kernel.db.get(`SELECT COALESCE(MAX(seq),0) AS n FROM run_events WHERE run_id = ?`, [rid]).n; tk.kernel.db.run(`INSERT INTO run_events (run_id, seq, type, payload) VALUES (?,?,?,?)`, [rid, n + 1, type, JSON.stringify(p)]); };
const file = (M: string, live: any, filename: string, lineage: string, paras: string[]): string => {
  const a = putArtifact(tk, M, createDocx(filename.replace(".docx", ""), [{ heading: "一、意见", paragraphs: paras }]), { tenant: live.tid, user: live.uid, filename, lineage });
  tk.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [live.rid, a]);
  return a;
};
const blocks = async (id: string): Promise<number> => (await tk.inv("signoff.view", { artifact_version_id: id })).blockers.filter((b: any) => b.code === "reviewer_open").length;

test("M2：勾了改错的，文书上的卡照挂、写明请律师看，签发页照拦；改对的归掉", async () => {
  const T = "请依法支持原告的诉讼请求。";
  const Q = "判令被告支付货款128,600元";
  const flow = async (now: string): Promise<[string, string | null, number]> => {
    const M = await newMatter(tk);
    const [a, b] = [liveTaskIdentity(tk, M, "a"), liveTaskIdentity(tk, M, "b")];
    const deps = tk.kernel.workDeps(a.tid);
    file(M, a, "民事起诉状.docx", "l1", [`${Q}。`, T]);
    put(a.rid, "review.completed", { items: [{ no: 1, level: "must", where: "《民事起诉状》诉讼请求第1项", problem: `“${Q}”和对账单不一致`, fix: "改成“126,800元”" }] });
    put(a.rid, "review.followup", { open: [1] });
    tk.kernel.db.tx(() => recordReviewerRequests(deps, { run_id: a.rid, matter_id: M, created_by: a.uid }));
    const snap = JSON.parse(tk.kernel.db.get(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [b.rid]).s ?? "{}");
    tk.kernel.db.run(`UPDATE runs SET input_snapshot = ? WHERE run_id = ?`, [JSON.stringify({ ...snap, review_apply: true, followup_of: a.rid, goal: "按独立复核意见修改（以下是我勾选要采纳的 1 条）：\n【1】（必须改）改法：改成“126,800元”" }), b.rid]);
    const v2 = file(M, b, "民事起诉状.docx", "l1", [now, T]);
    put(b.rid, "review.skipped", { reason: "review_apply", items: [] });
    tk.kernel.db.tx(() => recordReviewerRequests(deps, { run_id: b.rid, matter_id: M, created_by: b.uid }));
    const card = listRequests(deps, tk.kernel.db.get(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [v2])).find((r: any) => r.source === "reviewer")!;
    return [card.status, card.note, await blocks(v2)];
  };
  assert.deepEqual(await flow("判令被告支付货款126,800元。"), ["done", "按你勾选的意见改过了", 0]);
  const wrong = await flow("判令被告支付货款128,000元。");
  assert.deepEqual([wrong[0], wrong[2]], ["open", 1]);
  assert.match(wrong[1]!, /和意见写的字面不一样，请你看一眼/);
  assert.deepEqual(await flow(`${Q}。`), ["open", null, 1], "没有改");
});

test("可以更好 2：一条意见点了两份文书，标了不用改，两份的签发页都不再拦它", async () => {
  const M = await newMatter(tk);
  const a = liveTaskIdentity(tk, M, "a");
  const deps = tk.kernel.workDeps(a.tid);
  const letter = file(M, a, "律师函.docx", "l0", ["请于2026年9月20日前付清货款。"]);
  file(M, a, "给沈总的说明.docx", "l1", ["对方应当在九月二十日前付清。"]);
  const run = { run_id: a.rid, matter_id: M, created_by: a.uid };
  put(a.rid, "review.completed", { items: [{ no: 1, level: "must", where: "《律师函》第1段、《给沈总的说明》第1段", problem: "“请于2026年9月20日前付清货款”和律师说的不一致", fix: "两处都改成10月20日" }] });
  put(a.rid, "review.followup", { open: [1] });
  tk.kernel.db.tx(() => recordReviewerRequests(deps, run));
  assert.equal(await blocks(letter), 1);
  tk.kernel.db.tx(() => declineReviewItem(deps, run, a.uid, 1, false));
  assert.deepEqual([settledReviewItems(deps, run), await blocks(letter)], [[1], 0]);
});

test("M3：时刻对得上，还要说的是同一件事；对方认了、机构办了的，材料没写就照报", () => {
  const M = [{ filename: "付款与账户情况.txt", text: "12月8日17:52 出纳付款86万元。18:05 发现付错，打电话给开户行。\n12月9日9:30 与对方会计通话。" }];
  const n = (told: string, said: string): number => parseInsiderClash(`没核｜${told}｜执行异议书.docx｜${said}｜删去这一句`, [{ filename: "执行异议书.docx", text: `${said}。` }, { filename: "提交前核对清单.docx", text: `${told}。` }] as any, M as any).length;
  assert.equal(n("18时05分发现误付并联系银行一节，尚未经律师确认", "18时05分，我司发现付错并打电话给开户行"), 0);
  assert.equal(n("18时05分对方认错并答应退款一节，材料没有记载，尚未核实", "18时05分，对方发现付错后打电话承认该款不属于其所有，并答应当日退回"), 1);
  assert.equal(n("18时05分银行已经受理冻结申请一节，材料没有记载，尚未核实", "18时05分，我司发现付错，打电话给开户行，开户行当即受理了止付申请"), 1);
});

test("可以更好 1：最坏说的不是钱、写成汉字、说到了头的不叫写数；真没给数的照报", () => {
  const n = (...paras: string[]): number => worstIssues([{ filename: "给沈知行的说明.docx", kind: "docx", paragraphs: paras.map((text, i) => ({ where: `第 ${i + 1} 段`, text })), rows: [] } as any], ["最坏会怎么样，你直接告诉我。"]).length;
  assert.equal(n("本案货款共86万元。", "最坏是可能收不回，违约金仍在。"), 1);
  assert.equal(n("本案货款共86万元。", "最坏会怎么样？异议和诉讼都没有拦住执行的，胜诉也可能收不回。"), 1);
  for (const [x, y] of [["抚养费目前每月3,000元。", "最坏是孩子判给对方抚养，您每周可以探视一次。"], ["目前退赔了12万元。", "最坏是三年以上七年以下有期徒刑，不适用缓刑。"], ["这次拟罚款5万元。", "最坏是吊销营业执照，三年内不能再办。"], ["房款共320万元，已经付清。", "最坏是一审、二审都走完，要拖到明年底才能过户。"], ["本案货款共86万元。", "最坏是八十六万元全部收不回。"], ["本金共86万元。", "最坏是本金一分也收不回，律师费也要自己出。"], ["货款共86万元。", "这批货里最差的是第三批，已经退回。"]]) assert.equal(n(x!, y!), 0, y!);
});

test("可以更好 7：给另一个人的一页纸，不压到写给别人的那一份上", () => {
  const f = (said: string, ...files: string[]): string | null | undefined => pageLimitTarget(said, files)?.filename;
  assert.equal(f("再给老板一页纸：钱能不能要回来", "民事起诉状.docx", "给裴以宁的说明.docx"), "给裴以宁的说明.docx");
  assert.equal(f("再给总经理裴以宁一页纸", "民事起诉状.docx", "给裴以宁的说明.docx"), "给裴以宁的说明.docx");
  assert.equal(f("再给裴总一页纸", "民事起诉状.docx", "给裴以宁的说明.docx"), "给裴以宁的说明.docx");
  for (const w of ["再给顾以宁一页纸", "再给财务总监顾以宁一页纸", "再给工会一页纸", "再给银行一页纸", "再给顾总一页纸"]) assert.equal(f(w, "民事起诉状.docx", "给裴以宁的说明.docx"), null, w);
  assert.equal(f("再给客户一页纸", "一页纸-给对方的回函要点.docx", "给裴以宁的说明.docx"), "给裴以宁的说明.docx");
});

test("只叫加一行：换了位置的、合计行往下挪的、空白行被占了的不算丢；真丢的照报", () => {
  const P = (kind: string, atRow: string, before: string, after: string): any => ({ filename: "核对表.xlsx", kind, at: atRow, before, after });
  const add = P("added", "第 6 行", "", "6｜还款承诺书");
  const n = (...ps: any[]): number => appendLost(ps, "表格最后加一行“还款承诺书”").length;
  assert.equal(n(P("removed", "第 4 行", "3｜催款通知书及快递单", ""), add), 1);
  assert.equal(n(P("removed", "第 4 行", "3｜催款通知书及快递单", ""), P("added", "第 5 行", "", "4｜催款通知书、快递单"), add), 0);
  assert.equal(n(P("removed", "第 5 行", "5｜（以下空白）", ""), add), 0);
  assert.equal(n(P("removed", "第 5 行", "合计｜9,600元", ""), add, P("added", "第 7 行", "", "合计｜9,800元")), 0);
});
