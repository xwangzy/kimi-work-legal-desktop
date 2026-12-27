/** V56 产品评审 P2-11：任务页的数据去向说法客户看得懂——大数按万字，不写“执行域”“律所侧”。 */
import test from "node:test";
import assert from "node:assert/strict";
import { sentence, type EgressSummary } from "../src/services/egress-summary.ts";

test("数据去向一句话：按请求累计的字数用万字说明不是材料字数；不出现执行域、律所侧", () => {
  const s = {
    model: { requests: 41, documents: 10, segments: 0, chars: 13_567_305, tokens_present: {}, replaced_at_gate: 0, destinations: ["legal_gateway"] },
    search: { sent: 0, generalized: 0, confirmed: 0, confirmed_original: 0, blocked: 0 },
    fetch: { pages: 0, domains: [], blocked: 0 },
    databases: { sent: 0, blocked: 0, sources: [] },
    exec: { runs: 3, calcs: 0 },
    blocked: [],
    unresolved: 0,
  } as unknown as EgressSummary;
  const t = sentence(s);
  assert.match(t, /按请求累计 约 1,357 万字（每次请求都重复带上/);
  assert.match(t, /隔离环境里运行计算 3 次（不联网）/);
  assert.doesNotMatch(t, /执行域|律所侧|13,567,305/);
});

test("清单核对：引的一句跨表格两行也认得；标了没写全却说不出差什么、原句清单里有的，按写到了算", async () => {
  const { listOrders, parseListCheck, quotedIn } = await import("../src/services/lawyer-order-check.ts");
  const asks = listOrders([{ at: "扣款", text: "扣款方式上有没有问题，你们在给我的清单里提示。发函经过放清单里提醒客户。" }]);
  const docs = [{ filename: "提交前核对清单.xlsx", text: "序号\t事项\t结论\n1\t扣款方式\t没有书面同意，\n\t\t单月扣款超过工资 20% 的部分无效\n2\t发函经过\t发函日期与落款不一致，不得倒签" }];
  assert.equal(quotedIn("没有书面同意，单月扣款超过工资20%的部分无效", docs[0]!.text), true);
  assert.equal(quotedIn("清单里根本没有的一句话写在这里", docs[0]!.text), false);
  assert.deepEqual(parseListCheck("1｜写到了｜没有书面同意，单月扣款超过工资 20% 的部分无效｜无\n2｜没写全｜发函日期与落款不一致，不得倒签｜无", asks, docs), []);
  assert.equal(parseListCheck("1｜没写全｜没有书面同意｜补法定上限\n2｜写到了｜发函日期与落款不一致，不得倒签｜无", asks, docs).length, 1);
});
