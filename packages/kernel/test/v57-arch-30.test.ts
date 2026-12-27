/**
 * V57 架构第三十轮：助手没写、律师从工作台写进去的补充条款，改两个字不能变成“还没有”、更不能写出第二条；
 * 补的那一段接受以后又删掉的，不写“接受”；照提示到稿子里改过的，签发页不再拦。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { desk, tick, type CardSeed } from "./card-desk.ts";
import { commitBeforeRun } from "../src/services/doc-page.ts";
import { headDropped } from "../src/services/half-quote-check.ts";

const PAY = "3.2 甲方应于本合同签订之日起五个工作日内付款。";
const PAY2 = "3.2 甲方应于验收合格后十个工作日内付款。";
const COURT = "8.1 协商不成的，提交乙方所在地有管辖权的人民法院诉讼解决。";
const COURT2 = "8.1 协商不成的，提交甲方住所地有管辖权的人民法院诉讼解决。";
const KEEP = "8.2 双方对商业秘密负有保密义务，期限三年。";
const FIVE = KEEP.replace("三年", "五年");
const EIGHT = KEEP.replace("三年", "八年");
const MISS = { kind: "missing", searched_terms: ["保密"] };

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "arch-30");
});
after(() => tk.kernel.close());

type Desk = Awaited<ReturnType<typeof desk>>;
const T = { timeout: 60_000 };
/** 助手审出缺保密条款；ai 为真时修订稿里也写了 */
const open = (name: string, ai = false): Promise<Desk> =>
  desk(tk, name, [PAY, COURT, "9.1 其他。"], [["付款", PAY, PAY2], ["管辖", COURT, COURT2], ["保密", COURT, KEEP, MISS]] as CardSeed[], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: COURT, proposed_text: COURT2 }, ...(ai ? [{ anchor: COURT, insert_after: true, proposed_text: KEEP }] : [])]);
const kept = async (t: Desk): Promise<string[]> => (await t.text()).filter((x) => x.startsWith("8.2"));
const stops = async (t: Desk): Promise<string[]> => (await tk.inv("signoff.view", { artifact_version_id: t.art })).blockers.map((b: any) => b.text as string).filter((x: string) => /审查意见/.test(x));
const drop = async (t: Desk, starts: string): Promise<void> => {
  const pg = await t.page();
  await tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "delete", block: pg.blocks.find((x: any) => x.text.startsWith(starts)).key }] });
};
async function changeMind(t: Desk, name: string, act: () => Promise<unknown>): Promise<string[]> {
  await tick();
  const by = tk.kernel.db.get<{ u: string }>("SELECT created_by AS u FROM runs WHERE run_id = ?", [t.run.rid])!.u;
  const [made] = commitBeforeRun(tk.kernel.workDeps(t.mid), by, t.mid);
  if (made) t.art = made;
  const r2 = await t.follow(name);
  await act();
  await tick();
  r2.end();
  return ((await tk.inv("riskcards.carry", { matter_id: t.mid })).left as { why: string }[]).map((x) => x.why);
}

test("从工作台写进去的补充条款，改两个字：是另改过，不是还没有；再点一下不写第二条；存成新版以后照样认得", T, async () => {
  for (const [name, decide, mine, save] of [["ph-ok", "accept", undefined, false], ["ph-own", "modify", FIVE, false], ["ph-saved", "accept", undefined, true]] as const) {
    const t = await open(name);
    await t.decide("保密", decide, mine ? { final_text: mine } : {});
    if (save) await t.save();
    await t.write("8.2", EIGHT);
    const c = await t.card("保密");
    assert.equal(c.in_revision.state, "changed", name);
    assert.equal(c.in_revision.unwritten, undefined, name);
    assert.deepEqual(await stops(t), [], name);
    await t.decide("保密", decide, mine ? { final_text: mine } : {}).catch(() => {});
    assert.deepEqual(await kept(t), [EIGHT], name);
    // 撤回以后再拒绝：合同里明明还有，不能写成拒绝
    await t.decide("保密", "reset");
    await assert.rejects(t.decide("保密", "reject"), /请到修订稿里定/, name);
    assert.deepEqual(await kept(t), [EIGHT], name);
  }
});

test("两轮追问每轮都改主意：第二轮照样认得稿子里那一条，条文前带“增加一条：”的也认得", T, async () => {
  const t = await open("pt-twice");
  await t.decide("保密", "modify", { final_text: `增加一条：${FIVE}` });
  assert.deepEqual(await kept(t), [FIVE]);
  assert.match((await changeMind(t, "pt-twice-2", () => t.decide("保密", "modify", { final_text: EIGHT })))[0]!, /改写了，修订稿里还是原来那样/);
  assert.match((await changeMind(t, "pt-twice-3", () => t.decide("保密", "reject")))[0]!, /拒绝了，修订稿里还是改过的写法/);
  assert.deepEqual(await kept(t), [FIVE]);
  assert.deepEqual(await t.state("保密"), ["rejected", "changed"]);
  assert.equal((await stops(t)).length, 1);
});

test("他先在稿子里照抄补上，再点接受：不写第二遍；撤回只撤接受，不删他写的字", T, async () => {
  const t = await open("ph-his");
  const pg = await t.page();
  await tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "insert_after", block: pg.blocks.find((x: any) => x.text.startsWith("8.1")).key, lines: [KEEP] }] });
  await t.decide("保密", "accept");
  assert.deepEqual(await t.state("保密"), ["accepted", "taken"]);
  assert.deepEqual(await kept(t), [KEEP]);
  await t.decide("保密", "reset");
  assert.equal((await t.state("保密"))[0], "proposed");
  assert.deepEqual(await kept(t), [KEEP]);
});

test("补的那一段接受以后又删掉：写“拒绝”，追问时改成拒绝、照提示删了的签发页放行；原有的一条整段删掉的写“另改过”", T, async () => {
  const t = await open("sw-gone", true);
  await t.decide("保密", "accept");
  const [why] = await changeMind(t, "sw-gone-2", () => t.decide("保密", "reject"));
  assert.match(why!, /修订稿里还是改过的写法/);
  assert.equal((await stops(t)).length, 1);
  await drop(t, "8.2");
  assert.deepEqual(await t.state("保密"), ["rejected", "kept"]);
  assert.deepEqual(await stops(t), []);
  await t.decide("付款", "accept");
  await drop(t, "3.2");
  assert.deepEqual(await t.state("付款"), ["accepted", "changed"]);
});

test("改了主意没照进去，照提示到稿子里改了，差几个字也算改过：签发页不再拦；没动过的照拦", T, async () => {
  const t = await open("sw-near", true);
  await t.decide("付款", "accept");
  await changeMind(t, "sw-near-2", () => t.decide("付款", "modify", { final_text: "3.2 甲方应于三十日内付款。" }));
  assert.equal((await stops(t)).length, 1);
  await t.write("9.1", "9.1 其他事项。");
  assert.equal((await stops(t)).length, 1);
  await t.write("3.2", "3.2 甲方应于验收后三十日内付款。");
  assert.deepEqual(await stops(t), []);
});

test("随机走一段：同一条不写两遍，说没有就真没有，说拒绝就是原样，说接受就得在", { timeout: 60_000 }, async () => {
  let seed = 5150;
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = <X>(a: readonly X[]): X => a[Math.floor(rnd() * a.length)]!;
  for (const ai of [false, true]) {
    const t = await open(`fe-${ai}`, ai);
    const log: string[] = [];
    const all = [["付款", "3.2", PAY, PAY2], ["管辖", "8.1", COURT, COURT2], ["保密", "8.2", "", KEEP]] as const;
    for (let s = 0; s < 14; s++) {
      const [ref, no, , sug] = pick(all);
      const x = rnd();
      const act = x < 0.12 ? "存版" : x < 0.4 ? pick(["改字", "删掉"]) : pick(["accept", "accept", "reject", "modify", "reset"]);
      log.push(`${act} ${ref}`);
      try {
        if (act === "存版") await t.save();
        else if (act === "改字") await t.write(no, ((b) => `${b.slice(0, -1)}，第${s}次改。`)((await t.text()).find((y) => y.startsWith(no)) ?? "。"));
        else if (act === "删掉") await drop(t, no);
        else await t.decide(ref, act, act === "modify" ? { final_text: sug.replace("。", `，第${s}次写。`) } : {});
      } catch {
        // 定不了的会说原因；这里只看定完以后几条规矩还在不在
      }
      const text = (await t.text()).filter((y) => y.trim());
      for (const [r, n, orig] of all) {
        const c = await t.card(r);
        const here = text.filter((y) => y.startsWith(`${n} `));
        const at = `${r}｜${log.join("、")}｜${JSON.stringify([c.status, c.in_revision, here])}`;
        assert.ok(here.length <= 1, `写了两遍：${at}`);
        if (c.in_revision?.unwritten && !orig) assert.equal(here.length, 0, `说没有其实有：${at}`);
        if (c.status === "rejected" && c.in_revision?.state !== "changed") assert.equal(here[0] ?? "", orig, `说拒绝不是原样：${at}`);
        if (c.status !== "rejected" && c.in_revision?.state === "taken") assert.ok(here.length === 1 && here[0] !== orig, `说接受其实没有：${at}`);
      }
    }
  }
});

test("引话丢主语：说是聊天记录、微信、录音里的照报；合同约定、判决认定的仍不报", () => {
  const chat = { filename: "02-聊天记录.docx", text: "2025-11-04 10:00 贺云舟：我下个月一定把钱还清。" };
  const run = (text: string) => headDropped([{ filename: "民事起诉状.docx", text }], [chat]).length;
  for (const head of ["微信聊天记录显示：", "被告微信原话为", "聊天记录载明：", "被告保证", "录音里被告明确："]) assert.equal(run(`${head}“下个月一定把钱还清”。`), 1, head);
  for (const head of ["采购合同第五条约定", "生效判决认定", "附件三写有"]) assert.equal(run(`${head}“下个月一定把钱还清”。`), 0, head);
});
