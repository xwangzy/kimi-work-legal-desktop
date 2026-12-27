/** V57 隐私第十三轮 S1：一句话开始的小卡片也要写明还有几处像姓名的没换成代号；还没显示出来就点了开始的，先显示、不发。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (f: string): string => readFileSync(new URL(`../src/components/${f}`, import.meta.url), "utf8");

test("发起任务的每条路：直接发之前都看过还有没有像姓名的", () => {
  const start = src("ScenarioStart.tsx");
  const [gate, launch] = [start.indexOf("!namesClear(matter.matter_id, p.estimate.data_where)"), start.indexOf("await launchRun(p);")];
  assert.ok(gate > 0 && gate < launch, "技能卡");
  assert.match(start, /names: namesLeft\(estimate\.estimate\.data_where\)/);
  assert.match(src("QuickLine.tsx"), /处像姓名的文字没换成代号/);
  assert.match(src("MatterAsk.tsx"), /o\.go && namesClear\(/);
  assert.match(readFileSync(new URL("../src/pages/Home.tsx", import.meta.url), "utf8"), /go && [^\n]*namesClear\(/);
});
