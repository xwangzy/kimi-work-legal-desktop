/**
 * V10 第 36 批真实走查 V11：2027 年放假通知未发布，倒排工期按“只认元旦、劳动节、国庆”把除夕至初三当成工作日，
 * “2 月 11 日终验、留 18 天缓冲”正压在春节上。农历与节气假日的公历日期是确定的，放假通知没出来的年份（到 2030 年）按放假办法认这些天。
 * 2027 年的通知已于 2026-11-05 发布并录入（D-1062），这里改用 2028 年。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayStatus, isRestDay, lunarHolidaysKnown } from "../src/tools/tools/cn-holidays.ts";
import { calcDeadline, notCollectedWarning } from "../src/tools/tools/deadline.ts";

test("2028 年：除夕至初三、清明、端午、中秋是法定假日（放假通知未收录也认）", () => {
  for (const d of ["2028-01-25", "2028-01-26", "2028-01-27", "2028-01-28", "2028-04-04", "2028-05-28"]) {
    assert.equal(isRestDay(d), true, d);
    assert.match(dayStatus(d).name ?? "", /放假办法法定假日/, d);
  }
  assert.equal(dayStatus("2028-01-31").kind, "workday", "初六（周一）不在放假办法规定的四天内，调休未知");
  assert.equal(dayStatus("2028-01-01").name, "元旦（放假办法固定日期）");
  assert.equal(lunarHolidaysKnown(2028), true);
  assert.equal(lunarHolidaysKnown(2031), false);
});

test("跨春节的期限：顺延与工作日计数都跳过除夕至初三；警告写明调休与补假未知", () => {
  const civil = calcDeadline({ start: "2028-01-10", period: { unit: "day", n: 15 }, rule: "civil" });
  assert.equal(civil.deadline, "2028-01-31", "名义末日 01-25（除夕）→ 26 至 28 日仍是假日 → 29、30 日周末 → 01-31");
  const work = calcDeadline({ start: "2028-01-21", period: { unit: "workday", n: 5 }, rule: "workday" });
  assert.equal(work.deadline, "2028-02-03", "01-24①，除夕至初三与周末跳过，01-31②、02-01③、02-02④、02-03⑤");
  // 第 42 批：措辞改成律师的说法（不写“未收录”“须律师……核对”），内容不变——哪些已处理、哪些以当年通知为准
  assert.match(notCollectedWarning(2028, "civil"), /春节除夕至初三.*调休上班日与周末补假以当年国务院办公厅放假通知为准/);
  assert.match(notCollectedWarning(2031, "civil"), /春节、清明、端午、中秋假期与调休以当年国务院办公厅放假通知为准/);
  for (const y of [2028, 2031]) for (const rule of ["civil", "workday"] as const) assert.doesNotMatch(notCollectedWarning(y, rule), /未收录|须律师|请律师/);
});
