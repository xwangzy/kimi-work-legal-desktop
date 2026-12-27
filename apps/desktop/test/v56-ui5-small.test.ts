/** V56 第五轮界面评审的小毛病：日期认“昨天”、同一件没做完的事只说一次、进行中的提示。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { settleDate } from "../src/lib/date-input.ts";
import { problemSteps, type Step } from "../src/lib/timeline.ts";
import { askPlaceholder } from "../src/lib/matter-ask.ts";

test("日期栏认“今天、昨天、12-10”", () => {
  assert.equal(settleDate("昨天", "2026-12-23"), "2026-12-22");
  assert.equal(settleDate(" 今天 ", "2026-12-23"), "2026-12-23");
  assert.equal(settleDate("后天", "2026-12-31"), "2027-01-02");
  assert.equal(settleDate("12-10", "2026-12-23"), "2026-12-10");
  assert.equal(settleDate("上周五", "2026-12-23"), "上周五", "认不出的原样留着");
});

test("“没有交出《X》”两处都写了：只留写得全的那条", () => {
  const s = (key: string, title: string, more: Partial<Step> = {}): Step => ({ key, level: "lawyer", icon: "fail", title, ...more }) as Step;
  const out = problemSteps([s("a", "没有交出《民事答辩状》"), s("b", "部分完成", { remaining: ["没有交出《民事答辩状》：助手只交了表格"], icon: "dot" })]);
  assert.deepEqual(out.map((x) => x.title), ["没有交出《民事答辩状》：助手只交了表格"]);
});

test("任务进行中，收成一行的输入框写明现在还不能说", () => {
  assert.equal(askPlaceholder(null, false, true), "想到下一件，现在就可以写下来…");
});
