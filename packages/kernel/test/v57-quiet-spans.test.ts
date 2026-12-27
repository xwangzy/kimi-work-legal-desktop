/** V57 D-707：时间线上较长的空白由系统列出来，提醒律师问客户。案情虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTimeline, quietSpans, type TimelineFact } from "../src/services/facts-timeline.ts";

const f = (occurred_on: string | null, statement: string, seq = 1): TimelineFact => ({ fact_id: `f${seq}`, seq, statement, kind: "claimed", occurred_on, amount_yuan: null, party: null, document_version_id: null, quote: null, anchor_status: "located", status: "proposed", filename: null }) as TimelineFact;

test("连着三个月以上没有任何事实的列出来；前后各是哪件事写清楚", () => {
  const xs = [f("2024-03-01", "签订买卖合同", 1), f("2024-03-20", "交付设备", 2), f("2024-10-08", "对方来函称设备有故障", 3), f(null, "日期不明的一句", 4), f("2024-11-01", "我方回函", 5)];
  assert.deepEqual(quietSpans(xs), [{ from: "2024-03-20", to: "2024-10-08", days: 201, before: "交付设备", after: "对方来函称设备有故障" }]);
  const t = buildTimeline(xs);
  const sheet = t.sheets.find((s) => s.name === "空白时段")!;
  assert.equal(sheet.rows.length, 2);
  assert.match(String(sheet.rows[1]!.at(-1)), /有没有来往/);
});

test("只知到月、到年的按头尾算，不因为日期写得粗就报空白；没有空白不出这张表", () => {
  assert.deepEqual(quietSpans([f("2024-01", "签约"), f("2024-04-15", "交货")]), [], "1 月底到 4 月 15 日不足 90 天");
  assert.deepEqual(quietSpans([f("2023", "双方开始合作"), f("2024-02-10", "签约")]), []);
  assert.deepEqual(quietSpans([]), []);
  assert.equal(buildTimeline([f("2024-01-05", "签约"), f("2024-02-05", "交货")]).sheets.some((s) => s.name === "空白时段"), false);
});
