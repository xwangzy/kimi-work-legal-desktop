/**
 * 事实确认状态（第 75 批 D-332 段落角标 → 第 77 批恢复逐处上标）：
 * 每处事实紧跟右上角一枚彩色上标“已确认 / 未确认”——无边框、无底色、无容器，不拆段落、不改排版；连续几处各标各的；
 * 悬停先写这一处的含义（与证据是否充分、法律判断分开），再写对上的事实；框架内的手抄色值与设计令牌一致；
 * 上标只在界面层（不可选中、打印不出），导出不经过预览 HTML（内核与 docx 引擎里没有上标文字）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "./page-source.ts";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FACT_BADGE, FACT_SUP_LABEL, factSupOf } from "../src/lib/marks.ts";
import { previewFactMarks } from "../src/lib/citation-review.ts";
import { kernelApiSource } from "../../../packages/kernel/test/api-source.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = (f: string) => readFileSync(join(root, "src", f), "utf8");
const tokens = readFileSync(join(root, "../../packages/design-tokens/src/tokens.css"), "utf8");
const tok = (name: string): string => {
  const light = tokens.split(':root[data-theme="dark"] {')[0]!;
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(light);
  assert.ok(m, name);
  const v = m![1]!.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  return ref ? tok(ref[1]!) : v.toLowerCase();
};

test("上标文字：已确认 / 未确认 / 清单里没有；悬停先写含义再写这一处的事实", () => {
  assert.deepEqual(FACT_SUP_LABEL, { confirmed: "已确认", proposed: "未确认", unlisted: "清单里没有", wider: "和清单不全一样" });
  const ok = factSupOf("confirmed", "· 买方签收全部货物");
  assert.equal(ok.label, "已确认");
  assert.match(ok.title, /^已确认：这处写到的事实，律师已在事项“事实”里核对、确认属实。不代表证据已经充分，也不是法律判断。\n· 买方签收全部货物$/);
  assert.equal(ok.aria, "已确认事实");
  const no = factSupOf("proposed", "");
  assert.match(no.title, /^未确认：这处写到的事实律师还没确认。签发前请到/);
  assert.doesNotMatch(no.title, /\n$/, "没有事实说明时不留空行");
});

test("第 75 批复评 P0 保留：写了已确认事实里没有的内容（推算的日期）——这一处标“清单里没有”（不冒充已确认，也不说成没确认），悬停逐条写明怎么处理", () => {
  const p = previewFactMarks([
    {
      raw: "2026年3月15日",
      nth: 1,
      status: "proposed",
      facts: [{ fact_id: "f5", statement: "原告于2026年3月15日交付设备，被告验收合格", status: "confirmed", filename: null, quote: null }],
      unmatched: ["2026年4月14日"],
    },
  ]);
  assert.equal(p[0]!.fact, "unlisted");
  assert.match(p[0]!.title, /· 原告于2026年3月15日交付设备，被告验收合格\n· 这一句写的“2026年4月14日”不在事实清单里（常是算出来的）：对照原件或计算明细看一眼$/);
  assert.equal(factSupOf(p[0]!.fact!, p[0]!.title).label, "清单里没有", "列出的事实都已确认，但这处有推算内容，仍不显示“已确认”");
});

test("含义说明：事项“事实”页单条事实的说法不变", () => {
  assert.match(FACT_BADGE.confirmed.meaning, /律师在事项“事实”里核对过、确认属实。不代表证据已经充分，也不是法律判断。/);
  assert.match(FACT_BADGE.proposed.meaning, /签发前请到事项“事实”里确认或改正/);
});

test("渲染：事实处细虚下划线 + 紧跟一枚上标；不再按段落加角标、不给段落加类名（不拆段落）", () => {
  const md = src("components/Markdown.tsx");
  assert.match(md, /className=\{`fact-at fact-at-\$\{p\.c\.fact\}`\}[\s\S]{0,800}<sup className=\{`fact-sup fact-sup-\$\{p\.c\.fact\}`\}/);
  // 第 77 批走查：事实处与上标包在一个不折行的小段里（上标不会被单独挤到下一行行首）
  assert.match(md, /<span key=\{k\} className="fact-pair">\s*\{glue\}\s*\{mark\}/);
  assert.match(src("styles.css"), /\.fact-pair \{ white-space: nowrap; \}/);
  // 两端对齐的行里“未确认”三个字不被拉开：上标是 inline-block
  assert.match(src("styles.css"), /\.fact-sup \{ display: inline-block;/);
  assert.doesNotMatch(md, /withFactBadge|fact-badge|fact-block/);
  const css = src("styles.css");
  assert.doesNotMatch(css, /\.fact-badge|fact-block/);
});

test("上标样式：无边框、无底色、不浮动；不撑高行距；不可选中；打印不出；颜色与设计令牌一致", () => {
  const css = src("styles.css");
  const rule = /\.fact-sup \{([^}]+)\}/.exec(css)![1]!;
  assert.doesNotMatch(rule, /border|background|float|padding/);
  assert.match(rule, /line-height: 0;/);
  assert.match(rule, /vertical-align: super;/);
  assert.match(rule, /user-select: none;/);
  assert.match(css, /\.fact-sup-confirmed \{ color: var\(--fact-confirmed-text\); \}/);
  assert.match(css, /\.fact-sup-proposed \{ color: var\(--fact-proposed-text\); \}/);
  assert.match(css, /@media print \{ \.fact-sup \{ display: none; \} \}/);
});

test("上标不进正式文书：内核导出与 docx 引擎里没有上标文字，也不经过预览 HTML", () => {
  const files: Record<string, string> = { "docx-engine": readFileSync(join(root, "../../packages/docx-engine/src/index.ts"), "utf8"), "kernel api": kernelApiSource() };
  for (const [f, s] of Object.entries(files)) {
    assert.doesNotMatch(s, /已确认事实”|未确认事实”|kwl-fact-sup|buildPreviewDoc/, f);
  }
});

test("事项 · 事实：每条事实后同款上标；确认 / 驳回后通知预览与复核页重新取上标", () => {
  const fp = src("components/FactsPanel.tsx");
  assert.match(fp, /className=\{`pill pill-\$\{f\.status === "rejected" \? "gray" : "orange"\} fact-said`\}/, "驳回了的跟在句末写一个字号正常的标记，不做成上标");
  assert.doesNotMatch(fp, /fact-badge/);
  assert.match(fp, /notifyDataChanged\(\)/);
  assert.match(src("pages/Review.tsx"), /\[data\?\.artifact_version_id, factsNonce\]/);
  assert.match(src("pages/RunView.tsx"), /\[selected, factsNonce\]/);
});
