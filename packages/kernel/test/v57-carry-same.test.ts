/**
 * V57 产品负责人第四轮：定完八条，追问只叫改一处，助手重出一稿，工作台退回“1/9”。一字没变的照他先前定的算，只把变了的退回来。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { desk, tick, type CardSeed, type PatchSeed } from "./card-desk.ts";

const PAY = "3.2 甲方应于本合同签订之日起五个工作日内付款。";
const PAY2 = "3.2 甲方应于验收合格后十个工作日内付款。";
const CHECK = "4.1 甲方应在收到通知后三日内完成验收。";
const CHECK2 = "4.1 甲方应在收到通知后十五日内完成验收。";
const MINE = "4.1 甲方应在收到通知后二十日内完成验收。";
const LIA = "7.2 乙方违约的，赔偿总额不超过合同总价的百分之十。";
const LIA2 = "7.2 乙方违约的，赔偿总额不超过合同总价的百分之三十。";
const COURT = "8.1 协商不成的，提交乙方所在地有管辖权的人民法院诉讼解决。";
const COURT2 = "8.1 协商不成的，提交甲方住所地有管辖权的人民法院诉讼解决。";
const KEEP = "8.2 双方对商业秘密负有保密义务，期限三年。";
const CARDS = [["付款", PAY, PAY2], ["验收", CHECK, CHECK2], ["赔偿", LIA, LIA2], ["管辖", COURT, COURT2], ["保密", COURT, KEEP, { kind: "missing", searched_terms: ["保密"] }]] as CardSeed[];
const FIRST: PatchSeed[] = [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }, { anchor: LIA, proposed_text: LIA2 }, { anchor: COURT, proposed_text: COURT2 }, { anchor: COURT, proposed_text: KEEP, insert_after: true }];

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "carry-same");
});
after(() => tk.kernel.close());
type Desk = Awaited<ReturnType<typeof desk>>;
const T = { timeout: 60_000 };
const open = (name: string): Promise<Desk> => desk(tk, name, [PAY, CHECK, LIA, COURT, "9.1 其他。"], CARDS, FIRST);
/** 先前五条都定了、存成一版，再追问，助手照 patches 重出一稿 */
async function redo(t: Desk, name: string, patches: PatchSeed[]): Promise<void> {
  await t.decide("付款", "accept");
  await t.decide("验收", "modify", { final_text: MINE });
  await t.decide("赔偿", "reject");
  await t.decide("管辖", "accept");
  await t.decide("保密", "accept");
  await t.save();
  await tick();
  const r = await t.follow(name);
  const made = await r.call("docx.revise", { document_version_id: t.D, patches });
  assert.equal(made.status, "applied");
  t.art = made.revision.artifact_version_id;
  r.end();
}
const with_ = (anchor: string, proposed_text: string): PatchSeed[] => FIRST.map((p) => (p.anchor === anchor && !p.insert_after ? { anchor, proposed_text } : p));

test("只有一处变了：别的四条照先前定的，变了的那条退回来重看", T, async () => {
  const t = await open("cs-one");
  // 助手照他先前写的重出验收那条；付款多了一句
  await redo(t, "cs-one-2", with_(PAY, `${PAY2}逾期付款的，按日支付万分之五的违约金。`).map((p) => (p.anchor === CHECK ? { anchor: CHECK, proposed_text: MINE } : p)));
  const before = await t.list();
  assert.equal(before.early, 4);
  const r = await tk.inv("riskcards.carry", { matter_id: t.mid });
  assert.deepEqual(r, { done: 4, left: [] });
  assert.deepEqual(await t.state("付款"), ["proposed", "open"]);
  assert.deepEqual(await t.state("验收"), ["modified", "taken"]);
  assert.deepEqual(await t.state("赔偿"), ["rejected", "kept"]);
  assert.deepEqual(await t.state("管辖"), ["accepted", "taken"]);
  assert.deepEqual(await t.state("保密"), ["accepted", "taken"]);
  const text = await t.text();
  assert.ok(text.includes(MINE) && text.includes(LIA) && text.includes(COURT2) && text.filter((x) => x === KEEP).length === 1, text.join("｜"));
  assert.equal((await t.list()).early, 0);
  assert.deepEqual(await tk.inv("riskcards.carry", { matter_id: t.mid }), { done: 0, left: [] }, "只照一次");
});

test("打开修订稿那一页也照；放弃这一稿的改动以后不再自动照进去", T, async () => {
  const t = await open("cs-page");
  await redo(t, "cs-page-2", FIRST.map((p) => (p.anchor === CHECK ? { anchor: CHECK, proposed_text: MINE } : p)));
  const pg = await t.page();
  assert.equal(pg.carried, 5);
  await tk.inv("drafts.discard", { artifact_version_id: t.art, rev: (await t.page()).rev });
  assert.equal((await t.page()).carried ?? 0, 0);
  assert.equal((await t.list()).early, 0);
});

test("差一个字也不算：拒绝过的换了写法、改写过的助手写回自己的，都要重看", T, async () => {
  const t = await open("cs-diff");
  await redo(t, "cs-diff-2", with_(LIA, LIA2.replace("三十", "二十")));
  assert.equal((await t.list()).early, 3);
  await tk.inv("riskcards.carry", { matter_id: t.mid });
  assert.deepEqual(await t.state("赔偿"), ["proposed", "open"]);
  assert.deepEqual(await t.state("验收"), ["proposed", "open"]);
});

test("先前那一稿里还没定、只是更早定过的，不算；做的时候改了主意的照后来的", T, async () => {
  const t = await open("cs-chain");
  await redo(t, "cs-chain-2", with_(PAY, PAY2.replace("十个", "十二个")));
  // 第二稿的付款没有重看，又追问出第三稿，写的和第二稿一样：他没点过头
  const r = await t.follow("cs-chain-3");
  await t.decide("管辖", "reject");
  await tick();
  const made = await r.call("docx.revise", { document_version_id: t.D, patches: with_(PAY, PAY2.replace("十个", "十二个")) });
  t.art = made.revision.artifact_version_id;
  r.end();
  await tk.inv("riskcards.carry", { matter_id: t.mid });
  assert.deepEqual(await t.state("付款"), ["proposed", "open"]);
  assert.equal((await t.state("管辖"))[0], "rejected");
  assert.ok((await t.text()).includes(COURT));
});

test("修订稿里写的不是首选：直接接受收下修订稿那一句；点明要首选，写进去的才是首选", T, async () => {
  const other = PAY2.replace("十个", "三十个");
  for (const [name, level, text] of [["cs-asis", undefined, other], ["cs-first", "suggestion", PAY2]] as const) {
    const t = await desk(tk, name, [PAY, "9.1 其他。"], [["付款", PAY, PAY2, { fallback: other }]] as CardSeed[], [{ anchor: PAY, proposed_text: other }]);
    assert.equal((await t.card("付款")).in_revision.now, other);
    await t.decide("付款", "accept", level ? { level } : {});
    assert.ok((await t.text()).includes(text), name);
    const c = await t.card("付款");
    assert.deepEqual([c.status, c.in_revision.state], ["accepted", "taken"], name);
    await t.decide("付款", "reset");
    assert.equal((await t.card("付款")).status, "proposed", name);
  }
});
