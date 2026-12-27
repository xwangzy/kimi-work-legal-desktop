/** V57 架构第十四轮：材料里明明有的又叫撤、本案指示漏带、“材料里写着”说的是另一件事。案情虚构。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { itemNos, overDropped, parseExhibitCheck } from "../src/services/exhibit-check.ts";
import { forWholeCase, readOrders } from "../src/services/lawyer-orders.ts";
import { withSources, type FactMark } from "../src/services/artifact-facts.ts";
import { importText, liveTaskIdentity, makeKernel, waitRun, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

const says = (name: string, line: string): boolean => {
  const D = [{ filename: "证据目录.xlsx", text: `1\t序号\t证据名称\t证明目的\t来源\n2\t1\t${name}\t证明经过\t当事人提供\n3\t2\t身份证\t证明身份\t当事人提供` }];
  return !parseExhibitCheck(`没有｜${name}｜无\n有｜身份证｜身份证.jpg`, D, [{ filename: "02-经过.docx", text: line }, { filename: "身份证.jpg", text: "身份证" }]).some((x) => x.key.startsWith("exhibit-absent"));
};
test("材料里写着有这份东西的不叫撤：只看跟着它的那个动词", () => {
  for (const [n, t] of [["催告函", "3月1日我方寄出催告函，对方一直没有回复。"], ["催告函", "催告函寄出后对方没有回音。"], ["采购合同", "双方签了采购合同，对方没付尾款。"], ["采购合同", "采购合同上没有写交货地点。"], ["送货单", "供应商送货单共十二张。"], ["增值税发票", "我方按付款凭证逐笔开了增值税发票。"], ["出生证明", "未成年人出生证明在档案里。"], ["对账单", "每月对账单都由对方财务签字。"], ["验收单", "验收合格后，双方于3月9日签了验收单。"], ["家庭暴力告诫书", "公安机关出具家庭暴力告诫书，男方拒不签字。"], ["增值税发票", "我方应对方要求开了增值税发票。"], ["借款合同", "因急需用钱签了借款合同。"], ["股东会决议", "没有开会就作出了股东会决议。"], ["送货单", "有三张送货单没签字，只盖了仓库章。"], ["借条", "他当场写了借条，后来没还钱。"]] as const) assert.ok(says(n, t), t);
  for (const [n, t] of [["验收单", "双方验收合格的，签署验收单。"], ["年休假记录", "2026 年没有年休假记录"], ["收款回执", "对方不肯出具收款回执。"], ["验收单", "验收单一直没签。"], ["借条", "借条找不到了，在对方手里。"], ["检测报告", "乙方应当提供检测报告。"], ["租金收据", "当时没开租金收据。"], ["劳动合同", "公司一直没跟我签劳动合同。"], ["劳动合同", "入职两年，公司未与其签订劳动合同。"], ["劳动合同", "单位未依法签订劳动合同。"], ["租赁合同", "租赁合同搬家时弄丢了。"], ["债权转让通知书", "从未收到债权转让通知书。"], ["股东会决议", "提供担保的，必须经股东会决议。"]] as const) assert.ok(!says(n, t), t);
});
test("第几项：人、次、行不算；收窄证明目的不等于叫目录少列几份", () => {
  assert.deepEqual(itemNos("第三人提交的证据目录，第一次提交的，第5行"), []);
  assert.deepEqual(itemNos("第 3、5 项撤下，证据七保留"), [3, 5, 7]);
  const M = [{ filename: "03-送货单.docx", internal: false }];
  const say = (fix: string) => ({ no: 1, where: "《证据目录.xlsx》", problem: "证据目录的证明目的写得太满", fix, basis: "", must: true });
  assert.deepEqual(overDropped(["送货单"], [say("把证明目的收窄到只证明收货日期")], M), ["送货单"]);
  assert.deepEqual(overDropped(["送货单"], [say("证据目录精简到六项以内")], M), []);
});
test("不能让对方知道的事，写了“暂时”也管整个案子；只写哪一笔只管这一份", () => {
  for (const t of ["暂时不要告诉对方我们有录音", "这次谈话的内容不得写给对方", "没核实的别写成事实", "以后都写全称"]) assert.ok(forWholeCase(t), t);
  for (const t of ["本函不要提录音", "只写第二笔货款，不写第一笔", "仅催第二笔货款", "不要求赔礼道歉", "不准备申请鉴定", "财产保全以后再说", "个别条款按对方版本"]) assert.ok(!forWholeCase(t), t);
});

let k: TestKernel;
before(async () => { k = await makeKernel({ ZR_RECURRING_POLL_MS: "off" }, "arch14-firm"); });
after(async () => { await k.kernel.close(); });
const stop = async (run_id: string): Promise<void> => {
  const g = await k.inv("runs.get", { run_id });
  await k.inv("runs.cancel", { run_id, expected_version: g.run.status_version });
  await waitRun(k.inv, run_id, 30_000);
};
test("定时再做带上那次任务里定的；勾上带来的那条改了字照样算；旧账里记成指示的问句不带", { timeout: 90_000 }, async () => {
  const M = await newMatter(k, { stance: "原告", title: "货款（虚构）" });
  const { db } = k.kernel;
  const live = liveTaskIdentity(k, M, "a14");
  db.run(`UPDATE runs SET input_snapshot = ?, status = 'succeeded' WHERE run_id = ?`, [JSON.stringify({ goal: "写一份每周进展，只写第二笔货款。", title: "每周进展", document_version_ids: [] }), live.rid]);
  await k.inv("matter.instruction", { matter_id: M, text: "仅催第二笔货款" });
  const id = db.get<{ s: string }>(`SELECT subject_id AS s FROM work_records WHERE matter_id = ? AND kind = 'instruction.set'`, [M])!.s;
  // 改成“助手在那次任务里记的、只管那一件”
  const like = (sid: string, text: string, n: number): void => {
    const row = db.get<any>(`SELECT * FROM work_records WHERE matter_id = ? AND kind = 'instruction.set' ORDER BY at LIMIT 1`, [M])!;
    const p = JSON.parse(row.payload);
    const next = { ...row, record_id: `${row.record_id}_${n}`, subject_id: sid, seq: Number(row.seq) + n, payload: JSON.stringify({ ...p, subject_id: sid, body: { text, active: true, run_id: live.rid, only_run: live.rid, ai: true } }) };
    db.run(`INSERT INTO work_records (${Object.keys(next).join(",")}) VALUES (${Object.keys(next).map(() => "?").join(",")})`, Object.values(next) as never[]);
  };
  like(id, "仅催第二笔货款", 1);
  like("ins_q", "房屋保全：等到 2 月底再封，人家先卖了呢？", 2);
  const seen = (rid: string | null) => readOrders(db, M, rid).map((x) => x.text);
  assert.deepEqual(seen(live.rid), ["仅催第二笔货款"], "问句不当成交代");
  assert.deepEqual(seen(null), []);
  const rec = await k.inv("recurring.create", { source_run_id: live.rid, cadence: { kind: "daily", time: "09:00" } });
  const fired = await k.inv("recurring.run_now", { recurring_id: rec.item.recurring_id });
  const rid = fired.run_id ?? fired.item?.last_run_id;
  assert.deepEqual(seen(rid), ["仅催第二笔货款"], "到点再做的那一件也只催第二笔");
  await stop(rid);
  const est = await k.inv("runs.estimate", { scenario: "a1.agent_task", matter_id: M, goal: "写起诉状" });
  const r = await k.inv("runs.start", { matter_id: M, estimate_id: est.estimate_id, idempotency_key: "arch14-key-1", goal: "写起诉状", plan_first: false, learned: { use: [id], skip: [] } });
  await stop(r.run_id);
  await k.inv("matter.instruction", { matter_id: M, id, text: "仅催第二笔货款和它的违约金" });
  assert.deepEqual(seen(r.run_id), ["仅催第二笔货款和它的违约金"]);
});
test("百分比、天数要前后几个字也对得上，才说材料里写着", async () => {
  const M = await newMatter(k, { stance: "原告", title: "投标（虚构）" });
  await importText(k.inv, M, "招标文件.txt", "履约保证金为中标价的10%。\n验收期限为收货之日起15日内。\n合同总价1,200,000元。");
  const text = "定金数额超过10%法定上限的部分无效。\n履约保证金按中标价10%收取。\n总价1,200,000元。";
  const mark = (para: number, value: string): FactMark => ({ raw: value, nth: 1, status: "proposed", facts: [], unmatched: [value], para });
  const got = withSources(k.kernel.db, M, [mark(0, "10%"), mark(1, "10%"), mark(2, "1,200,000元")], text).map((m) => m.sourced?.length ?? 0);
  assert.deepEqual(got, [0, 1, 1]);
});
