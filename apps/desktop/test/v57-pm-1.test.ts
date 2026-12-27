/** V57 产品负责人第一轮评审：比例不当路径缩短；复核没做完、没做成、没做过，不写成“没有要核对的”。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as words from "../src/lib/lawyer-words.ts";
import { bringsIn } from "../src/lib/question-answers.ts";
import { accountHead } from "../src/lib/run-account.ts";
import { leftNames, leftOut, relatedUnpicked } from "../src/lib/scenarios.ts";
import { nothingLeft } from "../src/lib/signoff-page.ts";

test("付款比例、日期、单位里的斜杠原样留着，真正的路径照样只剩文件名", () => {
  const out = (t: string): string => words.lawyerWords(t);
  for (const t of ["付款比例由30%/60%/10%改为50%/30%/20%", "1‰/2‰", "2026/12/26", "30％/70％", "甲方/乙方"]) assert.equal(out(t), t);
  assert.ok(!out("见 /work/30/60/合同.docx").includes("/work/"));
});
test("没有要核对的条目：四种情况四种说法", () => {
  assert.match(nothingLeft({ state: "running" }), /还在做/);
  assert.match(nothingLeft({ state: "failed" }), /没有做成/);
  assert.match(nothingLeft({ state: "none" }), /没有做过/);
  assert.equal(nothingLeft({ state: "done" }), "独立复核和系统检查没有留下要核对的条目。");
  assert.equal(nothingLeft(undefined), "独立复核和系统检查没有留下要核对的条目。");
});

const D = (id: string, filename: string, more: object = {}): any => ({ document_version_id: id, filename, ...more });
const Q = (labels: string[], multi = false): any => ({ id: "q1", question: "预付款按哪个比例写？", multi_select: multi, options: labels.map((label, i) => ({ id: `o${i}`, label, description: "带上后重新核对" })) });

test("选了“带上某份再继续”的，认得出是哪一份；说不带、说别的都不动", () => {
  const talk = D("d2", "客户沟通记录-1220.txt");
  const plan = D("d3", "展厅平面图.pdf");
  const one = (label: string, left = [talk, plan]): string[] => bringsIn([Q([label])], { q1: { kind: "single", option_id: "o0" } as any }, left).ids;
  assert.deepEqual(one("带上《客户沟通记录-1220》再继续"), ["d2"]);
  assert.deepEqual(one("带上《客户沟通记录》再继续（推荐）"), ["d2"]);
  assert.deepEqual(one("补勾沟通记录后再定（Recommended）"), ["d2"]);
  assert.deepEqual(one("带上《客户沟通记录-1220.txt》和《展厅平面图》"), ["d2", "d3"]);
  assert.deepEqual(one("补勾材料后再定", [talk]), ["d2"], "只剩一份，就是它");
  assert.deepEqual(one("补勾材料后再定"), [], "认不准是哪一份，不替他带");
  for (const t of ["不带《客户沟通记录》，按合同写", "先不补勾，按现有材料写", "按 30% 写", "把违约金一并读给客户听"]) assert.deepEqual(one(t), [], t);
  assert.deepEqual(bringsIn([Q(["带上《客户沟通记录》", "按 30% 写"])], { q1: { kind: "single", option_id: "o1" } as any }, [talk]).ids, [], "没选的那一项不算");
  assert.deepEqual(bringsIn([Q(["带上《客户沟通记录》", "带上《展厅平面图》"], true)], { q1: { kind: "multi", option_ids: ["o0", "o1"] } as any }, [talk, plan]).ids, ["d2", "d3"]);
  assert.deepEqual(bringsIn([Q(["带上《〔公司A〕沟通记录》再继续"])], { q1: { kind: "single", option_id: "o0" } as any }, [D("d4", "栖木空间沟通记录.docx")], (t) => t.replace("〔公司A〕", "栖木空间")).ids, ["d4"], "代号先还原");
  // 名字完全对得上的只带那一份；对得上好几份的不替律师带（隐私第十二轮 S4）
  const many = (label: string, names: string[]) => bringsIn([Q([label])], { q1: { kind: "single", option_id: "o0" } as any }, names.map((n, i) => D(`x${i}`, n)));
  assert.deepEqual(many("带上《采购合同》再继续", ["采购合同.docx", "采购合同补充协议.docx"]), { ids: ["x0"], unsure: [] });
  assert.deepEqual(many("带上《沟通记录》再继续", ["客户沟通记录（一）.docx", "客户沟通记录（二）.docx", "对方沟通记录.txt"]), { ids: [], unsure: ["x0", "x1", "x2"] });
});

test("开始前写明没带哪几份；收尾不把“你勾的 1 份”说成全部", () => {
  const docs = [D("d1", "展厅设计施工合同.docx"), D("d2", "客户沟通记录.txt"), D("d0", "旧合同.docx"), D("d5", "展厅设计施工合同v2.docx", { supersedes: "d0" }), D("d6", "移除的.docx", { quarantined_at: "2026-12-01" }), D("d7", "当事人信息（律师填写）.txt")];
  assert.deepEqual(leftOut(docs, ["d1"]).map((d) => d.document_version_id), ["d2", "d5"]);
  assert.deepEqual(leftOut(docs, []), [], "一份都没勾就是全部可读");
  assert.equal(leftNames(leftOut(docs, ["d1", "d5"])), "《客户沟通记录》");
  assert.equal(leftNames([D("a", "一.docx"), D("b", "二.docx"), D("c", "三.docx"), D("d", "四.docx")]), "《一》《二》等 4 份");
  assert.deepEqual(relatedUnpicked({ skill: "contract-review" } as any, docs, ["d1"]).map((d) => d.document_version_id), ["d2"], "审合同时客户沟通记录通常用得上");
  const a = { tracked: true, read: [{ name: "展厅设计施工合同.docx", flags: [] }], unread: [], left_out: ["客户沟通记录.txt"], law: { searches: 0, articles: 0, missing: 0 }, calc: [], external: [] } as any;
  assert.match(accountHead(a), /^读了你勾的 1 份材料（事项里另有 1 份没带：《客户沟通记录》）/);
  assert.match(accountHead({ ...a, left_out: [] }), /^读了全部 1 份材料/);
  assert.match(accountHead({ ...a, left_out: undefined }), /^读了全部 1 份材料/);
});

test("改完到回看结论之间说的是复核人在回看，不劝人取消重来；过了预计的上限说还差什么", async () => {
  const { longStep, overdueText, workedMs } = await import("../src/lib/progress.ts");
  const e = (type: string, at: string) => ({ type, created_at: `2026-12-25T${at}:00Z` });
  const t = (hm: string) => Date.parse(`2026-12-25T${hm}:00Z`);
  const fixed = [e("run.started", "09:00"), e("review.started", "09:50"), e("review.completed", "10:00"), e("review.fix_started", "10:00"), e("review.fix_outcome", "10:08")];
  assert.match(longStep(fixed, t("10:10"))!, /^复核人在回看改得对不对，已经 2 分钟（一般两三分钟）$/);
  assert.equal(longStep([...fixed, e("review.followup", "10:11")], t("10:11")), null);
  // 等人回答的时间不算
  const asked = [e("run.started", "09:00"), e("question.asked", "09:10"), e("question.answered", "09:40")];
  assert.equal(workedMs(asked, t("09:50")), 20 * 60_000);
  const ex = { low: 25, high: 75 };
  assert.equal(overdueText(asked, t("10:30"), ex), null);
  assert.match(overdueText(asked, t("10:50"), ex)!, /比预计的 75 分钟久：写完以后还有核对和独立复核/);
  assert.match(overdueText(fixed, t("10:20"), ex)!, /正在按复核意见收尾/);
  assert.equal(overdueText(fixed, t("10:20"), null), null);
});

test("只有“第几项还没定怎么回应”的占位去争点页，【待填】在原处填", async () => {
  const { isIssueHole } = await import("../src/lib/doc-page.ts");
  assert.ok(isIssueHole("【第 3 项：回应方式待定】"));
  for (const t of ["【待填】", "【待填：开户行】", "【第三方收款账号待填】", "【待确认：第 3 项目部地址】"]) assert.ok(!isIssueHole(t), t);
});
