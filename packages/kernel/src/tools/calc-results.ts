/** 确定性计算工具算过的结果，给金额勾稽当出处。 */
import { saveCalcResult } from "../services/unchecked-amounts.ts";
import type { InvokeCtx } from "./tool-def.ts";

/**
 * 确定性计算工具的结果（第 58 批，复核 C4）：整单金额勾稽只认最新计算表与材料里的数，诉讼费、单段利息、劳动补偿这几个工具不出表，
 * 文书里引用它们算出的数被当成“找不到出处”（V31 案情分析一单 6 个正确金额被标必须改）。工具结果按任务记在本进程内存里，
 * 勾稽时并入出处；只记数字结构，进程重启后丢失（只影响误报，不影响漏报）。
 */
const CALC_RESULT_TOOLS = new Set(["calc.court_fee", "calc.interest", "calc.labor", "calc.ledger", "calc.litigation_budget"]);
const CALC_RESULTS = new Map<string, string[]>();
export function rememberCalcResult(name: string, ctx: InvokeCtx, out: unknown): void {
  const rid = typeof ctx.claims?.rid === "string" ? ctx.claims.rid : null;
  if (!rid || !CALC_RESULT_TOOLS.has(name)) return;
  try {
    const list = CALC_RESULTS.get(rid) ?? [];
    if (list.length < 60) list.push(JSON.stringify(out).slice(0, 40_000));
    CALC_RESULTS.set(rid, list);
    if (CALC_RESULTS.size > 200) CALC_RESULTS.delete(CALC_RESULTS.keys().next().value!);
    // V55：数值按事项留底，重启之后签发页仍能认出哪些数算过
    if (typeof ctx.claims?.mid === "string") saveCalcResult(ctx.db, { matterId: ctx.claims.mid, runId: rid, tool: name }, out);
  } catch {
    // 结果序列化失败不影响工具本身
  }
}
/** 本任务调用确定性计算工具得到的结果（JSON 文字，供金额勾稽当出处）。 */
export function calcResultTexts(runIds: readonly string[]): string[] {
  return runIds.flatMap((r) => CALC_RESULTS.get(r) ?? []);
}
