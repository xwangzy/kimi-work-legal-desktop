/** V57 三级学习的界面文字：管不管用说得清、发出去的每一项都翻得出来、平台处理到哪一步说实话。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IMPROVE_REASONS, IMPROVE_SKILLS, IMPROVE_STAGES, IMPROVE_LIMITS, improveComboOk, type ImproveReason, type ImproveStage } from "@zr-legal/firm-trust";
import type { ImproveDict, ImproveOutcome } from "../src/api-improve.ts";
import { compareText, effectText, sharedEffect } from "../src/lib/learned-page.ts";
import { hitText, issueTexts, itemState, outcomeText, skillName, weekText, wireText } from "../src/lib/improve.ts";

const src = (p: string): string => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const D = { stages: IMPROVE_STAGES, reasons: IMPROVE_REASONS, skills: IMPROVE_SKILLS, limits: IMPROVE_LIMITS } as unknown as ImproveDict;
const effect = (o: object = {}) => ({ used: 0, handled: 0, held: 0, again: 0, bad: 0, before: null, after: null, ...o });

test("每一条写清带上几次、几份没再改、几份又改了、几份不对；前后改动份数不够时不摆", () => {
  assert.equal(effectText(effect(), "style"), "还没带上过");
  assert.equal(effectText(effect({ used: 2 }), "style"), "带上过 2 次，稿子还没处理完");
  assert.equal(effectText(effect({ used: 8, handled: 6, held: 4, again: 2 }), "style"), "带上过 8 次；处理完的 6 份里，4 份没再改，2 份你又改了同一处");
  assert.equal(effectText(effect({ used: 3, handled: 3, held: 1, again: 1, bad: 1 }), "point"), "带上过 3 次；处理完的 3 份里，1 份没再改，1 份你又说了一遍，1 份用得不对");
  assert.equal(compareText(effect()), null);
  assert.equal(
    compareText(effect({ before: { drafts: 3, fixes: 6, ratio: 0.181 }, after: { drafts: 4, fixes: 1, ratio: 0.004 } })),
    "这种改法，以前 3 份改过 6 处，带上之后 4 份改过 1 处；整份稿子平均改动，以前 18%，之后不到 1%。",
  );
  assert.equal(compareText(effect({ before: { drafts: 3, fixes: null, ratio: null }, after: { drafts: 3, fixes: null, ratio: null } })), null);
  assert.equal(sharedEffect({ effect: { people: 2, used: 9, held: 5, again: 1, wrong: 1, flag: null } } as any), "2 位同事带上过 9 次；处理完的 7 份里 5 份没再改");
  assert.equal(sharedEffect({ effect: null } as any), "");
});

test("字典里每个环节、原因、技能都有律师看得懂的说法；发出的一条里每一项都翻得出来", () => {
  for (const s of Object.keys(IMPROVE_STAGES)) for (const r of Object.keys(IMPROVE_REASONS)) if (improveComboOk(s as ImproveStage, r as ImproveReason)) assert.doesNotMatch(hitText(D, { s, r }), /[a-z_]/, `${s}/${r}`);
  for (const id of Object.keys(IMPROVE_SKILLS)) assert.ok(skillName(D, id) && skillName(D, id) !== id, id);
  assert.deepEqual(issueTexts(D, [{ s: "fix", r: "amount", n: 1 }, { s: "ask", r: "long", n: 2 }, { s: "review", r: "amount", n: 3 }]), ["金额或算法不对（复核指出 3 次、改过仍在）", "太长（律师补要求 2 次）"]);
  const w = { id: "x", week: "2026-12-21", skill: "general", ver: "1.2.3", touch: 0, hits: [] };
  assert.equal(wireText(D, w), "没有用技能的任务 1.2.3 版，12 月 21 日那一周：没有发现问题；你没改就用了");
  assert.equal(weekText("不认识"), "不认识");
});

test("等着发、已发出、没发、已删除各有说法；平台没改、没改好、变差都照实说", () => {
  const st = (o: object) => itemState({ sent_at: null, dropped: null, erased_at: null, ...o }).text;
  assert.deepEqual([st({}), st({ sent_at: "x" }), st({ dropped: "too_old" }), st({ dropped: "invalid" }), st({ sent_at: "x", erased_at: "y" })], ["等着发", "已发出", "放了太久，没发", "内容不合格，没发", "云端已删除"]);
  const o = (x: Partial<ImproveOutcome>): string => outcomeText({ key: "", skill: "", s: "", r: "", state: "fixed", fixed_ver: "1.2.0", what: "合计由程序复算。", effect: null, at: "", seen: false, ...x });
  assert.equal(o({}), "1.2.0 版改了：合计由程序复算。");
  assert.equal(o({ state: "watching" }), "1.2.0 版改了：合计由程序复算。还在看效果。");
  assert.match(o({ state: "watching", effect: "worse" }), /反而多了，平台会撤回重做/);
  assert.match(o({ state: "closed", effect: "same" }), /看不出变化/);
  assert.match(o({ state: "returned" }), /没有改好，已经退回重做/);
  assert.match(o({ state: "returned", fixed_ver: null, what: null }), /没有改技能/);
});

test("反馈页：律所没开时本人的开关打不开、能关；发送前必须看过将要发出的字，改了一个字就要重看", () => {
  const page = src("pages/Feedback.tsx");
  assert.match(page, /disabled=\{busy \|\| \(firmOff && !on\)\}/);
  assert.match(page, /improveApi\.erase\(\)/);
  const run = src("components/RunFeedback.tsx");
  assert.match(run, /setText\(e\.target\.value\), setCheck\(null\)/);
  assert.match(run, /sendNote\(runId, issue, text, check\.sha\)/);
  // 停掉的写原因，不说“被你改回了两次”一种
  assert.match(src("pages/Doc.tsx"), /x\.why/);
  assert.ok(!/累计|埋点|上报|聚类|信号/.test([page, run, src("lib/improve.ts")].join("\n").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), "界面不出现内部用词");
});
