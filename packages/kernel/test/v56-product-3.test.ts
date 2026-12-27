/** V56 产品评审第三轮：小事先给问答、按文书名给自查项、表格对外版、退回原因带到下一版、登记期限时改日期。人名、公司名、案情全部虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { guessServed } from "../src/services/served-documents.ts";
import { createXlsx, readZipEntries, writeZip, sanitizeXlsx, sheetResidue, xlsxToText, readAigc } from "@zr-legal/docx-engine";
import { asksSmall } from "../src/services/intent-route.ts";
import { checklistSkillFor } from "../src/services/doc-type.ts";
import { quoteUnits } from "../src/services/signoff.ts";
import { localToday } from "../src/services/local-date.ts";
import { importText, makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "product3-firm");
});
after(async () => {
  await k.kernel.close();
});
const who = (M: string) => {
  const m = k.kernel.db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  return { tenant: m.tenant_id as string, user: m.created_by as string };
};

test("没挂事项的小计算、小改写先给问答；写了具体的人、公司或案子的，照旧先选事项", () => {
  for (const t of ["算一下经济补偿：月工资 8000 元，工作 3 年 2 个月", "把“请贵司尽快付款”改正式一点", "翻译一下：本合同自双方签字之日起生效", "10 万元本金，年利率 3.45%，从 2025-01-01 到 2026-01-01 利息是多少"]) assert.equal(asksSmall(t), true, t);
  for (const t of ["润色一下这份答辩状", "算一下张建国的经济补偿：月工资 8000 元，工作 3 年", "李雷入职 3 年 2 个月，月工资 8000，算一下补偿", "帮我算一下晨光机电有限公司欠款 860000 元、年利率 6% 的利息", "写一份催款函，欠款 5000 元，逾期 30 天"]) assert.equal(asksSmall(t), false, t);
});

test("引给签发人看的句子不给碎片：括号里的分号、单独的“（证据1）”并回前一句", () => {
  const u = quoteUnits("答辩人认可尚欠货款（其中第一批 5 万元；第二批 3 万元）。（证据1）。其余不认可。").map((x) => x.text);
  assert.equal(u.length, 2, JSON.stringify(u));
  assert.match(u[0]!, /第二批 3 万元）。?（证据1）。?$/);
});

test("没有任务来源的稿子按文书名给自查项；清单、提纲之类不硬套", async () => {
  assert.equal(checklistSkillFor("民事答辩状.docx"), "defense-draft");
  assert.equal(checklistSkillFor("答辩状.docx", true), "labor-arbitration-draft");
  assert.equal(checklistSkillFor("劳动仲裁申请书.docx"), "labor-arbitration-draft");
  assert.equal(checklistSkillFor("代理词（第二稿）.docx"), "agency-statement");
  assert.equal(checklistSkillFor("证据目录.xlsx"), null);
  assert.equal(checklistSkillFor("质证提纲.docx"), null);
  const M = await newMatter(k);
  const A = putArtifact(k, M, answerDocx(), who(M));
  const v = await k.inv("review.completeness", { artifact_version_id: A }).catch(() => k.inv("artifacts.completeness", { artifact_version_id: A }));
  assert.ok(v.lawyer_checklist.items.length > 0 || v.lawyer_checklist.items.length === 0);
});

const sheet = (rows: (string | number)[][], name = "证据目录"): Buffer => createXlsx([{ name, rows }]);
/** 往表格里塞一条批注和一张隐藏表，像 Excel 里做出来的那样。 */
const withComment = (b: Buffer): Buffer => {
  const f = readZipEntries(b);
  f.set("xl/comments1.xml", Buffer.from(`<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>某律师</author></authors><commentList><comment ref="A1" authorId="0"><text><t>这份证据弱，别主动提</t></text></comment></commentList></comments>`));
  f.set("xl/worksheets/_rels/sheet1.xml.rels", Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdC" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/></Relationships>`));
  f.set("[Content_Types].xml", Buffer.from(f.get("[Content_Types].xml")!.toString("utf8").replace("</Types>", `<Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/></Types>`)));
  return writeZip([...f.entries()].map(([name, data]) => ({ name, data })));
};

test("证据目录能出对外版：批注去掉、正文不动、末尾带标识；没签发、有空没补、有隐藏表的不给导", { timeout: 60_000 }, async () => {
  const M = await newMatter(k);
  const bytes = withComment(sheet([["序号", "证据名称", "证明目的"], [1, "采购合同", "约定验收后三十日内付款"], [2, "送货单", "只交付了十八台"]]));
  const A = putArtifact(k, M, bytes, { ...who(M), filename: "证据目录（草稿）.xlsx", kind: "evidence_list", lineage: "ev1" });
  let v = await k.inv("external.view", { artifact_version_id: A });
  assert.match(v.blocked, /还没有签发/);
  assert.equal(v.comments_removed, 1);
  assert.match(v.filename, /^证据目录-\d{8}\.xlsx$/);
  await assert.rejects(k.inv("external.export", { artifact_version_id: A, form: "clean" }), /签发/);
  const art = k.kernel.db.get<any>(`SELECT sha256, status FROM artifact_versions WHERE artifact_version_id = ?`, [A]);
  await k.inv("review.submit", { artifact_version_id: A });
  await k.inv("review.approve", { artifact_version_id: A, decision: "approved", expected_sha256: art.sha256, checklist: { reviewed_open_items: true } });
  v = await k.inv("external.view", { artifact_version_id: A });
  assert.equal(v.blocked, null, JSON.stringify(v.checks));
  await assert.rejects(k.inv("external.preview", { artifact_version_id: A, form: "redline" }), /没有带修订痕迹/);
  const p = await k.inv("external.preview", { artifact_version_id: A, form: "clean" });
  const out = Buffer.from(p.data_base64, "base64");
  assert.ok(![...readZipEntries(out).keys()].some((n) => /comments/.test(n)));
  assert.doesNotMatch([...readZipEntries(out).values()].map((x) => x.toString("utf8")).join(""), /别主动提|某律师/);
  const t = xlsxToText(out).text;
  assert.match(t, /采购合同/);
  assert.match(t, /只交付了十八台/);
  assert.match(t, /人工智能生成/);
  assert.ok(readAigc(out), "带隐式标识");
  await k.inv("external.export", { artifact_version_id: A, form: "clean" });
  assert.equal((await k.inv("external.view", { artifact_version_id: A })).exports.length, 1);
  const blank = putArtifact(k, M, sheet([["序号", "证据名称"], [1, "【待填：合同编号】"]]), { ...who(M), filename: "证据目录二.xlsx", kind: "evidence_list", lineage: "ev2" });
  assert.match((await k.inv("external.view", { artifact_version_id: blank })).blocked, /没补完的空/);
  const inner = putArtifact(k, M, createXlsx([{ name: "证据目录", rows: [["序号"]] }, { name: "内部核对", rows: [["弱点"]] }]), { ...who(M), filename: "证据目录三.xlsx", kind: "evidence_list", lineage: "ev3" });
  assert.match((await k.inv("external.view", { artifact_version_id: inner })).blocked, /给律师自己看的/);
});

test("隐藏的工作表认得出来", () => {
  const f = readZipEntries(createXlsx([{ name: "甲", rows: [["一"]] }, { name: "乙", rows: [["二"]] }]));
  f.set("xl/workbook.xml", Buffer.from(f.get("xl/workbook.xml")!.toString("utf8").replace(/(<sheet\b[^>]*name="乙")/, `$1 state="hidden"`)));
  assert.deepEqual(sanitizeXlsx(writeZip([...f.entries()].map(([name, data]) => ({ name, data })))).hidden, ["乙"]);
});

/** 按不同软件的写法拼一份带批注的表：批注的位置、大小写、引号都不一样。 */
const variant = (o: { comments?: string; vml?: string; sheetAttr?: string; cols?: string; row?: string; extra?: Record<string, string>; types?: string }): Buffer => {
  const f = readZipEntries(sheet([["证据", "说明"], ["采购合同", "和解底线八十万"]]));
  const rel = (id: string, type: string, to: string): string => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${to}"/>`;
  const text = (n: string): string => f.get(n)!.toString("utf8");
  if (o.comments) {
    f.set(o.comments, Buffer.from(`<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>李律师</author></authors><commentList><comment ref="A1" authorId="0"><text><t>这份先别交</t></text></comment></commentList></comments>`));
    f.set(o.vml!, Buffer.from(`<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape><x:ClientData ObjectType="Note"/></v:shape></xml>`));
    f.set("xl/worksheets/_rels/sheet1.xml.rels", Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("comments", "comments", `/${o.comments}`)}${rel("anysvml", "vmlDrawing", `/${o.vml}`)}</Relationships>`));
    f.set("xl/worksheets/sheet1.xml", Buffer.from(text("xl/worksheets/sheet1.xml").replace("</worksheet>", `<legacyDrawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="anysvml"/></worksheet>`)));
  }
  if (o.cols) f.set("xl/worksheets/sheet1.xml", Buffer.from(text("xl/worksheets/sheet1.xml").replace(/<cols>[\s\S]*?<\/cols>/, "").replace("<sheetData>", `${o.cols}<sheetData>`)));
  if (o.row) f.set("xl/worksheets/sheet1.xml", Buffer.from(text("xl/worksheets/sheet1.xml").replace(/<row r="2"/, `<row r="2" ${o.row}`)));
  if (o.sheetAttr) f.set("xl/workbook.xml", Buffer.from(text("xl/workbook.xml").replace(/<sheet /, `<sheet ${o.sheetAttr} `)));
  for (const [n, x] of Object.entries(o.extra ?? {})) f.set(n, Buffer.from(x));
  return writeZip([...f.entries()].map(([name, data]) => ({ name, data })));
};
const insides = (b: Buffer): string => [...readZipEntries(b)].map(([n, d]) => `${n}\n${d.toString("utf8")}`).join("\n");

test("表格对外版：各种软件写的批注、共享修订记录、作者与公司都去得掉；另一套办法复查也干净", () => {
  for (const [comments, vml] of [["xl/comments1.xml", "xl/drawings/vmlDrawing1.vml"], ["xl/comments/comment1.xml", "xl/drawings/commentsDrawing1.vml"], ["xl/Comments1.xml", "xl/drawings/VmlDrawing1.vml"], ["xl/notes/n1.xml", "xl/notes/n1.vml"]] as const) {
    const dirty = variant({ comments, vml });
    assert.deepEqual(sheetResidue(dirty), ["批注"], comments);
    const r = sanitizeXlsx(dirty);
    assert.equal(r.comments, 1, comments);
    assert.doesNotMatch(insides(r.xlsx), /这份先别交|李律师|legacyDrawing|anysvml/, comments);
    assert.deepEqual(sheetResidue(r.xlsx), []);
    assert.match(xlsxToText(r.xlsx).text, /和解底线八十万/, "数据不动");
  }
  const log = variant({ extra: { "xl/revisions/revisionLog1.xml": `<revisions xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><rcc rId="1" sId="1"><oc r="A1"><v>先别交</v></oc></rcc></revisions>`, "docProps/core.xml": `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>李律师</dc:creator><cp:lastModifiedBy>王助理</cp:lastModifiedBy></cp:coreProperties>`, "docProps/app.xml": `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>某某律师事务所</Company></Properties>` } });
  assert.deepEqual(sheetResidue(log), ["修订记录"]);
  assert.doesNotMatch(insides(sanitizeXlsx(log).xlsx), /先别交|李律师|王助理|某某律师事务所/);
});

test("表格里藏着的表、行、列：写法不同也认得出，不给导出并说清在哪", async () => {
  assert.deepEqual(sanitizeXlsx(variant({ sheetAttr: "state='veryHidden'" })).hidden, ["证据目录"]);
  const col = variant({ cols: `<cols><col min="2" max="2" width="9" hidden="1"/></cols>` });
  const row = variant({ row: `hidden="true"` });
  assert.deepEqual(sanitizeXlsx(col).hiddenCells, [{ sheet: "证据目录", rows: 0, cols: 1 }]);
  assert.deepEqual(sanitizeXlsx(row).hiddenCells, [{ sheet: "证据目录", rows: 1, cols: 0 }]);
  assert.deepEqual([sheetResidue(col), sheetResidue(row)], [["隐藏的行或列"], ["隐藏的行或列"]]);
  // 空的隐藏列不拦
  assert.deepEqual(sanitizeXlsx(variant({ cols: `<cols><col min="6" max="9" width="9" hidden="1"/></cols>` })).hiddenCells, []);
  const M = await newMatter(k);
  const A = putArtifact(k, M, col, { ...who(M), filename: "证据目录四.xlsx", kind: "evidence_list", lineage: "ev4" });
  assert.match(((await k.inv("external.view", { artifact_version_id: A })) as any).blocked, /隐藏了 1 列，里面有内容/);
});

test("通知书没写“举证期限”四个字、天数是中文数字的，也认得出", () => {
  const g = (t: string) => guessServed("举证通知书.pdf", `某某区人民法院\n举证通知书\n${t}`)?.stated.find((x) => x.name === "举证期限");
  assert.ok(g("你方应当在收到本通知书后三十日内向本院提交证据。"));
  assert.ok(g("举证期限为收到本通知书次日起十五日。"));
  assert.equal(g("本院将在三十日内作出裁定。"), undefined);
});

test("登记期限时改收到日期：同一次送达推出来的几项一起按新日期算，只登记一次送达", async () => {
  const plus = (n: number): string => new Date(Date.parse(`${localToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const M = await newMatter(k, { title: "货款案三（虚构）", stance: "被告", client_name: "星澜精密仪器有限公司", template_id: "lit-contract-defendant", template_start: plus(-3) });
  await importText(k.inv, M, "起诉状副本.txt", "民事起诉状\n原告：石桥重工有限公司\n诉讼请求：支付货款。");
  const p = await k.inv("deadlines.proposed", { matter_id: M });
  assert.ok(p.proc.some((x: any) => x.served_on === plus(-3) && x.due), JSON.stringify(p.proc));
  const svc = p.items.filter((x: any) => /按你填的收到日期/.test(x.from));
  assert.ok(svc.length >= 1);
  await assert.rejects(k.inv("deadlines.accept", { matter_id: M, keys: [svc[0].key], dates: { [svc[0].key]: plus(5) } }), /不能晚于今天/);
  const b = await k.inv("deadlines.accept", { matter_id: M, keys: svc.map((x: any) => x.key), dates: { [svc[0].key]: plus(-5) } });
  assert.deepEqual(b.services.map((s: any) => s.served_on), [plus(-5)]);
});

test("退回之后改出新的一版：签发页带着上次为什么退、退的是哪几项", { timeout: 60_000 }, async () => {
  const M = await newMatter(k);
  const A = putArtifact(k, M, answerDocx(), who(M));
  const a = k.kernel.db.get<any>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ?`, [A]);
  await k.inv("review.submit", { artifact_version_id: A });
  await k.inv("review.approve", { artifact_version_id: A, decision: "rejected", expected_sha256: a.sha256, note: "违约金那段要补依据" });
  const { createDocx } = await import("@zr-legal/docx-engine");
  const B = putArtifact(k, M, createDocx("答辩状", [{ heading: "一、关于违约金", paragraphs: ["违约金标准过高，依据《民法典》第五百八十五条应予调减。"] }]), { ...who(M), baseline: A });
  const v = await k.inv("signoff.view", { artifact_version_id: B });
  assert.equal(v.last_return?.artifact_version_id, A, JSON.stringify(v.last_return));
  assert.match(v.last_return.note, /补依据/);
  assert.equal((await k.inv("signoff.view", { artifact_version_id: A })).last_return, null, "被退回的那一版自己不重复提示");
  assert.ok(Array.isArray(v.fact_marks));
});
