/** V56 第六轮界面评审（D-583）：摘要先放结论与期限；计划卡露出怎么审；思考里的内部话换掉；从头再来带新的收到日期。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { splitPlan, stepLeads } from "../src/lib/plan-sections.ts";
import { lawyerWords } from "../src/lib/lawyer-words.ts";
import { againBody } from "../src/lib/run-again.ts";
import { returnTo, setReturn } from "../src/lib/return-to.ts";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

test("计划卡：大标题不当第一节，“怎么审”露在外面；“-”写的步骤也列得出来", () => {
  const plan = `# 起草民事答辩状的工作计划\n\n## 一、怎么审\n先核管辖：合同约定杭州余杭，原告在苏州起诉。${"说明。".repeat(200)}\n\n## 二、步骤\n- 通读五份材料：合同、验收单、回函。\n- 逐项列对方主张。\n\n## 三、会交出什么\n《民事答辩状》。\n\n## 四、需要你决定的事\n管辖异议提不提。`;
  const s = splitPlan(plan);
  assert.match(s.head, /先核管辖/);
  assert.deepEqual(s.restTitles, ["二、步骤"]);
  assert.deepEqual(s.steps, ["通读五份材料", "逐项列对方主张"]);
  assert.deepEqual(stepLeads("1. 通读材料。\n  - 合同\n2. 起草。"), ["通读材料", "起草"]);
  // 太长的收在逗号处，不断在半句上（第九轮界面评审 T7）
  assert.deepEqual(stepLeads("1. 核对入职时间、合同期限与工资构成，逐月列出应发和实发，再把差额和律师函里写的数逐项对上。"), ["核对入职时间、合同期限与工资构成，逐月列出应发和实发…"]);
});

test("思考过程：计划模式、随机英文名的草稿、技能代号、字段名都换成律师看得懂的话", () => {
  const t = lawyerWords("现在处于计划模式 Plan mode，按 `defense-draft` 写到 quiet-amber-falcon.md，received_on=2026-12-16。");
  assert.doesNotMatch(t, /Plan mode|计划模式|defense-draft|falcon|received_on/);
  assert.match(t, /收到日期/);
  assert.match(lawyerWords("合同编号 HT-2026-0031 的约定"), /HT-2026-0031/, "合同编号不动");
});

test("从头再来：收到日期更正过的带新的，没更正的照旧", () => {
  const run = { goal: "起草答辩状，收到日期 2026-12-16", input_snapshot: { skill: "defense-draft", skill_args: { received_on: "2026-12-16" }, document_version_ids: ["d1"] } } as never;
  assert.match(JSON.stringify(againBody(run, [{ was: "2026-12-16", now: "2026-12-14" }])), /2026-12-14/);
  assert.doesNotMatch(JSON.stringify(againBody(run, [{ was: "2026-12-16", now: "2026-12-14" }])), /2026-12-16/);
  assert.match(JSON.stringify(againBody(run)), /2026-12-16/);
});

test("去争点页定一项，回得来；只认同一个事项", () => {
  setReturn({ matterId: "m1", path: "/signoff/a1", label: "回到签发" });
  assert.equal(returnTo("m1")?.path, "/signoff/a1");
  assert.equal(returnTo("m2"), null);
  setReturn(null);
  assert.equal(returnTo("m1"), null);
});

test("授权出处写第一个字不收成一行；先建事项的浮层放好再给光标；只问答传到追问里", () => {
  assert.match(src("components/Consent.tsx"), /setOpen\(true\)/);
  assert.match(src("components/MatterPlace.tsx"), /if \(placed && creating\) nameBox\.current\?\.focus\(\)/);
  assert.match(src("components/RunSheet.tsx"), /followup_of: p\.followOf, plan_first: false, \.\.\.\(p\.value\.choice\.mode === "chat"/);
  assert.match(src("components/ScenarioStart.tsx"), /pairDrafts/);
});

test("发送说明：和上一次确认一字不差才收成一行，内容有变就整段再出；有疑似姓名要核对时不收", () => {
  const s = src("components/SendPoints.tsx");
  assert.match(s, /confirmed\.get\(matterId\) === wordsOf\(d\)/);
  assert.match(src("components/RunSheet.tsx"), /seen=\{!suspectsBlocked && sendSeen\(matter\.matter_id, estimate\.data_where\)\}/);
  assert.match(src("components/RunSheet.tsx"), /await launchRun\(p\);\s*markSendSeen\(/, "真的发起了才算确认过");
});

