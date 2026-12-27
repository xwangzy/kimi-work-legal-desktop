/** 题目给律师看之前先对一遍材料（D-918）：漏说的原句、顺带说定的事；律师答完，助手与复核读到的同一行里写明哪件没有单独定过。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerNote, askedNote, parseQuestionCheck, questionCheckMessages, withNotes } from "../src/services/question-check.ts";
import { noteOwnWords, noteUntold, questionAnswerLines, type KapPendingQuestion } from "../src/executor/kap-agent-client.ts";

const materials = [{ filename: "03-内部沟通.docx", text: "财务经理：“董事长个人卡那笔，2025 年报表里没有列收入，也没有报税。”" }, { filename: "01-来函.docx", text: "请求查阅会计账簿。" }];
const questions = [
  { id: "q1", question: "回函对查阅账簿怎么写？（复制依法可拒绝；2025年度报告随函补送。）", options: [{ id: "a", label: "拒绝查阅 (Recommended)" }, { id: "b", label: "同意查阅" }] },
  { id: "q2", question: "会计师能不能到场？", options: [{ id: "c", label: "可以" }] },
];
const reply = [
  "漏说｜1｜《03-内部沟通.docx》｜“2025年报表里没有列收入，也没有报税”｜报告有错，附送出去等于明知还送",
  "漏说｜1｜《03-内部沟通.docx》｜报告已经审计过｜材料里没有这句",
  "漏说｜2｜《01-来函.docx》｜请求查阅会计账簿。｜背景",
  "顺带｜1｜2025年度报告随函补送。",
  "顺带｜2｜题目里没有的话说成定了",
].join("\n");

test("只收材料里、题目里找得到原话的；挂回各题", () => {
  const n = parseQuestionCheck(reply, { questions, materials });
  assert.deepEqual(n.get(0), { untold: [{ file: "03-内部沟通.docx", quote: "2025年报表里没有列收入，也没有报税", why: "报告有错，附送出去等于明知还送" }], assumed: ["2025年度报告随函补送。"] });
  assert.equal(n.get(1)?.assumed, undefined);
  assert.equal(parseQuestionCheck("无", { questions, materials }).size, 0);
  // 题目里已经说了的不再说一遍
  const told = [{ ...questions[0]!, question: "报告要不要随函送？财务说 2025 年报表里没有列收入，也没有报税。" }];
  assert.equal(parseQuestionCheck(reply, { questions: told, materials }).get(0)?.untold, undefined);
});

test("没有材料、只有论点确认那一道的，不核", () => {
  assert.equal(questionCheckMessages({ questions, goal: "写回函", answers: [], materials: [] }), null);
  assert.equal(questionCheckMessages({ questions: [{ question: "论点与依据已列在任务页，请确认后选择。" }], goal: "写起诉状", answers: [], materials }), null);
  assert.match(questionCheckMessages({ questions, goal: "写回函", answers: ["问：甲　答：乙"], materials })![1]!.content, /写回函[\s\S]*答：乙[\s\S]*没有列收入[\s\S]*第 1 题[\s\S]*第 2 题/);
});

test("作答：记进账本的一行不抄材料原话，写明哪件没有单独定过；交给助手的带上要处理的话；跳过与没补过的不动", () => {
  const q = withNotes({ question_id: "x", questions } as KapPendingQuestion, parseQuestionCheck(reply, { questions, materials }));
  const answers = { q1: { kind: "single", option_id: "a" }, q2: { kind: "single", option_id: "c" } };
  const [line] = questionAnswerLines(q, answers);
  assert.match(line!, /另列给律师看过《03-内部沟通\.docx》里的 1 句原话/);
  assert.match(line!, /“2025年度报告随函补送。”是题目里顺带写的，律师没有单独定过）　答：拒绝查阅$/);
  assert.doesNotMatch(line!, /没有列收入/, "账本会同步、抹不掉，不抄材料原话");
  const sent = noteUntold(q, noteOwnWords(q, answers)) as Record<string, { kind: string; text?: string }>;
  assert.equal(sent.q1!.kind, "other");
  assert.match(sent.q1!.text!, /^选“拒绝查阅”。\n（题目没有写出下面这句材料[\s\S]*没有列收入[\s\S]*不算律师定的/);
  const own = noteUntold(q, noteOwnWords(q, { q1: { kind: "other", text: "只拒绝穆川成立以后的" } })) as typeof sent;
  assert.match(own.q1!.text!, /^只拒绝穆川成立以后的\n[\s\S]*推荐项不算律师同意[\s\S]*不算律师定的/);
  assert.deepEqual(noteUntold(q, { q1: { kind: "skipped" } }), { q1: { kind: "skipped" } });
  const plain = { question_id: "x", questions } as KapPendingQuestion;
  assert.deepEqual(noteUntold(plain, answers), answers);
  assert.equal(askedNote(questions[0]) + answerNote(questions[0]), "");
});
