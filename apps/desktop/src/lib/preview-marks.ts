/**
 * 预览角标的接线（第 75 批，V49 评审 §4 第 2、3、22 条）：任务页、复核页、成果页三处预览用同一来源（内核 artifacts.citations 的
 * citations 与 facts）、同一口径拼角标；角标的数据形状与文字见 lib/citation-review.ts（FactMarkView、previewCites、previewFactMarks）。纯函数。
 */
import { factParaCounts, lostCites, openFactCount, previewCites, previewFactMarks, unlistedText, type ArtifactCitations, type FactMarkView } from "./citation-review.ts";
import type { PreviewCite } from "./marks.ts";

/** 一份成果的引用核验与事实角标（内核 artifacts.citations 的结果，记着是哪一份）。 */
export interface ArtifactMarks {
  id: string;
  c: ArtifactCitations | null;
  facts?: FactMarkView[];
}

/**
 * 第 75 批（V49 评审 §4 第 2 条）：在任务页“引用”里判定一处引用后，内核（citations.decide）只回最新的引用核验，不带事实角标。
 * 事实角标只来自事实确认记录，与引用判定无关——同一份成果照旧保留；原来整个换掉，预览里的事实角标全部消失。纯函数。
 */
export function withDecidedCitations(prev: ArtifactMarks | null, id: string, c: ArtifactCitations | null): ArtifactMarks {
  return prev && prev.id === id && prev.facts ? { id, c, facts: prev.facts } : { id, c };
}

/**
 * 预览里的角标（引用 ①② + 事实段落角标）：任务页、复核页、成果页三处同一口径——核验过才加引用角标；事实角标只要有就加。
 * 都没有时为 undefined（预览不带角标）。纯函数。
 */
export function previewMarksOf(c: ArtifactCitations | null | undefined, facts: readonly FactMarkView[] | null | undefined, plain: (t: string) => string = (t) => t): PreviewCite[] | undefined {
  const marks = [...(c?.checked ? [...previewCites(c.items ?? [], plain), ...lostCites(c)] : []), ...previewFactMarks(facts, plain)];
  return marks.length > 0 ? marks : undefined;
}

/** 事实角标悬停文字里要还原代号的原文（事实原句与出处引文）。 */
export function factMarksText(marks: readonly FactMarkView[] | null | undefined): string {
  return (marks ?? []).flatMap((m) => m.facts.flatMap((f) => [f.statement, f.quote ?? ""])).join("\n");
}

/** 摘要下那一句的一个来源：答复摘要全文，或本次的主文书（名称已还原代号）。 */
export interface SummaryFactsSource {
  name: string;
  marks: readonly FactMarkView[] | null | undefined;
}

/** 答复与主文书里写到的案件事实还有几条没确认、几处写了清单里没有的日期或金额（第 75 批；V57 分开数：前者去事实页，后者回稿子看）。纯函数。 */
export function pendingFacts(sources: readonly SummaryFactsSource[]): { proposed: number; unlisted: number; said: string } {
  return { proposed: sources.reduce((n, s) => n + openFactCount(s.marks), 0), unlisted: sources.reduce((n, s) => n + factParaCounts(s.marks).unlisted, 0), said: unlistedText(sources.flatMap((s) => [...(s.marks ?? [])])) };
}
