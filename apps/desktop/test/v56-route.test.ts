/** V56 统一匹配接到界面：内核给的去处对到卡片、库的说法、法条没查到的原因。 */
import test from "node:test";
import assert from "node:assert/strict";
import { choiceOf } from "../src/lib/pick-card.ts";
import { handOver, takeOver } from "../src/lib/handoff.ts";
import type { RouteResult, RouteSource, RouteTarget } from "../src/api-home.ts";
import { readFileSync } from "node:fs";

const t = (id: string, channel: RouteTarget["channel"] = "matter", o: Partial<RouteTarget> = {}): RouteTarget => ({ id, title: id, channel, scenario: "a1.agent_task", skill: null, office_mode: null, learned_id: null, deliverables: [], ...o });
const r = (lead: RouteTarget, o: Partial<RouteResult> = {}): RouteResult => ({ lead, params: {}, then: null, sources: [], available: true, unavailable_reason: null, alternatives: [], reason: "", by: "rule", fallback: null, ...o });
const none = { mine: [], shared: [] };

test("方法开卡；通用办公、查询、随口问另给一行；没有对应做法照原话做", () => {
  const c = choiceOf(r(t("defense")), none)!;
  assert.ok("card" in c && c.card.card.id === "defense");
  for (const ch of ["office", "lookup", "qa"] as const) assert.ok("line" in choiceOf(r(t("x", ch)), none)!, ch);
  assert.equal(choiceOf(r(t("assistant")), none), null);
  assert.equal(choiceOf(r(t("my-x", "matter", { learned_id: "li_gone" })), none), null, "停用了的自己的方法不硬开");
});

test("改用备选里的办公任务时，不把原来那一项的理由和库带过去", () => {
  const office = t("office-ppt", "office", { title: "通用办公：PPT", office_mode: "ppt" });
  const c = choiceOf(r(t("defense"), { reason: "按答辩状来做", alternatives: [office] }), none, office)!;
  assert.ok("line" in c);
  assert.deepEqual([c.line.reason, c.line.alternatives.length, c.line.lead.id], ["“通用办公：PPT”。", 0, "office-ppt"]);
});

test("带到另一页的话只给那一页，取过即清", async () => {
  handOver("chat", "什么是表见代理");
  assert.equal(takeOver("office:ppt"), "");
  assert.equal(takeOver("chat"), "什么是表见代理");
  await new Promise((f) => setTimeout(f, 5));
  assert.equal(takeOver("chat"), "");
});

test("会查哪些库：本机的直接说，外部的写明先确认，要律师补的才提醒；没开通的不啰嗦", async () => {
  const src = readFileSync(new URL("../src/components/RouteLine.tsx", import.meta.url), "utf8");
  const s = (state: RouteSource["state"], label: string, o: Partial<RouteSource> = {}): RouteSource => ({ id: label, label, state, reason: `${label}原因`, providers: [], ...o });
  const { sourceLine } = await import("../src/lib/route-text.ts");
  assert.equal(sourceLine([s("ready", "本机法规库"), s("confirm", "企业信息库", { providers: ["天眼查"] }), s("not_enabled", "裁判案例库")]), "会查本机法规库；用到天眼查时，每次先请你确认");
  assert.equal(sourceLine([s("needs_name", "企业信息库")]), "企业信息库原因");
  assert.equal(sourceLine([s("not_enabled", "x"), s("unknown", "y")]), "");
  assert.match(src, /available && \(!shown \|\| miss\)/, "法条当场查到了就不再让律师发起任务");
});
