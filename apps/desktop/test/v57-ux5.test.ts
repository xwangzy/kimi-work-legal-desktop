/** V57 第四轮界面评审：追问的小结、没写明法规的条号、谁来读、提问标题、进展提示、段落位置、材料文件名。名称均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunAccount } from "../src/api.ts";
import { citeHeadline } from "../src/lib/cite-groups.ts";
import { lostCites } from "../src/lib/citation-review.ts";
import { placeOf } from "../src/lib/doc-page.ts";
import { goalRows, ownWords } from "../src/lib/goal-brief.ts";
import { progressView } from "../src/lib/progress.ts";
import { buildAnswers, plainOption, splitQuestion } from "../src/lib/question-answers.ts";
import { accountHead, readLimits } from "../src/lib/run-account.ts";
import { buildGoal, INHOUSE_READER_LINE, readerOf, SCENARIOS } from "../src/lib/scenarios.ts";

const f = (name: string, flags: string[] = []) => ({ name, flags });

test("追问的小结先说这一轮做了什么，前几轮的另起一句；没追问的照旧", () => {
  const acc: RunAccount = { tracked: true, read: [f("合同.docx"), f("函.docx")], unread: [], law: { searches: 0, articles: 0, missing: 0 }, calc: [], external: [], before: { read: [f("附件.docx", ["comments_ignored"])], articles: 20 } };
  assert.equal(accountHead(acc), "这一轮读了 2 份材料，没查法条 · 此前另外读过 1 份材料、对照过 20 条法条原文");
  assert.deepEqual(readLimits(acc).map((l) => l.names), [["附件.docx"]], "此前读的那份有限制，照样提示");
  const { before: _b, ...first } = acc;
  assert.match(accountHead(first), /^读了全部 2 份材料/);
});

test("没写明是哪部法规的条号：不算进引用几处，另写一句", () => {
  const c = { unrecognized_refs: [{ raw: "第五百八十五条", nth: 2 }] };
  assert.deepEqual(lostCites(c).map((x) => [x.raw, x.nth, x.tone]), [["第五百八十五条", 2, "gray"]]);
  assert.match(citeHeadline({ checked: true, wrong: 0, unverified_offline: 0, outside_registry: 0, items: [{ raw: "《甲法》第一条", kind: "ok", reason: null }], unrecognized: 1, ...c } as never), /^引用 1 处：.*；另有 1 处条号没写明出处$/);
});

test("写给谁看：企业法务的卡放在律所的案子里按律所写；常年顾问、看不出的照卡；他挑的说了算", () => {
  const qa = SCENARIOS.find((c) => c.id === "compliance-qa")!;
  assert.equal(readerOf(qa, { stance: "原告" }), "firm");
  assert.equal(readerOf(qa, { stance: "买方" }), "firm");
  assert.equal(readerOf(qa, { stance: "常年顾问" }), "inhouse");
  assert.equal(readerOf(qa, null), "inhouse");
  const twin = SCENARIOS.find((c) => c.id === "contract-review-inhouse")!;
  assert.equal(readerOf(twin, { stance: "买方" }), "inhouse", "律所那一张另有，他挑了企业法务这一张");
  assert.equal(readerOf(SCENARIOS.find((c) => c.line === "litigation")!, null), "firm");
  assert.ok(!buildGoal(qa, { question: "能否解除" }, "", "firm").includes(INHOUSE_READER_LINE));
  assert.ok(buildGoal(qa, { question: "能否解除" }, "", "inhouse").includes(INHOUSE_READER_LINE));
});

test("气泡里只留他说的：系统替他补的读者口径、案情在哪份材料里，不算在他头上", () => {
  const g = `请答复以下问题：能否解除。\n${INHOUSE_READER_LINE}\n结论放前面`;
  assert.deepEqual(goalRows(ownWords(g)).map((r) => r.text), ["能否解除", "结论放前面"]);
  const b = "请起草律师函（发函催告）。\n案情经过见材料《案情说明（律师口述）-1225.txt》：这是我对情况的陈述，先读它。";
  assert.equal(ownWords(b, true), "");
  assert.match(ownWords(b), /案情经过见材料/, "案情没读出来时，这一句留着");
});

test("提问：长题只放大问句，前面的情况另起一段；短题、没有问句的不动", () => {
  const long = "甲方在五月十二日发函解除，乙方六月才收到回函并在其后继续供货两批，双方对解除日期说法不一。解除日期按哪一天算？";
  assert.deepEqual(splitQuestion(long), { ask: "解除日期按哪一天算？", lead: "甲方在五月十二日发函解除，乙方六月才收到回函并在其后继续供货两批，双方对解除日期说法不一。" });
  assert.deepEqual(splitQuestion("收件人写谁？"), { ask: "收件人写谁？", lead: "" });
  assert.equal(splitQuestion("甲".repeat(60)).lead, "");
  assert.equal(plainOption("按五月十二日（推荐）"), "按五月十二日");
});

test("“其余跳过”：答过的留着，没答的才算跳过", () => {
  const q = (id: string) => ({ id, question: id, options: [{ id: `${id}1`, label: "甲" }], multi_select: false }) as never;
  const got = buildAnswers([q("a"), q("b")], { sel: { a: ["a1"] }, other: {} }) as Record<string, { kind: string }>;
  assert.deepEqual([got.a!.kind === "skipped", got.b!.kind], [false, "skipped"]);
});

test("助手的进展只留最新一条，过两分钟收起", () => {
  const at = "2026-12-25T08:00:00.000Z";
  const p = { todo: [], tasks: [], notes: [{ at, text: "旧的" }, { at, text: "新的" }], compaction: { count: 0, running: false, blocked: false, last_at: null, tokens_before: null, tokens_after: null }, skills: [], retry: null } as never;
  const now = Date.parse(at);
  assert.deepEqual(progressView(p, { now: now + 1000 }).notes.map((n) => n.text), ["新的"]);
  assert.deepEqual(progressView(p, { now: now + 121_000 }).notes, []);
});

test("说在哪一段：段首写着条号的说条号，日期、金额开头的不算条号", () => {
  assert.equal(placeOf({ text: "1.1 本合同标的为花材。", no: 13 }), "第 1.1 条");
  assert.equal(placeOf({ text: "第十二条 违约责任", no: 40 }), "第十二条");
  assert.equal(placeOf({ text: "1.5%的违约金", no: 7 }), "第 7 段");
  assert.equal(placeOf({ text: "双方确认", no: 8 }), "第 8 段");
  assert.equal(placeOf({ text: "双方确认", no: null }), "");
});
