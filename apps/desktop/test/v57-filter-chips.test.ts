/** 收窄列表的胶囊全站一种（FilterChips）；文件类型认得 PPT。 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileTypeLabel } from "../src/lib/deliverables.ts";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

test("成果、待办、事实、期限、技能、数据库、团队库、操作记录的筛选都用同一个组件", () => {
  for (const f of ["pages/Deliverables.tsx", "components/HomeInbox.tsx", "components/FactsPanel.tsx", "pages/Reminders.tsx", "pages/Methods.tsx", "pages/Databases.tsx", "pages/Library.tsx", "pages/FirmUsage.tsx"]) assert.match(read(f), /<FilterChips/, f);
  const all = ["pages", "components"].flatMap((d) => readdirSync(new URL(`../src/${d}`, import.meta.url)).filter((f) => f.endsWith(".tsx")).map((f) => read(`${d}/${f}`))).join("\n");
  assert.doesNotMatch(all, /className=[{"`][^>]*\b(?:scene-chip|dl-flow-step|hi-filter)\b/, "旧的几种写法不再回来");
});

test("文件类型：演示稿写 PPT，不再当成“文本”", () => {
  assert.deepEqual(["a.docx", "b.xlsx", "关系图.pptx", "旧.PPT", "c.pdf", "d.csv", "e.md"].map(fileTypeLabel), ["Word", "Excel", "PPT", "PPT", "PDF", "表格", "文本"]);
});
