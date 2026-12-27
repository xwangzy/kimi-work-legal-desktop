/**
 * V18 包一（A5 审查工作台版式、A6 确认卡统一外壳、A10 材料表列宽）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { splitPlan } from "../src/lib/plan-sections.ts";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
/** styles.css 里某个选择器的声明（取最后一条同名规则，后写的覆盖前面的）。 */
const rule = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const all = [...css.matchAll(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`, "g"))];
  assert.ok(all.length > 0, `styles.css 里没有 ${sel}`);
  return all[all.length - 1]![1]!;
};

test("A5 意见卡：标题单独一行，不与严重度、性质、条款位置、状态挤在同一行", () => {
  const w = src("components/ReviewWorkbench.tsx");
  const head = /<button className="rc-head"[\s\S]*?<\/button>/.exec(w)?.[0] ?? "";
  assert.ok(head, "找到卡头");
  // 卡头里先是一整行标签（rc-meta），标题（rc-title）是 rc-meta 之后的兄弟元素，不在 rc-meta 里面
  const meta = /<span className="rc-meta">[\s\S]*?\n {18}<\/span>/.exec(head)?.[0] ?? "";
  assert.ok(meta, "卡头第一行是 rc-meta");
  for (const s of ["rc-sev", "natureText(c)", "rc-ref", "rc-status"]) assert.ok(meta.includes(s), `第一行有 ${s}`);
  assert.ok(!meta.includes("rc-title") && !meta.includes("plain(c.issue)"), "标题不在第一行里");
  assert.match(head, /<\/span>\s*<span className="rc-title">\{open \? plain\(c\.issue\) : shortIssue\(plain\(c\.issue\)\)\}<\/span>\s*<\/button>/, "标题在第一行之后单独一行");
  const css = src("styles.css");
  assert.match(rule(css, ".rc-head"), /flex-direction: column/, "卡头竖排两行");
  assert.match(rule(css, ".rc-title"), /white-space: nowrap/, "收起时一行短标题");
  assert.match(rule(css, ".rc.open .rc-title"), /white-space: normal/, "展开后标题完整显示");
  assert.match(rule(css, ".rc-meta"), /min-width: 0/);
  assert.match(rule(css, ".rc-ref"), /text-overflow: ellipsis/, "条款位置太长时省略，不挤标题");
});

test("A5 意见卡：展开后“问题判断”不再把标题同一段话再出现一遍", () => {
  const w = src("components/ReviewWorkbench.tsx");
  assert.doesNotMatch(w, /"问题判断"|>问题判断</, "不再有“问题判断”一行");
  const body = /\{open && \(\s*<div className="rc-body">([\s\S]*?)<span className="rc-k">性质<\/span>/.exec(w)?.[1] ?? "";
  assert.ok(body.includes('<span className="rc-k">类别</span>'));
  assert.ok(!body.includes("plain(c.issue)"), "卡片主体第一行不重复 issue");
});

test("A5 工作台头部两层：上层返回 + 合同名 + 进度，下层小字与操作；说明收进提示；快捷键是筛选条右端的小入口", () => {
  const w = src("components/ReviewWorkbench.tsx");
  const top = /<div className="wb-top">([\s\S]*?)<div className="wb-bar">/.exec(w)?.[1] ?? "";
  assert.ok(top.includes("{backLabel}") && top.includes("wb-name") && top.includes("wb-prog"), "上层：返回、合同名、进度");
  assert.ok(top.includes("重大 {progress.high_open} 项待处理"), "进度里重大待处理单独强调");
  // V57 产品负责人评审：意见和修订稿是一件事，不再分“只看”和“在这里定”，也不再另出一份修订稿
  assert.ok(!/改在这里逐条定|setHere/.test(w) && w.includes("在这里定一条，修订稿里那一处跟着定") && /!linked && <button className="btn-primary btn-sm"/.test(w));
  assert.ok(!/生成修订稿|导出意见表|只看本次任务/.test(top), "上层不放操作");
  const bar = /<div className="wb-bar">([\s\S]*?)\n {6}<\/div>\n {6}\{linked && revision && \(/.exec(w)?.[1] ?? "";
  for (const s of ["wb-meta", "只看本次任务", "导出意见表", "Word 文档", "生成修订稿", "<Tip "]) assert.ok(bar.includes(s), `下层有 ${s}`);
  // 两行长说明不再常驻：修订稿说明在 ⓘ 提示里，禁用原因放按钮提示 + 一行短字
  assert.ok(!/className="wb-why muted">\s*\{accepted === 0/.test(w));
  assert.match(w, /title=\{redlineWhy\?\.full\}/, "禁用原因在按钮提示里");
  assert.match(w, /先接受或改后接受至少一项（还有 \$\{openCount\} 项未处理）/);
  // 快捷键入口在筛选条里（wb-filters），不再单独一行
  const filters = /<div className="wb-filters" role="tablist">([\s\S]*?)\n {10}<\/div>/.exec(w)?.[1] ?? "";
  assert.ok(filters.includes('className="wb-keys"') && filters.includes("J / K"), "快捷键在筛选条右端");
  assert.ok(!w.includes('<div className="wb-keys'), "不再有单独一行的快捷键");
  // 批量接受在修订稿出了以后收起（一条就是修订稿里的一处，要一处一处接受）
  for (const x of ["if (locked || busy || !active || editing) return;", "{locked ? null : editing?.id", "{!locked && !linked && (cards.some((c) => batchEligible"]) assert.ok(w.includes(x), x);
  const css = src("styles.css");
  assert.match(rule(css, ".wb-keys"), /margin-left: auto/);
  assert.match(rule(css, ".wb-actions"), /flex-wrap: wrap/, "窄屏时操作换行，不横向溢出");
  assert.match(rule(css, ".wb-meta"), /text-overflow: ellipsis/);
});

test("A6 计划卡折叠：露“怎么审 / 会交出什么 / 需要你决定的事”，“步骤”折起来；认不出标题时露前两节；两节以内不折", () => {
  const plan = "## 怎么审\n立场：委托方。\n\n## 步骤\n1. 读合同\n2. 写风险卡\n\n## 会交出什么\n- 风险卡\n\n## 需要你决定的事\n- 违约金上限";
  const r = splitPlan(plan);
  assert.deepEqual(r.restTitles, ["步骤"]);
  assert.ok(r.head.startsWith("## 怎么审") && r.head.includes("## 会交出什么") && r.head.includes("## 需要你决定的事"));
  assert.ok(!r.head.includes("读合同"));
  assert.ok(r.head.indexOf("会交出什么") < r.head.indexOf("需要你决定"), "保持原文顺序");
  const bold = "**一、背景**\n甲\n**二、范围**\n乙\n**三、安排**\n丙";
  assert.deepEqual(splitPlan(bold).restTitles, ["三、安排"], "没有“会交 / 决定”类标题：露前两节");
  assert.deepEqual(splitPlan("先读材料，再写意见。").restTitles, [], "没有节：不折");
  assert.deepEqual(splitPlan("## 怎么审\n甲\n## 步骤\n乙").restTitles, [], "两节以内：不折");
  assert.deepEqual(splitPlan("开头一句。\n## 会交出什么\n甲\n## 步骤\n乙").restTitles, ["步骤"], "开头无标题的文字算第一节");
  assert.deepEqual(splitPlan("## 甲\n```\n## 不是标题\n```\n## 乙\n## 丙").restTitles, ["丙"], "代码块里的 # 不算节");
});

test("A6 计划卡：按钮只有一处，放在正文和意见之后（V57：先看完再点）；不再用内滚动框；三种确认卡同一外壳", () => {
  const c = src("components/Cards.tsx");
  assert.match(c, /<div className="cc-head"><Icon\.list \/> 请确认工作计划 \{timer\}<\/div>/);
  assert.match(c, /<div className="cc-bottom">[\s\S]*?\{planActions\}/);
  assert.match(c, /展开全文（另有/);
  assert.match(c, /disabled=\{busy \|\| !feedback\.trim\(\)\}/, "没写意见不能退回（V14 第 39 批）不变");
  // 第 67 批：与论点卡同卡时卡头改为“还要你定 n 件事”，其余情形是“等你定一下”
  assert.match(c, /<div className="cc-top">\s*<div className="cc-head"><Icon\.question \/> \{outlineLock \? `还要你定 \$\{others\.length\} 件事` : "等你定一下/);
  const o = src("components/OutlineConfirm.tsx");
  assert.match(o, /className="card-confirm card-outline outline-card[ "]/);
  // 第 66 批：标题改为“确认××的论点与依据”（前缀“起草前”成了徽标），操作区仍是 cc-actions
  assert.match(o, /className="cc-head oc-title">确认\{outline\.doc_kind\}的论点与依据/);
  assert.match(o, /className="cc-actions oc-actions"/);
  const css = src("styles-cards.css");
  assert.doesNotMatch(rule(css, ".cc-plan"), /max-height|overflow/, "不再用内滚动框");
  assert.match(rule(css, ".card-confirm"), /gap: var\(--sp-2\)/);
});

test("A10 材料表：审查意见的待处理数换到第二行，审查意见与时间列不再重叠", () => {
  const m = src("pages/Matter.tsx");
  assert.match(m, /<span className="mat-review-open">待处理 \{/);
  assert.ok(!m.includes("`（待处理 ${review.get(d.document_version_id)!.open}）`"));
  const css = src("styles.css");
  // V56：没有审查意见时整列不出；列按类名定样式，不再按第几列
  assert.match(m, /\{hasReview && <th>审查意见<\/th>\}/);
  assert.match(rule(css, ".mat-table col.c-time"), /width: 112px/);
});
