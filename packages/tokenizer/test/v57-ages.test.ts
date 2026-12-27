import assert from "node:assert/strict";
import { test } from "node:test";
import { agesLine, retireMonth, RETIRE_KINDS, findIdentifiers, type TokenEntry } from "../src/index.ts";

const e = (token: string, value: string): TokenEntry => ({ token, category: "birth_date", value, normalized: value, source: "pattern" }) as TokenEntry;
const T = "〔出生日期·AAAAAA〕";
const ym = (y: number, m: number) => y * 12 + m - 1;
const [man, w55, w50] = RETIRE_KINDS;

test("退休月与官方对照表的两头、中间各对一处", () => {
  // 男：1964 年 12 月以前照旧六十岁；1965 年 1～4 月延一个月；1976 年 9 月起一律六十三岁
  assert.equal(retireMonth({ y: 1964, m: 12 }, man), ym(2024, 12));
  assert.equal(retireMonth({ y: 1965, m: 1 }, man), ym(2025, 2));
  assert.equal(retireMonth({ y: 1965, m: 5 }, man), ym(2025, 7));
  assert.equal(retireMonth({ y: 1976, m: 8 }, man), ym(2039, 7));
  assert.equal(retireMonth({ y: 1976, m: 9 }, man), ym(2039, 9));
  // 女（五十五岁）：1970 年 1 月起，1981 年 9 月起一律五十八岁
  assert.equal(retireMonth({ y: 1970, m: 1 }, w55), ym(2025, 2));
  assert.equal(retireMonth({ y: 1981, m: 9 }, w55), ym(2039, 9));
  // 女（五十岁）：1975 年 1 月起每两个月延一个月，1984 年 11 月起一律五十五岁
  assert.equal(retireMonth({ y: 1975, m: 1 }, w50), ym(2025, 2));
  assert.equal(retireMonth({ y: 1984, m: 10 }, w50), ym(2039, 9));
  assert.equal(retireMonth({ y: 1984, m: 11 }, w50), ym(2039, 11));
});

test("裁员案：1970 年 3 月生的男职工离退休不足五年；写不出出生年月", () => {
  const line = agesLine([e(T, "1970 年 3 月")], [`裁减人员：丙组有一人${T}生，在本单位连续工作十五年`], "2026-12-25");
  assert.match(line, /〔出生日期·AAAAAA〕：四十到六十四周岁之间；按男职工不足五年，按原定五十五岁退休的女职工已到或本月就到退休年龄/);
  assert.doesNotMatch(line, /1970|3 月/);
  assert.match(agesLine([e(T, "1969-11-20")], [`解除劳动合同${T}`], "2026-12-25"), /按男职工不足五年/);
  assert.match(agesLine([e(T, "1971-03-20")], [`解除劳动合同${T}`], "2026-12-25"), /按男职工现在还有五年以上，一年内会变成不足五年/);
});

test("差一天也算不满；没到一岁的写“不满一周岁”；只写到月、正好是生日那个月的按还没满算", () => {
  const age = (v: string, on = "2026-12-25") => agesLine([e(T, v)], [T], on).match(/〕：([^；。]+)/)?.[1];
  assert.equal(age("2012-12-26"), "满 13 周岁");
  assert.equal(age("2012年12月25日"), "满 14 周岁");
  assert.equal(age("2026 年 7 月"), "不满一周岁");
  assert.equal(age("2008 年 12 月"), "满 17 周岁");
  assert.match(agesLine([e(T, "2008 年 12 月")], [T], "2026-12-25"), /材料只写到月的，生日在本月的按还没满算/);
  assert.equal(age("1970年"), "大约 50 到 59 周岁（材料只写了年份，要用到准确周岁的得对原件核）");
  assert.equal(age("1990.5.6"), "满 36 周岁");
});

test("材料里没出现的代号、别的类别、认不出的写法、比今天还晚的日期都不写", () => {
  assert.equal(agesLine([e(T, "1970 年 3 月")], ["没有代号"], "2026-12-25"), "");
  assert.equal(agesLine([e(T, "2027-03-01")], [T], "2026-12-25"), "");
  assert.equal(agesLine([e(T, "庚戌年三月")], [T], "2026-12-25"), "");
  assert.equal(agesLine([{ ...e(T, "1970 年 3 月"), category: "person" } as TokenEntry], [T], "2026-12-25"), "");
});

test("“1970 年 3 月生的男职工”也是出生日期，“2020 年 3 月生效”不是", () => {
  const got = (t: string) => findIdentifiers(t).filter((x) => x.category === "birth_date").length;
  assert.equal(got("他是 1970 年 3 月生的男职工"), 1);
  assert.equal(got("合同自 2020 年 3 月生效"), 0);
});
