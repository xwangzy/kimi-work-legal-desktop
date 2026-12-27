/**
 * 任务说明里的【外部查询】（V56 D-493）：方法声明了会用哪些外部库，这里只写现在真能用的那几项。
 * 没开通、没连接、对方是个人、保密级别或依据不允许的，一句都不写——成果里也就不会出现“没有开通”之类的过程话。
 * 查谁、走哪个工具在这里定；查哪几项、写进文书哪一处由方法正文定；每次查询照旧先由律师在确认卡上同意。
 */
import { isOrgName } from "@zr-legal/research-contract";
import { sourceStates, type RouteContext, type RouteEntry } from "./intent-route.ts";
import type { SkillSource } from "../skills-bundle.ts";

export function externalSteps(declared: readonly SkillSource[], c: RouteContext): string {
  const names = (c.counterparty.names ?? []).filter(isOrgName).slice(0, 3);
  const states = sourceStates({ sources: declared } as Pick<RouteEntry, "sources"> as RouteEntry, c, { kind: "none", names: [] }).filter((s) => s.state === "confirm");
  const kha = (id: string): boolean => c.researchSources?.includes(id) ?? false;
  const own = c.prodbSources.length > 0;
  const lines: string[] = [];
  for (const s of states) {
    const purpose = s.purpose ? `purpose 写 ${s.purpose}` : "";
    if (s.id === "company") {
      if (names.length === 0) continue;
      lines.push(`对方企业：${names.join("、")}。用 research.start（${purpose}；subjects 只写上面的企业全称${c.counterparty.person ? "，对方里的个人不查" : ""}），来源：${s.providers.join("、")}。`);
    } else if (s.id === "case") {
      lines.push(`类案：${[own ? "用 prodb.query（op 写 case_search）" : "", kha("yuandian_law") ? `用 research.start（${purpose}；检索词放 case_queries）` : ""].filter(Boolean).join("，或者")}，来源：${s.providers.join("、")}；选一处查即可，不重复查。`);
    } else if (s.id === "law") {
      lines.push(`内置法规库查不到的新规与地方规定：${[own ? "用 prodb.query（法规名称明确的用 article_get，不明确的用 law_keyword）" : "", kha("yuandian_law") ? `用 research.start（${purpose}；检索词放 law_queries）` : ""].filter(Boolean).join("，或者")}，来源：${s.providers.join("、")}；内置法规库已有原文的不再查。`);
    } else if (s.id === "citation" && own) {
      lines.push(`引用核验：用 prodb.query（op 写 citation_verify），来源：${s.providers.join("、")}；只送内置法规库核不了的条目。`);
    }
  }
  if (lines.length === 0) return "";
  return `【外部查询】下面是这个任务现在能用的外部数据库，按方法正文“外部查询”一段做：\n${lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}\n每次查询之前系统会请律师确认；律师不同意的不再发起，其余照常完成。检索词只写一般性法律问题。没列出的库不要查，成果里也不提。查询日没有记录的写“该库在查询日没查到”，不写“无风险”“不存在”。\n`;
}
