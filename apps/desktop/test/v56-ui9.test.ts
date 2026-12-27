/** V56 第九轮界面评审整改：推荐按我方立场、旧任务页认最新版、话带到下一页、任务记录里三种自动处理的说法、修改对照按整个数比。内容虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { onOurSide } from "../src/lib/pick-card.ts";
import { SCENARIOS } from "../src/lib/scenarios.ts";
import { newerDrafts } from "../src/lib/matter-ask.ts";
import { keep, peek } from "../src/lib/carry-words.ts";
import { buildSteps } from "../src/lib/timeline.ts";
import { charDiff } from "../src/lib/query-diff.ts";
import { progressView } from "../src/lib/progress.ts";
import { suggestMatterTitle } from "../src/lib/matter-place.ts";

const STANCE_OPTIONS_FOR_TEST = ["原告", "被告", "劳动者", "用人单位", "买方", "卖方", "受让方", "转让方"];

const pick = (id: string) => ({ card: { card: SCENARIOS.find((c) => c.id === id)! } });
const idOf = (c: any) => c?.card?.card?.id ?? null;

test("推荐的是对方才用的那一张时，换成我方对应的；立场看不出、或本来就是我方的不动", () => {
  assert.equal(idOf(onOurSide(pick("labor-response"), "劳动者")), "labor-apply");
  assert.equal(idOf(onOurSide(pick("labor-response"), "申请人（劳动者）")), "labor-apply");
  assert.equal(idOf(onOurSide(pick("labor-apply"), "用人单位")), "labor-response");
  assert.equal(idOf(onOurSide(pick("labor-response"), "用人单位")), "labor-response");
  assert.equal(idOf(onOurSide(pick("labor-response"), "")), "labor-response");
  assert.equal(onOurSide(null, "劳动者"), null);
});

test("旧任务页：后面又改出新版的才提示，写最新那一版", () => {
  const latest = [{ title: "仲裁申请书", version: 4, artifact_version_id: "a4" }, { title: "证据清单", version: 1, artifact_version_id: "b1" }];
  assert.deepEqual(newerDrafts([{ title: "仲裁申请书", version: 3 }, { title: "证据清单", version: 1 }], latest).map((d) => [d.title, d.version]), [["仲裁申请书", 4]]);
  assert.deepEqual(newerDrafts([{ title: "仲裁申请书", version: 4 }], latest), []);
});

test("写了还没交出去的话：换页还在，清掉就没了", () => {
  keep("doc:x", "把第三段改短");
  assert.equal(peek("doc:x"), "把第三段改短");
  keep("doc:x", null);
  assert.equal(peek("doc:x"), null);
});

test("自动处理的三种情形说法不同：退回不合格的请求、按律师定的改好计划、没要求先看计划", () => {
  const at = "2026-12-23T10:00:00.000Z";
  const ev = (id: string, payload: object) => ({ event_id: id, seq: 1, type: "agent.approval_auto", created_at: at, payload }) as any;
  const titles = (payload: object) => buildSteps([ev("e", payload)], {} as any).map((s) => s.title);
  assert.deepEqual(titles({ reason: "invalid_request" }), ["有一条检索请求写得不合格，没有发出，助手在改"]);
  assert.deepEqual(titles({ reason: "plan_agreed", text: "## 步骤\n1. 起草" }), ["按你定的改好了计划，接着做"]);
  assert.deepEqual(titles({}), ["未要求先看计划，直接执行"]);
  const fold = buildSteps([ev("e", { reason: "plan_agreed", text: "## 步骤\n1. 起草" })], {} as any)[0]!.fold;
  assert.equal(fold?.label, "看改好的计划");
});

test("修改对照：金额、日期整个换，不拆开半截数字", () => {
  const parts = charDiff("合计 22,365.52 元，2026 年 8 月 1 日前付清", "合计 14,710.34 元，2026 年 9 月 1 日前付清") as any[];
  const words = JSON.stringify(parts);
  assert.ok(words.includes("22,365.52") && words.includes("14,710.34"), words);
});

test("计划批过以后，助手进展里“提交审批、请批准”的旧话不再挂着；还有计划等批时照旧", () => {
  const snap: any = {
    retry: null, todo: [], tasks: [], thought: null, compaction: { running: false, blocked: false, count: 0 },
    notes: [{ text: "计划已写好，下面提交审批。" }, { text: "三份材料都读完了。" }],
  };
  assert.deepEqual(progressView(snap, { planPending: false }).notes.map((n) => n.text), ["三份材料都读完了。"]);
  // V57 起只留最新一条
  const waiting = { ...snap, notes: snap.notes.slice(0, 1) };
  assert.deepEqual(progressView(waiting, { planPending: false }).notes, []);
  assert.equal(progressView(waiting, { planPending: true }).notes.length, 1);
  assert.equal(progressView(waiting).notes.length, 1, "不知道有没有计划等批时不动");
});

test("自动起的事项名不拿口语前半句：认得出案由用案由；只说了自己是哪一方的，不当名称", () => {
  const st = STANCE_OPTIONS_FOR_TEST;
  assert.equal(suggestMatterTitle("被公司辞退了，想要赔偿", st).startsWith("劳动争议"), true);
  assert.equal(suggestMatterTitle("货发了对方不付钱，怎么办", st).startsWith("买卖合同纠纷"), true);
  assert.equal(/^我们是/.test(suggestMatterTitle("我们是买方", st)), false);
  assert.equal(/^我们是/.test(suggestMatterTitle("我们是买方，对方交的设备不合格", st)), false);
  assert.equal(suggestMatterTitle("审查这份股权转让协议，我方为受让方", st), "股权转让协议审查（受让方）", "原来说得清的不变");
});
