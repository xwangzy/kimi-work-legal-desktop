/** V56 引用核对分组、这次看了什么、没做完的事照内核列的写。 */
import test from "node:test";
import assert from "node:assert/strict";
import { citeGroups, citeHeadline, fixText, verdictOf, whyOf } from "../src/lib/cite-groups.ts";
import { accountFlags, accountHead, blankFields, readLimits } from "../src/lib/run-account.ts";
import { buildSteps, problemSteps, remainingOf } from "../src/lib/timeline.ts";
import type { CitationItem } from "../src/lib/citation-review.ts";
import type { RunAccount } from "../src/api.ts";

const c = (kind: CitationItem["kind"], o: Partial<CitationItem> = {}): CitationItem => ({ raw: "《甲法》第一条", kind, reason: null, ...o });

test("引用分四组：错的与律师标不支持的在最前；看过的不再提醒；材料里找不到的案号算核不了", () => {
  assert.equal(verdictOf(c("wrong")), "bad");
  assert.equal(verdictOf(c("ok", { decision: "unsupported", timing: "x" })), "bad");
  assert.equal(verdictOf(c("ok", { timing: "x" })), "look");
  assert.equal(verdictOf(c("ok", { timing: "x", decision: "supported" })), "ok");
  assert.equal(verdictOf(c("case")), "unknown");
  assert.equal(verdictOf(c("case", { source: "判决.pdf" })), "look");
  const items = [c("ok"), c("outside"), c("wrong", { reason: "没有这一条" })];
  assert.deepEqual(citeGroups(items).map((g) => g.id), ["bad", "unknown", "ok"]);
  assert.equal(citeHeadline({ checked: true, wrong: 1, unverified_offline: 0, outside_registry: 1, items }), "引用 3 处：有问题 1，核不了 1，条文核对过 1");
  assert.match(citeHeadline({ checked: false, wrong: 0, unverified_offline: 0, outside_registry: 0, items: [] }), /人工核对/);
  assert.match(whyOf(c("ok")), /是否支持这句话由你判断/);
  assert.match(fixText(items[2]!), /没有这一条.*删掉引用/);
});

const acc: RunAccount = {
  tracked: true,
  read: [{ name: "a.docx", flags: ["no_page_anchors"] }, { name: "b.docx", flags: ["comments_ignored"] }, { name: "c.docx", flags: ["comments_ignored"] }],
  unread: ["d.pdf"],
  law: { searches: 3, articles: 5, missing: 2 },
  calc: ["利息"],
  external: [],
};
test("这次看了什么：一行结论；同一种读取限制并在一起，没有页码这类不打扰", () => {
  assert.equal(accountHead(acc), "读了 3/4 份材料（没读：《d》） · 对照 5 条法条原文 · 算了利息 · 没查外部数据库");
  assert.deepEqual(readLimits(acc).map((l) => l.names), [["b.docx", "c.docx"]]);
  assert.equal(accountFlags(acc, ["审查立场"]), 4);
  const f = (key: string, o = {}) => ({ key, label: key, kind: "text", ...o }) as never;
  assert.deepEqual(blankFields({ fields: [f("a"), f("b"), f("c", { more: true }), f("d", { goalOnly: true }), f("e")], args: { e: "x" } }, { a: "1" }), ["b"]);
});

test("没做完的地方照内核列的写，中途换了办法做成的工具步骤不算；做完但要核对的也能取到", () => {
  const ev = (id: number, type: string, payload: object) => ({ event_id: id, seq: id, type, payload, created_at: "2026-12-18T02:00:00.000Z" }) as never;
  const base = [ev(1, "run.started", {}), ev(2, "agent.tool_started", { tool_call_id: "t", tool: "Grep", agent_id: "main" }), ev(3, "agent.tool_result", { tool_call_id: "t", is_error: true, agent_id: "main" })];
  assert.deepEqual(problemSteps(buildSteps([...base, ev(4, "run.partial", { remaining: ["清单少写一件"] })])).map((s) => s.title), ["清单少写一件"]);
  assert.deepEqual(remainingOf(buildSteps([...base, ev(4, "run.succeeded", { remaining: ["请看三处日期"] })])), ["请看三处日期"]);
  assert.deepEqual(remainingOf(buildSteps([ev(1, "run.started", {}), ev(2, "run.partial", { remaining: ["上一次的"] }), ev(3, "run.started", {}), ev(4, "run.succeeded", {})])), [], "重新运行之后不带上一次的");
});

test("审阅表：整行还没填过的材料才算空行（试填、只填新加的按它算）", async () => {
  const { blankDocs } = await import("../src/lib/table-review.ts");
  assert.deepEqual(blankDocs([{ document_version_id: "a" }, { document_version_id: "b" }], [{ document_version_id: "a" }]), ["b"]);
});
