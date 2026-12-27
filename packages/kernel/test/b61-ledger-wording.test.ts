/**
 * 第 61 批（V35）真实验收 m08-appeal 评分：计算表里出现参数名（accrual、interest）与“（本金）（本金）”。
 * 两处都是内核写进表的：推断违约金的提示随表交付却带着参数名；款项名自带“（本金）”时又追加一次。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { calcLedger } from "../src/tools/tools/ledger.ts";
import { ledgerWorkbook } from "../src/tools/tools/ledger-table.ts";

test("推断为违约金的提示用律师的话，不带参数名；款项名自带括注不重复", () => {
  const p = { as_of: "2026-11-09", debts: [{ label: "货款（本金）", amount_yuan: 228000, due_date: "2024-10-14" }, { label: "逾期付款违约金", amount_yuan: 228000, due_date: "2024-10-14", rate: { kind: "daily", per_10k: 5 } }], rate: { kind: "none" } } as any;
  const r = calcLedger(p);
  const all = JSON.stringify(r);
  assert.doesNotMatch(all, /accrual|"interest"/, "warnings 不带参数名");
  assert.match(all, /按款项名称计为违约金/);
  const wb = JSON.stringify(ledgerWorkbook([p], [r]));
  assert.doesNotMatch(wb, /（本金）（本金）/);
  assert.doesNotMatch(wb, /accrual/);
});

test("只是几笔款项相加的（仲裁请求）：一项一行，写算式与依据，末行合计是公式；不套借款的“本金原额、付款、未清偿”", () => {
  const p = { as_of: "2026-12-24", label: "逐项请求", debts: [{ label: "违法解除赔偿金", amount_yuan: 113_750, due_date: "2026-11-30" }, { label: "2026年10月工资", amount_yuan: 16_250, due_date: "2026-11-10" }, { label: "未休年休假工资报酬", amount_yuan: 7_471.26, due_date: "2026-11-30" }] };
  const r = calcLedger(p);
  const [sheet, rest] = ledgerWorkbook([p], [r], [
    { item: "违法解除赔偿金", value: "16,250 × 3.5 × 2 ＝ 113,750", source: "劳动合同法第八十七条", status: "平均工资按实发算" },
    { item: "入职日", value: "2023-07-03", source: "劳动合同" },
  ]);
  assert.equal(sheet!.name, "计算明细");
  assert.deepEqual(sheet!.rows[0], ["序号", "项目", "金额（元）", "怎么算的", "依据", "说明"]);
  assert.deepEqual(sheet!.rows[1], [1, "违法解除赔偿金", 113_750, "16,250 × 3.5 × 2 ＝ 113,750", "劳动合同法第八十七条", "平均工资按实发算"]);
  assert.deepEqual(sheet!.rows[4]!.slice(0, 3), ["合计", null, 137_471.26]);
  assert.deepEqual(sheet!.formulas, { C5: "SUM(C2:C4)" });
  assert.equal(rest!.name, "参数与假设");
  assert.equal(rest!.rows.length, 2, "写进明细行的说明不再列一遍");
  assert.doesNotMatch(JSON.stringify([sheet, rest]), /本金原额|已冲本金|付款合计|未清偿/);
  // 有利息、有付款的仍出计息欠款表
  const q = { ...p, debts: [{ ...p.debts[0]!, rate: { kind: "daily", per_10k: 5 } }] } as Parameters<typeof calcLedger>[0];
  assert.match(JSON.stringify(ledgerWorkbook([q], [calcLedger(q)])), /本金/);
});
