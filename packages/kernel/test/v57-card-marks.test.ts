/**
 * 审查意见和修订稿是一件事（V57 产品负责人评审“应当改”第 13 条：助手交了全改好的修订稿，任务页又请律师在工作台逐条定一遍，
 * 同一批意见要处理两遍、不知道哪份算数。D-1203 起）。
 * - 在工作台定一条，修订稿里那一处跟着定；在修订稿里定了，工作台跟着变；撤回也一样；
 * - 任务还没结束时定过的，打开修订稿时照进去；任务结束以后的事不会被当成“先前定过的”再照一遍；
 * - 修订稿里没写的那条，接受后补进去；存成新一版以后不能从工作台撤回，说明去哪里改；
 * - 只动自己那几处：同一段里别的意见、对方的修订、没列成意见的改动都不跟着定，状态也不靠整段像不像猜（第二十六轮，D-1231 起）。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createStyledDocx, projectDocx, readZipEntries, writeZip, xlsxToText } from "@zr-legal/docx-engine";
import { importBytes, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { mintTaskToken } from "../src/identity.ts";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const p = (t: string) => ({ kind: "p" as const, runs: [{ text: t }] });
const PAY = "3.2 甲方应于本合同签订之日起五个工作日内一次性向乙方支付全部服务费用。";
const CHECK = "4.1 甲方应在收到通知后三日内完成验收；逾期未提出书面异议的，视为验收合格。";
const COURT = "8.1 协商不成的，提交乙方所在地有管辖权的人民法院诉讼解决。";
const LATE = "5.1 乙方迟延交付的，每逾期一日支付合同总价万分之一的违约金。";
const PAY2 = "3.2 甲方应于验收合格后十个工作日内向乙方支付服务费用。";
const CHECK2 = "4.1 甲方应在收到通知后十五个工作日内完成验收，以书面确认为准。";
const COURT2 = "8.1 协商不成的，提交甲方住所地有管辖权的人民法院诉讼解决。";
const KEEP = "8.2 双方对合作中知悉的对方商业秘密负有保密义务，期限为合同终止后三年。";

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "card-marks");
});
after(() => tk.kernel.close());

/** 建一件审查：四条意见 + 一条缺失；助手出了修订稿（第五条没写进去）。early = 任务还没结束时先定的。 */
async function setup(label: string, early?: (cards: Map<string, string>, mid: string) => Promise<void>) {
  const { Agent, fetch } = await import("undici");
  const { matter } = await tk.inv("matters.create", { title: `技术服务合同 ${label}`, stance: "委托方", consent_status: "agreed", key_dates: { analysis_as_of: "2026-10-28" } });
  const mid = matter.matter_id as string;
  const doc = await importBytes(tk.inv, mid, "技术服务合同.docx", createStyledDocx([{ kind: "title", text: "技术服务合同" }, p(PAY), p(CHECK), p(LATE), p(COURT)], undefined, null, { mark: false }), DOCX);
  const live = liveTaskIdentity(tk, mid, label);
  const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
  const agent = new Agent({ connect: { socketPath: tk.kernel.pipePath } });
  const call = async (name: string, args: unknown) => {
    const r = (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), dispatcher: agent }).then((x) => x.json())) as any;
    assert.equal(r.result?.isError, false, JSON.stringify(r).slice(0, 600));
    return r.result.structuredContent;
  };
  const D = doc.document_version_id;
  const card = (clause_ref: string, anchor_text: string, suggestion: string, extra = {}) => ({ clause_ref, anchor_text, suggestion, severity: "mid", category: "legal", nature: "should", issue: `${clause_ref}对我方不利`, ...extra });
  await call("riskcards.submit", { document_version_id: D, cards: [card("第3.2条", PAY, PAY2, { fallback: "3.2 甲方分两期付款，每期各付一半。" }), card("第4.1条", CHECK, CHECK2), card("第5.1条", LATE, "5.1 乙方迟延交付的，每逾期一日支付合同总价千分之一的违约金。"), card("第8.1条", COURT, COURT2), card("保密", COURT, KEEP, { kind: "missing", searched_terms: ["保密"] })] });
  const list = () => tk.inv("riskcards.list", { matter_id: mid, document_version_id: D });
  const ids = new Map<string, string>((await list()).cards.map((c: any) => [c.clause_ref, c.card_id]));
  await early?.(ids, mid);
  const out = await call("docx.revise", { document_version_id: D, patches: [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }, { anchor: COURT, proposed_text: COURT2 }, { anchor: COURT, insert_after: true, proposed_text: KEEP }] });
  assert.equal(out.status, "applied", JSON.stringify(out));
  await agent.close();
  const art = out.revision.artifact_version_id as string;
  assert.equal((await list()).linked, undefined, "任务还没结束：工作台照旧先定，不改修订稿");
  tk.kernel.db.run(`UPDATE runs SET status = 'succeeded', updated_at = ? WHERE run_id = ?`, [new Date().toISOString(), live.rid]);
  const state = async () => new Map<string, any>((await list()).cards.map((c: any) => [c.clause_ref, c]));
  const decide = (ref: string, decision: string, extra = {}) => tk.inv("riskcards.decide", { matter_id: mid, card_id: ids.get(ref), decision, ...extra });
  const page = () => tk.inv("drafts.open", { artifact_version_id: art });
  const text = async () => ((await page()).blocks as any[]).map((b) => b.text).join("\n");
  return { mid, art, list, state, decide, page, text, ids };
}

test("工作台定一条，修订稿那一处跟着定；修订稿里定了，工作台跟着变", { timeout: 60_000 }, async () => {
  const t = await setup("both");
  const s0 = await t.state();
  assert.deepEqual([...s0.values()].map((c) => [c.clause_ref, c.status, c.in_revision?.state]), [["第3.2条", "proposed", "open"], ["第4.1条", "proposed", "open"], ["第5.1条", "proposed", "absent"], ["第8.1条", "proposed", "open"], ["保密", "proposed", "open"]]);
  assert.equal((await t.list()).linked[0].artifact_version_id, t.art);

  // 接受、拒绝
  await t.decide("第4.1条", "accept");
  await t.decide("第8.1条", "reject");
  const blocks = (await t.page()).blocks as any[];
  const of = (x: string) => blocks.find((b) => b.text.startsWith(x));
  assert.equal(of("4.1").text, CHECK2);
  assert.equal(of("8.1").text, COURT, "拒绝的退回原文");
  assert.equal(of("8.1").changes?.length ?? 0, 0);
  assert.ok(of("3.2").changes.length > 0, "没定的还是待定");
  let s = await t.state();
  assert.equal(s.get("第4.1条").status, "accepted");
  assert.equal(s.get("第8.1条").status, "rejected");
  assert.equal(s.get("保密").status, "proposed", "旁边加的那条没有跟着被定掉");
  assert.equal((await t.list()).progress.decided, 2);
  // 签发页和稿子页数的一样：都按我手里这份草稿；没存成版本照样不能签
  const left = blocks.reduce((n, b) => n + (b.changes?.length ?? 0), 0);
  const sb = (await tk.inv("signoff.view", { artifact_version_id: t.art })).blockers;
  assert.deepEqual([sb.find((b: any) => b.code === "pending_changes").count, sb.some((b: any) => b.code === "unsaved")], [left, true]);

  // 已经定过的不能再定一次；撤回以后两边都回到待定
  await assert.rejects(t.decide("第4.1条", "reject"), /已经定过/);
  await t.decide("第4.1条", "reset");
  await t.decide("第8.1条", "reset");
  s = await t.state();
  assert.deepEqual([s.get("第4.1条").status, s.get("第8.1条").status], ["proposed", "proposed"]);
  assert.ok((await t.page()).blocks.find((b: any) => b.text === COURT2).changes.length > 0);

  // 改成律师自己的写法、改用可退让一级、修订稿没写的那条
  await t.decide("第4.1条", "modify", { final_text: "4.1 甲方应在收到通知后三十日内完成验收。" });
  await t.decide("第3.2条", "accept", { level: "fallback" });
  await t.decide("第5.1条", "accept");
  const now = await t.text();
  assert.match(now, /4\.1 甲方应在收到通知后三十日内完成验收。/);
  assert.match(now, /3\.2 甲方分两期付款，每期各付一半。/);
  assert.match(now, /千分之一的违约金/);
  s = await t.state();
  assert.deepEqual(["第4.1条", "第3.2条", "第5.1条"].map((k) => s.get(k).status), ["modified", "accepted", "accepted"]);

  // 在修订稿里定
  const pg = await t.page();
  const court = pg.blocks.find((b: any) => b.text === COURT2);
  await tk.inv("drafts.resolve", { artifact_version_id: t.art, rev: pg.rev, decisions: court.changes.map((c: any) => ({ id: c.id, action: "reject" })) });
  assert.equal((await t.state()).get("第8.1条").status, "rejected");

  // 批量接受要一条一条来；存成新一版以后，从工作台撤回要说明去哪里改
  await assert.rejects(tk.inv("riskcards.decide_batch", { matter_id: t.mid, card_ids: [t.ids.get("保密")], action: "accept" }), /一条一条定/);
  const saved = await tk.inv("drafts.commit", { artifact_version_id: t.art });
  assert.ok(saved.artifact_version_id && saved.artifact_version_id !== t.art, JSON.stringify(saved).slice(0, 200));
  s = await t.state();
  assert.deepEqual(["第3.2条", "第4.1条", "第5.1条", "第8.1条", "保密"].map((k) => s.get(k).status), ["accepted", "modified", "accepted", "rejected", "proposed"]);
  assert.equal(s.get("第8.1条").in_revision.undo, false);
  await assert.rejects(t.decide("第8.1条", "reset"), /到修订稿里定这一处/);
});

test("任务还没结束时定过的，打开修订稿时照进去；只照一次，之后的事不会被它盖掉", { timeout: 60_000 }, async () => {
  const t = await setup("early", async (ids, mid) => {
    await tk.inv("riskcards.decide", { matter_id: mid, card_id: ids.get("第4.1条"), decision: "accept" });
    await tk.inv("riskcards.decide", { matter_id: mid, card_id: ids.get("第8.1条"), decision: "reject" });
  });
  const before = await t.list();
  assert.equal(before.early, 2);
  assert.equal(before.progress.decided, 2, "还没照进去之前，不先退成待处理");
  const pg = await t.page();
  assert.equal(pg.carried, 2);
  assert.equal(pg.blocks.find((b: any) => b.text.startsWith("8.1")).text, COURT);
  assert.equal((await t.list()).early, 0);
  // 律师反悔：在修订稿里把这一稿的改动全放弃，不再自动照进去
  await tk.inv("drafts.discard", { artifact_version_id: t.art });
  const again = await t.page();
  assert.equal(again.carried ?? 0, 0, "放弃过一次的不再照进去");
});

test("归档读到的是修订稿里定的结果", { timeout: 60_000 }, async () => {
  const t = await setup("file");
  const pg = await t.page();
  const b = pg.blocks.find((x: any) => x.text === CHECK2);
  await tk.inv("drafts.resolve", { artifact_version_id: t.art, rev: pg.rev, decisions: b.changes.map((c: any) => ({ id: c.id, action: "reject" })) });
  assert.equal(tk.kernel.db.get<{ status: string }>(`SELECT status FROM risk_cards WHERE card_id = ?`, [t.ids.get("第4.1条")!])!.status, "proposed");
  await tk.inv("matters.archive", { matter_id: t.mid });
  assert.equal(tk.kernel.db.get<{ status: string }>(`SELECT status FROM risk_cards WHERE card_id = ?`, [t.ids.get("第4.1条")!])!.status, "rejected");
});

type Card = [ref: string, anchor: string, suggestion: string, extra?: Record<string, unknown>];
/** 随便几段、几条意见、几处修改的一件审查。 */
async function small(label: string, paras: string[] | Buffer, cards: Card[], patches: Record<string, unknown>[], early?: (t: { decide: (ref: string, decision: string, extra?: object) => Promise<any> }) => Promise<void>) {
  const { Agent, fetch } = await import("undici");
  const { matter } = await tk.inv("matters.create", { title: `技术服务合同 ${label}`, stance: "委托方", consent_status: "agreed", key_dates: { analysis_as_of: "2026-10-28" } });
  const mid = matter.matter_id as string;
  const bytes = Buffer.isBuffer(paras) ? paras : createStyledDocx([{ kind: "title", text: "技术服务合同" }, ...paras.map(p)], undefined, null, { mark: false });
  const D = (await importBytes(tk.inv, mid, "技术服务合同.docx", bytes, DOCX)).document_version_id;
  const live = liveTaskIdentity(tk, mid, label);
  const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
  const agent = new Agent({ connect: { socketPath: tk.kernel.pipePath } });
  const call = async (name: string, args: unknown) => {
    const r = (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), dispatcher: agent }).then((x) => x.json())) as any;
    assert.equal(r.result?.isError, false, JSON.stringify(r).slice(0, 600));
    return r.result.structuredContent;
  };
  await call("riskcards.submit", { document_version_id: D, cards: cards.map(([clause_ref, anchor_text, suggestion, extra]) => ({ clause_ref, anchor_text, suggestion, severity: "mid", category: "legal", nature: "should", issue: `${clause_ref}对我方不利`, ...extra })) });
  const list = () => tk.inv("riskcards.list", { matter_id: mid, document_version_id: D });
  const ids = new Map<string, string>((await list()).cards.map((c: any) => [c.clause_ref, c.card_id]));
  const decide = (ref: string, decision: string, extra = {}) => tk.inv("riskcards.decide", { matter_id: mid, card_id: ids.get(ref), decision, ...extra });
  await early?.({ decide });
  const out = await call("docx.revise", { document_version_id: D, patches });
  assert.equal(out.status, "applied", JSON.stringify(out));
  await agent.close();
  tk.kernel.db.run(`UPDATE runs SET status = 'succeeded', updated_at = ? WHERE run_id = ?`, [new Date().toISOString(), live.rid]);
  const art = out.revision.artifact_version_id as string;
  const page = () => tk.inv("drafts.open", { artifact_version_id: art });
  return {
    mid, D, art, ids, list, decide, page,
    text: async () => ((await page()).blocks as any[]).map((b) => b.text as string),
    left: async (n: number) => (((await page()).blocks as any[])[n].changes ?? []).map((c: any) => [c.origin, c.before, c.after]),
    /** 每条意见：状态/修订稿里的样子 */
    state: async () => Object.fromEntries((await list()).cards.map((c: any) => [c.clause_ref, `${c.status}/${c.in_revision?.state}`])),
    mark: async (ref: string) => (await list()).cards.find((c: any) => c.clause_ref === ref),
  };
}
const TWO = "4.1 甲方应在收到通知后三日内完成验收；逾期未提出书面异议的，视为验收合格。";
const TWO2 = "4.1 甲方应在收到通知后十五日内完成验收；逾期未提出书面异议的，乙方应当再次书面催告。";
const HALVES: Card[] = [["验收期限", "甲方应在收到通知后三日内完成验收", "甲方应在收到通知后十五日内完成验收"], ["视为合格", "逾期未提出书面异议的，视为验收合格", "逾期未提出书面异议的，乙方应当再次书面催告"]];

test("同一段里两处修改各归各的意见：接受、拒绝、撤回、存成新版、归档、导出的意见表都不串", { timeout: 60_000 }, async () => {
  const t = await small("two", [PAY, TWO], HALVES, [{ anchor: TWO, proposed_text: TWO2 }]);
  await t.decide("验收期限", "accept");
  assert.deepEqual(await t.state(), { 验收期限: "accepted/taken", 视为合格: "proposed/open" });
  assert.deepEqual(await t.left(2), [["ai", "视为验收合格", "乙方应当再次书面催告"]], "没定的那处还待定");
  await t.decide("视为合格", "reject");
  assert.deepEqual(await t.state(), { 验收期限: "accepted/taken", 视为合格: "rejected/kept" });
  assert.equal((await t.text())[2], "4.1 甲方应在收到通知后十五日内完成验收；逾期未提出书面异议的，视为验收合格。");
  await t.decide("验收期限", "reset");
  assert.deepEqual(await t.state(), { 验收期限: "proposed/open", 视为合格: "rejected/kept" }, "撤回一条，另一条的决定还在");
  await t.decide("验收期限", "reject");
  await t.decide("视为合格", "reset");
  await t.decide("视为合格", "accept");
  const { artifact_version_id: table } = await tk.inv("riskcards.export_table", { matter_id: t.mid, document_version_id: t.D });
  const sheet = xlsxToText(Buffer.from((await tk.inv("artifacts.download", { artifact_version_id: table })).data_base64, "base64")).text;
  assert.match(sheet, /拒绝[\s\S]*接受/, "意见表照修订稿里定的写");
  // 存成新版以后靠取舍记录认，归档写回卡片的也是这个
  await tk.inv("drafts.commit", { artifact_version_id: t.art });
  assert.deepEqual(await t.state(), { 验收期限: "rejected/kept", 视为合格: "accepted/taken" });
  await tk.inv("matters.archive", { matter_id: t.mid });
  const db = tk.kernel.db.all<{ clause_ref: string; status: string }>(`SELECT clause_ref, status FROM risk_cards WHERE matter_id = ? ORDER BY seq`, [t.mid]);
  assert.deepEqual(db.map((c) => c.status), ["rejected", "accepted"]);
});

test("对方留在同一段里的修订、没列成意见的改动，不跟着这条意见一起被接受", { timeout: 60_000 }, async () => {
  const t = await small("unlisted", [PAY, TWO], HALVES.slice(0, 1), [{ anchor: TWO, proposed_text: TWO2 }]);
  await t.decide("验收期限", "accept");
  assert.deepEqual(await t.left(2), [["ai", "视为验收合格", "乙方应当再次书面催告"]], "没列成意见的那处仍待定，签发前会提示");

  const z = readZipEntries(createStyledDocx([{ kind: "title", text: "技术服务合同" }, p(TWO)], undefined, null, { mark: false }));
  const xml = z.get("word/document.xml")!.toString("utf8");
  const at = xml.indexOf("视为验收合格。");
  assert.ok(at > 0);
  const end = xml.indexOf("</w:r>", at) + 6;
  z.set("word/document.xml", Buffer.from(`${xml.slice(0, end)}<w:ins w:id="901" w:author="对方律师" w:date="2026-10-20T00:00:00Z"><w:r><w:t>乙方不承担任何责任。</w:t></w:r></w:ins>${xml.slice(end)}`));
  const u = await small("theirs", writeZip([...z].map(([name, data]) => ({ name, data }))), HALVES.slice(0, 1), [{ anchor: "甲方应在收到通知后三日内完成验收", proposed_text: "甲方应在收到通知后十五日内完成验收" }]);
  const other = (x: string[][]) => x.filter((c) => c[0] === "external").map((c) => c[2]);
  assert.deepEqual(other(await u.left(1)), ["乙方不承担任何责任。"], "对方的修订带进来了");
  await u.decide("验收期限", "accept");
  assert.deepEqual(other(await u.left(1)), ["乙方不承担任何责任。"], "对方加的那句仍待定");
  await u.decide("验收期限", "reset");
  await u.decide("验收期限", "reject");
  assert.deepEqual(other(await u.left(1)), ["乙方不承担任何责任。"]);
});

test("修订稿没写的那条：任务中先接受的写进去；放弃以后写明“还没有”，能再写、能撤回，不会写两遍", { timeout: 60_000 }, async () => {
  const more = "5.1 乙方迟延交付的，每逾期一日支付合同总价千分之一的违约金。";
  const t = await small("absent", [PAY, LATE], [["付款", PAY, PAY2], ["违约", LATE, more]], [{ anchor: PAY, proposed_text: PAY2 }], (x) => x.decide("违约", "accept"));
  assert.equal((await t.list()).early, 1);
  assert.equal((await t.page()).carried, 1);
  assert.equal((await t.text())[2], more);
  assert.deepEqual(await t.state(), { 付款: "proposed/open", 违约: "accepted/taken" });
  await assert.rejects(t.decide("违约", "accept"), /已经定过/);
  await tk.inv("drafts.discard", { artifact_version_id: t.art });
  let c = await t.mark("违约");
  assert.deepEqual([c.status, c.in_revision.state, c.in_revision.unwritten, c.in_revision.undo], ["accepted", "absent", true, true]);
  // 签发页也要说：接受了、稿子里没有
  assert.match(JSON.stringify(await tk.inv("signoff.view", { artifact_version_id: t.art })), /1 条审查意见你接受了，修订稿里还没有/);
  await t.decide("违约", "accept");
  await t.decide("违约", "reset");
  assert.equal((await t.text())[2], LATE, "撤回以后回到原文");
  c = await t.mark("违约");
  assert.deepEqual([c.status, c.in_revision.unwritten ?? false], ["proposed", false]);
});

test("任务刚结束、工作台没刷新就接着定一条：先前定的照进去，不退成待处理，写过的字还在", { timeout: 60_000 }, async () => {
  const mine = "4.1 甲方应在收到通知后三十日内完成验收。";
  const t = await small("late", [PAY, CHECK, COURT], [["付款", PAY, PAY2], ["验收", CHECK, CHECK2], ["管辖", COURT, COURT2]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }, { anchor: COURT, proposed_text: COURT2 }], async (x) => {
    await x.decide("验收", "modify", { final_text: mine });
    await x.decide("管辖", "reject");
  });
  await t.decide("付款", "accept");
  assert.deepEqual(await t.state(), { 付款: "accepted/taken", 验收: "modified/taken", 管辖: "rejected/kept" });
  assert.deepEqual((await t.text()).slice(1), [PAY2, mine, COURT]);
});

test("写不进去的说明是哪一条、为什么；律师写过的字留着，卡片上看得到", { timeout: 60_000 }, async () => {
  const mine = "4.1 甲方应在三十日内完成验收。";
  const both = `${CHECK}\n${COURT}`;
  const t = await small("left", [PAY, CHECK, COURT], [["付款", PAY, "3.2 甲方应于验收合格后三十日内付款。"], ["验收", both, `${CHECK2}\n${COURT}`]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }], async (x) => {
    await x.decide("付款", "accept");
    await x.decide("验收", "modify", { final_text: mine });
  });
  const pg = await t.page();
  assert.equal(pg.carried, 0);
  assert.deepEqual(pg.carried_left.map((x: any) => [x.name, x.why]), [["付款", "修订稿里写的和你接受的不一样"], ["验收", "这一条跨了几段，不能从这里写进修订稿"]]);
  await tk.inv("matters.archive", { matter_id: t.mid });
  const c = await t.mark("验收");
  assert.deepEqual([c.status, c.in_revision.before], ["proposed", { status: "modified", text: mine }]);
});

test("同一句话在两条里都有：写进条款号对的那一条；分不清的不写，说明原因", { timeout: 60_000 }, async () => {
  const L = "逾期付款的，应当按日支付万分之五的违约金";
  const X = `7.1 甲方${L}。`;
  const Y = `9.3 乙方退还款项${L}。`;
  const t = await small("same", [X, PAY, Y], [["第9.3条", L, "逾期付款的，应当按日支付万分之一的违约金"]], [{ anchor: PAY, proposed_text: PAY2 }]);
  await t.decide("第9.3条", "modify", { final_text: "逾期付款的，应当按日支付万分之二的违约金" });
  assert.deepEqual([(await t.text())[1], (await t.text())[3]], [X, "9.3 乙方退还款项逾期付款的，应当按日支付万分之二的违约金。"]);
  const u = await small("same2", [X, PAY, Y], [["违约金", L, "逾期付款的，应当按日支付万分之一的违约金"]], [{ anchor: PAY, proposed_text: PAY2 }]);
  await assert.rejects(u.decide("违约金", "accept"), /不止一处，拿不准是哪一处/);
  assert.deepEqual([(await u.text())[1], (await u.text())[3]], [X, Y]);
  assert.equal((await u.mark("违约金")).status, "proposed", "没写进去的不记成已接受");
});

test("两条意见对着同一处：写明会一起定；律师在修订稿里手改过的那句，从工作台不去动它", { timeout: 60_000 }, async () => {
  const t = await small("along", [PAY, CHECK], [["付款时间", PAY, PAY2], ["付款方式", PAY, PAY2], ["验收", CHECK, CHECK2]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }]);
  assert.deepEqual((await t.mark("付款时间")).in_revision.along, ["付款方式"]);
  await t.decide("付款时间", "accept");
  assert.deepEqual(await t.state(), { 付款时间: "accepted/taken", 付款方式: "accepted/taken", 验收: "proposed/open" });
  const pg = await t.page();
  const own = "4.1 甲方应在收到通知后十五个工作日内完成验收，以双方书面确认为准。";
  await tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "replace", block: pg.blocks[2].key, text: own }] });
  await assert.rejects(t.decide("验收", "reject"), /你在修订稿里改过这一句/);
  await assert.rejects(t.decide("验收", "modify", { final_text: "4.1 三十日内验收。" }), /你在修订稿里改过这一句/);
  assert.equal((await t.text())[2], own);
  assert.equal((await t.mark("验收")).status, "proposed");
});

test("首选条文有好几段：助手接着加在后面的几段也是这一条的；没写的补进去不重复条款号，改成自己的也能写几段", { timeout: 60_000 }, async () => {
  const more = "乙方逾期不配合验收的，视为验收不合格。";
  const t = await small("lines", [PAY, CHECK, COURT], [["付款", PAY.slice(4), `${PAY2}\n乙方应先开具等额发票。`], ["验收", CHECK.slice(4), `${CHECK}\n${more}`], ["管辖", COURT.slice(4), `${COURT2}\n败诉方承担律师费。`]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: PAY, insert_after: true, proposed_text: "乙方应先开具等额发票。" }, { anchor: CHECK, insert_after: true, proposed_text: more }]);
  assert.deepEqual(await t.state(), { 付款: "proposed/open", 验收: "proposed/open", 管辖: "proposed/absent" });
  assert.equal((await t.mark("付款")).in_revision.now, null, "和首选条文一样，不用另写");
  await t.decide("付款", "reject");
  assert.deepEqual((await t.text()).slice(1), [PAY, CHECK, more, COURT], "拒绝时连同加在后面的那段一起退回");
  await t.decide("付款", "reset");
  await t.decide("付款", "accept");
  await t.decide("验收", "accept");
  await t.decide("管辖", "accept");
  assert.deepEqual((await t.text()).slice(1), [PAY2, "乙方应先开具等额发票。", CHECK, more, COURT2, "败诉方承担律师费。"], "条款号不写两遍");
  assert.deepEqual(await t.state(), { 付款: "accepted/taken", 验收: "accepted/taken", 管辖: "accepted/taken" });
  await t.decide("管辖", "reset");
  assert.deepEqual((await t.text()).slice(5), [COURT]);
  await t.decide("付款", "reset");
  await t.decide("付款", "modify", { final_text: `${PAY2}\n乙方应先开具专用发票。` });
  assert.deepEqual((await t.text()).slice(1, 3), [PAY2, "乙方应先开具专用发票。"]);
  assert.equal((await t.state()).付款, "modified/taken");
});

test("发给对方的稿子默认和对方发来的原稿比：两处修改都标出来；全退回、和原稿一字不差的，不出“修改稿”", { timeout: 60_000 }, async () => {
  await tk.inv("doc_style.set", { letterhead: "auto", redline_author: "某某律师事务所" });
  const make = async (label: string, d1: string, d2: string) => {
    const t = await small(label, [PAY, CHECK, COURT], [["付款", PAY, PAY2], ["验收", CHECK, CHECK2]], [{ anchor: PAY, proposed_text: PAY2 }, { anchor: CHECK, proposed_text: CHECK2 }]);
    await t.decide("付款", d1);
    await t.decide("验收", d2);
    const s = await tk.inv("signoff.view", { artifact_version_id: t.art });
    for (const c of s.confirm) await tk.inv("signoff.confirm", { artifact_version_id: t.art, item: c.item, state: c.state, action: "confirm" });
    const saved = await tk.inv("signoff.prepare", { artifact_version_id: t.art });
    const id = (saved.artifact_version_id ?? t.art) as string;
    await tk.inv("review.submit", { artifact_version_id: id });
    const row = tk.kernel.db.get<{ sha256: string }>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [id])!;
    await tk.inv("review.approve", { artifact_version_id: id, decision: "approved", expected_sha256: row.sha256 });
    return { t, id, v: await tk.inv("external.view", { artifact_version_id: id }) };
  };
  const a = await make("ext-a", "accept", "accept");
  assert.deepEqual([a.v.baselines[0].source, a.v.default_baseline], ["技术服务合同.docx", a.t.D], "排在最前、默认选它");
  const red = projectDocx(Buffer.from((await tk.inv("external.preview", { artifact_version_id: a.id, form: "redline", baseline: a.v.default_baseline })).data_base64, "base64"));
  assert.deepEqual(red.blocks.filter((b) => b.changes.length > 0).map((b) => b.text.slice(0, 3)), ["3.2", "4.1"]);
  const b = await make("ext-b", "reject", "reject");
  const clean = projectDocx(Buffer.from((await tk.inv("external.preview", { artifact_version_id: b.id, form: "clean" })).data_base64, "base64"));
  assert.deepEqual(clean.blocks.map((x) => x.text).slice(1), [PAY, CHECK, COURT, "本文件含人工智能生成内容"], "全退回：除了末尾的标识，和对方原稿一字不差");
  await assert.rejects(tk.inv("external.preview", { artifact_version_id: b.id, form: "redline", baseline: b.v.default_baseline }), /和对方发来的原稿的文字一样，标不出修改/);
});
