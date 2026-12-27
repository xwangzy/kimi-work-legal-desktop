/** V56：日历换算、提示气泡的位置与去重（与原厂同一套外观与动效的那几样） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addDays, addMonths, calendarMove, clampDate, monthGrid, outOfRange, weekdayOf } from "../src/lib/calendar.ts";
import { tipPlace, tipRepeats } from "../src/lib/tips.ts";

const src = (p: string): string => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

test("日历：六行七列从周一起；换月取得到那一天，没有就取月末；闰年、跨年都对", () => {
  const g = monthGrid("2026-12-15");
  assert.equal(g.length, 42);
  assert.deepEqual([g[0], g[1], g[41]], ["2026-11-30", "2026-12-01", "2027-01-10"]);
  assert.equal(weekdayOf("2026-12-21"), 0, "星期一");
  assert.equal(weekdayOf("2026-12-27"), 6, "星期日");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonths("2026-12-31", 2), "2027-02-28");
  assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("日历键盘：方向键、周首周末、换月换年；别的键不管", () => {
  assert.equal(calendarMove("2026-12-15", "ArrowDown"), "2026-12-22");
  assert.equal(calendarMove("2026-12-15", "ArrowLeft"), "2026-12-14");
  assert.equal(calendarMove("2026-12-15", "Home"), "2026-12-14");
  assert.equal(calendarMove("2026-12-15", "End"), "2026-12-20");
  assert.equal(calendarMove("2026-12-15", "PageDown"), "2027-01-15");
  assert.equal(calendarMove("2026-12-15", "PageUp", true), "2025-12-15");
  assert.equal(calendarMove("2026-12-15", "Enter"), null);
  assert.ok(outOfRange("2026-12-01", "2026-12-02") && outOfRange("2026-12-09", undefined, "2026-12-08") && !outOfRange("2026-12-05", "2026-12-01", "2026-12-08"));
  assert.equal(clampDate("2026-11-01", "2026-12-02"), "2026-12-02");
});

test("提示气泡：上方居中，贴边与上方放不下时改位置；说的话界面上已经有且没截断就不出", () => {
  const view = { width: 1000, height: 700 };
  assert.deepEqual(tipPlace({ left: 400, top: 300, width: 100, bottom: 330 }, { width: 60, height: 24 }, view), { left: 420, top: 270 });
  assert.deepEqual(tipPlace({ left: 400, top: 10, width: 100, bottom: 40 }, { width: 60, height: 24 }, view), { left: 420, top: 46 }, "顶上没地方：放下面");
  assert.equal(tipPlace({ left: 980, top: 300, width: 16, bottom: 320 }, { width: 200, height: 24 }, view).left, 792);
  assert.equal(tipRepeats("设备买卖合同.docx", "设备买卖合同.docx", false), true);
  assert.equal(tipRepeats("设备买卖合同.docx", "设备买卖合同.docx", true), false, "被截断的要给全");
  assert.equal(tipRepeats("用日历选", "", false), false, "只有图标的按钮");
});

test("界面里不再用浏览器自带的日期弹层；提示气泡与退场在启动时挂上", () => {
  assert.doesNotMatch(src("components/DateField.tsx"), /type="date"|showPicker/);
  const main = src("main.tsx");
  assert.match(main, /startTips\(\);/);
  assert.match(main, /startLeave\(\);/);
  // 带下拉、日历的浮层不能用毛玻璃：backdrop-filter 会改变 position: fixed 的参照，里面的下拉会跑偏
  const css = ["styles.css", "styles-composer.css", "styles-start.css", "styles-matter.css"].map(src).join("\n");
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*backdrop-filter: var\(--menu-blur\)[^{}]*)\}/g)) assert.match(m[1]!, /menu|select-list|combo-list/, m[1]!.trim());
});
