/** 工具名 → 律师看的步骤名；活动行的图标与合计时的单位也在这里。 */
export const TOOL_LABELS: Record<string, string> = {
  // V16：与 materials.read_excerpt 同名（原“读取材料 / 阅读材料”交替出现）
  Read: "阅读材料",
  Glob: "查找文件",
  Grep: "检索材料内容",
  Write: "写草稿",
  Edit: "修改草稿",
  Bash: "在本机计算 / 整理数据",
  WebSearch: "联网查资料",
  FetchURL: "打开网页",
  // 不派子任务；旧任务的记录里有，助手也可能误叫（会被拒绝），那一步仍写中文
  Agent: "子任务",
  AgentSwarm: "子任务",
  TodoList: "任务清单",
  TaskList: "正在计算",
  TaskOutput: "查看计算结果",
  TaskStop: "停下一项计算",
  ExitPlanMode: "提交计划",
  AskUserQuestion: "向你提问",
  // 内核在提问前自己做的一步（services/question-check.ts）
  question_check: "对照材料核一遍要问你的题",
  ReadMediaFile: "查看图片",
  Skill: "使用技能",
};

/** 法律工具的中文名（律师层）。 */
export const LEGAL_TOOL_LABELS: Record<string, string> = {
  "materials.read_excerpt": "阅读材料",
  "materials.digest": "通读材料要点",
  "law.get_version": "查法条版本",
  "law.get_article": "查看条文原文",
  "law.search": "检索法规",
  "citations.verify": "核对引用",
  "calc.interest": "计算利息与违约金",
  "calc.deadline": "计算期限",
  "calc.labor": "计算经济补偿",
  "calc.court_fee": "计算诉讼费",
  "calc.ledger": "计算欠款、利息与抵充",
  "evidence.rules_check": "核对证据形式规则",
  "calc.litigation_budget": "测算诉讼成本与回收",
  "viz.case_board": "生成诉讼可视化图表",
  "viz.case_chart": "画案件图示",
  "rules.propose": "起草审查要点",
  "redact.scan": "检查个人信息",
  "materials.list": "阅读材料",
  "riskcards.submit": "找出风险",
  "outline.submit": "列出论点与依据",
  "outline.get": "读取你确认的论点",
  "riskcards.list": "查看审查结论",
  "facts.submit": "整理事实",
  "facts.list": "查看事实",
  "xlsx.render_table": "生成表格",
  "xlsx.edit_cells": "修改表格",
  "docx.render_report": "生成 Word 文书",
  "docx.revise": "在原件上修订",
  "docx.amend_revision": "补交修订",
  "docx.edit_draft": "修改文书草稿",
  "docx.compare": "比对两版合同",
  "docx.apply_revisions": "在原件上修订",
  "docx.sanitize": "清理文书里的内部信息",
  "issues.submit": "整理对方主张",
  "issues.get": "看你定的回应",
  "table.get": "看审阅表",
  "table.fill": "填审阅表",
  "record.write_back": "记进事项",
  "redact.apply": "遮盖个人信息",
  "research.start": "查专业数据库",
  "research.result": "看检索结果",
  "research.record_table": "整理检索记录表",
  "prodb.query": "查专业数据库",
};


/** 步骤名 → 合计时的单位：“查看条文原文 9 条”。没写的一律“次”。 */
const UNITS: Record<string, string> = { 查看条文原文: "条", 查法条版本: "条" };
export const toolUnit = (title: string): string => UNITS[title] ?? "次";

/** 步骤前面的图标（原厂图标集）。 */
const ICONS: readonly (readonly [RegExp, string])[] = [
  [/^materials\.|^Read$|^table\./, "file-text"],
  [/^law\.search|^Grep$|^Glob$|^prodb\.|^research\./, "search"],
  [/^law\./, "file"],
  [/^citations\.|^evidence\./, "check-check"],
  [/^calc\.|^viz\./, "histogram"],
  [/^outline\.|^issues\.|^rules\./, "list-numbers"],
  [/^facts\.|^record\./, "calendar-todo"],
  [/^riskcards\./, "alert-triangle"],
  [/^redact\.|^docx\.sanitize/, "eye-off"],
  [/^docx\.|^xlsx\.|^Write$|^Edit$/, "file-edit"],
  [/^Bash$|^Task(?:List|Output|Stop)$/, "terminal"],
  [/^WebSearch$|^FetchURL$/, "globe"],
  [/^TodoList$/, "check-list"],
  [/^Skill$/, "skill"],
  [/^ReadMediaFile$/, "image"],
];
export function toolIcon(name: string): string {
  const n = name.replace(/^mcp__legal__([a-z]+)_/, "$1.");
  return ICONS.find(([re]) => re.test(n))?.[1] ?? "tool";
}
