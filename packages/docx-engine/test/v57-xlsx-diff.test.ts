/** V57：两版表格之间改了哪几格——行加减之后照样对得上，公式跟着重算的不算改动，位置写成律师认得的说法。内容虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createXlsx, patchXlsx, writeZip, xlsxDiff } from "../src/index.ts";

const head = ["序号", "核对项", "当前状态"];
const book = (rows: (string | number)[][], name = "发送前核对", columns = head): Buffer => createXlsx([{ name, rows: [columns, ...rows] }]);
const at = (l: ReturnType<typeof xlsxDiff>) => l!.map((c) => [c.kind, c.sheet, c.ref, c.at, c.before, c.after]);

test("改两格：写到哪张表、哪一格、律师认得的位置，旧字和新字都在", () => {
  const was = book([[1, "收件人", "待核"], [2, "收款账号", "【待填】"], [3, "发函日期", "留空"]]);
  const now = book([[1, "收件人", "待核"], [2, "收款账号", "已填"], [3, "发函日期", "12月25日"]]);
  assert.deepEqual(at(xlsxDiff(was, now)), [
    ["changed", "发送前核对", "C3", "序号 2 的“当前状态”", "【待填】", "已填"],
    ["changed", "发送前核对", "C4", "序号 3 的“当前状态”", "留空", "12月25日"],
  ]);
  assert.deepEqual(xlsxDiff(was, was), []);
});

test("中间加一行、删一行：后面的行不算改动；加的、删的整行给出来", () => {
  const was = book([["首期款", "已付", "有回单"], ["二期款", "未付", "—"], ["尾款", "未付", "—"]], "付款", ["款项", "付没付", "凭证"]);
  const now = book([["首期款", "已付", "有回单"], ["违约金", "未付", "测算中"], ["尾款", "未付", "—"]], "付款", ["款项", "付没付", "凭证"]);
  const d = xlsxDiff(was, now)!;
  assert.deepEqual(d.map((c) => [c.kind, c.cells?.[0]]).sort(), [["added", "违约金"], ["removed", "二期款"]]);
  assert.equal(d.find((c) => c.kind === "added")!.ref, "A3");
});

test("就地改过一格的也比得出；新加的一张表整张算加；读不准的返回 null，不猜", () => {
  const was = book([[1, "收件人", "待核"]]);
  assert.deepEqual(at(xlsxDiff(was, patchXlsx(was, [{ sheet: "发送前核对", row: 1, col: 2, value: "已核" }]))), [["changed", "发送前核对", "C2", "序号 1 的“当前状态”", "待核", "已核"]]);
  const two = createXlsx([{ name: "发送前核对", rows: [head, [1, "收件人", "待核"]] }, { name: "依据", rows: [["条文", "出处"], ["第五百零九条", "民法典"]] }]);
  assert.deepEqual([...new Set(xlsxDiff(was, two)!.map((c) => `${c.kind}${c.sheet}`))], ["added依据"]);
  assert.equal(xlsxDiff(was, writeZip([{ name: "x.txt", data: Buffer.from("不是表格") }])), null);
});

test("架构第十八轮 N3：公式改了的列出来；公式没动、数变了的单独标出", () => {
  const pay = (days: number, total: number, f: string) => createXlsx([{ name: "加班费", rows: [["项目", "数"], ["计薪天数", days], ["合计", total]], formulas: { B3: f } }]);
  assert.deepEqual(xlsxDiff(pay(21.75, 3827.59, "ROUND(83250/B2,2)"), pay(20.83, 3996.64, "ROUND(83250/B2,2)"))!.map((c) => [c.at, c.before, c.after, c.computed ?? false]), [
    ["“计薪天数”一行的“数”", "21.75", "20.83", false],
    ["“合计”一行的“数”", "3827.59", "3996.64", true],
  ]);
  const swapped = xlsxDiff(pay(4, 20, "B2*5"), pay(4, 9, "B2+5"))!;
  assert.deepEqual(swapped.map((c) => [c.formula, c.before, c.after]), [[true, "20（公式 B2*5）", "9（公式 B2+5）"]]);
  // 上面加了一行，合计的范围跟着变：不算改了公式
  const sum = (rows: (string | number)[][], total: number) => createXlsx([{ name: "款项", rows: [["款项", "金额"], ...rows, ["合计", total]], formulas: { [`B${rows.length + 2}`]: `SUM(B2:B${rows.length + 1})` } }]);
  assert.deepEqual(xlsxDiff(sum([["首付", 10], ["尾款", 20]], 30), sum([["首付", 10], ["二期", 5], ["尾款", 20]], 35))!.map((c) => [c.kind, c.at, c.formula ?? c.computed ?? false]), [["added", "“二期”一行", false], ["changed", "“合计”一行的“金额”", true]]);
});

test("架构第十八轮 S7：第一列是年份的改了要报；中间插一列只说加了一列；改了工作表的名字不算整张删了又加", () => {
  const years = (rows: (string | number)[][]) => createXlsx([{ name: "工资", rows: [["年份", "月工资"], ...rows] }]);
  assert.deepEqual(xlsxDiff(years([[2023, 8000], [2024, 9000]]), years([[2022, 7000], [2023, 8000], [2025, 9000]]))!.filter((c) => c.kind === "changed").map((c) => [c.before, c.after]), [["2024", "2025"]]);
  const was = createXlsx([{ name: "明细", rows: [["序号", "事项", "状态"], [1, "发函", "待核"], [2, "收款", "已核"]] }]);
  const wide = createXlsx([{ name: "明细", rows: [["序号", "经办", "事项", "状态"], [1, "甲", "发函", "已核"], [2, "乙", "收款", "已核"]] }]);
  assert.deepEqual(xlsxDiff(was, wide)!.map((c) => [c.ref, c.at, c.before, c.after]), [["B1", "表头", "", "新加一列“经办”"], ["D2", "序号 1 的“状态”", "待核", "已核"]]);
  assert.deepEqual(xlsxDiff(wide, was)!.map((c) => [c.before, c.after]), [["原来有一列“经办”", ""], ["已核", "待核"]]);
  const two = (name: string) => createXlsx([{ name, rows: [["序号", "事项"], [1, "发函前核对收件地址"], [2, "核对收款账号"]] }, { name: "依据", rows: [["条文", "出处"], ["第五百零九条", "民法典"]] }]);
  assert.deepEqual(xlsxDiff(two("核对"), two("发送前核对"))!.map((c) => [c.at, c.before, c.after]), [["工作表的名字", "核对", "发送前核对"]]);
});

test("架构第十九轮 S5：删一份证据，后面的序号跟着挪，只算删了一行；公式被换成写死的数，数没变也要说", () => {
  const list = ["借条原件", "银行转账回单", "微信聊天记录截图", "催款通知书及快递单", "营业执照复印件", "录音文字整理稿"];
  const cat = (ls: readonly string[], first = "序号", no = (i: number): string | number => i + 1) => createXlsx([{ name: "证据目录", rows: [[first, "证据名称", "证明目的"], ...ls.map((x, i) => [no(i), x, `证明${x.slice(0, 4)}这一节`])] }]);
  const less = list.filter((_, i) => i !== 2);
  for (const [head, no] of [["序号", undefined], ["序 号", undefined], ["编次", (i: number) => `证据${i + 1}`]] as const) {
    const d = xlsxDiff(cat(list, head, no), cat(less, head, no))!;
    assert.deepEqual(d.map((c) => [c.kind, c.cells?.[1]]), [["removed", "微信聊天记录截图"]], head);
  }
  // 编号没动、这一行整个改写了：仍是同一行
  const rewritten = [...list.slice(0, 3), "律师函及妥投凭证", ...list.slice(4)];
  assert.deepEqual(xlsxDiff(cat(list), cat(rewritten))!.map((c) => [c.kind, c.at]), [["changed", "序号 4 的“证据名称”"], ["changed", "序号 4 的“证明目的”"]]);
  // “第几期”照样只是排次序
  const pay = (rows: (string | number)[][]) => createXlsx([{ name: "付款", rows: [["期数", "应付日期", "金额"], ...rows] }]);
  const d = xlsxDiff(pay([["第一期", "2026年1月", 100], ["第二期", "2026年3月", 200], ["第三期", "2026年6月", 300]]), pay([["第一期", "2026年1月", 100], ["第二期", "2026年6月", 300]]))!;
  assert.deepEqual(d.map((c) => [c.kind, c.cells?.[1]]), [["removed", "2026年3月"]]);

  const sum = (f?: string) => createXlsx([{ name: "款项", rows: [["项目", "金额"], ["首付", 10], ["尾款", 20], ["合计", 30]], ...(f ? { formulas: { B4: f } } : {}) }]);
  const fixed = xlsxDiff(sum("SUM(B2:B3)"), sum())!;
  assert.deepEqual(fixed.map((c) => [c.at, c.before, c.formula]), [["“合计”一行的“金额”", "30（公式 SUM(B2:B3)）", true]]);
  assert.match(fixed[0]!.after, /^30（写死的数，不再是公式/);
  assert.deepEqual(xlsxDiff(sum("SUM(B2:B3)"), sum("sum( B2:B3 )")), [], "大小写、空格不同不算改了公式");
});
