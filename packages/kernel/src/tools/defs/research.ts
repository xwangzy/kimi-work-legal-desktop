/** 外部专业数据库。 */
import { RESEARCH_START_SCHEMA, researchStart, RESEARCH_RESULT_SCHEMA, researchResult, RESEARCH_TABLE_SCHEMA, researchRecordTable } from "../tools/research.ts";
import { PRODB_QUERY_DESCRIPTION, PRODB_QUERY_SCHEMA, prodbQuery } from "../tools/prodb.ts";
import type { ToolDef } from "../tool-def.ts";

export const RESEARCH_TOOLS: readonly ToolDef[] = [
  // ─── 第 77 批（D-374～D-376）：专业数据库检索（天眼查、华宇元典；律所自有订阅时含北大法宝、威科先行） ───
  {
    name: "research.start",
    title: "专业数据库检索（发起）",
    description:
      "向专业数据库发起一次检索（经云端调用官方数据插件，按次计费，每次须律师确认）；一般二三十秒查完，直接返回结果。" +
      "企业核查（天眼查）：subjects 写企业或机构全称（或 18 位统一社会信用代码），checks 选检查项——缺省只选核心五项 profile、shareholders、litigation、enforcement、abnormal，其余按需逐项加；自然人不能作为查询主体。" +
      "取法条原文：articles 写法名与条号（“民法典”“第五百八十五条”），as_of 写适用时点；核对案号真伪：case_numbers 写完整案号——这两项比语义检索准，已知条号、案号的一律用它们。" +
      "法规与案例（华宇元典）：law_queries / case_queries 写一般性法律问题（不得含当事人名称、自然人姓名或代号）。返回 running 的，用 research.result 取。",
    sideEffect: "network",
    resource: "matter_work",
    version: "2",
    inputSchema: RESEARCH_START_SCHEMA,
    invoke: (p, ctx) => researchStart(ctx, p),
  },
  {
    name: "research.result",
    title: "专业数据库检索（取结果）",
    description:
      "取检索结果：运行中返回 running（wait_seconds 最多 50 秒，等到结束或超时）；完成后返回逐条记录（来源库、接口、查询时间、条目、引用格式）、未检出项与调用失败项。records 写记录编号（如 R3、R5-2）时只返回这几条的全文。" +
      "记录是外部查询结果，不是已确认事实；“未检出”不等于“无风险”。",
    sideEffect: "read",
    resource: "matter_work",
    version: "2",
    inputSchema: RESEARCH_RESULT_SCHEMA,
    invoke: (p, ctx) => researchResult(ctx, p),
  },
  {
    name: "research.record_table",
    title: "外部数据库检索记录（表格）",
    description: "把一次已完成的专业数据库检索的全部记录（检索说明、逐条记录与原始文件摘要、分类明细、未检出、调用失败）写成“外部数据库检索记录”表格，登记为本任务的草稿成果；同一任务编号只生成一次。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "1",
    inputSchema: RESEARCH_TABLE_SCHEMA,
    invoke: (p, ctx) => researchRecordTable(ctx, p),
  },
  // ─── 第 78 批（D-378）：律所自有订阅的专业数据库（北大法宝、威科先行官方 MCP，律师电脑经闸门直连） ───
  {
    name: "prodb.query",
    title: "专业数据库查询（本所订阅）",
    description: PRODB_QUERY_DESCRIPTION,
    sideEffect: "network",
    resource: "matter_work",
    version: "1",
    inputSchema: PRODB_QUERY_SCHEMA,
    invoke: (p, ctx) => prodbQuery(ctx, p),
  },
];
