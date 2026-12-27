/** 开始面板都开在首页上：从别的页面打开的，关掉要回原来那一页（V56 界面复评遗留）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keepListPlace, markReturn, noteStartOrigin, takeListPlace, takeStartOrigin } from "../src/lib/start-origin.ts";

test("从技能页、事项页某个标签打开的，记下那一页，取一次就清", () => {
  noteStartOrigin("/start/defense", "#/methods/litigation");
  assert.equal(takeStartOrigin(), "/methods/litigation");
  assert.equal(takeStartOrigin(), null);
  noteStartOrigin("/start/defense/mat_1", "#/matter/mat_1/analysis");
  assert.equal(takeStartOrigin(), "/matter/mat_1/analysis");
});

test("本来就在首页的不记；去别的页面不改动；首页打开会清掉上一次的", () => {
  noteStartOrigin("/start/defense", "#/methods");
  noteStartOrigin("/matters", "#/");
  assert.equal(takeStartOrigin(), "/methods");
  noteStartOrigin("/start/defense", "#/methods");
  noteStartOrigin("/start/labor-arb-defense-lit", "#/");
  assert.equal(takeStartOrigin(), null);
});

test("首页关掉开始面板时按记下的地址回去，且只在还停在首页时回", () => {
  const home = readFileSync(new URL("../src/pages/Home.tsx", import.meta.url), "utf8");
  assert.match(home, /cameFrom\.current = takeStartOrigin\(\) \?\? \(presetMatterId/);
  assert.match(home, /if \(back && \(window\.location\.hash === "#\/" \|\| window\.location\.hash === ""\)\) \{\s+markReturn\(back\);\s+nav\(back\);/);
});

test("关掉刚点开的技能：分类、搜索词、滚动位置还在；从侧栏点进来的从头看", () => {
  const p = { tab: "litigation", query: "", top: 640 };
  keepListPlace(p);
  markReturn("/methods");
  assert.deepEqual(takeListPlace(), p);
  assert.equal(takeListPlace(), null);
  keepListPlace(p);
  assert.equal(takeListPlace(), null);
  keepListPlace(p);
  markReturn("/matter/mat_1");
  assert.equal(takeListPlace(), null);
});
