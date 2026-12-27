/** V57 第六轮界面评审必改 3：答题时选的只管那件任务和它的追问；另开一件不自动带，律师勾了才带；复核也只拿管这一件的来要求。 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bansIn } from "../src/services/lawyer-ban-check.ts";
import { forWholeCase, onlyRunOf, readBans, readOrders } from "../src/services/lawyer-orders.ts";
import { matterBrief } from "../src/services/matter-record.ts";
import { mintTaskToken } from "../src/identity.ts";
import { liveTaskIdentity, makeKernel, waitRun, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "orders-scope-firm");
});
after(async () => {
  await k.kernel.close();
});

test("答题选的、定这一份怎么写的只管这一件；说了以后都照做的、不许写给对方的，整个案子都管", () => {
  for (const t of ["仅催第二笔", "已确认，按确认的论点起草", "不提管辖异议，也不提反诉", "本函先不提逾期损失，只写保留追究的权利", "要不要反诉请一并提示", "余款到账以后才相应增加", "不向对方主张违约金", "不向被告主张利息，只要本金", "不给对方宽限期", "对账单已经发给对方盖章"]) assert.equal(forWholeCase(t), false, t);
  for (const t of ["以后都写全称", "对外文件一律不写内部底线", "不要承认对方已经交货", "访谈里没有核实的话不要当成事实", "目标公司说的没核实的别写成事实", "暂时别告诉对方我们有录音", "底线数字不要让对方知道", "这件事先别跟对方提"]) assert.equal(forWholeCase(t), true, t);
  assert.ok(bansIn([{ at: null, text: "本函先不提逾期损失，只写保留追究的权利" }]).length > 0, "在那一件里照样是不许写的");
  // 以前记下的没写归属：按同一条规则认；律师自己写的、律师点了“这个案子都照做”的管整个案子
  assert.equal(onlyRunOf({ text: "催收范围：仅催第二笔", ai: true, run_id: "r1" }), "r1");
  assert.equal(onlyRunOf({ text: "仅催第二笔" }), null);
  assert.equal(onlyRunOf({ text: "催收范围：仅催第二笔", ai: true, run_id: "r1", only_run: null }), null);
});

test("另开一件不带、勾了才带；追问链里照做；整个案子都管的这次可以去掉；复核读的是同一份", { timeout: 90_000 }, async () => {
  const M = await newMatter(k);
  const live = liveTaskIdentity(k, M, "scope1");
  const { db } = k.kernel;
  // 助手在任务结束时把律师的原话写回事项记录
  db.run(`UPDATE runs SET input_snapshot = ? WHERE run_id = ?`, [JSON.stringify({ goal: "写催款函。仅催第二笔。不要承认对方已经交货。", title: "催第二笔货款" }), live.rid]);
  const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
  const { Agent, fetch } = await import("undici");
  const saved = await (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "record.write_back", arguments: { instructions: [{ lawyer_words: "仅催第二笔", about: "催收范围" }, { lawyer_words: "不要承认对方已经交货" }], authorities: [], reasons: [], facts: [] } } }), dispatcher: new Agent({ connect: { socketPath: k.kernel.pipePath } }) })).text();
  const view = await k.inv("learned.for_run", { matter_id: M, goal: "写起诉状" });
  assert.deepEqual(view.instructions.map((x: { text: string }) => x.text), ["不要承认对方已经交货"], saved);
  assert.deepEqual(view.elsewhere.map((x: { text: string; from: string }) => [x.text, x.from]), [["催收范围：仅催第二笔", "催第二笔货款"]]);
  const [ban, second] = [view.instructions[0].id as string, view.elsewhere[0].id as string];
  const orders = (rid: string | null): string[] => readOrders(db, M, rid).map((x) => x.text).sort();
  assert.deepEqual(orders(live.rid), ["不要承认对方已经交货", "催收范围：仅催第二笔"]);
  assert.deepEqual(orders(null), ["不要承认对方已经交货"]);

  db.run(`UPDATE runs SET status = 'succeeded' WHERE run_id = ?`, [live.rid]);
  let n = 0;
  const start = async (more: object): Promise<{ id: string; learned: { instructions?: string[]; left_out?: string[] } | null }> => {
    const est = await k.inv("runs.estimate", { scenario: "a1.agent_task", matter_id: M, goal: "写起诉状" });
    const run = await k.inv("runs.start", { matter_id: M, estimate_id: est.estimate_id, idempotency_key: `scope-start-${++n}`, goal: "写起诉状", plan_first: false, ...more });
    await k.inv("runs.cancel", { run_id: run.run_id, expected_version: (await k.inv("runs.get", { run_id: run.run_id })).run.status_version });
    await waitRun(k.inv, run.run_id, 30_000);
    return { id: run.run_id, learned: JSON.parse(db.get<{ s: string }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [run.run_id])!.s).learned ?? null };
  };
  const plain = await start({});
  assert.deepEqual(plain.learned?.instructions, ["不要承认对方已经交货"]);
  assert.deepEqual(orders(plain.id), ["不要承认对方已经交货"], "复核不拿上一件的答复当这一件的要求");
  assert.doesNotMatch(matterBrief({ db } as never, M, plain.id), /仅催第二笔/);
  const picked = await start({ learned: { use: [second], skip: [ban] } });
  assert.deepEqual([picked.learned?.instructions, picked.learned?.left_out], [["催收范围：仅催第二笔"], [ban]]);
  assert.deepEqual(orders(picked.id), ["催收范围：仅催第二笔"]);
  assert.equal(readBans(db, M, picked.id).some((b) => b.text.includes("承认")), false);

  // 点“这个案子都照做”；改字不改归属
  const edited = await k.inv("matter.instruction", { matter_id: M, id: second, text: "催收范围：只催第二笔" });
  assert.equal(edited.instructions.find((x: { id: string }) => x.id === second).only_task, "催第二笔货款");
  const all = await k.inv("matter.instruction", { matter_id: M, id: second, whole_case: true });
  assert.equal(all.instructions.find((x: { id: string }) => x.id === second).only_task, null);
  assert.equal((await k.inv("learned.for_run", { matter_id: M, goal: "写起诉状" })).instructions.length, 2);
});
