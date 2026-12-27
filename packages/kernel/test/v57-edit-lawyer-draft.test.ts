/**
 * V57 第八轮界面评审必改 2：律师自己改过一处、存成新的一版，之后的追问照样能改这份稿子。
 * 以前 docx.edit_draft 见到律师改过的版本一律退回，还说“有待逐处确认的修订”——其实一处都没有，两轮追问全白跑。
 * 现在：换回真名写、带修订痕迹、律师没处理的修订原样留着；和他自己刚改的字叠在一起时，先把他自己那处并进正文再写。人名公司名全部虚构。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Agent, fetch } from "undici";
import { openXlsx, patchXlsx, projectDocx, readZipEntries, writeZip } from "@zr-legal/docx-engine";
import { importText, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { blockWith, newMatter } from "./v55-helpers.ts";
import { mintTaskToken } from "../src/identity.ts";
import { AI_REVISION_AUTHOR } from "../src/services/structured-patch.ts";

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({ ZR_TOKENIZE: "1" }, "edit-lawyer-draft");
});
after(() => tk.kernel.close());

async function agentFor(mid: string, label: string, followupOf?: string) {
  const live = liveTaskIdentity(tk, mid, label);
  if (followupOf) tk.kernel.db.run(`UPDATE runs SET input_snapshot = ? WHERE run_id = ?`, [JSON.stringify({ followup_of: followupOf }), live.rid]);
  const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
  const agent = new Agent({ connect: { socketPath: tk.kernel.pipePath } });
  const call = async (name: string, args: unknown): Promise<any> => {
    const r = (await fetch("http://tools.kwl/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      dispatcher: agent,
    }).then((x) => x.json())) as any;
    assert.equal(r.result?.isError, false, `${name}: ${JSON.stringify(r).slice(0, 600)}`);
    return r.result.structuredContent;
  };
  /** 助手做完了：稿子才能动 */
  const end = () => tk.kernel.db.run(`UPDATE runs SET status = 'succeeded' WHERE run_id = ?`, [live.rid]);
  return { live, call, end, close: () => agent.close() };
}
const bytesOf = (id: string): Buffer => tk.kernel.blobs.read(tk.kernel.db.get<{ u: string }>(`SELECT storage_uri AS u FROM artifact_versions WHERE artifact_version_id = ?`, [id])!.u);

/** 第一轮出稿 → 律师改一处、存成新的一版。返回律师那一版的编号。 */
async function lawyerVersion(M: string, first: Awaited<ReturnType<typeof agentFor>>, title: string) {
  const d = await first.call("docx.render_report", {
    title,
    sections: [
      { heading: "一、欠款情况", paragraphs: ["贵司尚欠我方绿植养护费52,000元，经办人欧阳明远已签字确认。", "请贵司收到本函后五日内付清。", "收款账户开户银行为【待填】。"] },
      { heading: "二、其他", paragraphs: ["望贵司及时处理，以免讼累。"] },
    ],
  });
  first.end();
  let p = await tk.inv("drafts.open", { artifact_version_id: d.artifact_version_id });
  const bank = blockWith(p, "开户银行");
  p = (await tk.inv("drafts.edit", { artifact_version_id: d.artifact_version_id, rev: 0, ops: [{ op: "replace", block: bank.key, text: "收款账户开户银行为云溪银行东棠支行。" }] })).page;
  const made = await tk.inv("drafts.commit", { artifact_version_id: d.artifact_version_id });
  const id = made.artifact_version_id ?? made.saved?.artifact_version_id;
  assert.ok(id, JSON.stringify(made).slice(0, 300));
  return id as string;
}

test("AI 把同一段拆成几片改的：整段一起接受；跨了段的照旧一处一处来", async () => {
  const M = await newMatter(tk);
  const r1 = await agentFor(M, "p1");
  const mine = await lawyerVersion(M, r1, "催收函");
  const r2 = await agentFor(M, "p2", r1.live.rid);
  const got = await r2.call("docx.edit_draft", { artifact_version_id: mine, patches: [{ anchor: "绿植养护费", proposed_text: "养护费" }, { anchor: "已签字确认", proposed_text: "已确认" }, { anchor: "五日内付清", proposed_text: "七日内付清" }] });
  r2.end();
  const p = await tk.inv("drafts.open", { artifact_version_id: got.artifact_version_id });
  const ai = (t: string): any[] => blockWith(p, t).changes.filter((c: any) => c.origin === "ai");
  const [one, two] = [ai("经办人"), ai("本函后")];
  assert.ok(one.length >= 2 && two.length >= 1, JSON.stringify([one, two]).slice(0, 400));
  const take = (l: any[]) => tk.inv("drafts.resolve", { artifact_version_id: got.artifact_version_id, rev: p.rev ?? 0, decisions: l.map((c) => ({ id: c.id, action: "accept" })) });
  await assert.rejects(take([...one, ...two]), (e: any) => e.detail.reason === "one_by_one");
  const q = (await take(one)).page;
  assert.match(blockWith(q, "经办人").text, /养护费52,000元.*已确认/);
  assert.equal(blockWith(q, "经办人").changes.filter((c: any) => c.origin === "ai").length, 0);
  assert.ok(blockWith(q, "本函后").changes.length >= 1, "别的段落没动");
  r1.close();
  r2.close();
});

test("律师改过一处再追问：照样改得动，带修订痕迹，真名在文件里、改动能逐处接受", async () => {
  const M = await newMatter(tk);
  const r1 = await agentFor(M, "r1");
  const mine = await lawyerVersion(M, r1, "催款律师函");
  const r2 = await agentFor(M, "r2", r1.live.rid);
  const got = await r2.call("docx.edit_draft", {
    artifact_version_id: mine,
    patches: [
      { anchor: "五日内", proposed_text: "七日内" },
      { anchor: "望贵司及时处理，以免讼累。", proposed_text: "" },
      { anchor: "开户银行为云溪银行东棠支行", proposed_text: "开户银行为云溪银行东棠支行，户名见附件" },
      { anchor: "二、其他", proposed_text: "本函附对账单一份。\n另附送货签收单。", insert_after: true },
    ],
  });
  assert.equal(got.status, "applied", JSON.stringify(got).slice(0, 500));
  assert.match(got.tracked, /逐处接受或拒绝/);
  assert.notEqual(got.artifact_version_id, mine);
  r2.end();
  const p = await tk.inv("drafts.open", { artifact_version_id: got.artifact_version_id });
  assert.match(blockWith(p, "收到本函").text, /七日内付清/);
  assert.match(blockWith(p, "开户银行").text, /东棠支行，户名见附件。/);
  assert.ok(p.blocks.some((b: any) => b.text === "另附送货签收单。"));
  // 真名形态：文件里是真名，没有代号
  const texts = projectDocx(bytesOf(got.artifact_version_id)).blocks;
  assert.ok(texts.some((b) => b.text.includes("欧阳明远")));
  assert.ok(!texts.some((b) => /〔[^〕]*·[^〕]*〕/.test(b.text)), "文件里不能留代号");
  // 助手的几处都记在助手名下，等律师处理；律师自己填的银行还在
  const changes = texts.flatMap((b) => b.changes);
  assert.ok(changes.filter((c) => c.author === AI_REVISION_AUTHOR).length >= 4, JSON.stringify(changes));
  // 改期限那处拒绝掉，就回到律师那一版的“五日内”
  const five = blockWith(p, "收到本函").changes[0];
  const back = (await tk.inv("drafts.resolve", { artifact_version_id: got.artifact_version_id, rev: p.rev ?? 0, decisions: [{ id: five.id, action: "reject" }] })).page;
  assert.match(blockWith(back, "收到本函").text, /五日内付清/);
  await Promise.all([r1.close(), r2.close()]);
});

test("新文字里带人名代号的，写进文件前换回真名；同一处叠着交两条的只写一条", async () => {
  const M = await newMatter(tk);
  const seen = "〔自然人·TQ3B7K〕";
  tk.kernel.db.run(`INSERT INTO matter_tokens (matter_id, token, category, value, normalized, source) VALUES (?,?,?,?,?,?)`, [M, seen, "person", "欧阳明远", "欧阳明远", "recognizer"]);
  const r1 = await agentFor(M, "r1");
  const mine = await lawyerVersion(M, r1, "对账函");
  const r2 = await agentFor(M, "r2", r1.live.rid);
  const named = await r2.call("docx.edit_draft", { artifact_version_id: mine, patches: [{ anchor: `${seen}已签字确认`, proposed_text: `${seen}已于2026年10月9日签字确认` }] });
  assert.equal(named.status, "applied", JSON.stringify(named).slice(0, 500));
  assert.match(projectDocx(bytesOf(named.artifact_version_id)).blocks.find((x) => x.text.includes("签字确认"))!.text, /欧阳明远已于2026年10月9日签字确认/);
  const twice = await r2.call("docx.edit_draft", { artifact_version_id: named.artifact_version_id, patches: [{ anchor: "请贵司收到本函后五日内付清", proposed_text: "请贵司收到本函后十日内付清" }, { anchor: "五日内付清", proposed_text: "七日内付清" }] });
  assert.equal(twice.status, "partial", JSON.stringify(twice).slice(0, 400));
  assert.equal(twice.conflicts[0].reason, "overlap");
  // 接着改自己上一次留下的：合成一处，不是改上叠改
  const again = await r2.call("docx.edit_draft", { artifact_version_id: twice.artifact_version_id, patches: [{ anchor: "日内付清", proposed_text: "日内一次付清" }] });
  const b = projectDocx(bytesOf(again.artifact_version_id)).blocks.find((x) => x.text.includes("收到本函"))!;
  assert.match(b.base, /五日内付清/);
  assert.match(b.text, /日内一次付清/);
  await Promise.all([r1.close(), r2.close()]);
});

test("律师改过的表格：只换点到的几格，他填的真名、数字、公式都在；代号不进文件；公式格、删行如实退回，不叫整份重做", async () => {
  const M = await newMatter(tk);
  const seen = "〔自然人·TQ3B7K〕";
  tk.kernel.db.run(`INSERT INTO matter_tokens (matter_id, token, category, value, normalized, source) VALUES (?,?,?,?,?,?)`, [M, seen, "person", "欧阳明远", "欧阳明远", "recognizer"]);
  const r1 = await agentFor(M, "t1");
  const made = await r1.call("xlsx.render_table", { title: "付款明细", sheets: [{ name: "明细", columns: ["期次", "经办人", "备注"], rows: [["首期款", seen, "已付"], ["二期款", seen, "未付"]] }] });
  // 律师在编辑器里填了几格、存成新的一版（真名形态）
  const mine = patchXlsx(bytesOf(made.artifact_version_id), [{ sheet: "明细", row: 1, col: 1, value: "欧阳明远" }, { sheet: "明细", row: 2, col: 1, value: "欧阳明远" }, { sheet: "明细", row: 2, col: 2, value: "对方说月底付，欧阳明远口头答应" }]);
  const handSaved = (bytes: Buffer, from: string): string => {
    const db = tk.kernel.db;
    const p = db.get<any>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [from]);
    const put = tk.kernel.blobs.put(bytes, M);
    const row = { ...p, artifact_version_id: `artv_hand${Math.random().toString(36).slice(2, 10)}`, version: p.version + 1, baseline_id: from, sha256: put.sha256, storage_uri: put.storage_uri, manifest: JSON.stringify({ draft: { form: "original", authors: {} } }) };
    db.run(`INSERT INTO artifact_versions (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row) as any[]);
    return row.artifact_version_id;
  };
  const v2 = handSaved(mine, made.artifact_version_id);
  const r2 = await agentFor(M, "t2", r1.live.rid);
  const got = await r2.call("xlsx.edit_cells", {
    artifact_version_id: v2,
    edits: [{ sheet: "明细", row: 1, column: "备注", row_key: "首期款", value: `已付，经办人${seen}有回单` }, { sheet: "明细", row: 2, column: "备注", row_key: "首期款", value: "写错行" }],
    append_rows: [{ sheet: "明细", rows: [["三期款", seen, null]] }],
    delete_rows: [{ sheet: "明细", rows: [1] }],
  });
  assert.equal(got.status, "partial", JSON.stringify(got).slice(0, 600));
  assert.equal(got.rejected.length, 2);
  assert.match(JSON.stringify(got.rejected), /含它的是第 1 行[\s\S]*请律师在表格里删/);
  assert.equal(got.changed[0].before, "已付");
  const [s] = openXlsx(bytesOf(got.artifact_version_id))!;
  assert.deepEqual(s!.rows.slice(1), [["首期款", "欧阳明远", "已付，经办人欧阳明远有回单"], ["二期款", "欧阳明远", "对方说月底付，欧阳明远口头答应"], ["三期款", "欧阳明远"]]);
  // 律师在表头上面加过一行标题、又写了合计公式：行号仍从表头下面数；公式格与要重算的数退回
  const titled = writeZip([...readZipEntries(bytesOf(got.artifact_version_id))].map(([name, data]) => ({
    name,
    data: /sheet1\.xml$/.test(name)
      ? Buffer.from(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>付款明细（截至年底）</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>期次</t></is></c><c r="B2" t="inlineStr"><is><t>金额</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>首期款</t></is></c><c r="B3"><v>100</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>合计</t></is></c><c r="B4"><f>SUM(B3:B3)</f><v>100</v></c></row></sheetData></worksheet>`)
      : data,
  })));
  const v4 = handSaved(titled, got.artifact_version_id);
  const more = await r2.call("xlsx.edit_cells", { artifact_version_id: v4, edits: [{ sheet: "明细", row: 1, column: "期次", row_key: "首期款", value: "首期款（含税）" }, { sheet: "明细", row: 1, column: "金额", row_key: "首期款", value: 200 }, { sheet: "明细", row: 2, column: "金额", row_key: "合计", value: 200 }] });
  assert.deepEqual(more.changed, [{ where: "“明细”第 1 行·期次", before: "首期款", after: "首期款（含税）" }]);
  assert.match(more.rejected[0].reason, /一起重算/);
  assert.match(more.rejected[1].reason, /公式算出来的/);
  assert.equal(openXlsx(bytesOf(more.artifact_version_id))![0]!.rows[2]![0], "首期款（含税）");
  assert.equal(JSON.parse(tk.kernel.db.get<any>(`SELECT manifest AS m FROM artifact_versions WHERE artifact_version_id = ?`, [got.artifact_version_id]).m).draft.form, "original");
  await Promise.all([r1.close(), r2.close()]);
});
