/**
 * V57 第二十四轮架构评审的回归：勾了的意见改没改到位、只叫加一行时少了的那一行、同一刻的另一件事、最坏说的是不是钱、一页纸给谁。
 * 每条都有“动过但没改对”的一例。案情、公司名、人名全部虚构。
 */
process.env.ZR_INTERNAL_SECRET = "v57-arch-24-secret-0123456789abcdef";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { stillHeld } from "../src/executor/review/scope.ts";
import { appendLost } from "../src/services/append-only.ts";
import { listRequests } from "../src/services/doc-page.ts";
import type { ReviewItem } from "../src/services/independent-review.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { pageLimitTarget } from "../src/services/page-limit.ts";
import { fixCheck } from "../src/services/review-items.ts";
import * as rr from "../src/services/reviewer-requests.ts";
import { roundDelta } from "../src/services/round-delta.ts";
import { worstIssues } from "../src/services/worst-check.ts";
import { liveTaskIdentity, makeKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let tk: any;
before(async () => { tk = await makeKernel({}, "v57-arch-24"); });
after(async () => { await tk.kernel.close(); });
const at = (b: string, a: string) => [{ before: b, after: a }];

const WRITTEN: [string, string, string, string, string, boolean][] = [
  ["法条序号（汉字）改成了另一条", "改成“依照《中华人民共和国民法典》第五百八十五条第一款”", "依照《中华人民共和国民法典》第五百八十四条", "依照《中华人民共和国民法典》第五百八十四条，被告应付违约金。", "依照《中华人民共和国民法典》第五百八十三条，被告应付违约金。", false],
  ["法条序号（汉字）改对了", "改成“依照《中华人民共和国民法典》第五百八十五条第一款”", "依照《中华人民共和国民法典》第五百八十四条", "依照《中华人民共和国民法典》第五百八十四条，被告应付违约金。", "依照《中华人民共和国民法典》第五百八十五条第一款，被告应付违约金。", true],
  ["要加“连带”，没加，只加了“依法”", "改成“被告二应当对上述债务承担连带清偿责任”", "被告二应当对上述债务承担清偿责任", "被告二应当对上述债务承担清偿责任。", "被告二依法应当对上述债务承担清偿责任。", false],
  ["要加“连带”，写成了“补充”", "改成“被告二应当对上述债务承担连带清偿责任”", "被告二应当对上述债务承担清偿责任", "被告二应当对上述债务承担清偿责任。", "被告二应当对上述债务承担补充清偿责任。", false],
  ["期限（汉字）改成了别的", "改成“请贵司自收到本函之日起十五日内付清全部货款”", "请贵司自收到本函之日起三日内付清全部货款", "请贵司自收到本函之日起三日内付清全部货款。", "请贵司自收到本函之日起三十日内付清全部货款。", false],
  ["期限（汉字）没改，只加了一个字", "改成“请贵司自收到本函之日起十五日内付清全部货款”", "请贵司自收到本函之日起三日内付清全部货款", "请贵司自收到本函之日起三日内付清全部货款。", "敬请贵司务必自收到本函之日起三日内付清全部的货款。", false],
  ["金额（汉字大写）改错", "改成“货款人民币壹拾贰万陆仟捌佰元整”", "货款人民币壹拾贰万捌仟陆佰元整", "尚欠货款人民币壹拾贰万捌仟陆佰元整。", "尚欠货款人民币壹拾贰万捌仟元整。", false],
  ["谁付给谁写反了没改过来", "改成“由乙方向甲方支付违约金”，不是甲方付给乙方", "由甲方向乙方支付违约金", "由甲方向乙方支付违约金。", "应由甲方向乙方支付违约金。", false],
  ["要改成否认，仍是承认", "改成“我方不认可对方主张的欠付金额及计算方式”", "我方认可对方主张的欠付金额及计算方式", "我方认可对方主张的欠付金额及计算方式。", "我方原则上认可对方主张的欠付金额及计算方式。", false],
  ["改法带“删”字，又要改数：数改错了", "金额改成“126,800元”，并删去“含税”二字", "判令被告支付货款128,600元（含税）", "判令被告支付货款128,600元（含税）。", "判令被告支付货款128,000元。", false],
  ["改法带“删”字，又要改数：改对了", "金额改成“126,800元”，并删去“含税”二字", "判令被告支付货款128,600元（含税）", "判令被告支付货款128,600元（含税）。", "判令被告支付货款126,800元。", true],
  ["改法说不要删、要改数，结果没改数", "不要删这一项，金额改成“126,800元”", "判令被告支付货款128,600元", "判令被告支付货款128,600元。", "判令被告立即支付货款128,600元。", false],
  ["改法只说按哪张表改，没写数，改错了", "按对账单的数改", "判令被告支付货款128,600元", "判令被告支付货款128,600元。", "判令被告立即支付货款128,600元。", false],
  ["改法说写明一件事（没加引号），没写", "在这一句后写明逾期违约金的计算标准和起算日", "请贵司付清全部货款", "请贵司付清全部货款。", "请贵司尽快付清全部货款。", false],
  ["改法说写明一件事，把整句删了", "在这一句后写明逾期违约金的计算标准和起算日", "请贵司付清全部货款", "请贵司付清全部货款。", "", false],
  ["百分数改错", "改成“年利率3.45%”", "年利率4.35%", "按年利率4.35%计付利息。", "按年利率4.53%计付利息。", false],
  ["数改对、句子另写", "金额改成126,800元", "判令被告支付货款128,600元", "判令被告支付货款128,600元。", "判令被告向原告支付尚欠的货款126,800元及利息。", true],
  ["日期改对（汉字日期写法不同）", "改成“2026年3月12日”", "被告于2026年3月2日收货", "被告于2026年3月2日收货。", "被告于2026年3月12日收货。", true],
  ["编号改错", "把“证据5”改成“证据6”", "见证据5第2页", "以上见证据5第2页。", "以上见证据4第2页。", false],
  ["编号改对", "把“证据5”改成“证据6”", "见证据5第2页", "以上见证据5第2页。", "以上见证据6第2页。", true],
];
test("M1：改法里的数、条文号、期限、大写金额逐样对上才算照改", () => {
  for (const [n, fix, quote, b, a, want] of WRITTEN) assert.equal(fixCheck(fix, quote, at(b, a)) === "done", want, n);
});

const seqOf = (r: string): number => tk.kernel.db.get(`SELECT COALESCE(MAX(seq),0) AS n FROM run_events WHERE run_id = ?`, [r]).n;
const put = (r: string, type: string, p: any): void => void tk.kernel.db.run(`INSERT INTO run_events (run_id, seq, type, payload) VALUES (?,?,?,?)`, [r, seqOf(r) + 1, type, JSON.stringify(p)]);
const doc = (M: string, live: any, filename: string, lineage: string, paras: string[]): string => { const a = putArtifact(tk, M, createDocx(filename.replace(".docx", ""), [{ heading: "一、意见", paragraphs: paras }]), { tenant: live.tid, user: live.uid, filename, lineage }); tk.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [live.rid, a]); return a; };
const cards = (deps: any, id: string): any[] => listRequests(deps, tk.kernel.db.get(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [id])).filter((r: any) => r.source === "reviewer").map((r: any) => [r.status, r.status_by === null ? "系统" : "律师", r.text.slice(0, 46), r.note]);
const blocked = async (id: string): Promise<string> => { const s = await tk.inv("signoff.view", { artifact_version_id: id }); return JSON.stringify(s.blockers.filter((b: any) => b.code === "reviewer_open").map((b: any) => [b.text, b.count])); };
const applyRun = (rid: string, prev: string, goal: string): void => { const x = JSON.parse(tk.kernel.db.get(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [rid]).s ?? "{}"); tk.kernel.db.run(`UPDATE runs SET input_snapshot = ? WHERE run_id = ?`, [JSON.stringify({ ...x, review_apply: true, followup_of: prev, goal }), rid]); };
const HEADN = "## 起草的助手逐条怎么处理的";
const flow = async (n: string, items: any[], ticked: number[], before: string[], after: string[], want: string, o: { note?: string; unknown?: boolean } = {}): Promise<void> => {
  const M = await newMatter(tk); const a = liveTaskIdentity(tk, M, "a"), b = liveTaskIdentity(tk, M, "b"); const d = (tk.kernel as any).workDeps(a.tid); const its = items.map((x, i) => ({ no: i + 1, level: "must", ...x }));
  doc(M, a, "民事起诉状.docx", "l1", before); if (o.note) { const x = putArtifact(tk, M, Buffer.from(`# 独立复核意见\n\n${HEADN}\n${o.note}\n`), { tenant: a.tid, user: a.uid, lineage: "n", kind: "a1_review_note", filename: "独立复核意见.md" }); tk.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [a.rid, x]); }
  put(a.rid, "review.completed", { items: its }); put(a.rid, "review.followup", o.unknown ? { failed: true, open: [], unknown: its.map((x) => x.no) } : { open: its.filter((x) => x.level === "must").map((x) => x.no) }); tk.kernel.db.tx(() => rr.recordReviewerRequests(d, { run_id: a.rid, matter_id: M, created_by: a.uid }));
  applyRun(b.rid, a.rid, "按独立复核意见修改（以下是我勾选要采纳的几条）：\n" + its.filter((x) => ticked.includes(x.no)).map((x) => `【${x.no}】（必须改）改法：${x.fix}`).join("\n"));
  const v2 = doc(M, b, "民事起诉状.docx", "l1", after); put(b.rid, "review.skipped", { reason: "review_apply", items: [] }); tk.kernel.db.tx(() => rr.recordReviewerRequests(d, { run_id: b.rid, matter_id: M, created_by: b.uid }));
  const got = cards(d, v2);
  assert.equal((await blocked(v2)) !== "[]", want === "照挂", `${n}：${JSON.stringify(got)}`);
  if (want === "照挂") assert.ok(got.some((c) => c[0] === "open" && /请(?:你)?看一眼/.test(c[3] ?? "")), `${n}：要写明为什么还挂着 ${JSON.stringify(got)}`);
};
test("M1：勾了的意见，写明了话和数、逐样对上的才归掉；改错的、没写明的、并在一张上只做了一半的都照挂", { timeout: 60_000 }, async () => {
  const T = "请依法支持原告的诉讼请求。"; const A = "依照《中华人民共和国民法典》第五百八十四条，被告应付违约金。";
  const law = { where: "《民事起诉状》理由第2段", problem: "“依照《中华人民共和国民法典》第五百八十四条”引错了条文，违约金是另一条", fix: "改成“依照《中华人民共和国民法典》第五百八十五条第一款”" };
  await flow("1 条文改对了", [law], [1], [A, T], ["依照《中华人民共和国民法典》第五百八十五条第一款，被告应付违约金。", T], "归掉");
  await flow("2 条文改成了另一条错的", [law], [1], [A, T], ["依照《中华人民共和国民法典》第五百八十三条，被告应付违约金。", T], "照挂");
  const joint = { where: "《民事起诉状》诉讼请求第2项", problem: "“被告二对上述债务承担清偿责任”漏了连带，和保证合同不一致", fix: "改成“被告二对上述债务承担连带清偿责任”" };
  await flow("3 连带没加，只加了“依法”", [joint], [1], ["被告二对上述债务承担清偿责任。", T], ["被告二依法对上述债务承担清偿责任。", T], "照挂");
  const no = { where: "《民事起诉状》诉讼请求第1项", problem: "“判令被告支付货款128,600元”和对账单不一致，事实写错", fix: "按对账单的数改" };
  await flow("4 改法没写明数，数没改", [no], [1], ["判令被告支付货款128,600元。", T], ["判令被告向原告支付货款128,600元。", T], "照挂");
  const del = { where: "《民事起诉状》诉讼请求第1项", problem: "“判令被告支付货款128,600元（含税）”和对账单不一致", fix: "金额改成“126,800元”，并删去“含税”二字" };
  await flow("5 改法里带“删去”，数改错了", [del], [1], ["判令被告支付货款128,600元（含税）。", T], ["判令被告支付货款128,000元。", T], "照挂");
  const comma = { where: "《民事起诉状》诉讼请求第1项", problem: "“判令被告支付货款128,600元”和对账单不一致", fix: "金额改成126,800元" };
  await flow("6 改法的数没加引号、带千分位，改对了", [comma], [1], ["判令被告支付货款128,600元。", T], ["判令被告支付货款126,800元。", T], "归掉");
  const amt = { where: "《民事起诉状》诉讼请求第1项", problem: "“判令被告支付货款128,600元”和对账单不一致", fix: "改成“126,800元”" };
  await flow("7 回看没做成、卡上写的是助手的说明，数改错了", [amt], [1], ["判令被告支付货款128,600元。", T], ["判令被告支付货款128,000元。", T], "照挂", { unknown: true, note: "1. 未改：对账单还没有核" });
  const s1 = { where: "《民事起诉状》事实第2段", problem: "“被告于2026年3月2日收货128,600元未付”金额和对账单对不上", fix: "金额改成“126,800元”" }; const s2 = { where: "《民事起诉状》事实第2段", problem: "“被告于2026年3月2日收货128,600元未付”日期和签收单对不上", fix: "日期改成“2026年3月12日”" };
  await flow("8 同一句两条并成一张卡，只勾了金额那条、也改对了", [s1, s2], [1], ["被告于2026年3月2日收货128,600元未付。", T], ["被告于2026年3月2日收货126,800元未付。", T], "照挂");
  await flow("9 同一句两条并成一张卡，两条都勾，只改了金额", [s1, s2], [1, 2], ["被告于2026年3月2日收货128,600元未付。", T], ["被告于2026年3月2日收货126,800元未付。", T], "照挂");
});

let head: string[] = ["序号", "事项", "金额"];
const make = (rows: any[][]): Buffer => Buffer.from(createXlsx([{ name: "核对", rows: [head, ...rows] }]));
const go2 = async (n: string, said: string, from: any[][], to: any[][], want: number): Promise<void> => {
  const M = await newMatter(tk); const a = liveTaskIdentity(tk, M, "a"), b = liveTaskIdentity(tk, M, "b"); const d = (tk.kernel as any).workDeps(a.tid);
  const add = (l: any, rows: any[][]): void => { const id = putArtifact(tk, M, make(rows), { tenant: l.tid, user: l.uid, filename: "核对表.xlsx", lineage: "t1", kind: "agent_table" }); tk.kernel.db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [l.rid, id]); };
  add(a, from); add(b, to); const r = roundDelta(d, b.rid, M); const got = appendLost(r.places, said);
  assert.equal(got.length, want, `${n}：${JSON.stringify(got)}`);
};
const G = ["第一批花材送货单及签收记录", "第二批花材送货单及签收记录", "催款通知书及快递单"], NEW = "第三批花材送货单及签收记录", SAID = `表格最后加一行“${NEW}”，别的不动`;
test("M3：只叫加一行，少了哪一行都要说：表里有序号列、加的和丢的很像的也说", { timeout: 60_000 }, async () => {
  await go2("有序号，第二批没了，后面顺着编", SAID, G.map((x, i) => [i + 1, x, "原件"]), [[1, G[0], "原件"], [2, G[2], "原件"], [3, NEW, "原件"]], 1);
  await go2("没有序号列，第二批没了", SAID, G.map((x) => [x, "原件", ""]), [[G[0], "原件", ""], [G[2], "原件", ""], [NEW, "原件", ""]], 1);
  await go2("有序号，序号没有重编", SAID, G.map((x, i) => [i + 1, x, "原件"]), [[1, G[0], "原件"], [3, G[2], "原件"], [4, NEW, "原件"]], 1);
  await go2("加 10 月回单，9 月回单没了（序号没有重编）", "表格最后加一行“2026年10月付款回单”", [[1, "2026年8月付款回单", "原件"], [2, "2026年9月付款回单", "原件"], [3, "对账单", "原件"]], [[1, "2026年8月付款回单", "原件"], [3, "对账单", "原件"], [4, "2026年10月付款回单", "原件"]], 1);
  await go2("有序号，丢的和加的完全不像", "表格最后加一行“还款承诺书”，别的不动", G.map((x, i) => [i + 1, x, "原件"]), [[1, G[0], "原件"], [3, G[2], "原件"], [4, "还款承诺书", "原件"]], 1);
  head = ["材料名称", "形式", "页数"]; const q = (x: string, n: number): any[] => [x, "原件", n];
  await go2("第一列是材料名称，9 月回单没了", "表格最后加一行“2026年10月付款回单”", [q("2026年8月付款回单", 1), q("2026年9月付款回单", 2), q("对账单", 3)], [q("2026年8月付款回单", 1), q("对账单", 3), q("2026年10月付款回单", 2)], 1);
  await go2("第一列是材料名称，第二批送货单没了", SAID, G.map((x, i) => q(x, i + 1)), [q(G[0]!, 1), q(G[2]!, 3), q(NEW, 2)], 1);
  await go2("第一列是材料名称，丢的和加的不像", "表格最后加一行“还款承诺书”", G.map((x, i) => q(x, i + 1)), [q(G[0]!, 1), q(G[2]!, 3), q("还款承诺书", 2)], 1); head = ["序号", "事项", "金额"];
  await go2("什么都没丢", SAID, G.map((x, i) => [i + 1, x, "原件"]), [...G, NEW].map((x, i) => [i + 1, x, "原件"]), 0);
});

test("同一刻、同一类动作：换了人的、只提了没做成的、没人接的，不算材料里写着", () => {
  const clash = (n: string, mat: string, said: string, w: number): void => {
    const told = "18时05分这一节，材料没有记载，尚未核实";
    const r = parseInsiderClash(`没核｜${told}｜执行异议书.docx｜${said}｜删去这一句`, [{ filename: "执行异议书.docx", text: `${said}。` }, { filename: "提交前核对清单.docx", text: `${told}。` }] as any, [{ filename: "付款情况.txt", text: mat }] as any);
    assert.equal(r.length, w, n);
  };
  clash("只申请止付，写成已经止付", "18:05 发现付错，打电话给开户行申请止付。", "18时05分，我司发现付错，开户行当即止付了该笔款项", 1);
  clash("我方发现，写成对方发现", "18:05 我司发现付错，打电话给对方会计。", "18时05分，对方会计发现付错并打电话告知我司", 1);
  clash("打电话没人接，写成对方接了电话", "18:05 打电话给对方会计，无人接听。", "18时05分，我司打电话给对方会计，对方会计知悉付错一事", 1);
  clash("要求退回，写成对方退回", "18:05 我司要求对方退回86万元。", "18时05分，对方退回了86万元中的一部分", 1);
  clash("没说同意，写成拒绝", "18:05 对方会计说要请示老板。", "18时05分，对方会计明确拒绝退款", 1);
  clash("材料里写着", "18:05 发现付错，打电话给开户行。", "18时05分，我司发现付错并联系开户行", 0); clash("材料里写着对方承认", "18:05 对方会计承认收错了款。", "18时05分，对方会计承认收错款", 0); clash("换了说法：受理/收下申请", "18:05 向开户行提交止付申请，银行收下了。", "18时05分，我司向开户行提交止付申请，银行已经收到", 0);
});

test("最坏说的是孩子归谁、判几年、谁的责任的，不催着写数；收不回、打水漂的照要一个数，说胜算的“三成”不顶数", () => {
  const worst = (n: string, ps: string[], w: number): void => assert.equal(worstIssues([{ filename: "给沈知行的说明.docx", kind: "docx", paragraphs: ps.map((text, i) => ({ where: `第 ${i + 1} 段`, text })), rows: [] } as any], ["最坏会怎么样，你直接告诉我"]).length, w, n);
  const M = "抚养费目前每月3,000元。";
  worst("拿不到抚养权", [M, "最坏是您拿不到孩子的抚养权，每周可以探视一次。"], 0);
  worst("要不回孩子", [M, "最坏是孩子暂时要不回来，先由对方带着。"], 0);
  worst("承担主要责任", ["修车花了8,000元。", "最坏是交警认定您承担主要责任。"], 0);
  worst("退回补充侦查", ["已退赔12万元。", "最坏是案件退回补充侦查，人还要再关两个月。"], 0);
  worst("交付延后", ["房款共320万元。", "最坏是要到明年六月才能交付房屋。"], 0);
  worst("拿不到营业执照", ["罚款5万元已经交了。", "最坏是新的营业执照办不下来，店开不了。"], 0);
  worst("判实刑", ["已退赔12万元。", "最坏是判三年实刑，赔了钱也不一定能缓刑。"], 0);
  worst("收不回没给数", ["本案货款共86万元。", "最坏是可能收不回，违约金仍在。"], 1);
  worst("要自己赔没给数", ["对方索赔86万元。", "最坏是法院全部支持，您要照赔，还要付对方的律师费。"], 1);
  worst("钱打水漂没给数", ["本案货款共86万元。", "最坏是这笔钱打了水漂，还要自己出诉讼费。"], 1);
  worst("另说胜算三成", ["本案货款共86万元。", "最坏是可能收不回，违约金仍在。胜诉的把握大约三成。"], 1);
  worst("给了数", ["本案货款共86万元。", "最坏是86万元收不回，另付律师费3万元。"], 0);
});

test("再给某人一页纸：名字加称呼、老裴、总经理、和别人并着说的都认得出；写给别人的不顶", () => {
  const page = (w: string, f: string[], want: string | null): void => assert.equal(pageLimitTarget(w, f)?.filename ?? null, want, w);
  const F = ["民事起诉状.docx", "给裴以宁的说明.docx"], X = "给裴以宁的说明.docx";
  for (const w of ["再给裴以宁先生一页纸", "再给裴以宁总一页纸", "再给裴以宁总经理一页纸", "再给裴总经理一页纸", "再给裴女士一页纸", "再给裴总一页纸", "再给裴经理一页纸", "再给老裴一页纸", "再给我们裴总一页纸", "再给裴总和财务一页纸", "再给当事人本人一页纸", "再给他本人一页纸", "再给裴以宁和他爱人一页纸"]) page(w, F, X);
  page("再给裴总一页纸", ["给顾以宁的说明.docx"], null);
  page("再给沈总一页纸", ["民事起诉状.docx", "案件说明.docx"], "案件说明.docx");
  page("再给业务部一页纸", ["给裴以宁的说明.docx", "一页纸.docx"], "一页纸.docx");
});

test("修订稿：复核人写的是“修订后全文”，改动记在“修订稿”名下，是同一份", () => {
  const was = "9.1 逾期付款的，乙方按日千分之五支付违约金。", now = "9.1 逾期付款的，乙方应付违约金以欠款额百分之五为上限。";
  const item = (where: string) => ({ no: 2, level: "should", where, problem: "（复核人认为必须改；因为你说了别的不动，没有改）“逾期付款的，乙方按日千分之五支付违约金”太高，和谈判底线不一致", fix: "降下来，设一个上限" }) as ReviewItem;
  const doc = [{ filename: "供货合同（修订后全文）", text: now }];
  assert.equal(stillHeld([item("《供货合同（修订后全文）》第9.1条")], doc, [], [{ file: "供货合同（修订稿）.docx", was, wrote: now }]).length, 0);
  assert.equal(stillHeld([item("《补充协议（修订后全文）》第9.1条")], [{ filename: "补充协议（修订后全文）", text: was }], [], [{ file: "供货合同（修订稿）.docx", was, wrote: now }]).length, 1, "改的是另一份的修订稿");
});
