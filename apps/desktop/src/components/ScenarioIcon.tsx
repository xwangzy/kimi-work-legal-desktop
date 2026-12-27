import type { ReactNode } from "react";
import { Icon } from "./Icons.tsx";
import type { ScenarioCard } from "../lib/scenarios.ts";

/** 场景胶囊的图标：按场景名里的动作挑一个（Kimi 能力胶囊每个都带线性图标）。 */
export function scenarioIcon(c: Pick<ScenarioCard, "title">): ReactNode {
  const t = c.title;
  if (/脱敏/.test(t)) return Icon.shieldCheck();
  if (/意见书/.test(t)) return Icon.file();
  if (/访谈|受理/.test(t)) return Icon.chat();
  if (/收到/.test(t)) return Icon.inbox();
  if (/时效|管辖/.test(t)) return Icon.clock();
  if (/函|催告/.test(t)) return Icon.mail();
  // 第 69 批：诉讼成本与回收测算与金额测算原来同一个计算器图标（独立评审）——成本 / 回收是情景对比，用图表
  if (/成本|回收/.test(t)) return Icon.chart();
  if (/图示/.test(t)) return Icon.graph();
  if (/测算|计算/.test(t)) return Icon.calc();
  if (/审|核|比对|体检/.test(t)) return Icon.fileCheck();
  if (/起草|修改|修订|申请|决议|董事会|代理词|对外版|文件/.test(t)) return Icon.pen();
  if (/争点|分析|策略|评估|风险|质证|庭审/.test(t)) return Icon.scale();
  if (/研究|问答|答复|检索|法规/.test(t)) return Icon.book();
  if (/尽调|调查/.test(t)) return Icon.search();
  if (/清单|纪要|案卷|整理/.test(t)) return Icon.folder();
  if (/汇报|报告/.test(t)) return Icon.board();
  return Icon.compass();
}
