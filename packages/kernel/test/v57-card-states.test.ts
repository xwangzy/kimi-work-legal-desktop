/**
 * 一条审查意见在修订稿里算什么状态（V57 架构第二十七轮）：照着“原文在不在 / 写的字在不在 / 有没有取舍记录”一行一例，
 * 每一例都走到“送签发、自己的修改并入正文”以后再看一次——上一轮的错都出在这一步之后。
 * 另有：首选条文写的是“删除本条”“改为：……”；追问的任务在跑时上一稿不能动；新一稿丢了律师写的字要说出来；第二轮往来默认和对方回稿比。
 * 人名、公司名全部虚构。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createStyledDocx, editBlockText, projectDocx } from "@zr-legal/docx-engine";
import { importBytes, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { mintTaskToken } from "../src/identity.ts";
import { clauseText } from "../src/services/clause-text.ts";
import { clauseNo } from "../src/services/card-spots.ts";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const p = (t: string) => ({ kind: "p" as const, runs: [{ text: t }] });
const CHECK = "4.1 甲方应在收到通知后三日内完成验收。";
const CHECK2 = "4.1 甲方应在收到通知后十五日内完成验收。";
const HAND = "4.1 甲方应在收到通知后二十日内完成验收。";
const PAY = "3.2 甲方应于本合同签订之日起五个工作日内一次性向乙方支付全部服务费用。";
const PAY2 = "3.2 甲方应于验收合格后十个工作日内向乙方支付服务费用。";
const LATE = "5.1 乙方迟延交付的，每逾期一日支付合同总价万分之一的违约金，且不设上限。";
const LATE2 = "5.1 乙方迟延交付的，每逾期一日支付合同总价万分之一的违约金。";
const PRICE = "7.1 乙方可以随时调整服务价格。";
const END = "9.1 本合同一式两份。";

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "card-states");
});
after(() => tk.kernel.close());

type Card = [ref: string, anchor: string, suggestion: string, extra?: Record<string, unknown>];
type Patch = { anchor: string; proposed_text: string };
/** 建一件审查，助手出一稿；task 再起一个任务（追问）。 */
async function setup(label: string, paras: string[], cards: Card[], patches: Patch[], early?: (decide: (ref: string, d: string, x?: object) => Promise<any>) => Promise<unknown>) {
  const { Agent, fetch } = await import("undici");
  const { matter } = await tk.inv("matters.create", { title: `技术服务合同 ${label}`, stance: "委托方", consent_status: "agreed", key_dates: { analysis_as_of: "2026-10-28" } });
  const mid = matter.matter_id as string;
  const D = (await importBytes(tk.inv, mid, "技术服务合同.docx", createStyledDocx([{ kind: "title", text: "技术服务合同" }, ...paras.map(p)], undefined, null, { mark: false }), DOCX)).document_version_id as string;
  const agent = new Agent({ connect: { socketPath: tk.kernel.pipePath } });
  const task = (name: string, followupOf?: string) => {
    const live = liveTaskIdentity(tk, mid, name);
    if (followupOf) tk.kernel.db.run(`UPDATE runs SET input_snapshot = json_set(COALESCE(input_snapshot,'{}'),'$.followup_of',?) WHERE run_id = ?`, [followupOf, live.rid]);
    const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
    const call = async (tool: string, args: unknown): Promise<any> => {
      const r = (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }), dispatcher: agent }).then((x) => x.json())) as any;
      assert.equal(r.result?.isError, false, JSON.stringify(r).slice(0, 600));
      return r.result.structuredContent;
    };
    return { rid: live.rid, call, end: () => tk.kernel.db.run(`UPDATE runs SET status = 'succeeded', updated_at = ? WHERE run_id = ?`, [new Date().toISOString(), live.rid]) };
  };
  const run = task(label);
  if (cards.length > 0) await run.call("riskcards.submit", { document_version_id: D, cards: cards.map(([clause_ref, anchor_text, suggestion, extra]) => ({ clause_ref, anchor_text, suggestion, severity: "mid", category: "legal", nature: "should", issue: `${clause_ref}对我方不利`, ...extra })) });
  const list = () => tk.inv("riskcards.list", { matter_id: mid, document_version_id: D });
  const ids = new Map<string, string>((await list()).cards.map((c: any) => [c.clause_ref, c.card_id]));
  const decide = (ref: string, decision: string, extra = {}) => tk.inv("riskcards.decide", { matter_id: mid, card_id: ids.get(ref), decision, ...extra });
  await early?.(decide);
  const made = await run.call("docx.revise", { document_version_id: D, patches });
  assert.equal(made.status, "applied", JSON.stringify(made).slice(0, 400));
  run.end();
  const t = {
    mid, D, run, task, decide,
    art: made.revision.artifact_version_id as string,
    page: () => tk.inv("drafts.open", { artifact_version_id: t.art }),
    text: async () => ((await t.page()).blocks as any[]).map((b) => b.text as string),
    state: async (ref: string) => {
      const c = (await list()).cards.find((x: any) => x.clause_ref === ref);
      return [c.status, c.in_revision?.state ?? null];
    },
    /** 在稿子里点某一段的全部修改 */
    settle: async (starts: string, action: "accept" | "reject") => {
      const pg = await t.page();
      const b = pg.blocks.find((x: any) => x.text.startsWith(starts));
      await tk.inv("drafts.resolve", { artifact_version_id: t.art, rev: pg.rev, decisions: b.changes.map((c: any) => ({ id: c.id, action })) });
    },
    write: async (starts: string, text: string) => {
      const pg = await t.page();
      await tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "replace", block: pg.blocks.find((x: any) => x.text.startsWith(starts)).key, text }] });
    },
    /** 送签发：自己的修改并入正文，存成新一版 */
    merge: async () => {
      t.art = (await tk.inv("signoff.prepare", { artifact_version_id: t.art })).artifact_version_id ?? t.art;
    },
  };
  return t;
}
type T = Awaited<ReturnType<typeof setup>>;

test("定完、并入正文以后，状态跟着现在的文字走：原文那句还在才叫拒绝", { timeout: 120_000 }, async () => {
  const rows: [name: string, act: (t: T) => Promise<unknown>, text: string, before: string[], after: string[]][] = [
    ["接受助手的", (t) => t.decide("验收", "accept"), CHECK2, ["accepted", "taken"], ["accepted", "taken"]],
    ["拒绝助手的", (t) => t.decide("验收", "reject"), CHECK, ["rejected", "kept"], ["rejected", "kept"]],
    ["改后接受", (t) => t.decide("验收", "modify", { final_text: HAND }), HAND, ["modified", "taken"], ["modified", "taken"]],
    ["拒绝以后自己手写", async (t) => (await t.settle("4.1", "reject"), await t.write("4.1", HAND)), HAND, ["proposed", "changed"], ["proposed", "changed"]],
    ["从工作台拒绝，再手写", async (t) => (await t.decide("验收", "reject"), await t.write("4.1", HAND)), HAND, ["rejected", "changed"], ["rejected", "changed"]],
    ["手写以后点就按现在写的", async (t) => (await t.settle("4.1", "reject"), await t.write("4.1", HAND), await t.decide("验收", "accept")), HAND, ["accepted", "changed"], ["accepted", "changed"]],
    ["接受以后又手工改回原文", async (t) => (await t.decide("验收", "accept"), await t.write("4.1", CHECK)), CHECK, ["rejected", "kept"], ["rejected", "kept"]],
    ["还没定", async () => {}, CHECK2, ["proposed", "open"], ["proposed", "open"]],
  ];
  for (const [i, [name, act, text, was, then]] of rows.entries()) {
    const t = await setup(`st${i}`, [CHECK, END], [["验收", CHECK, CHECK2]], [{ anchor: CHECK, proposed_text: CHECK2 }]);
    await act(t);
    assert.equal((await t.text())[1], text, name);
    assert.deepEqual(await t.state("验收"), was, name);
    if (name === "还没定") continue;
    await t.merge();
    assert.equal((await t.text())[1], text, `${name}：并入以后正文不变`);
    assert.deepEqual(await t.state("验收"), then, `${name}：并入以后`);
  }
  // 改后接受、并入，再改一次、再并入：合同里是二十五日，不能写成“拒绝”
  const t = await setup("st-again", [CHECK, END], [["验收", CHECK, CHECK2]], [{ anchor: CHECK, proposed_text: CHECK2 }]);
  await t.decide("验收", "modify", { final_text: HAND });
  await t.merge();
  await t.write("4.1", HAND.replace("二十日", "二十五日"));
  await t.merge();
  assert.deepEqual(await t.state("验收"), ["modified", "changed"]);
  assert.equal(tk.kernel.db.get<any>(`SELECT status FROM risk_cards WHERE matter_id = ?`, [t.mid]).status, "modified", "库里还是他当时定的");
});

test("把原文删短的：写进去就是写进去了；数字开头的句子不当条款号", { timeout: 90_000 }, async () => {
  const t = await setup("short", [PAY, LATE, "借款利息按月利率1.2%计算。", END], [["付款", PAY, PAY2], ["违约", LATE, LATE2], ["利率", "1.2%", "1.5%"]], [{ anchor: PAY, proposed_text: PAY2 }]);
  assert.deepEqual(await t.state("违约"), ["proposed", "absent"]);
  await t.decide("违约", "accept");
  assert.deepEqual(await t.state("违约"), ["accepted", "taken"]);
  await t.decide("利率", "accept");
  assert.deepEqual([(await t.text())[3], await t.state("利率")], ["借款利息按月利率1.5%计算。", ["accepted", "taken"]]);
  assert.ok(!(await tk.inv("signoff.view", { artifact_version_id: t.art })).blockers.some((b: any) => b.code === "card_unwritten"));
  await t.decide("违约", "reset");
  assert.deepEqual([(await t.text())[2], await t.state("违约")], [LATE, ["proposed", "absent"]]);
  // 改后接受写得比原句短
  await t.decide("违约", "modify", { final_text: LATE2 });
  await t.decide("付款", "accept");
  await t.merge();
  assert.deepEqual([(await t.text())[2], await t.state("违约")], [LATE2, ["modified", "taken"]]);
  assert.deepEqual(["1.2%的违约金", "10.5 %", "30日内付款", "3万元", "2个月", "3.2 日常维护", "5.1 个人信息", "4.1 甲方", "第三条 付款"].map(clauseNo), [null, null, null, null, null, "3.2", "5.1", "4.1", "三"]);
});

test("首选条文是一句建议：删除的删掉，“改为：”去掉这几个字，别的请律师自己改，都不照抄进合同", { timeout: 90_000 }, async () => {
  assert.deepEqual(clauseText("建议删除本条"), { kind: "delete", whole: true });
  assert.deepEqual(clauseText("（本款删除）"), { kind: "delete", whole: true });
  assert.deepEqual(clauseText("删除该句"), { kind: "delete", whole: false });
  assert.deepEqual(clauseText("建议修改为：“乙方应当赔偿。”"), { kind: "text", text: "乙方应当赔偿。" });
  for (const x of ["改为日万分之五；催告后十五日仍未付方可暂停服务。", "争取抵押权人书面明确承租权。", "修订稿第1.2款已改为甲方保证取得授权。", "删除“以及第三方分析服务”，其余不变。", "建议零售价由乙方自定。"]) assert.equal(clauseText(x).kind, "advice", x);
  for (const x of ["乙方应当删除甲方数据并出具证明。", "删除甲方数据后，乙方应当出具证明。", "保留样品三十日。", "3.2 甲方可提供建议零售价，由乙方自主定价。", "乙方应至少提前三日通知。"]) assert.deepEqual(clauseText(x), { kind: "text", text: x }, x);

  const cards: Card[] = [["付款", PAY, PAY2], ["调价", PRICE, "建议删除本条"], ["验收", CHECK, `改为：${CHECK2}`], ["违约", LATE, "改为日万分之五，并设上限。"]];
  const t = await setup("advice", [PAY, CHECK, LATE, PRICE, END], cards, [{ anchor: PAY, proposed_text: PAY2 }]);
  await t.decide("调价", "accept");
  await t.decide("验收", "accept");
  const text = await t.text();
  assert.ok(!text.some((x) => /建议删除|改为：/.test(x)), text.join("｜"));
  assert.deepEqual([text.includes(CHECK2), text.includes(PRICE)], [true, false]);
  assert.deepEqual([await t.state("调价"), await t.state("验收")], [["accepted", "taken"], ["accepted", "taken"]]);
  await assert.rejects(t.decide("违约", "accept"), /写的是怎么改，不是能直接放进合同的条文/);
  assert.equal((await t.text()).includes(LATE), true);
  await t.decide("调价", "reset");
  assert.ok((await t.text()).includes(PRICE), "撤回以后那一条还在");

  // 任务还没做完时就接受的，出稿后照进去走同一条路；写不了的说明原因
  const e = await setup("advice-early", [PAY, CHECK, LATE, PRICE, END], cards, [{ anchor: PAY, proposed_text: PAY2 }], async (decide) => {
    await decide("调价", "accept");
    await decide("违约", "accept");
  });
  const pg = await e.page();
  assert.equal(pg.carried, 1);
  assert.deepEqual(pg.carried_left.map((x: any) => x.name), ["违约"]);
  assert.match(pg.carried_left[0].why, /不是能直接放进合同的条文/);
  assert.ok(!(await e.text()).some((x) => /建议删除|日万分之五/.test(x)));
});

test("同一段里相邻两句都由律师改过，连成了一处修订：不能单独撤一句，免得把另一句也撤了", { timeout: 60_000 }, async () => {
  const two = "4.1 甲方应在收到通知后三日内完成验收；乙方迟延交付的，每逾期一日支付万分之一的违约金。";
  const [a, b] = ["甲方应在收到通知后三日内完成验收", "乙方迟延交付的，每逾期一日支付万分之一的违约金"];
  const patches = [{ anchor: a, proposed_text: a.replace("三日", "十五日") }, { anchor: b, proposed_text: b.replace("万分", "千分") }];
  const t = await setup("joined", [two, END], [["验收", a, patches[0]!.proposed_text], ["违约", b, patches[1]!.proposed_text]], patches);
  await t.decide("验收", "modify", { final_text: "验收期限由双方另行书面约定" });
  await t.decide("违约", "modify", { final_text: "违约金标准以附件三的约定为准并经双方签字" });
  const now = (await t.text())[1];
  await assert.rejects(t.decide("验收", "reset"), /不能从这里撤回/);
  assert.equal((await t.text())[1], now);
  assert.deepEqual([await t.state("验收"), await t.state("违约")], [["modified", "taken"], ["modified", "taken"]]);
});

test("助手没写的那一条，律师先在稿子里用自己的话写了：可以就按现在写的算定了", { timeout: 60_000 }, async () => {
  const t = await setup("own-words", [PAY, PRICE, END], [["付款", PAY, PAY2], ["调价", PRICE, "7.1 乙方调整服务价格的，应当经甲方书面同意。"]], [{ anchor: PAY, proposed_text: PAY2 }]);
  await t.write("7.1", "7.1 服务价格在合同期内不变。");
  assert.deepEqual(await t.state("调价"), ["proposed", "changed"]);
  await t.decide("调价", "accept");
  assert.deepEqual([await t.state("调价"), (await t.text())[2]], [["accepted", "changed"], "7.1 服务价格在合同期内不变。"]);
  await t.decide("调价", "reset");
  await t.decide("调价", "reject");
  assert.deepEqual([await t.state("调价"), (await t.text())[2]], [["rejected", "changed"], "7.1 服务价格在合同期内不变。"]);
});

test("两条缺失的条款接在同一段后面：写进去还是原来的先后", { timeout: 60_000 }, async () => {
  const A = "9.2 双方对商业秘密负有保密义务，期限为三年。";
  const B = "9.3 任何一方不得将本合同权利义务转让给第三方。";
  const cards: Card[] = [["付款", PAY, PAY2], ["保密", END, A, { kind: "missing", searched_terms: ["保密"] }], ["转让", END, B, { kind: "missing", searched_terms: ["转让"] }]];
  for (const order of [["保密", "转让"], ["转让", "保密"]]) {
    const t = await setup(`order-${order[0] === "保密"}`, [PAY, END], cards, [{ anchor: PAY, proposed_text: PAY2 }]);
    for (const x of order) await t.decide(x, "accept");
    assert.deepEqual((await t.text()).slice(2), [END, A, B], order.join());
  }
});

test("追问还没做完，上一稿从哪里都不能动；先在工作台定的，做完再照进去", { timeout: 90_000 }, async () => {
  const t = await setup("follow", [PAY, CHECK, END], [["付款", PAY, PAY2], ["验收", CHECK, CHECK2]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }]);
  const word = Buffer.from((await tk.inv("artifacts.download", { artifact_version_id: t.art })).data_base64, "base64");
  const next = t.task("follow-2", t.run.rid);
  const pg = await t.page();
  assert.deepEqual([pg.editable, pg.writing], [false, next.rid]);
  await assert.rejects(tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "replace", block: pg.blocks[1].key, text: "3.2 甲方应于三十日内付款。" }] }), /还没做完这件事/);
  await assert.rejects(tk.inv("imports.open", { artifact_version_id: t.art, filename: "改好的.docx", data_base64: word.toString("base64"), base_version_id: t.art }), /还没做完这件事/);
  await assert.rejects(tk.inv("drafts.choose", { artifact_version_id: t.art }), /还没做完这件事/);
  // 工作台照样能先定，不动稿子
  await t.decide("验收", "reject");
  assert.deepEqual(await t.state("验收"), ["rejected", null]);
  // 追问只答了话、没有出新稿：做完以后照进去
  next.end();
  const done = await t.page();
  assert.deepEqual([done.editable, done.carried], [true, 1]);
  assert.deepEqual([(await t.text())[2], await t.state("验收")], [CHECK, ["rejected", "kept"]]);
  // 别的事项、另起的任务不受影响
  const other = t.task("not-follow");
  assert.equal((await t.page()).editable, true);
  other.end();
});

test("新一稿里没有律师上一稿写的字：页面说出来，助手交稿时也当场看到；写回来了就不说", { timeout: 90_000 }, async () => {
  const MINE = "3.2 甲方应于验收合格后三十日内付款，逾期部分按日计息。";
  const patches = [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }];
  const t = await setup("lost", [PAY, CHECK, END], [["付款", PAY, PAY2], ["验收", CHECK, CHECK2]], patches);
  await t.settle("3.2", "reject");
  await t.settle("4.1", "reject");
  await t.write("3.2", MINE);
  t.art = (await tk.inv("drafts.commit", { artifact_version_id: t.art })).artifact_version_id;
  const next = t.task("lost-2", t.run.rid);
  const r = await next.call("docx.revise", { document_version_id: t.D, patches });
  assert.deepEqual(r.lawyer_edits_missing?.places, [`他写成：${MINE}`], "只退回了助手的改动、没写字的那一条不算");
  assert.match(r.lawyer_edits_missing.note, /他写的补回去/);
  next.end();
  t.art = r.revision.artifact_version_id;
  const pg = await t.page();
  assert.deepEqual([pg.lost.version, pg.lost.items], [2, [{ text: MINE, back: false }]]);
  const again = t.task("lost-3", next.rid);
  const fixed = await again.call("docx.revise", { document_version_id: t.D, patches: [{ anchor: PAY, proposed_text: MINE }, patches[1]!] });
  assert.equal(fixed.lawyer_edits_missing, undefined);
  again.end();
  t.art = fixed.revision.artifact_version_id;
  assert.equal((await t.page()).lost, undefined);
});

test("第二轮往来：默认和对方发回来的那一份比，对方自己改的不标成我方改的；我们加的标识行不算对方加的", { timeout: 120_000 }, async () => {
  await tk.inv("doc_style.set", { letterhead: "auto", redline_author: "云溪律师事务所" });
  const COURT = "8.1 协商不成的，提交乙方所在地有管辖权的人民法院诉讼解决。";
  const t = await setup("round2", [PAY, CHECK, COURT], [["付款", PAY, PAY2], ["验收", CHECK, CHECK2]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }]);
  const sign = async () => {
    for (const c of (await tk.inv("signoff.view", { artifact_version_id: t.art })).confirm) await tk.inv("signoff.confirm", { artifact_version_id: t.art, item: c.item, state: c.state, action: "confirm" });
    await t.merge();
    await tk.inv("review.submit", { artifact_version_id: t.art });
    await tk.inv("review.approve", { artifact_version_id: t.art, decision: "approved", expected_sha256: tk.kernel.db.get<any>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [t.art]).sha256 });
  };
  await t.decide("付款", "accept");
  await t.decide("验收", "accept");
  await sign();
  assert.equal((await tk.inv("external.view", { artifact_version_id: t.art })).default_baseline, t.D, "第一轮和对方原稿比");
  await tk.inv("external.export", { artifact_version_id: t.art, form: "clean" });
  const sent = Buffer.from((await tk.inv("external.preview", { artifact_version_id: t.art, form: "clean" })).data_base64, "base64");
  assert.ok(projectDocx(sent).blocks.some((b) => b.text === "本文件含人工智能生成内容"));
  const back = editBlockText(sent, projectDocx(sent).blocks.findIndex((b) => b.text === COURT), "8.1 协商不成的，提交云溪仲裁委员会仲裁解决。", { author: "对方律师" });
  const options = { who: { name: "对方律师" } };
  const im = await tk.inv("imports.open", { artifact_version_id: t.art, filename: "对方回稿.docx", external: true, data_base64: back.toString("base64"), base_version_id: t.art, options });
  t.art = (await tk.inv("imports.apply", { import_id: im.import_id, options, seen: (im.plan?.look ?? []).map((l: any) => l.id) })).artifact_version_id;
  const theirs = (await t.page()).blocks.flatMap((b: any) => b.changes.map((c: any) => [c.origin, c.after]));
  assert.deepEqual(theirs, [["external", "云溪仲裁委员会仲裁"]]);
  const returned = t.art;
  await t.settle("8.1", "accept");
  await t.write("4.1", "4.1 甲方应在收到通知后十日内完成验收。");
  await sign();
  const v = await tk.inv("external.view", { artifact_version_id: t.art });
  assert.equal(v.default_baseline, returned);
  assert.equal(v.baselines.find((b: any) => b.artifact_version_id === returned).returned, "对方回稿.docx");
  const red = projectDocx(Buffer.from((await tk.inv("external.preview", { artifact_version_id: t.art, form: "redline", baseline: v.default_baseline })).data_base64, "base64"));
  assert.deepEqual(red.blocks.filter((b) => b.changes.length > 0).map((b) => b.text), ["4.1 甲方应在收到通知后十日内完成验收。"], "只标我方这一轮改的");
});
