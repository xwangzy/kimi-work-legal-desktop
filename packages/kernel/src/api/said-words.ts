/**
 * 律师在事项里写下、之后会随任务发给 AI 的文字，从哪些方法存进来（V56，D-561；第五轮安全评审 M1）。
 *
 * 存之前核一遍有没有另一位客户的名字：那个客户要求不上云的，不存并请律师去掉；其余的登记成代号。原先各处自己核，漏了改写事实、改写论点、
 * 要件的缺口、表格的格子与加列、事项的法域地域立场。现在统一在分派处核，新加一个能写字的方法只在这里登记一行。
 * 按意见修改的那句话在交给 AI 时核（text-deps.ts），争点、依据、指示等在 matter-page-api.ts 里核。
 * 这里只为当场告诉律师；真正不让名字明文发出的是出站闸门（MatterTokenStore.others）：请求里的每一段文字都过一遍，不看是从哪里写进来的。
 */
import { textsIn } from "../services/prompt-words.ts";

/** 参数里不是律师写的话：各种编号、选项、材料摘引，以及当事人名单本身（同一客户可以有几个案子）。 */
const NOT_SAID = new Set(["matter_id", "fact_id", "outline_id", "arg_id", "table_id", "cell_id", "issue_id", "element_id", "run_id", "document_version_id", "document_version_ids", "column", "col_key", "evidence", "quote", "client_name", "counterparty", "authorization"]);
export const SAID_METHODS: readonly string[] = [
  "facts.decide",
  "analysis.fact_add",
  "analysis.evidence",
  "analysis.element",
  "outlines.decide",
  "tables.create",
  "tables.add_column",
  "tables.decide_cell",
  "matters.update",
  "riskcards.decide",
];
export const saidIn = (params: unknown): string[] => textsIn(params, NOT_SAID);
