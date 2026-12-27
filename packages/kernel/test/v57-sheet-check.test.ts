/** 表格里的改稿话、排在休息日和最后一天的日程（V57 第六轮律师评审，D-893）；计息表、加班费、必查规定的配套改动。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { askedTableIssue, scheduleIssues, tableLeftovers, workdayBefore } from "../src/services/sheet-check.ts";
import { calcLedger } from "../src/tools/tools/ledger.ts";
import { ledgerWorkbook } from "../src/tools/tools/ledger-table.ts";
import { calcOvertime } from "../src/tools/tools/labor-overtime.ts";
import { topicsOf } from "../src/services/must-check.ts";
import type { AmountDoc } from "../src/services/amount-check.ts";

const sheet = (filename: string, name: string, columns: string[], rows: (string | number)[][]): AmountDoc => ({ filename, kind: "xlsx", rows: rows.map((cells, i) => ({ where: `${name} 第 ${i + 1} 行`, columns, cells })) }) as AmountDoc;

test("整格都是改稿话的才报，一份文件并成一条；条款里的话、修改对照表不碰", () => {
  const cols = ["项目", "金额", "说明"];
  const got = tableLeftovers([
    sheet("测算.xlsx", "计算明细1", cols, [["绩效", 6000, "依据更正，金额不变"], ["加班费", 3586.2, "补齐算式，金额不变"], ["年休假", 3586.21, "原公式保留，金额不变"], ["工资", 1, "按合同约定，变更后合同金额不变"]]),
    sheet("修改对照表.xlsx", "修改", cols, [["一", "", "依据更正"]]),
  ]);
  assert.deepEqual(got.map((x) => [x.key, x.must]), [["sheet-note|测算.xlsx", true]]);
  assert.match(got[0]!.problem, /3 格/);
});

test("排期：周末的事点出来，开庭这类本来就在那天的、写明周末做的不报；递交排在最后一天的提前到工作日", () => {
  const cols = ["日期", "事项", "责任人"];
  const rows = [["2026-12-25", "补齐首部缺项", "律师"], ["2026-12-26", "整理微信完整记录", "上诉人"], ["2026-12-27", "完成上诉状最终文字与金额复核", "律师"], ["2026-12-28", "完成盖章，向原审法院确认提交方式", "律师"], ["2026-12-29", "最迟当日通过原审法院提交上诉状", "律师"]];
  const got = scheduleIssues([sheet("提交前核对清单.xlsx", "提交安排", cols, rows)], "2026-12-24");
  assert.deepEqual(got.map((x) => x.key), ["schedule-rest|提交前核对清单.xlsx", "schedule-last|提交前核对清单.xlsx"]);
  assert.match(got[0]!.problem, /2026-12-26（周六）[\s\S]*2026-12-27（周日）/);
  assert.match(got[1]!.fix, /2026-12-28（周一）/);
  const ok = [["2026-12-26", "周六加班整理微信（律师助理）", "x"], ["2026-12-28", "递交上诉状并取得收件凭证", "x"], ["2026-12-29", "最迟当日提交的备用日", "x"], ["2027-01-02", "开庭", "x"]];
  assert.deepEqual(scheduleIssues([sheet("清单.xlsx", "提交安排", cols, ok)], "2026-12-24"), []);
  assert.deepEqual(scheduleIssues([sheet("清单.xlsx", "提交安排", cols, rows)], "2026-12-30"), [], "已经过去的日子不报");
  assert.deepEqual(scheduleIssues([sheet("时间轴.xlsx", "事实", ["日期", "发生了什么"], [["2026-12-26", "签收"]])], "2026-12-24"), []);
  assert.equal(workdayBefore("2027-01-04"), "2026-12-31");
});

test("逐月取整与合成一个算式差一分：提醒按月写", () => {
  const r = calcOvertime({ months: [{ month: "2026-05", base_yuan: 13_000, restday_hours: 16 }, { month: "2026-09", base_yuan: 13_000, restday_hours: 8 }] } as never);
  assert.equal(r.due_total_yuan, 3586.2);
  assert.ok(r.warnings.some((w) => /3,586\.21/.test(w) && /逐月/.test(w)), JSON.stringify(r.warnings));
});

test("必查规定：怀孕、上诉、官方授权认得出；质量付款的官司不谈软件归谁", () => {
  const ids = (goal: string, text = "") => topicsOf(goal, [{ filename: "材料.docx", text }]).map((t) => t.id);
  assert.ok(ids("请起草劳动仲裁申请书", "孕检单：约 8 周。怀孕后公司通知解除。孕期不得解除。").includes("maternity"));
  assert.ok(ids("我们代表一审被告，决定上诉").includes("appeal"));
  assert.ok(ids("请写回函", "官方授权店字样。官方授权店页面。官方授权经销期限届满。").includes("trademark"));
  const soft = topicsOf("我们代表一审被告上诉，软件开发合同的尾款", []).find((t) => t.id === "software-contract")!;
  assert.match(soft.notes[0]!, /打付款、验收、质量官司的[\s\S]*不管/);
});

test("计息表：没有付款、没有损失数额的，不出“已冲”“损失的 130%”；几种口径并排时写相差多少，都带公式", () => {
  const at = (yuan: number, per: number, from: string) => ({ as_of: "2026-12-24", rate: { kind: "daily" as const, per_10k: per }, accrual: "penalty" as const, debts: [{ label: "服务费", amount_yuan: yuan, accrue_from: from }] });
  const sc = [{ ...at(480_000, 5, "2026-03-01"), name: "原判口径" }, { ...at(360_000, 3, "2026-05-14"), name: "备位口径" }];
  const [sum] = ledgerWorkbook(sc as never, sc.map((x) => ({ ...calcLedger(x as never), name: x.name })) as never);
  const labels = sum!.rows.map((r) => String(r[0]));
  assert.doesNotMatch(labels.join("｜"), /已冲|未付|130%|调减参照|未清偿/);
  assert.deepEqual(sum!.rows.find((r) => r[0] === "合计（元）")!.slice(1), [551_760, 384_300]);
  const no = labels.indexOf("与“原判口径”相差（元）") + 1;
  assert.deepEqual(sum!.rows[no - 1]!.slice(1), ["—", -167_460]);
  assert.match(sum!.formulas![`C${no}`]!, /^C\d+-B\d+$/);
});

test("点名要的计算表：只有几个口径并排的底稿时报，另有一份能交的、没有要递交的文书、没点名的都不报（第八轮律师评审）", () => {
  const working = sheet("债权计算表-甲公司.xlsx", "参数与假设", ["口径", "项目"], [["口径四：付款被撤销返还后补充申报", "本金"]]);
  const filing: AmountDoc = { filename: "债权申报书-甲公司.docx", kind: "docx", paragraphs: [] };
  const goal = "我们代表供货商。请写债权申报书和债权计算表。另外告诉我哪些钱可能会被要回去。";
  const got = askedTableIssue(goal, [working, filing]);
  assert.equal(got.length, 1);
  assert.match(got[0]!.fix, /出一份《债权计算表》/);
  assert.deepEqual(askedTableIssue(goal, [working, filing, { filename: "债权计算表（递交用）.docx", kind: "docx", paragraphs: [] }]), []);
  assert.deepEqual(askedTableIssue(goal, [working, { filename: "申报分析（内部稿）.docx", kind: "docx", paragraphs: [] }]), []);
  assert.deepEqual(askedTableIssue("请写起诉状，利息算到今天", [working, filing]), []);
  assert.deepEqual(askedTableIssue("请核对计算表，写一份回函", [working, { ...filing, filename: "回函.docx" }]), []);
});
