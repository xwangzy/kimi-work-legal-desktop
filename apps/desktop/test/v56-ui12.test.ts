/** V56 第十一轮界面评审：任务页最上面几行要说对。案情为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { beyondAsked, lastRevised, revisionLine } from "../src/lib/run-conclusion.ts";
import { unmetAsk, unmetChoices, unmetHead, unmetLine } from "../src/lib/kept-choices.ts";
import { pendingReviewSuggestions } from "../src/lib/review-suggestions.ts";
import { asksForUs, mostlyUndecided, ownWordsAgainst } from "../src/lib/issues-page.ts";
import { answerFirst, asksOnly } from "../src/lib/matter-ask.ts";

test("改稿处数拿这一轮的最后一版比；没有小标题的写第几段", () => {
  const a = (version: number, filename = "起诉状.docx") => ({ filename, version, since: { version: 2 } });
  assert.deepEqual(lastRevised([{ ...a(9), filename: "证据目录.xlsx" }, a(3), a(5), a(4)]).map((x) => [x.filename, x.version]), [[a(5).filename, 5], ["证据目录.xlsx", 9]], "表格也列，排在文书后面");
  assert.deepEqual(lastRevised([{ filename: "起诉状.docx", version: 3 }]), []);
  const line = revisionLine({ changes: [{ kind: "changed" }, { kind: "changed" }], places: ["第 8 段", "一、事实"], from: { version: 2 } } as any, "律师函")!;
  assert.match(line, /在第 8 段、“一、事实”/);
});

test("“无（除……外）”只说括号里那处", () => {
  assert.equal(beyondAsked("超出要求的改动：无（除把“贵司”统一成“你司”外）"), "把“贵司”统一成“你司”");
  assert.equal(beyondAsked("超出要求的改动：无。"), null);
});

test("律师选过、文书没有照写的，写成结论第一行；可以一键要求改回（V2）", () => {
  const ev = (type: string, payload: any) => ({ type, payload, event_id: "1" }) as any;
  const events = [ev("review.completed", { items: [{ no: 1, level: "must", where: "正文", problem: "日期写错", fix: "改" }, { no: 2, level: "should", where: "正文", problem: "【与律师的决定冲突】三处说得太满", fix: "删去“依约按期”" }] }), ev("review.followup", { open: [], unknown: [] }), ev("review.choices", { asked: 2, unmet: [{ ask: "怎么写", chose: "按口述写：从未收到询问", want: "写明从未被税务询问", now: "税务处理发生在签约之后", why: "因为客户说明写着来过电话" }, { ask: "怎么写", chose: "按口述写：依约按期办完", want: "写明按期办完登记", now: "", why: "" }] })];
  const u = unmetChoices(events);
  assert.equal(u.length, 2);
  assert.match(unmetHead(u), /^你选的 2 处，文书没有照写/);
  assert.equal(unmetLine(u[0]!), "写明从未被税务询问——现在写的是“税务处理发生在签约之后”，因为客户说明写着来过电话。");
  assert.match(unmetLine(u[1]!), /文书里没有写，答复里没有说原因。$/);
  assert.match(unmetAsk(u), /改回我在提问里选的写法，其余不动：\n1\. 写明从未被税务询问：按口述写：从未收到询问/);
  assert.deepEqual(unmetChoices([]), []);
  const p = pendingReviewSuggestions(events)!;
  assert.equal(p.mode, "held");
  assert.deepEqual(p.items.map((x) => x.no), [2], "和律师的决定不一致的那条，助手没改，列出来由律师定");
});

test("替自己提请求的文书，不说“争点大半没定”（V6）", () => {
  const c = { total: 5, decided: 1 } as any;
  assert.equal(mostlyUndecided(c, "转让方", { skill: "pleading-draft" }), false);
  assert.equal(mostlyUndecided(c, "转让方", { goal: "写一份起诉状，要第二期转让款" }), false);
  assert.equal(mostlyUndecided(c, "转让方", { skill: "defense-draft" }), true);
  assert.equal(mostlyUndecided(c, "被告", { goal: "起草答辩状，回应起诉状" }), true);
  assert.equal(mostlyUndecided(c, "原告"), false);
  assert.equal(asksForUs({ stance: "原告", goal: "起草代理词" }), false);
});

test("先直接答还是当成要文件（V9）", () => {
  for (const t of ["对方律师函里要求了哪几件事，逐条列出来", "还缺什么证据", "合同里违约金怎么约定的？", "对方提了哪些主张，列一下"]) assert.ok(asksOnly(t), t);
  for (const t of ["写一份律师函，要哪些内容你定", "把对方的要求做成表格，有哪些列你定"]) assert.equal(asksOnly(t), false, t);
  assert.ok(answerFirst("这份合同的付款期限是怎么约定的？", "contract-review"));
  assert.equal(answerFirst("这份合同能不能签？", "contract-review"), false);
  assert.equal(answerFirst("这份合同有什么风险？", "contract-review"), false);
});

test("定了否认，客户自己的说明里却认了的，把那句话摆出来", () => {
  const docs = [{ document_version_id: "a", filename: "客户情况说明.txt" }, { document_version_id: "b", filename: "披露函.docx" }];
  const i = { type: "opponent", choice: "deny", advice: null, evidence: [{ document_version_id: "b", quote: "已披露" }, { document_version_id: "a", quote: "设备确实是融资租赁来的" }] };
  assert.deepEqual(ownWordsAgainst(i, docs), { filename: "客户情况说明.txt", quote: "设备确实是融资租赁来的" });
  assert.equal(ownWordsAgainst({ ...i, advice: "deny" }, docs), null, "AI 也建议否认的，依据是用来否认的");
  assert.equal(ownWordsAgainst({ ...i, choice: "admit" }, docs), null);
});
