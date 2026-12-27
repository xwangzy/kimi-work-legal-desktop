/** V57 第五轮界面评审的该改项与小项。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { factStateOf, openFactCount, type FactMarkView } from "../src/lib/citation-review.ts";
import { goalRows, saidText } from "../src/lib/goal-brief.ts";
import { refersBack, startsAnew } from "../src/lib/matter-ask.ts";
import { marksLine } from "../src/lib/office-view.ts";
import { pendingFacts } from "../src/lib/preview-marks.ts";
import { progressView } from "../src/lib/progress.ts";
import { askedLine } from "../src/lib/question-answers.ts";
import { reviewLeft } from "../src/lib/run-pane.ts";
import { lineMismatchText } from "../src/lib/scenarios.ts";

const snap = (...s: ("pending" | "in_progress" | "done")[]): never => ({ todo: s.map((status, i) => ({ title: `第${i + 1}步`, status })), tasks: [], notes: [], retry: null, compaction: { running: false, blocked: false, count: 0 }, activity: null, thought: null }) as never;

test("步骤条：后面的步骤在做了，前面的照进度算数、没勾的不替它打勾；文件都交了、清单没动过的不写几分之几", () => {
  const a = progressView(snap("in_progress", "pending", "done", "in_progress", "pending")).todo!;
  assert.deepEqual([a.done, a.items.map((x) => x.state).join()], [3, "done,todo,done,doing,todo"]);
  const redo = progressView(snap("done", "in_progress", "done", "pending")).todo!;
  assert.deepEqual([redo.done, redo.items.map((x) => x.state).join()], [2, "done,doing,done,todo"], "回头重做的那一步还是在做");
  const stuck = progressView(snap("in_progress", "pending", "pending"), { files: 1 }).todo!;
  assert.deepEqual([stuck.stale, stuck.title], [true, "助手的工作清单"]);
  assert.equal(progressView(snap("in_progress", "pending"), { files: 0 }).todo!.stale, undefined, "还没交文件的照常写");
  assert.equal(progressView(snap("done", "in_progress"), { files: 2 }).todo!.stale, undefined);
});

const fact = (id: string, status: "confirmed" | "proposed") => ({ fact_id: id, statement: `事实${id}`, status, filename: null, quote: null });
const mark = (raw: string, status: "confirmed" | "proposed", ...facts: FactMarkView["facts"]): FactMarkView => ({ raw, nth: 1, status, facts });

test("待确认的事实按条数写：同一条写在几处算一条；只有一个日期、没挂上哪条事实的，去事实页没有东西可确认", () => {
  const marks = [mark("a", "proposed", fact("1", "proposed")), mark("b", "proposed", fact("1", "proposed")), mark("c", "proposed", fact("2", "proposed")), mark("2026年12月25日", "proposed")];
  assert.equal(openFactCount(marks), 2);
  assert.equal(openFactCount([mark("a", "proposed", fact("1", "confirmed"), fact("2", "proposed")), mark("b", "proposed", fact("1", "confirmed"), fact("3", "proposed"))]), 2, "同一处第一条已确认的，数没确认的那条");
  assert.equal(factStateOf(marks[3]!), "unlisted");
  assert.deepEqual(pendingFacts([{ name: "", marks }]), { proposed: 2, unlisted: 1, said: "1 处写了事实清单里没有的日期或金额，多是算出来的，对照原件或计算明细看一眼。" });
  const row = marks.map((m, i) => ({ raw: m.raw, nth: i, mark: "", tone: "orange" as const, title: "", label: m.facts[0]?.statement ?? m.raw, fact: factStateOf(m) }));
  assert.match(marksLine(row)[0]!.label, /2 条待你确认，1 处写了清单里没有的/);
});

test("气泡与抽屉写他说的话：去掉卡片的引子和系统补的交代", () => {
  assert.deepEqual(goalRows("请答复以下问题：请写一份意见，说清能不能解除。"), [{ text: "请写一份意见，说清能不能解除" }]);
  assert.equal(saidText("请答复以下问题：二审值不值得打，还是现在就和解。\n读者是本公司的业务部门与管理层，不熟悉法律：结论放前面。"), "二审值不值得打，还是现在就和解");
  assert.equal(saidText("拟受理法院：云州市中级人民法院。"), "拟受理法院：云州市中级人民法院");
});

test("答完的提问只留问的那句", () => {
  const q = "合同约定验收后三十日内付款，材料里没有写验收日期，也没有验收单，付款期限因此算不出来。验收是哪一天？（题目下面另列给律师看过《03-往来与内部沟通.docx》里的 2 句原话）";
  assert.equal(askedLine(q), "验收是哪一天？");
  assert.equal(askedLine("要不要申请保全？"), "要不要申请保全？");
});

test("复核意见的说法和签发页一致：助手改过了，还有几条等律师看", () => {
  const old = "**独立复核**：提了 6 条意见，都处理了，逐条说明在成果《独立复核意见》末尾。";
  assert.equal(reviewLeft(old, 2), "**独立复核**：提了 6 条意见，助手都改过了，还有 2 条等你看。逐条说明在成果《独立复核意见》末尾。");
  assert.equal(reviewLeft("**独立复核**：提了 7 条意见（其中 1 条是改稿以后系统补列的，见那份文件），助手都改过了，逐条说明在…", 0), "**独立复核**：提了 7 条意见（其中 1 条是改稿以后系统补列的，见那份文件），助手都改过了。逐条说明在…");
  const open = "**独立复核**：提了 6 条意见，改了 5 条；第 3 条核对下来还没改好。逐条说明在…";
  assert.equal(reviewLeft(open, 1), open);
});

test("“再写一份，催另一笔”缺省另开；说的还是同一份的不另开", () => {
  for (const t of ["再写一份催款律师函，对方是云州澄江会展服务有限公司，催另一笔10月的花材款", "另外一笔货款也催一下", "另起草一份协议，发给云溪澄砚公司"]) assert.equal(startsAnew(t), true, t);
  for (const t of ["再写一份更简短的", "再写一份英文的", "把第二段改短", "照刚才说的再写一份", "再加一条违约责任", "加上另一笔利息，照刚才的算法", "把另一笔货款 20 万元也写进去", "再写一份发给客户的说明，把刚才算的数写进去", "接着改，另一位客户的名字删掉"]) assert.equal(startsAnew(t), false, t);
  for (const t of ["加上另一笔利息，照刚才的算法", "另外有一件事：刚才那个数怎么算的？"]) assert.equal(refersBack(t), true, t);
  assert.equal(refersBack("照刚才说的再写一份"), true);
});

test("函件、检索哪种事项都用得上，不问“确定在这里做吗”；答辩状照问", () => {
  const m = { stance: "卖方", stage: null };
  assert.equal(lineMismatchText({ line: "litigation", title: "律师函 / 催告函" }, m), null);
  assert.match(lineMismatchText({ line: "litigation", title: "民事答辩状" }, m) ?? "", /确定在这里做吗/);
});
