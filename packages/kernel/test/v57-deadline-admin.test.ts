/** V57 D-707、D-711：向前数的期限给“须送达、须发出”两个日期；行政机关来文的几类期限。日期均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcDeadline, type CalcDeadlineParams } from "../src/tools/tools/deadline.ts";
import { deriveDeadlines, guessServed, servedDoc } from "../src/services/served-documents.ts";
import { statuteRefs } from "../src/services/deadline-check.ts";

const before = (start: string, period: CalcDeadlineParams["period"], rule: "civil" | "workday" = "civil", more: Partial<CalcDeadlineParams> = {}) => calcDeadline({ start, period, rule, direction: "before", ...more } as CalcDeadlineParams);

test("期满前三十日通知：须送达、须发出两个日期；数出来休息的往前挪，不顺延", () => {
  // 2026-12-31 往前 30 日 = 2026-12-01（周二）；再留 3 个工作日 = 2026-11-26（周四）
  const a = before("2026-12-31", { unit: "day", n: 30 });
  assert.deepEqual(a.before, { arrive_by: "2026-12-01", arrive_by_nominal: "2026-12-01", send_by: "2026-11-26", delivery_workdays: 3 });
  assert.equal(a.deadline, "2026-12-01");
  assert.match(a.steps.join("\n"), /须送达：不晚于 2026-12-01（周二）[\s\S]*须发出：不晚于 2026-11-26（周四）/);
  // 2026-10-31 往前 1 个月：9 月没有 31 日，取 9 月 30 日
  assert.equal(before("2026-10-31", { unit: "month", n: 1 }).before!.arrive_by_nominal, "2026-09-30");
  // 2026-12-15 往前 30 日 = 2026-11-15（周日），须在前一个工作日 11-13（周五）送到
  const c = before("2026-12-15", { unit: "day", n: 30 }, "civil", { delivery_workdays: 0 });
  assert.deepEqual([c.before!.arrive_by_nominal, c.before!.arrive_by, c.before!.send_by], ["2026-11-15", "2026-11-13", "2026-11-13"]);
  assert.match(c.steps.join("\n"), /不顺延/);
  assert.equal(before("2026-12-15", { unit: "workday", n: 5 }, "workday").before!.arrive_by, "2026-12-08");
});

test("向前数的参数不对的退回", () => {
  for (const p of [{ start: "2026-12", period: { unit: "day", n: 30 }, rule: "civil", direction: "before" }, { start: "2026-12-31", type: "civil_limitation", direction: "before" }, { start: "2026-12-31", period: { unit: "day", n: 3 }, rule: "civil", delivery_workdays: 2 }]) {
    assert.throws(() => calcDeadline(p as CalcDeadlineParams), (e: any) => e.code === "validation", JSON.stringify(p));
  }
});

test("听证：告知后五日内按工作日，另给自然日的稳妥口径，依据到条到项", () => {
  // 2026-11-05（周四）收到：工作日口径 11-12（周四）；自然日口径 11-10（周二）
  const r = calcDeadline({ start: "2026-11-05", type: "penalty_hearing_request" });
  assert.equal(r.deadline, "2026-11-12");
  assert.equal(r.alt_deadline!.deadline, "2026-11-10");
  assert.deepEqual(r.procedural!.basis.map((b) => b.article), ["第六十四条第一项", "第八十五条"]);
  assert.match(r.steps.join("\n"), /工作日 2026-11-12（法定）；自然日 2026-11-10（稳妥/);
});

test("处罚决定书：缴款十五日、复议六十日、起诉六个月；复议决定后十五日", () => {
  const d = deriveDeadlines({ doc_type: "penalty_decision", served_on: "2026-11-05" });
  assert.deepEqual(d.map((x) => [x.rule_kind, x.due]), [["penalty_fine_payment", "2026-11-20"], ["admin_reconsideration", "2027-01-04"], ["admin_suit", "2027-05-05"]].map(([k, v]) => [k, k === "admin_suit" ? calcDeadline({ start: "2026-11-05", type: "admin_suit" }).deadline : v]));
  assert.match(d[1]!.basis, /《中华人民共和国行政复议法》第二十条第一款/);
  assert.equal(deriveDeadlines({ doc_type: "reconsideration_decision", served_on: "2026-11-05" })[0]!.due, "2026-11-20");
  assert.match(deriveDeadlines({ doc_type: "penalty_notice", served_on: "2026-11-05" })[0]!.calc!, /按工作日算（法定）；稳妥起见 11 月 10 日前交/);
});

test("送达文书认得出行政机关来文；我方自己写的申辩、复议申请不认", () => {
  const g = (f: string, t: string): string | null => guessServed(f, t)?.doc_type ?? null;
  assert.equal(g("告知书.pdf", "云溪市市场监督管理局\n行政处罚事先告知书\n……你单位有权在收到本告知书之日起五日内要求听证。"), "penalty_notice");
  assert.equal(g("决定书.pdf", "云溪市市场监督管理局\n行政处罚决定书\n……"), "penalty_decision");
  assert.equal(g("复议决定.pdf", "云溪市人民政府\n行政复议决定书\n申请人不服被申请人作出的行政处罚决定书……"), "reconsideration_decision");
  assert.equal(g("申请书.docx", "行政复议申请书\n请求撤销行政处罚决定书"), null);
  assert.ok(servedDoc("penalty_notice"));
});

test("成果期限表里引行政处罚法、复议法条号的，能认出是哪一条；司法解释不当成法律本身", () => {
  assert.deepEqual(statuteRefs("《行政处罚法》第六十四条、第八十五条").map((r) => [r.law, r.article]), [["CF", 64], ["CF", 85]]);
  assert.deepEqual(statuteRefs("行政复议法第二十条第一款").map((r) => [r.law, r.article, r.para]), [["FY", 20, 1]]);
  assert.deepEqual(statuteRefs("最高人民法院关于适用《中华人民共和国行政诉讼法》的解释第六十四条"), []);
});
