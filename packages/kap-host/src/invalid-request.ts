/**
 * 请求本身不合格、允许了也不会发出的（交办检索、专业数据库查询）：不拿去问律师，直接退回让助手改（V56，D-636）。
 * 新案真实任务里，一条法规检索词写长了，任务停下来等律师点唯一能点的“退回”，一等十几分钟。
 * 只会退回，从不替律师允许；合格的照常出确认卡。这里看到的是代号形态，企业代号按一个合格的名称校验，自然人代号照样不合格。
 */
import { requestFromToolArgs, validateResearchRequest } from "@zr-legal/research-contract";
import { validateProdbQuery } from "@zr-legal/research-contract/prodb";

export function invalidRequest(tool: string, input: unknown): string | null {
  if (tool === "mcp__legal__research_start") {
    const v = validateResearchRequest(requestFromToolArgs(input, (n) => n.replace(/〔(?!自然人)[^〕]{1,40}〕/g, "某某有限公司")));
    return v.ok ? null : `检索请求不合格（${v.message}），没有发出：按工具说明改正后重新调用 research.start。`;
  }
  if (tool === "mcp__legal__prodb_query") {
    const v = validateProdbQuery(input);
    return v.ok ? null : `查询请求不合格（${v.message}），没有发出：按工具说明改正后重新调用 prodb.query。`;
  }
  return null;
}
