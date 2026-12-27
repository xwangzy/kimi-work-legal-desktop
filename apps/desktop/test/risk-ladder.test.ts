/**
 * 风险卡的建议性质与谈判梯度（v9.3 P2 / Astra M-1）：没有标性质的旧卡按类别推定；正文按“首选 → 可退让 → 底线”，只有一级时仍叫“建议改为”；
 * 律师改写过的用“你的修改”替代首选。工作台确实用了这两个函数（源码对照）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { acceptWord, apart, carriedText, ladderRows, NATURE_LABEL, natureOf, natureText, revisionNote } from "../src/lib/risk-ladder.ts";

test("性质：给了就用；没给按类别与严重程度推定；没有建议文本的不推定为“必须改”；推定的标“（推定）”（复核 RB16B-03/04）", () => {
  assert.equal(natureOf({ category: "legal", severity: "high", suggestion: "" }), "should");
  assert.equal(natureText({ nature: "must", nature_inferred: true, category: "legal", severity: "high" }), "必须改（推定）");
  assert.equal(natureText({ nature: "must", nature_inferred: false, category: "legal", severity: "high" }), "必须改");
  assert.equal(natureOf({ nature: "negotiable", category: "legal", severity: "high" }), "negotiable");
  assert.equal(natureOf({ category: "commercial", severity: "high" }), "negotiable");
  assert.equal(natureOf({ category: "legal", severity: "high", suggestion: "改为……" }), "must");
  assert.equal(natureOf({ category: "legal", severity: "mid" }), "should");
  assert.equal(natureOf({ category: "both", severity: "high" }), "should");
  assert.deepEqual(Object.values(NATURE_LABEL), ["必须改", "尽量争", "可以让"]);
});

test("梯度：三级齐全时首选 / 可退让 / 底线；只有一级叫“建议改为”；改写过的用“你的修改”", () => {
  const full = { status: "proposed", suggestion: "受让方所在地法院", final_text: null, fallback: "被告所在地法院", bottom_line: "须约定送达地址" };
  assert.deepEqual(ladderRows(full).map((r) => r.label), ["首选", "可退让", "建议底线（待客户定）"]);
  assert.deepEqual(ladderRows({ ...full, fallback: null, bottom_line: null }).map((r) => r.label), ["建议改为"]);
  assert.deepEqual(ladderRows({ ...full, status: "modified", final_text: "律师改写" }).map((r) => [r.label, r.text]), [["你的修改", "律师改写"], ["可退让", "被告所在地法院"], ["建议底线（待客户定）", "须约定送达地址"]]);
  assert.deepEqual(ladderRows({ status: "accepted", suggestion: null, final_text: null, fallback: null }), [], "知悉、不改动的卡没有梯度行");
});

test("工作台用的是这套梯度与性质胶囊（原“可退让方案”一行已并入梯度）", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/components/ReviewWorkbench.tsx", import.meta.url)), "utf8");
  assert.match(src, /ladderRows\(c\)\.map/);
  assert.match(src, /natureText\(c\)/);
  assert.match(src, /setRiskCardNature|setNature\(c,/, "律师可以改性质");
  assert.doesNotMatch(src, /可退让方案/);
});

test("意见和修订稿对不齐时先说清楚：没写进去、另改过、要重看、会一起定（V57 D-1231）", () => {
  assert.equal(revisionNote(undefined), null);
  assert.equal(revisionNote({ state: "taken" }), null);
  assert.equal(revisionNote({ state: "absent", unwritten: true }), "你接受了，修订稿里还没有这一条");
  assert.match(revisionNote({ state: "changed" })!, /另改过/);
  assert.match(revisionNote({ state: "open", before: { status: "rejected", text: null } })!, /你先前拒绝了这一条/);
  assert.equal(revisionNote({ state: "open", along: ["第3.2条"] }), "和“第3.2条”说的是同一处修改，定这一条，那一条一起定");
  assert.match(revisionNote({ state: "open", along: ["第3.2条", "第4.1条"] })!, /那几条一起定/);
  // 助手做的时候改了主意、那一稿已经存成一版的：写明后来改成了什么、去哪里改
  assert.equal(revisionNote({ state: "taken", turned: "rejected" }), "你后来改成了拒绝，修订稿里还是原来定的：要改就到修订稿里改；点“撤回”就照原来定的");
  // 复核又动了几个字的：写明是哪几个，不用自己逐字对
  assert.match(revisionNote({ state: "open", now: "甲方应在十五个工作日内付款。", before: { status: "accepted", text: null } }, { took: "甲方应在十五日内付款。" })!, /和你定的比，修订稿里多了“个工作”$/);
  assert.doesNotMatch(revisionNote({ state: "open", now: "甲方应在十五个工作日内付款。", before: { status: "rejected", text: null } }, { took: "甲方应在十五日内付款。" })!, /多了/);
});

test("先前定过的照进修订稿以后：照了几条、哪几条没照、为什么", () => {
  const left = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `第${i + 1}条`, why: "修订稿里写的和你接受的不一样" }));
  assert.equal(carriedText(0), "");
  assert.equal(carriedText(2), "你先前定过的 2 条，已照进修订稿。");
  assert.equal(carriedText(1, left(1)), "你先前定过的 1 条，已照进修订稿；另有 1 条没有照进去：第1条（修订稿里写的和你接受的不一样），请再定一次。");
  assert.match(carriedText(0, left(4)), /^你先前定过的 4 条没有照进去：.*第3条（[^）]+）等，请再定一次。$/);
});

test("两句话差在哪几个字：只说一处的，不切开代号；差得多的不说", () => {
  assert.equal(apart("付款期限为十日。", "付款期限为十日。"), "");
  assert.equal(apart("乙方应当于三日内修复。", "乙方应当修复。"), "少了“于三日内”");
  assert.equal(apart("由〔公司·A1〕承担费用。", "由〔公司·A2〕承担费用。"), "“〔公司·A1〕”写成了“〔公司·A2〕”");
  assert.equal(apart("完全不同的一句", "没有一个字相同"), "");
  assert.equal(apart("第一条" + "甲".repeat(50) + "。", "第一条" + "乙".repeat(50) + "。"), "");
});

test("“接受”按钮上的字：收下的是哪一句就写哪一句", () => {
  const c = { fallback: "三十日", kind: "risk" as const };
  assert.equal(acceptWord(c), "接受首选");
  assert.equal(acceptWord({ ...c, in_revision: { state: "open", now: null } }), "接受首选");
  assert.equal(acceptWord({ ...c, in_revision: { state: "open", now: "收票后三十日内付款" } }), "接受修订稿里写的");
  assert.equal(acceptWord({ fallback: null, in_revision: { state: "open", now: "另一句" } }), "接受修订稿里写的");
  assert.equal(acceptWord({ fallback: null, kind: "missing" }), "接受（补上这一条）");
});
