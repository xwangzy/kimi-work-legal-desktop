/**
 * V57 架构第三十一轮：一段里几句话各有意见时，改了主意、稿子里还是原来定的那一句，别的句子怎么动都接着拦；
 * 两条意见写成同一句话，撤回补充条款那条不能动到另一条；段里只删掉其中一句的，不写“接受”。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { desk, tick, type CardSeed } from "./card-desk.ts";
import { commitBeforeRun } from "../src/services/doc-page.ts";

const A = "甲方应在收到通知后三日内完成验收";
const A2 = "甲方应在收到通知后十五日内完成验收";
const C = "验收费用由甲方承担";
const C2 = "双方各半承担验收费用";
const LAST = "验收记录一式两份";

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "arch-31");
});
after(() => tk.kernel.close());

type Desk = Awaited<ReturnType<typeof desk>>;
const T = { timeout: 60_000 };
const open = (name: string): Promise<Desk> =>
  desk(tk, name, [`4.1 ${A}；${C}；${LAST}。`, "9.1 其他。"], [["验收", A, A2], ["费用", C, C2]] as CardSeed[], [{ anchor: A, proposed_text: A2 }, { anchor: C, proposed_text: C2 }]);
const stops = async (t: Desk): Promise<string[]> => (await tk.inv("signoff.view", { artifact_version_id: t.art })).blockers.map((b: any) => b.text as string).filter((x: string) => /改了主意/.test(x));
const swap = async (t: Desk, from: string, to: string): Promise<void> => {
  const pg = await t.page();
  const b = pg.blocks.find((x: any) => x.text.includes(from));
  await tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "replace", block: b.key, text: b.text.replace(from, to) }] });
};
/** 接受“验收”，追问在跑时改成拒绝，没照进去 */
async function left(name: string, also?: (t: Desk) => Promise<unknown>): Promise<Desk> {
  const t = await open(name);
  await t.decide("验收", "accept");
  await tick();
  const by = tk.kernel.db.get<{ u: string }>("SELECT created_by AS u FROM runs WHERE run_id = ?", [t.run.rid])!.u;
  const [made] = commitBeforeRun(tk.kernel.workDeps(t.mid), by, t.mid);
  if (made) t.art = made;
  const r2 = await t.follow(`${name}-2`);
  await t.decide("验收", "reject");
  await also?.(t);
  await tick();
  r2.end();
  await tk.inv("riskcards.carry", { matter_id: t.mid });
  return t;
}
const held = async (t: Desk, why: string): Promise<void> => {
  assert.ok((await t.text()).some((x) => x.includes(A2)), why);
  assert.equal((await t.card("验收")).in_revision.turned, "rejected", why);
  assert.equal((await stops(t)).length, 1, why);
};

test("同一段里别的意见接受、拒绝、改写，或者手改别的句子：没照进去的那一句照拦；自己改了才放", T, async () => {
  for (const d of ["accept", "reject", "modify"]) {
    const t = await left(`lg-${d}`);
    await t.decide("费用", d, d === "modify" ? { final_text: "验收费用另行约定" } : {});
    await held(t, d);
  }
  await held(await left("lg-both", (t) => t.decide("费用", "reject")), "追问时两条一起定");
  const t = await left("lg-hand");
  await swap(t, LAST, "双方签署的验收记录一式三份");
  await held(t, "手改段末那句");
  await swap(t, "十五日", "二十日");
  assert.deepEqual(await stops(t), []);
});

test("两条意见改成同一句话，撤回补充的那条：删的是补的那一条，原有条款那条不动", T, async () => {
  const SAME = "本项由双方另行书面约定。";
  const COURT = "2.1 争议提交乙方所在地人民法院诉讼解决。";
  const COURT2 = "2.1 争议提交甲方所在地人民法院诉讼解决。";
  const KEEP = "6.2 双方对商业秘密负有保密义务。";
  const t = await desk(tk, "du", [COURT, "6.1 保密期限为合同终止后三年。", "9.1 其他。"], [["管辖", COURT, COURT2], ["保密", "6.1 保密期限为合同终止后三年。", KEEP, { kind: "missing", searched_terms: ["保密"] }]] as CardSeed[], [{ anchor: COURT, proposed_text: COURT2 }, { anchor: "6.1 保密期限为合同终止后三年。", insert_after: true, proposed_text: KEEP }]);
  await t.decide("管辖", "modify", { final_text: `2.1 ${SAME}` });
  await t.decide("保密", "modify", { final_text: `6.2 ${SAME}` });
  assert.equal((await t.text()).filter((x) => x.includes(SAME)).length, 2);
  await t.decide("保密", "reset");
  assert.deepEqual(await t.state("管辖"), ["modified", "taken"]);
  assert.equal((await t.state("保密"))[0], "proposed");
  const now = await t.text();
  assert.ok(now.includes(`2.1 ${SAME}`));
  assert.deepEqual(now.filter((x) => x.startsWith("6.2")), [KEEP]);
});

test("接受以后到稿子里把那一句删掉，段里还有别的话：写“另改过”，不写还在", T, async () => {
  const t = await open("cut");
  await t.decide("验收", "accept");
  await swap(t, `${A2}；`, "");
  assert.deepEqual(await t.state("验收"), ["accepted", "changed"]);
});
