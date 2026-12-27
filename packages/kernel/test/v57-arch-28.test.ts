/**
 * V57 架构第二十八轮：补充条款接的那一段也有别的修改时怎么算；助手在做的时候律师定的、改的主意照不照得进去；
 * 他删掉的半句又回来了要说；没存的字追问前先存成一版；“增加一款”“删除这句”照字面写会写坏合同。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { desk, tick, type CardSeed } from "./card-desk.ts";
import { cutOut } from "../src/services/card-spots.ts";
import { clauseText } from "../src/services/clause-text.ts";
import { commitBeforeRun } from "../src/services/doc-page.ts";

const PAY = "3.2 甲方应于本合同签订之日起五个工作日内一次性向乙方支付全部服务费用。";
const PAY2 = "3.2 甲方应于验收合格后十个工作日内向乙方支付服务费用。";
const CHECK = "4.1 甲方应在收到通知后三日内完成验收。";
const CHECK2 = "4.1 甲方应在收到通知后十五日内完成验收。";
const COURT = "8.1 协商不成的，提交乙方所在地有管辖权的人民法院诉讼解决。";
const COURT2 = "8.1 协商不成的，提交甲方住所地有管辖权的人民法院诉讼解决。";
const KEEP = "8.2 双方对商业秘密负有保密义务，期限三年。";
const MISS = { kind: "missing", searched_terms: ["保密"] };

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "arch-28");
});
after(() => tk.kernel.close());

test("补的那一条接在改过的一段后面：拒绝就是拒绝，能撤回，再接受真的写进去", { timeout: 60_000 }, async () => {
  const t = await desk(tk, "miss", [COURT], [["管辖", COURT, COURT2], ["保密", COURT, KEEP, MISS]], [{ anchor: COURT, proposed_text: COURT2 }, { anchor: COURT, insert_after: true, proposed_text: KEEP }]);
  await t.decide("管辖", "accept");
  await t.decide("保密", "reject");
  assert.deepEqual(await t.state("保密"), ["rejected", "kept"]);
  assert.deepEqual((await t.text()).slice(1), [COURT2]);
  await t.decide("保密", "reset");
  assert.deepEqual(await t.state("保密"), ["proposed", "open"]);
  await t.decide("保密", "accept");
  assert.deepEqual(await t.state("保密"), ["accepted", "taken"]);
  assert.deepEqual((await t.text()).slice(1), [COURT2, KEEP]);
});

test("律师把助手补的 6.2 改写了，再接受没写的 6.3：排在它后面", { timeout: 60_000 }, async () => {
  const H = "6.1 乙方应当按月报送服务进度。";
  const K = { kind: "missing", searched_terms: ["检查"] };
  const own = "6.2 甲方有权根据实际情况决定是否适用本条。";
  const t = await desk(tk, "order", [H, "9.1 其他。"], [["二", H, "6.2 乙方应当接受甲方检查。", K], ["三", H, "6.3 甲方有权随时检查服务进度。", K]], [{ anchor: H, insert_after: true, proposed_text: "6.2 乙方应当接受甲方检查。" }]);
  await t.decide("二", "modify", { final_text: own });
  await t.decide("三", "accept");
  assert.deepEqual((await t.text()).slice(1), [H, own, "6.3 甲方有权随时检查服务进度。", "9.1 其他。"]);
  const { disposed } = await t.page();
  assert.ok(disposed.some((d: any) => d.swapped === own), "处理记录里照实写成换了写法，不只写“拒绝”");
});

const three = (label: string) => desk(tk, label, [PAY, CHECK, COURT], [["付款", PAY, PAY2], ["验收", CHECK, CHECK2], ["管辖", COURT, COURT2]] as CardSeed[], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }, { anchor: COURT, proposed_text: COURT2 }]);

test("追问在跑时定的、改的主意，没存过版的做完照新的来", { timeout: 60_000 }, async () => {
  const t = await three("turn-draft");
  await tick();
  await t.decide("付款", "accept");
  const r2 = await t.follow("turn-draft-2");
  assert.equal((await t.list()).writing, r2.rid, "工作台知道助手还在写");
  await assert.rejects(tk.inv("riskcards.redline", { matter_id: t.mid, document_version_id: t.D }), /助手还没做完/);
  await t.decide("验收", "accept");
  await t.decide("付款", "reject");
  await tick();
  r2.end();
  assert.equal((await t.list()).writing, null);
  const page = await t.page();
  assert.equal(page.carried, 2);
  assert.deepEqual((await t.text()).slice(1, 3), [PAY, CHECK2]);
  assert.deepEqual([await t.state("付款"), await t.state("验收")], [["rejected", "kept"], ["accepted", "taken"]]);
});

test("已经存成一版的改了主意：照不进去就说出来，签发页拦着，撤回以后不再拦", { timeout: 60_000 }, async () => {
  const t = await three("turn-saved");
  await tick();
  await t.decide("付款", "accept");
  await t.decide("管辖", "accept");
  await t.save();
  const r2 = await t.follow("turn-saved-2");
  await t.decide("付款", "reject");
  await tick();
  r2.end();
  const page = await t.page();
  assert.equal(page.carried_left.length, 1);
  assert.match(page.carried_left[0].why, /拒绝/);
  assert.equal((await t.text())[1], PAY2);
  assert.equal((await t.card("付款")).in_revision.turned, "rejected");
  const view = (): Promise<any> => tk.inv("signoff.view", { artifact_version_id: t.art });
  assert.ok(JSON.stringify(await view()).includes("改了主意"));
  await t.decide("付款", "reset");
  assert.ok(!JSON.stringify(await view()).includes("改了主意"));
});

test("他删掉的半句，助手接着出的一稿又写上了：两边都说；只定了取舍、没写字的不说", { timeout: 60_000 }, async () => {
  const LIA = "7.2 乙方违约的，应当赔偿甲方损失；但赔偿总额不超过合同总价的百分之十。";
  const t = await desk(tk, "back", [PAY, LIA], [["付款", PAY, PAY2]], [{ anchor: PAY, proposed_text: PAY2 }]);
  await t.write("7.2", "7.2 乙方违约的，应当赔偿甲方损失。");
  await t.save();
  const r2 = await t.follow("back-2");
  const made = await r2.call("docx.revise", { document_version_id: t.D, patches: [{ anchor: PAY, proposed_text: PAY2 }] });
  assert.ok(made.lawyer_edits_missing, "交稿时当场告诉助手");
  r2.end();
  t.art = made.revision.artifact_version_id;
  const { lost } = await t.page();
  assert.equal(lost.items.length, 1);
  assert.equal(lost.items[0].back, true);
  assert.match(lost.items[0].text, /赔偿总额不超过合同总价的百分之十/);

  const s = await three("only-choice");
  await s.decide("付款", "accept");
  await s.decide("验收", "reject");
  await s.save();
  const r3 = await s.follow("only-choice-2");
  const again = await r3.call("docx.revise", { document_version_id: s.D, patches: [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }] });
  r3.end();
  s.art = again.revision.artifact_version_id;
  assert.equal((await s.page()).lost, undefined);
});

test("手写了还没存，接着追问：先存成一版，助手才知道他写过什么", { timeout: 60_000 }, async () => {
  const t = await three("unsaved");
  await t.write("4.1", "4.1 甲方应在收到通知后二十日内完成验收。");
  const k = tk.kernel as any;
  const user = tk.kernel.db.get<{ u: string }>(`SELECT created_by AS u FROM runs WHERE run_id = ?`, [t.run.rid])!.u;
  const made = commitBeforeRun(k.workDeps(t.mid), user, t.mid);
  assert.equal(made.length, 1);
  assert.deepEqual(commitBeforeRun(k.workDeps(t.mid), user, t.mid), [], "没有新改动就不再存");
  const r2 = await t.follow("unsaved-2");
  const again = await r2.call("docx.revise", { document_version_id: t.D, patches: [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }] });
  r2.end();
  assert.match(JSON.stringify(again.lawyer_edits_missing ?? null), /二十日/);
});

test("照字面写会写坏合同的几种说法", () => {
  // “增加一款”是补在后面，不是把原句换掉
  assert.equal(clauseText("增加一款：逾期付款的，按日支付万分之五的违约金。").kind, "advice");
  assert.equal(clauseText("补充约定：乙方应当提前三日通知。").kind, "advice");
  // 缺失条款本来就是整条补进去的
  assert.equal(clauseText("增加一款：逾期付款的，按日支付万分之五的违约金。", true).kind, "text");
  // 删掉一句，不留下两个挨着的标点
  const at = "乙方可以调整价格，并应提前通知甲方。";
  const s = "，并应提前通知甲方";
  assert.equal(cutOut(at, [at.indexOf(s) + 1, at.indexOf(s) + s.length]).text, "乙方可以调整价格。");
});
