/**
 * V57 架构第十七轮：在律师自己改过的稿子上接着改，有四处会悄悄出错。这里照评审人的做法各跑一遍。
 * N1 改了起算日，天数和违约金还是旧数；N2 律师填进表格的人名原样回给模型；N3 律师插过行，助手按旧行号写进了别人的行；
 * N4 修订稿里律师自己的修改被并进正文，对方看不出来改过。人名公司名全部虚构。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Agent, fetch } from "undici";
import { createDocx, editBlockText, openXlsx, patchXlsx, projectDocx, readZipEntries, writeZip, resolveChanges } from "@zr-legal/docx-engine";
import { liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";
import { mintTaskToken } from "../src/identity.ts";
import { applyOps, commitDraft } from "../src/services/doc-page.ts";
import { saveFromEditor } from "../src/services/editor-draft.ts";

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({ ZR_TOKENIZE: "1" }, "v57-arch17");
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
    assert.equal(r.result?.isError, false, JSON.stringify(r).slice(0, 600));
    return r.result.structuredContent;
  };
  return { live, call, close: () => agent.close() };
}
const bytesOf = (id: string): Buffer => tk.kernel.blobs.read(tk.kernel.db.get<{ u: string }>(`SELECT storage_uri AS u FROM artifact_versions WHERE artifact_version_id = ?`, [id])!.u);
const manifestOf = (id: string): any => JSON.parse(tk.kernel.db.get<{ m: string }>(`SELECT manifest AS m FROM artifact_versions WHERE artifact_version_id = ?`, [id])!.m);
/** 当作律师在编辑器里改过、存成的新一版（真名形态）。 */
function handSaved(M: string, bytes: Buffer, from: string, extra: object = {}): string {
  const db = tk.kernel.db;
  const p = db.get<any>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [from]);
  const put = tk.kernel.blobs.put(bytes, M);
  const row = { ...p, artifact_version_id: `artv_hand${Math.random().toString(36).slice(2, 10)}`, version: p.version + 1, baseline_id: from, sha256: put.sha256, storage_uri: put.storage_uri, manifest: JSON.stringify({ ...extra, draft: { form: "original", authors: {} } }) };
  db.run(`INSERT INTO artifact_versions (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row) as any[]);
  return row.artifact_version_id;
}

type C = string | number | { f: string; v: number } | { d: number } | { blankDate: true } | null;
/** 编辑器存出来的那种表：公式带算好的值，日期用日期样式，空行不写出来。 */
const sheetXml = (rows: C[][]): string => {
  const cell = (c: C, ref: string): string => {
    if (c === null) return "";
    if (typeof c === "string") return `<c r="${ref}" t="inlineStr"><is><t>${c}</t></is></c>`;
    if (typeof c === "number") return `<c r="${ref}"><v>${c}</v></c>`;
    if ("f" in c) return `<c r="${ref}"><f>${c.f}</f><v>${c.v}</v></c>`;
    return "d" in c ? `<c r="${ref}" s="1"><v>${c.d}</v></c>` : `<c r="${ref}" s="1"/>`;
  };
  const body = rows.map((r, i) => (r.length === 0 ? "" : `<row r="${i + 1}">${r.map((c, k) => cell(c, `${String.fromCharCode(65 + k)}${i + 1}`)).join("")}</row>`)).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
};
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const book = (sheets: { name: string; rows: C[][] }[]): Buffer =>
  writeZip([
    { name: "[Content_Types].xml", data: Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`) },
    { name: "xl/workbook.xml", data: Buffer.from(`<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((x, i) => `<sheet name="${x.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`) },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId99" Type="${REL}/styles" Target="styles.xml"/></Relationships>`) },
    { name: "xl/styles.xml", data: Buffer.from(`<styleSheet xmlns="${MAIN}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`) },
    ...sheets.map((x, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(sheetXml(x.rows)) })),
  ]);
const part = (id: string, n = 1): string => readZipEntries(bytesOf(id)).get(`xl/worksheets/sheet${n}.xml`)!.toString("utf8");
const rowsOf = (id: string, n = 0): unknown => openXlsx(bytesOf(id))![n]!.rows;
async function onTable(sheets: { name: string; rows: C[][] }[], extra: object = {}) {
  const M = await newMatter(tk);
  const r1 = await agentFor(M, "r1");
  const x = await r1.call("xlsx.render_table", { title: "明细表", sheets: [{ name: "占位", columns: ["甲", "乙"], rows: [["一", "二"]] }] });
  const id = handSaved(M, book(sheets), x.artifact_version_id, extra);
  const r2 = await agentFor(M, "r2", r1.live.rid);
  return { M, id, edit: (a: object) => r2.call("xlsx.edit_cells", { artifact_version_id: id, ...a }), call: r2.call, close: async () => void (await Promise.all([r1.close(), r2.close()])) };
}

test("N1 公式用到的格子一律退回：起算日、被 SUMIF 数的状态、整列引用、跨表引用；没被用到的照改", async () => {
  const a = await onTable([{ name: "违约金", rows: [["起算日", "截止日", "天数", "违约金", "备注"], [{ d: 46023 }, { d: 46053 }, { f: "B2-A2", v: 30 }, { f: "C2*100", v: 3000 }, "旧"]] }]);
  const g = await a.edit({ edits: [{ sheet: "违约金", row: 1, column: "起算日", row_key: "旧", value: "2026-01-11" }, { sheet: "违约金", row: 1, column: "备注", row_key: "旧", value: "新" }] });
  assert.equal(g.status, "partial");
  assert.match(g.rejected[0].reason, /有公式要用到/);
  assert.match(part(g.artifact_version_id), /<c r="A2" s="1"><v>46023<\/v>/);
  assert.equal(g.changed.length, 1);
  const b = await onTable([
    { name: "欠款", rows: [["批次", "状态", "金额"], ["一", "未付", 100], ["二", "未付", 200]] },
    { name: "汇总", rows: [["项", "数"], ["未付合计", { f: `SUMIF(欠款!B:B,"未付",欠款!C:C)`, v: 300 }]] },
  ]);
  const h = await b.edit({ edits: [{ sheet: "欠款", row: 1, column: "状态", row_key: "一", value: "已付" }], append_rows: [{ sheet: "欠款", rows: [["三", "未付", 300]] }] });
  assert.equal(h.status, "not_applied");
  assert.match(h.rejected[0].reason, /有公式要用到/);
  assert.match(h.rejected[1].reason, /别的工作表有公式要用到/);
  // 认不准引用的（名称、INDIRECT）当作每一格都用到
  const c = await onTable([{ name: "甲", rows: [["项", "数"], ["一", 1], ["合计", { f: "SUM(各项)", v: 1 }]] }]);
  assert.equal((await c.edit({ edits: [{ sheet: "甲", row: 1, column: "项", row_key: "一", value: "首项" }] })).status, "not_applied");
  await Promise.all([a.close(), b.close(), c.close()]);
});

test("N2 律师在编辑器里往表格里填的人名：存的时候就认出来；改到那一格，原来的字换成代号再给助手", async () => {
  const M = await newMatter(tk);
  const r1 = await agentFor(M, "r1");
  const x = await r1.call("xlsx.render_table", { title: "联系表", sheets: [{ name: "联系", columns: ["事项", "经办人", "备注"], rows: [["交货", "", "待定"], ["付款", "", "待定"]] }] });
  const uid = tk.kernel.identity.userId;
  const learned: string[] = [];
  const deps: any = { db: tk.kernel.db, blobs: tk.kernel.blobs, learn: (_mid: string, t: string[]) => void learned.push(...t) };
  const bytes = patchXlsx(bytesOf(x.artifact_version_id), [{ sheet: "联系", row: 2, col: 2, value: "联系人：欧阳明远，电话13800001111" }]);
  saveFromEditor(deps, { artifactVersionId: x.artifact_version_id, userId: uid, rev: 0, seen: "", bytes, authors: {} } as any);
  // 新填的那一格，加上连着列头的整张表（两个字的人名单独一格认不出来，隐私第七轮 M1）
  assert.equal(learned[0], "联系人：欧阳明远，电话13800001111");
  assert.match(learned[1]!, /^联系\n事项\t经办人\t备注\n/);
  const made: any = commitDraft(deps, x.artifact_version_id, uid);
  const r2 = await agentFor(M, "r2", r1.live.rid);
  const e = await r2.call("xlsx.edit_cells", { artifact_version_id: made.artifact_version_id ?? made.art.artifact_version_id, edits: [{ sheet: "联系", row: 2, column: "备注", row_key: "付款", value: "下周付" }] });
  assert.equal(e.changed.length, 1);
  assert.doesNotMatch(JSON.stringify(e), /欧阳明远|13800001111/);
  assert.match(e.changed[0].before, /〔自然人·/);
  await Promise.all([r1.close(), r2.close()]);
});

test("N3 行号要连着那一行的字一起认：没写退回并把各行列出来；律师插过行、同名行都认得清；空行不写", async () => {
  const a = await onTable([{ name: "清单", rows: [["项目", "意见"], ["律师加的一项", "主张"], ["甲项", "主张"], [], ["乙项", "放弃"], ["乙项", "待定"]] }]);
  const g = await a.edit({ edits: [
    { sheet: "清单", row: 2, column: "意见", value: "主张（经律师确认）" },
    { sheet: "清单", row: 2, column: "意见", row_key: "乙项", value: "主张" },
    { sheet: "清单", row: 3, column: "意见", row_key: "乙项", value: "主张" },
    { sheet: "清单", row: 4, column: "意见", row_key: "乙项", value: "主张" },
  ] });
  assert.equal(g.status, "not_applied");
  assert.match(g.rejected[0].reason, /每一格都要写 row_key[\s\S]*第 1 行“律师加的一项”[\s\S]*第 5 行“乙项”/);
  assert.match(g.rejected[1].reason, /第 4、5 行/);
  assert.match(g.rejected[2].reason, /是空行/);
  assert.match(g.rejected[3].reason, /不止一行/);
  assert.equal((await a.edit({ edits: [{ sheet: "清单", row: 4, column: "意见", row_key: "放弃", value: "主张" }] })).changed[0].where, "“清单”第 4 行·意见");
  await a.close();
});

test("N4 修订稿里律师自己改的地方一处都不并；其他稿子只并真正叠着的那一处，并说得出是哪一处", async () => {
  const M = await newMatter(tk);
  const id = tk.kernel.identity;
  const who = { tenant: id.tenantId, user: id.userId };
  const base = createDocx("采购合同", [{ heading: "第八条", paragraphs: ["乙方逾期交货的，按合同总价的百分之五支付违约金，甲方可以解除合同，并在十日内退还货款。"] }]);
  const i = projectDocx(base).blocks.findIndex((b) => b.text.includes("逾期交货"));
  const mine = editBlockText(base, i, "乙方逾期交货的，按合同总价的百分之十支付违约金，甲方可以解除合同，并在五日内退还货款。", { author: "测试律师" });
  const manifest = { draft: { form: "original", authors: { 测试律师: id.userId } } };
  const deps: any = { db: tk.kernel.db, blobs: tk.kernel.blobs };
  const run = (art: string, key: string, text: string) => applyOps(deps, { artifactVersionId: art, userId: id.userId, rev: null, reopen: true, by: "ai", ops: [{ op: "replace", block: key, text }] } as any);
  for (const kind of ["revision_draft", "agent_report"]) {
    const art = putArtifact(tk as any, M, mine, { ...who, kind, lineage: `n4-${kind}`, manifest } as any);
    const b = (await tk.inv("drafts.open", { artifact_version_id: art })).blocks.find((x: any) => x.text.includes("逾期交货"));
    const text = b.text.replace("百分之十支付", "百分之八计付");
    if (kind === "revision_draft") {
      assert.throws(() => run(art, b.key, text), (e: any) => e.code === "pending_change");
      continue;
    }
    const now = projectDocx(tk.kernel.blobs.read((run(art, b.key, text) as any).draft.storage_uri)).blocks[i]!;
    const own = now.changes.filter((c) => c.author === "测试律师");
    assert.deepEqual(own.map((c) => c.after), ["五"], "没叠着的那处（十日改五日）仍留着痕迹");
    assert.match(now.text, /百分之八计付违约金[\s\S]*五日内/);
  }
});

test("S1 末尾加一行，有一格写不进就整行都不写；S2 改过一次以后，事实对照表仍由系统照清单写", async () => {
  const M = await newMatter(tk);
  tk.kernel.db.run(`INSERT INTO matter_tokens (matter_id, token, category, value, normalized, source) VALUES (?,?,?,?,?,?)`, [M, "〔自然人·TQ3B7K〕", "person", "欧阳明远", "欧阳明远", "recognizer"]);
  const a = await onTable([{ name: "甲", rows: [["事项", "经办"], ["一", "旧"]] }]);
  const g = await a.edit({ append_rows: [{ sheet: "甲", rows: [["二", "〔自然人·ZZZZZZ〕"], ["三", "新"]] }] });
  assert.equal(g.status, "partial", JSON.stringify(g));
  assert.deepEqual(rowsOf(g.artifact_version_id), [["事项", "经办"], ["一", "旧"], ["三", "新"]]);
  const b = await onTable([{ name: "甲", rows: [["事项", "备注"], ["一", "旧"]] }], { tool: "xlsx.render_table", fact_sheet: "auto" });
  const h = await b.edit({ edits: [{ sheet: "甲", row: 1, column: "备注", row_key: "一", value: "新" }] });
  assert.equal(manifestOf(h.artifact_version_id).fact_sheet, "auto");
  await Promise.all([a.close(), b.close()]);
});

test("S3 律师在一段里用换行分开的几行（开户行、户名、账号），改其中几个字不拆段；新文字自己带换行才另起一段", async () => {
  const M = await newMatter(tk);
  const r1 = await agentFor(M, "r1");
  const d = await r1.call("docx.render_report", { title: "催款函", sections: [{ heading: "一、收款", paragraphs: ["开户行：云溪银行@@户名：东棠贸易行@@账号：1234567890", "请于五日内付清。"] }] });
  const soft = writeZip([...readZipEntries(bytesOf(d.artifact_version_id))].map(([name, data]) => ({
    name,
    data: name === "word/document.xml" ? Buffer.from(data.toString("utf8").replace(/<w:t([^>]*)>([^<]*@@[^<]*)<\/w:t>/g, (_m, _a, t: string) => t.split("@@").map((s) => `<w:t xml:space="preserve">${s}</w:t>`).join("<w:br/>"))) : data,
  })));
  const mine = handSaved(M, soft, d.artifact_version_id, manifestOf(d.artifact_version_id));
  const before = projectDocx(bytesOf(mine)).blocks.length;
  const r2 = await agentFor(M, "r2", r1.live.rid);
  const g = await r2.call("docx.edit_draft", { artifact_version_id: mine, patches: [{ anchor: "云溪银行", proposed_text: "云溪银行东棠支行" }] });
  const after = projectDocx(bytesOf(g.artifact_version_id)).blocks;
  assert.equal(after.length, before, "段数不变");
  const lines = "开户行：云溪银行东棠支行\n户名：东棠贸易行\n账号：1234567890";
  assert.equal(after.find((x) => x.text.includes("开户行"))!.text, lines, "两处换行都在");
  const taken = resolveChanges(bytesOf(g.artifact_version_id), after.flatMap((x) => x.changes).map((c) => ({ id: c.id, action: "accept" as const })));
  assert.equal(projectDocx(taken).blocks.find((x) => x.text.includes("开户行"))!.text, lines, "接受以后还是三行");
  const more = await r2.call("docx.edit_draft", { artifact_version_id: g.artifact_version_id, patches: [{ anchor: "请于五日内付清。", proposed_text: "请于五日内付清。\n逾期的，我方将提起诉讼。" }] });
  assert.equal(projectDocx(bytesOf(more.artifact_version_id)).blocks.length, before + 1);
  await Promise.all([r1.close(), r2.close()]);
});

test("S9 日期格里照日期存：中文写法、空着的日期格、末尾新加的行", async () => {
  const a = await onTable([{ name: "甲", rows: [["事项", "日期"], ["签约", { d: 46023 }], ["交货", { blankDate: true }]] }]);
  const g = await a.edit({ edits: [{ sheet: "甲", row: 1, column: "日期", row_key: "签约", value: "2026年3月1日" }, { sheet: "甲", row: 2, column: "日期", row_key: "交货", value: "2026/3/2" }], append_rows: [{ sheet: "甲", rows: [["验收", "2026-04-01"]] }] });
  assert.equal(g.status, "applied", JSON.stringify(g));
  assert.deepEqual(rowsOf(g.artifact_version_id), [["事项", "日期"], ["签约", "2026-03-01"], ["交货", "2026-03-02"], ["验收", "2026-04-01"]]);
  assert.doesNotMatch(part(g.artifact_version_id), /2026-0|3月/);
  await a.close();
});
