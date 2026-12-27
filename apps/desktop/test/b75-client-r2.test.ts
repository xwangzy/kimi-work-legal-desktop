/**
 * 第 75 批（V49）律师端第二轮独立评审（13 号报告 §5）的修补：源码与纯函数核对。
 * N1 在内核用例 packages/kernel/test/artifact-facts.test.ts；N3 按段计数在 v94-b21 / b75-fixui；N4、N7、N8、N11 在 b75-onboarding。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { factParaCounts } from "../src/lib/citation-review.ts";

const src = (p: string) => readFileSync(fileURLToPath(new URL(`../src/${p}`, import.meta.url)), "utf8");

test("第 77 批：按处计数——每处事实各一枚上标，同段几处各算一处（与预览里的上标枚数一致）", () => {
  assert.deepEqual(factParaCounts([]), { total: 0, confirmed: 0, proposed: 0, unlisted: 0, wider: 0 });
  assert.deepEqual(
    factParaCounts([
      { raw: "a", nth: 1, status: "confirmed", facts: [], para: 1 },
      { raw: "b", nth: 1, status: "proposed", facts: [], para: 1 },
      { raw: "c", nth: 1, status: "confirmed", facts: [], para: 4 },
    ]),
    { total: 3, confirmed: 2, proposed: 0, unlisted: 1, wider: 0 },
  );
  assert.deepEqual(factParaCounts([{ raw: "a", nth: 1, status: "confirmed", facts: [] }, { raw: "a", nth: 2, status: "confirmed", facts: [] }]), { total: 2, confirmed: 2, proposed: 0, unlisted: 0, wider: 0 });
});

test("N5：上手面板中文按词断行、末行不留孤字", () => {
  assert.match(src("styles.css"), /\.coach-step-body, \.coach-device-line[^{]*\{ word-break: keep-all; overflow-wrap: anywhere; text-wrap: pretty; \}/);
});

test("N6：导览关闭后打开它的按钮已卸载时，焦点还给上手浮标，不落到 body", () => {
  const c = src("components/GuideTour.tsx");
  assert.match(c, /if \(back && back !== document\.body && back\.isConnected\) back\.focus\(\);\s*else \{/);
  assert.match(c, /button\.coach-pill-main, button\.coach-pill-min/);
});

test("N12：输入框的事项 / 材料弹层按 Esc 只收起自己（与模型菜单同一套 bindDismiss）", () => {
  const c = src("components/Composer.tsx");
  assert.match(c, /return bindDismiss\(document, \(t\) => !box\.current \|\| box\.current\.contains\(t as Node\), \(\) => setMenu\(null\)\);/);
  assert.doesNotMatch(c, /document\.addEventListener\("mousedown", close\)/);
});
