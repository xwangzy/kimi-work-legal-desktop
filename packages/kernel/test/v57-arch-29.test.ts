/**
 * V57 架构第二十九轮：补充条款改后接受、再到稿子里改字，不能变成“拒绝”；追问时把自己写过的改成拒绝、撤回，照不进去要说；
 * 助手没写、律师自己补过的一段，改了主意不能再写第二段；他删掉的半句里助手动过字，换个写法回来也要提醒；三道核对少报几样不该报的。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { desk, tick, type CardSeed } from "./card-desk.ts";
import { commitBeforeRun } from "../src/services/doc-page.ts";
import { headDropped } from "../src/services/half-quote-check.ts";
import { checkInsiderFacts } from "../src/services/insider-facts-check.ts";
import { baseSlips } from "../src/services/unchecked-amounts.ts";

const PAY = "3.2 甲方应于本合同签订之日起五个工作日内付款。";
const PAY2 = "3.2 甲方应于验收合格后十个工作日内付款。";
const COURT = "8.1 协商不成的，提交乙方所在地有管辖权的人民法院诉讼解决。";
const COURT2 = "8.1 协商不成的，提交甲方住所地有管辖权的人民法院诉讼解决。";
const KEEP = "8.2 双方对商业秘密负有保密义务，期限三年。";
const FIVE = "8.2 双方对商业秘密负有保密义务，期限五年，违反的支付违约金十万元。";
const EIGHT = FIVE.replace("五年", "八年");
const MISS = { kind: "missing", searched_terms: ["保密"] };

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "arch-29");
});
after(() => tk.kernel.close());

type Desk = Awaited<ReturnType<typeof desk>>;
const blockers = async (t: Desk): Promise<string[]> => (await tk.inv("signoff.view", { artifact_version_id: t.art })).blockers.map((b: any) => b.text as string);
/** 追问：先把稿子存成一版，助手做的时候改主意，做完 */
async function changeMind(t: Desk, name: string, act: () => Promise<void>): Promise<any> {
  await tick();
  const by = tk.kernel.db.get<{ u: string }>("SELECT created_by AS u FROM runs WHERE run_id = ?", [t.run.rid])!.u;
  const [made] = commitBeforeRun(tk.kernel.workDeps(t.mid), by, t.mid);
  if (made) t.art = made;
  const r2 = await t.follow(name);
  await act();
  await tick();
  r2.end();
  return tk.inv("riskcards.carry", { matter_id: t.mid });
}

test("补的条款改后接受，再到稿子里改两个字：是另改过，不是拒绝；撤回不会写出两条", { timeout: 60_000 }, async () => {
  const t = await desk(tk, "mm", [COURT, "9.1 其他。"], [["管辖", COURT, COURT2], ["保密", COURT, KEEP, MISS]], [{ anchor: COURT, proposed_text: COURT2 }, { anchor: COURT, insert_after: true, proposed_text: KEEP }]);
  await t.decide("保密", "modify", { final_text: FIVE });
  assert.deepEqual(await t.state("保密"), ["modified", "taken"]);
  await t.write("8.2", EIGHT);
  assert.deepEqual(await t.state("保密"), ["modified", "changed"]);
  await assert.rejects(t.decide("保密", "reset"), /请到修订稿里定/);
  assert.equal((await t.text()).filter((x) => x.startsWith("8.2")).length, 1);
});

test("先改写、追问时改成拒绝或撤回：照不进去就说，签发页拦着改成拒绝的", { timeout: 60_000 }, async () => {
  for (const [name, d, why, stop] of [["mr-no", "reject", /你后来拒绝了/, 1], ["mr-undo", "reset", /你后来撤回了/, 0]] as const) {
    const t = await desk(tk, name, [PAY, COURT], [["付款", PAY, PAY2], ["管辖", COURT, COURT2]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: COURT, proposed_text: COURT2 }]);
    await t.decide("管辖", "accept");
    await t.decide("付款", "modify", { final_text: "3.2 甲方应于签约当日付清全部价款。" });
    const { left } = await changeMind(t, `${name}-2`, async () => void (await t.decide("付款", d)));
    assert.match(left[0].why, why);
    assert.equal((await blockers(t)).filter((x) => /改了主意/.test(x)).length, stop);
  }
});

test("助手没写、律师自己补过的那一段：追问时改写不会写出第二段，拒绝、连着撤回两次都说得出来", { timeout: 60_000 }, async () => {
  const seed = (name: string) => desk(tk, name, [COURT, "9.1 其他。"], [["管辖", COURT, COURT2], ["保密", COURT, KEEP, MISS]] as CardSeed[], [{ anchor: COURT, proposed_text: COURT2 }]);
  for (const [name, acts, status, stop] of [["nn-again", ["modify"], "modified", 1], ["nn-no", ["reject"], "rejected", 1], ["nn-undo", ["reset", "reset"], "proposed", 0]] as const) {
    const t = await seed(name);
    await t.decide("管辖", "accept");
    await t.decide("保密", "modify", { final_text: FIVE });
    const { left } = await changeMind(t, `${name}-2`, async () => {
      for (const a of acts) await t.decide("保密", a, a === "modify" ? { final_text: EIGHT } : {});
    });
    assert.equal(left.length, 1, name);
    assert.deepEqual((await t.text()).filter((x) => x.startsWith("8.2")), [FIVE], name);
    assert.deepEqual(await t.state("保密"), [status, "changed"], name);
    assert.equal((await blockers(t)).filter((x) => /改了主意/.test(x)).length, stop, name);
  }
});

test("他删掉的半句里助手动过字：新稿写回原来的、写回助手的，都提醒", { timeout: 60_000 }, async () => {
  const [LIA, LIA2, CUT] = ["7.2 乙方违约的，应当赔偿甲方损失；但赔偿总额不超过合同总价的百分之十。", "7.2 乙方违约的，应当赔偿甲方损失；但赔偿总额不超过合同总价的百分之三十。", "7.2 乙方违约的，应当赔偿甲方损失。"];
  const both = [{ anchor: PAY, proposed_text: PAY2 }, { anchor: LIA, proposed_text: LIA2 }];
  for (const [name, first, again, back] of [["ld-old", "accept", [both[0]!], "百分之十"], ["ld-new", "reject", both, "百分之三十"]] as const) {
    const t = await desk(tk, name, [PAY, LIA], [["付款", PAY, PAY2], ["赔偿", LIA, LIA2]], both);
    await t.decide("赔偿", first);
    await t.write("7.2", CUT);
    await t.save();
    const r2 = await t.follow(`${name}-2`);
    t.art = (await r2.call("docx.revise", { document_version_id: t.D, patches: again })).revision.artifact_version_id;
    r2.end();
    assert.deepEqual((await t.page()).lost.items, [{ text: `；但赔偿总额不超过合同总价的${back}`, back: true }], name);
  }
  // 只定了取舍、没有自己删字的，不提醒
  const t = await desk(tk, "ld-none", [PAY, LIA], [["付款", PAY, PAY2], ["赔偿", LIA, LIA2]], both);
  await t.decide("赔偿", "accept");
  await t.save();
  const r2 = await t.follow("ld-none-2");
  t.art = (await r2.call("docx.revise", { document_version_id: t.D, patches: both })).revision.artifact_version_id;
  r2.end();
  assert.equal((await t.page()).lost, undefined);
});

test("引话丢主语：工程名、合同条款、判决原文、写了省略号的、正文已写明是谁的都不报；真丢了的照报，留给复核看", () => {
  const chat = { filename: "02-聊天记录.docx", text: "2025-11-02 21:14 贺云舟：那个滨江花园二期工程的款下周给你。\n2025-11-02 21:20 贺云舟：合同里写了逾期付款的按日支付违约金。\n2025-11-03 09:02 贺云舟：我下个月一定把钱还清。\n2025-11-03 09:05 贺云舟：王总已经同意延期付款三十天。" };
  const contract = { filename: "01-采购合同.docx", text: "第五条 逾期付款的按日支付违约金。" };
  const run = (text: string, mats = [chat]) => headDropped([{ filename: "民事起诉状.docx", text }], mats);
  for (const [text, mats] of [["原告承建“滨江花园二期工程”，已竣工验收。"], ["采购合同第五条约定“逾期付款的按日支付违约金”。"], ["被告确认“逾期付款的按日支付违约金”。", [chat, contract]], ["被告称“……下个月一定把钱还清”。"], ["被告说王总“已经同意延期付款三十天”。"]] as [string, (typeof chat)[]?][]) assert.deepEqual(run(text, mats), [], text);
  const [hit] = run("被告称“下个月一定把钱还清”。");
  assert.ok(hit?.must && hit.judge);
});

test("底线数：客户要我们写进合同的上限、对方文件里写成大写的同一个数，不算露底；真的底照报", () => {
  const doc = (text: string) => [{ filename: "付款协议.docx", kind: "docx", paragraphs: [{ where: "第1条", text }] }] as never;
  const run = (talk: string, text: string, more: { filename: string; content: string }[] = []) => checkInsiderFacts(doc(text), [{ filename: "04-客户的话.docx", content: `${talk}\n别让他们知道这些。` }, ...more], "", { stance: "委托方" }).filter((x) => x.key.startsWith("insider-bottom"));
  assert.equal(run("最少要拿回两百五十万。", "甲方应向乙方支付2,500,000元。").length, 1);
  assert.deepEqual(run("合同里赔偿上限最低写到五十万元，低了不签。", "乙方赔偿责任以500,000元为限。"), []);
  assert.deepEqual(run("我们最少要拿回二十万元。", "甲方支付200,000元。", [{ filename: "对方承诺书.docx", content: "本人承诺归还人民币贰拾万元整。" }]), []);
});

test("前提对不上：先算本息再另加律师费、几段利息另加一次的，对得上；换了本金的照报", () => {
  const calc = (...x: number[][]) => x.map((a) => new Set(a.map((n) => Math.round(n * 100))));
  const run = (text: string, c: ReadonlySet<number>[]) => baseSlips([{ filename: "", text }], c).length;
  assert.equal(run("按620,000元本金计算，本息连同律师费合计763,300.45元。", calc([620000, 113300.45, 733300.45], [733300.45, 30000, 763300.45])), 0);
  assert.equal(run("按本金620,000元分两段计算，利息合计113,300.45元。", calc([620000, 60000.2], [620000, 53300.25], [60000.2, 53300.25, 113300.45])), 0);
  assert.equal(run("按62万元本金主张，合计836,355.30元。", calc([470000, 836355.3])), 1);
});
