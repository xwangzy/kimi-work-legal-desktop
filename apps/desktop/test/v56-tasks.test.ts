/** V56 任务页：分组、定时说明、首页那一行先说最急的。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "./page-source.ts";
import { nextText, recurringNote, taskGroups, taskTone, type TaskRun } from "../src/lib/tasks-page.ts";
import { inboxTop } from "../src/lib/home-inbox.ts";
import { sourceRows } from "../src/lib/sources.ts";
import type { RecurringItem } from "../src/api-recurring.ts";

const src = (p: string): string => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const now = Date.parse("2026-12-22T10:00:00+08:00");
const run = (id: string, status: string, at: string): TaskRun => ({ run_id: id, matter_id: "m", matter_title: "买卖合同纠纷（虚构）", scenario: "a1.agent_task", status, updated_at: at, goal: "" });

test("任务按进行中、今天、7 天内、更早分；等律师的排在正在跑的前面；日子按北京时间", () => {
  const g = taskGroups([run("a", "succeeded", "2026-12-21T17:00:00Z"), run("b", "running", "2026-12-22T01:00:00Z"), run("c", "waiting_input", "2026-12-20T01:00:00Z"), run("d", "failed", "2026-12-18T01:00:00Z"), run("e", "succeeded", "2026-11-01T01:00:00Z")], now);
  assert.deepEqual(g.map((x) => [x.id, x.rows.map((r) => r.run_id).join("")]), [["live", "cb"], ["today", "a"], ["week", "d"], ["older", "e"]]);
  assert.equal(taskTone("partial"), "part", "部分完成是要人看一眼，不是失败");
  assert.equal(taskTone("cancelled"), "off");
});

test("定时任务的一句话：错过与没做成的说清楚并标红，其余说下一次什么时候", () => {
  const x: RecurringItem = { recurring_id: "r", matter_id: "m", matter_title: "", title: "", cadence: { kind: "daily", time: "09:00" }, cadence_text: "每天 09:00", materials: "current", status: "active", next_at: "2026-12-23T01:00:00Z", missed_at: null, last: null, last_error: null, times: 0 };
  assert.deepEqual(recurringNote(x, now), { text: "下一次 明天 09:00", tone: "" });
  assert.deepEqual(recurringNote({ ...x, missed_at: "2026-12-22T01:00:00Z" }, now), { text: "今天 09:00 那次电脑没开，没有做", tone: "bad" });
  assert.match(recurringNote({ ...x, missed_at: "2026-12-22T01:00:00Z", last_error: "本月额度已用完" }, now).text, /没做成：本月额度已用完/);
  assert.equal(nextText("2026-12-28T01:00:00Z", now), "12-28 周一 09:00");
  assert.equal(nextText("2027-01-04T01:00:00Z", now), "2027-01-04 周一 09:00");
});

test("首页那一行：先说日期最早的，数清过期与今天到期；什么都没有时不显示", () => {
  const base = { today: "2026-12-22", drafts: [], decide: [], dates: [] } as any;
  assert.equal(inboxTop(base, now), null);
  const d = (id: string, due: string) => ({ kind: "deadline", matter_id: "m", matter_title: "甲案", deadline_id: id, text: id, due, overdue: due < "2026-12-22" });
  const t = inboxTop({ ...base, dates: [d("答辩期", "2026-12-24"), d("举证期限", "2026-12-20"), d("补正", "2026-12-22")] }, now)!;
  assert.deepEqual([t.count, t.overdue, t.today, t.row.due], [3, 1, 1, "2026-12-20"]);
});

test("专业数据库：没连上的照实说，连上的才算可查", () => {
  const db = (source: string, state: string, allowed = true) => ({ source, label: source, state, allowed }) as any;
  const rows = sourceRows([db("pkulaw", "connected"), db("wkinfo", "disconnected"), db("x", "connected", false)], { state: "ready", sources: ["yuandian_law"] } as any);
  assert.deepEqual(rows.filter((r) => r.on).map((r) => r.id), ["lawdb", "pkulaw", "yuandian_law"]);
  assert.equal(rows.find((r) => r.id === "wkinfo")!.fix, "去连接");
  assert.equal(rows.find((r) => r.id === "x")!.state, "本所未允许");
});

test("入口：侧栏有任务，地址 #/tasks/<哪一页>；任务做完可以设成定时，接着改的一轮不行", () => {
  assert.match(src("components/Sidebar.tsx"), /key: "tasks", label: "任务"/);
  assert.match(src("App.tsx"), /case "tasks":/);
  assert.match(src("pages/RunView.tsx"), /repeat=\{run\.input_snapshot\?\.followup_of \? null/);
});

test("答复里的多级列表：缩进的下级归到上一级那一项，编号不断；星号强调不误伤乘号", async () => {
  const { parseBlocks } = await import("../src/lib/markdown-blocks.ts");
  const b = parseBlocks("1. 管辖\n   - 约定管辖\n   - 专属管辖\n\n     另见说明。\n2. 时效\n\n   三年，自知道之日起算。\n\n3. 证据\n\n结论如下。");
  assert.deepEqual(b.map((x) => x.t), ["ol", "p"]);
  const ol = b[0] as any;
  assert.deepEqual(ol.items, ["管辖", "时效", "证据"]);
  assert.equal(ol.kids[0][0].t, "ul");
  assert.deepEqual(ol.kids[0][0].items, ["约定管辖", "专属管辖"]);
  assert.equal(ol.kids[1][0].text, "三年，自知道之日起算。");
  // 顶格列表之间夹顶格段落：照旧分成两个列表
  assert.deepEqual(parseBlocks("- 甲\n- 乙\n正文\n- 丙").map((x) => x.t), ["ul", "p", "ul"]);
  // 半截的流式文字不报错
  for (const t of ["1. ", "- 甲\n  ", "  - 乙", "1. 甲\n\n", "- 甲\n\n  - "]) assert.ok(parseBlocks(t).length >= 0);
});
