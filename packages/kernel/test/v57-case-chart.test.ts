/** V57 D-699：案件图示——来源核对、排版不重叠不出页、演示稿里是能拖的真形状、代号入库还原出库。人名、公司名全部虚构。 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { createPptx, readZipEntries, type Scene, type SceneBox } from "@zr-legal/docx-engine";
import { BlobStore } from "../src/blobs.ts";
import { KernelDb } from "../src/db.ts";
import { ahead, brief, claimStanding, courtTimeline, forCourt, gapText, PAGE, proofScenes, relationScenes, timelineScenes, undated, widthOf, wrap, type ChartParty, type ChartRelation } from "../src/services/case-chart.ts";
import { artifactText, checkArtifactCitations } from "../src/services/artifact-citations.ts";
import { ledgerEvents } from "../src/services/chart-ledger.ts";
import { restoreArtifactBytes } from "../src/services/export-restore.ts";
import { chartProblems, courtWatch, figuresIn, figureValue, type CaseChartInput, type ChartFacts } from "../src/tools/tools/case-chart.ts";
import { findTool, validateParams } from "../src/tools/registry.ts";

const repo = (r: string): string => fileURLToPath(new URL(`../../../${r}`, import.meta.url));
const LAWDB = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem });
const boxes = (s: Scene): SceneBox[] => s.items.filter((i): i is SceneBox => i.kind === "box");
const solid = (s: Scene): SceneBox[] => boxes(s).filter((b) => b.tone !== "none" && !b.id.startsWith("lg"));
const over = (a: SceneBox, b: SceneBox): boolean => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
/** 方块互不重叠、都在页内、字都放得进 */
function tidy(s: Scene): void {
  const bs = solid(s);
  bs.forEach((a, i) => bs.slice(i + 1).forEach((b) => assert.ok(!over(a, b), `${s.title}：${a.blocks[0]?.text} 压着 ${b.blocks[0]?.text}`)));
  for (const b of boxes(s)) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= s.w + 0.5 && b.y + b.h <= s.h + 0.5, `${s.title}：${b.blocks[0]?.text} 出了页`);
    if (b.tone !== "none") assert.ok(b.blocks.reduce((n, t) => n + t.lines.length * t.size * 1.32, 0) <= b.h + 0.5, `${b.blocks[0]?.text} 放不下`);
  }
}

test("折行：日期、数字、编号不拆开；标点不放行首，前括号不留在行尾", () => {
  const lines = wrap("借款 500 万元，2024-03-01，年利率 8%（RC-XS-2025-118）", 80, 10);
  assert.ok(lines.some((l) => l.includes("2024-03-01")), lines.join("|"));
  for (const l of lines) assert.ok(!/^[，。）]/.test(l) && !/（$/.test(l), l);
  assert.equal(wrap("甲".repeat(60), 100, 10, 2).at(-1)!.at(-1), "…");
});

test("折行：标点放不下就带着前一个字下去，不伸出格子", () => {
  const text = "证据偏弱：保证合同签署原件及签名真实性待核；必要时申请笔迹鉴定。";
  for (let w = 60; w < 260; w += 7) for (const l of wrap(text, w, 8.5)) assert.ok(widthOf(l, 8.5) <= w, `${w}：${l}`);
  assert.equal(wrap(text, 184, 8.5).join(""), text);
});

test("轴上写过的日期句子里不再写；说别的日期、说一段期间的不动", () => {
  assert.equal(undated("2025年9月12日，双方签订合同并付款", "2025-09-12"), "双方签订合同并付款");
  assert.equal(undated("石桥重工于2025年10月20日将设备送到", "2025-10-20"), "石桥重工将设备送到");
  assert.equal(undated("约定2025年9月12日至2025年12月31日交货", "2025-09-12"), "约定2025年9月12日至2025年12月31日交货");
  assert.equal(undated("双方于2025年9月16日付款", "2025-09-12"), "双方于2025年9月16日付款");
  assert.equal(undated("保证合同签订日期为2024年3月1日", "2024-03-01"), "保证合同签订日期为2024年3月1日", "去掉日期只剩半句的，原样留着");
  assert.match(brief(`双方签订设备买卖合同，约定总价一百三十五万元，分三期支付；${"第二期".repeat(20)}`), /分三期支付…$/);
});

test("时间轴：只知年月的排在当月最后；隔得久的写出来；只有一类时上下交错，两类时上下分开", () => {
  const e = (on: string, lane: 0 | 1 = 0) => ({ on, text: `${on} 发生的一件事，写得稍微长一点看看折行`, lane, tone: "plain" as const, source: "送货单 第 1 页" });
  const scenes = timelineScenes("甲案时间轴", "", ["暂无争议", "有争议"], ["2024-06", "2024-06-02", "2024-03-01", "2025-01-15", "2025-02-01"].map((d) => e(d)), []);
  const order = solid(scenes[0]!).map((b) => b.blocks[0]!.text.slice(0, 10).trim());
  assert.deepEqual(order.map((x) => x.replace(/ .*/, "")), ["2024-03-01", "2024-06-02", "2024-06", "2025-01-15", "2025-02-01"]);
  assert.ok(boxes(scenes[0]!).some((b) => /^隔 \d+ 个月$/.test(b.blocks[0]?.text ?? "")));
  const below = (x: Scene): boolean[] => { const axis = x.items.find((i) => i.kind === "dot")!.y; return solid(x).map((b) => b.y > axis); };
  assert.deepEqual(below(scenes[0]!), [false, true, false, true, false], "交错");
  const two = timelineScenes("甲案时间轴", "", ["暂无争议", "有争议"], [e("2024-01-01"), e("2024-02-01", 1), e("2024-03-01")], []);
  assert.deepEqual(below(two[0]!), [false, true, false]);
  const many = timelineScenes("甲案时间轴", "", ["暂无争议", "有争议"], Array.from({ length: 23 }, (_, i) => e(`2024-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`, (i % 3 === 0 ? 1 : 0) as 0 | 1)), []);
  [...scenes, ...two, ...many].forEach(tidy);
  // 二十来个节点一页排两三行，不摊成一页一行
  const calm = timelineScenes("甲案时间轴", "", ["暂无争议", "有争议"], Array.from({ length: 23 }, (_, i) => e(`2024-${String(Math.floor(i / 2) + 1).padStart(2, "0")}-${i % 2 ? "20" : "03"}`, (i === 17 ? 1 : 0) as 0 | 1)), []);
  calm.forEach(tidy);
  assert.equal(calm.length, 2);
  assert.ok(calm[0]!.items.filter((i) => i.kind === "line" && i.width === 1.5).length >= 2);
  // 还没到的日期画成虚线；有争议的照旧
  assert.deepEqual(ahead([e("2024-01-01"), e("2026-01-01"), { ...e("2026-01-02", 1), tone: "bad" }], "2025-06-01").map((v) => [v.tone, v.dashed ?? false]), [["plain", false], ["warn", true], ["bad", false]]);
  assert.equal(gapText("2024-01-01", "2024-02-01"), null);
  assert.equal(gapText("2022-01-01", "2024-03-01"), "隔 2 年 2 个月");
});

const party = (id: string, side: ChartParty["side"] = "third"): ChartParty => ({ id, name: `云州${id}投资管理有限公司`, role: "担保人", side });
const rel = (from: string, to: string, state: ChartRelation["state"] = "active"): ChartRelation => ({ from, to, text: "连带责任保证，保证期间三年", state, basis: "保证合同 第 2 页：“甲方承担连带责任”" });

test("关系图：互不压、不出页；连线粘在方块上；放不下时说放不下，不硬挤", () => {
  const small = relationScenes("甲案法律关系图", "", ["甲", "乙", "丙", "丁"].map((x) => party(x)), [rel("甲", "乙"), rel("乙", "丙", "disputed"), rel("丙", "甲", "ended"), rel("甲", "丁", "claimed")])!;
  small.forEach(tidy);
  assert.equal(small.at(-1)!.title, "各条关系的依据");
  assert.ok(boxes(small.at(-1)!).some((b) => /“甲方承担连带责任”/.test(b.blocks[1]?.text ?? "")));
  const ids = "甲乙丙丁戊己庚辛壬癸子丑寅卯";
  assert.equal(relationScenes("挤", "", [...ids].map((x) => party(x)), Array.from({ length: 20 }, (_, i) => rel(ids[i % 14]!, ids[(i * 5 + 3) % 14]!))), null);
  const xml = readZipEntries(createPptx("甲案", small)).get("ppt/slides/slide1.xml")!.toString("utf8");
  const have = new Set([...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]));
  const glued = [...xml.matchAll(/<a:(?:st|end)Cxn id="(\d+)"/g)].map((m) => m[1]);
  assert.ok(glued.length >= 8 && glued.every((x) => have.has(x)), "拖方块线跟着走");
  assert.equal((xml.match(/<a:tailEnd type="triangle"\/>/g) ?? []).length, 4, "每条关系一个箭头");
});

test("同样的图写出来的字节相同（没有生成时间）；控制字符、尖括号不会让文件打不开", () => {
  const s = relationScenes("甲\u0001<案>&", "", [party("甲"), party("乙")], [rel("甲", "乙")])!;
  const a = createPptx("甲\u0001<案>", s), b = createPptx("甲\u0001<案>", s);
  assert.ok(a.equals(b));
  const xml = readZipEntries(a).get("ppt/slides/slide1.xml")!.toString("utf8");
  assert.ok(!xml.includes("\u0001") && xml.includes("甲&lt;案&gt;&amp;"));
});

test("金额与比例：几种写法认成同一个数", () => {
  const f = figuresIn("甲方向乙方出借人民币伍佰万元整，年利率百分之八点五；已还 1,280,000.00 元，剩余 3.72万元。");
  for (const x of ["500万元", "5,000,000元", "8.5%", "128 万元", "37200元"]) assert.ok(f.has(figureValue(x)!), x);
  assert.ok(!f.has(figureValue("600万元")!));
  assert.ok(figuresIn("金额（万元）\n1280").has(figureValue("1280万元")!), "表头写单位的格子");
});

const FACTS: ChartFacts = {
  materials: ["借款合同.docx", "保证合同.pdf"],
  hasQuote: (m, q) => (m === "借款合同.docx" ? "甲方向乙方出借人民币伍佰万元，年利率百分之八" : "丙方承担连带责任保证").includes(q),
  hasFigure: (m, x) => figuresIn(m === "借款合同.docx" ? "伍佰万元，年利率百分之八" : "").has(figureValue(x) ?? ""),
  hasName: (n) => ["甲公司", "乙公司", "丙某"].includes(n),
};
const good: CaseChartInput = {
  chart: "relations",
  title: "借款案法律关系图",
  parties: [{ id: "a", name: "甲公司", side: "ours" }, { id: "b", name: "乙公司", side: "theirs" }],
  relations: [{ from: "a", to: "b", label: "借款 500 万元，年利率 8%", source: { document: "借款合同", quote: "甲方向乙方出借人民币伍佰万元" } }],
};
test("核对：来源、原话、金额、主体名有一处不对就说清楚是哪一处", () => {
  assert.deepEqual(chartProblems(good, FACTS), []);
  const bad = (o: Partial<CaseChartInput>): string => chartProblems({ ...good, ...o }, FACTS).join("；");
  const r = good.relations![0]!;
  assert.match(bad({ relations: [{ ...r, source: { document: "补充协议", quote: "甲方" } }] }), /不是本事项的材料/);
  assert.match(bad({ relations: [{ ...r, source: { document: "保证合同.pdf", quote: "甲方向乙方出借人民币伍佰万元" } }] }), /在《保证合同\.pdf》里逐字找不到/);
  assert.match(bad({ relations: [{ ...r, label: "借款 600 万元" }] }), /图上写了 600 万元，《借款合同\.docx》里没有这个数/);
  assert.match(bad({ parties: [good.parties![0]!, { id: "b", name: "乙集团", side: "theirs" }] }), /“乙集团”在本事项材料里没有出现过/);
  assert.match(bad({ parties: [...good.parties!, { id: "c", name: "丙某", side: "third" }] }), /“丙某”没有和任何人连上/);
  assert.match(bad({ relations: [{ ...r, to: "zz" }] }), /写主体的 id/);
  const same = { document: "保证合同", quote: "丙方承担连带责任保证" };
  const proof = (gap?: string): string => chartProblems({ chart: "proof", title: "证据关系图", claims: [{ side: "ours", text: "请求保证人承担责任", elements: [{ text: "保证成立", evidence: [same], gap: "缺原件" }, { text: "保证方式为连带", evidence: [same], ...(gap ? { gap } : {}) }] }] }, FACTS).join("；");
  assert.match(proof(), /第 1 个要件和第 1 项请求的第 2 个要件靠的是同一句材料.*强弱要一致/);
  assert.equal(proof("缺原件"), "");
  assert.match(chartProblems({ chart: "timeline", title: "x", events: [{ date: "2024年3月", event: "签约", source: r.source }] }, FACTS).join(), /YYYY-MM/);
});

test("工具入口：代号入库、下载还原；名字按真名量大小；改同一张图是新版本的数据；没有事实可画时说怎么办", () => {
  const dir = mkdtempSync(join(tmpdir(), "kwl-v57-chart-"));
  const db = new KernelDb(join(dir, "l.db"));
  db.migrate();
  db.run(`INSERT INTO tenants (tenant_id, name) VALUES ('ten_x','虚构律所')`);
  db.run(`INSERT INTO users (user_id, tenant_id, display_name) VALUES ('usr_x','ten_x','测试律师')`);
  db.run(`INSERT INTO matters (matter_id, tenant_id, title, stance, created_by) VALUES ('mat_x','ten_x','虚构事项','出借人','usr_x')`);
  db.run(`INSERT INTO document_versions (document_version_id, matter_id, tenant_id, filename, sha256, size_bytes, mime, storage_mode, storage_uri, uploaded_by) VALUES ('dv1','mat_x','ten_x','借款合同.docx','s',1,'x','import','blob://x','usr_x')`);
  db.run(`INSERT INTO parse_versions (parse_version_id, document_version_id, parser, parser_version, text_uri) VALUES ('p1','dv1','p','1','x')`);
  db.run(`INSERT INTO parse_texts (parse_version_id, content) VALUES ('p1', '林知远向云州澄岚融资租赁有限公司出借人民币伍佰万元，年利率百分之八。')`);
  const REAL: [string, string][] = [["林知远", "〔自然人·KX92PA〕"], ["云州澄岚融资租赁有限公司", "〔机构·7QM3ZD〕"]];
  const swap = (s: string, a: 0 | 1): string => REAL.reduce((t, p) => t.replaceAll(p[a], p[(1 - a) as 0 | 1]), s);
  const tokens = { tokenizer: () => ({ tokenize: (s: string) => ({ text: swap(s, 0) }) }), restore: (_: string, s: string) => ({ text: swap(s, 1), restored: 1, unknown: [] }) };
  const blobs = new BlobStore(join(dir, "blobs"));
  const ctx = { claims: { mid: "mat_x", tid: "ten_x", uid: "usr_x" }, db, blobs, tokens, work: () => ({ db, tenantId: "ten_x" }) } as unknown as Parameters<NonNullable<ReturnType<typeof findTool>>["invoke"]>[1];
  const tool = findTool("viz.case_chart")!;
  const input = {
    chart: "relations", title: "林知远借款案法律关系图",
    parties: [{ id: "a", name: "〔自然人·KX92PA〕", role: "出借人", side: "ours" }, { id: "b", name: "〔机构·7QM3ZD〕", role: "借款人", side: "theirs" }],
    relations: [{ from: "a", to: "b", label: "借款 500 万元，年利率 8%", source: { document: "借款合同.docx", quote: "〔自然人·KX92PA〕向〔机构·7QM3ZD〕出借人民币伍佰万元" } }],
  };
  assert.doesNotThrow(() => validateParams(tool.inputSchema, input));
  const out = tool.invoke(input, ctx) as { storage_uri: string; pages: number };
  assert.equal(out.pages, 2);
  const stored = blobs.read(out.storage_uri);
  const slide = (b: Buffer): string => readZipEntries(b).get("ppt/slides/slide1.xml")!.toString("utf8");
  assert.ok(!/林知远|澄岚/.test(slide(stored)), "库里只有代号");
  assert.match(slide(stored), /〔机构·7QM3ZD〕/);
  const back = restoreArtifactBytes("图.pptx", stored, (t) => ({ text: swap(t, 1), restored: 1, unknown: [] }));
  assert.match(slide(back.bytes), /云州澄岚融资租赁有限公司/);
  assert.deepEqual(back.unresolved, []);
  assert.throws(() => tool.invoke({ ...input, relations: [{ ...input.relations[0]!, label: "借款 800 万元" }] }, ctx), /800 万元/);
  assert.throws(() => tool.invoke({ chart: "timeline", title: "时间轴" }, ctx), /还没有带日期的事实/);
  // 推算出来的届满日画成虚线、图例写明，并提醒放到庭上之前先看对谁不利
  const lent = { document: "借款合同.docx", quote: "年利率百分之八" };
  const axis = { chart: "timeline", title: "时间轴", events: [{ date: "2024-03-01", event: "签订借款合同", source: lent }, { date: "2024-09-01", event: "保证期间届满（按还款日起算六个月）", reckoned: true, source: lent }] };
  assert.doesNotThrow(() => validateParams(tool.inputSchema, axis));
  const drawn = tool.invoke(axis, ctx) as { storage_uri: string; reckoned: string[]; reckoned_note: string };
  assert.match(slide(blobs.read(drawn.storage_uri)), /推算的期限/);
  assert.deepEqual(drawn.reckoned, ["2024-09-01 保证期间届满（按还款日起算六个月）"]);
  assert.match(drawn.reckoned_note, /不利/);
  // 证据关系图：律师没列过要件也能画，图上写明没经确认；引文对不上照样不画
  const src = { document: "借款合同.docx", quote: "〔自然人·KX92PA〕向〔机构·7QM3ZD〕出借人民币伍佰万元" };
  const claims = [{ side: "ours", text: "判令〔机构·7QM3ZD〕归还借款 500 万元", elements: [
    { text: "双方有借款合意", facts: [{ text: "〔机构·7QM3ZD〕借款 500 万元", source: src }], evidence: [src] },
    { text: "款项已经交付", gap: "缺银行转账凭证" },
  ] }];
  assert.throws(() => tool.invoke({ chart: "proof", title: "证据关系图" }, ctx), /在 claims 里逐项写/);
  assert.doesNotThrow(() => validateParams(tool.inputSchema, { chart: "proof", title: "证据关系图", claims }));
  const proof = tool.invoke({ chart: "proof", title: "证据关系图", claims }, ctx) as { storage_uri: string };
  const xml = slide(blobs.read(proof.storage_uri));
  for (const t of ["还没有经律师确认", "没有证据", "缺银行转账凭证", "借款合同"]) assert.ok(xml.includes(t), t);
  assert.ok(!/林知远|澄岚/.test(xml), "库里只有代号");
  // 给合议庭看的：缺口和反证不画，逐条还给助手去告诉律师
  const court = [{ ...claims[0]!, elements: [{ ...claims[0]!.elements[0]!, gap: "补借据原件", counter: [src] }, claims[0]!.elements[1]!] }];
  assert.doesNotThrow(() => validateParams(tool.inputSchema, { chart: "proof", title: "证据关系图", claims: court, for_court: true, one_page: true }));
  const shown = tool.invoke({ chart: "proof", title: "证据关系图", claims: court, for_court: true, one_page: true }, ctx) as { storage_uri: string; pages: number; left_out: string[] };
  const plain = slide(blobs.read(shown.storage_uri));
  for (const t of ["补借据原件", "缺银行转账凭证", "款项已经交付", "反证", "没有经律师确认", "还没确认", "我方", "对方"]) assert.ok(!plain.includes(t), `图上不该有：${t}`);
  assert.ok(plain.includes("双方有借款合意"));
  assert.equal(shown.pages, 1);
  assert.equal("clipped" in shown, false, "没有截断就不提");
  const long = [{ ...claims[0]!, elements: [{ text: "款项已经交付", gap: "缺银行转账凭证、收款确认书和对应月份的对账单，需要向客户逐份索取并核对原件，".repeat(4) }] }];
  const cut = tool.invoke({ chart: "proof", title: "证据关系图", claims: long }, ctx) as { clipped: string[]; clipped_note: string };
  assert.equal(cut.clipped.length, 1);
  assert.match(cut.clipped[0]!, /^.{0,8}缺银行转账凭证.*…$/);
  assert.match(shown.left_out.join("\n"), /补借据原件[\s\S]*有反证 借款合同[\s\S]*款项已经交付：没有材料，没有画（缺银行转账凭证）/);
  assert.throws(() => tool.invoke({ chart: "proof", title: "证据关系图", claims: [{ ...claims[0]!, elements: [claims[0]!.elements[1]!] }], for_court: true }, ctx), /一个都没有/);
  assert.throws(() => tool.invoke({ chart: "proof", title: "证据关系图", claims: [{ ...claims[0]!, elements: [{ text: "交付", evidence: [{ ...src, quote: "已经全部付清，双方再无争议" }] }] }] }, ctx), /逐字找不到/);
});

test("用事项里的事实画：同一天同一份材料并成一格；重复记的只画一次；驳回的不画；对方否认的放下面", () => {
  const db = new KernelDb(join(mkdtempSync(join(tmpdir(), "kwl-v57-ledger-")), "l.db"));
  db.migrate();
  db.run(`INSERT INTO tenants (tenant_id, name) VALUES ('ten_x','虚构律所')`);
  db.run(`INSERT INTO users (user_id, tenant_id, display_name) VALUES ('usr_x','ten_x','测试律师')`);
  db.run(`INSERT INTO matters (matter_id, tenant_id, title, stance, created_by) VALUES ('mat_x','ten_x','虚构事项','卖方','usr_x')`);
  for (const d of ["dv1", "dv2"]) db.run(`INSERT INTO document_versions (document_version_id, matter_id, tenant_id, filename, sha256, size_bytes, mime, storage_mode, storage_uri, uploaded_by) VALUES (?,'mat_x','ten_x',?,?,1,'x','import','blob://x','usr_x')`, [d, d === "dv1" ? "买卖合同.docx" : "回函.pdf", d]);
  const cols = db.all<{ name: string; notnull: number; dflt_value: unknown }>(`PRAGMA table_info(matter_facts)`);
  const add = (id: string, seq: number, on: string | null, statement: string, doc: string, status = "confirmed"): void => {
    const v: Record<string, unknown> = { fact_id: id, seq, matter_id: "mat_x", tenant_id: "ten_x", statement, kind: "claimed", occurred_on: on, document_version_id: doc, status, created_by: "usr_x", anchor_status: "located" };
    const use = cols.filter((c) => c.name in v);
    db.run(`INSERT INTO matter_facts (${use.map((c) => c.name).join(",")}) VALUES (${use.map(() => "?").join(",")})`, use.map((c) => v[c.name] as string));
  };
  add("f1", 1, "2025-09-12", "2025年9月12日双方签订买卖合同，总价一百万元", "dv1");
  add("f2", 2, "2025-09-12", "合同约定逾期每日万分之五", "dv1");
  add("f3", 3, "2025-09-12", "合同约定，逾期每日万分之五。", "dv1", "proposed");
  add("f4", 4, "2025-12-01", "对方回函称设备不合格", "dv2");
  add("f5", 5, null, "没有日期的一条", "dv1");
  add("f6", 6, "2025-10-01", "驳回的一条", "dv1", "rejected");
  const attrs = new Map([["f4", { stance: "theirs" }]]) as unknown as Parameters<typeof ledgerEvents>[2];
  const got = ledgerEvents(db, "mat_x", attrs, (t) => t);
  assert.deepEqual(got.map((e) => [e.on, e.text, e.lane, e.more ?? 0, e.source]), [["2025-09-12", "双方签订买卖合同，总价一百万元", 0, 1, "买卖合同"], ["2025-12-01", "对方回函称设备不合格", 1, 0, "回函"]]);
});

test("演示稿里的文字取得出来：引用照样核，编的条号拦得住（原先一律写“格式不认识”，要律师逐份勾选）", () => {
  const bytes = createPptx("甲案", relationScenes("甲案法律关系图", "依据《中华人民共和国民法典》第五百七十七条", [party("甲"), party("乙")], [{ ...rel("甲", "乙"), basis: "依据《中华人民共和国民法典》第一千九百条" }])!);
  const text = artifactText("图.pptx", bytes);
  assert.match(text, /云州甲投资管理有限公司\n担保人\n/);
  assert.match(text, /第一千九百条/);
  const r = checkArtifactCitations(LAWDB, "图.pptx", bytes, "2026-12-24");
  assert.equal(r.checked, true);
  assert.deepEqual([r.total, r.wrong], [2, 1]);
});

test("一个要件挂了很多证据、反证：不画出页面外，少画了几份写在图上", () => {
  const doc = (n: number, k: string): any => ({ no: "", document_version_id: `${k}${n}`, filename: `${k}第${n}号：设备到货验收单及双方往来函件汇总（2025年度）.pdf`, party: "unset", page: n, at: null, quote: null });
  const facts = Array.from({ length: 9 }, (_, i): any => ({ no: `事实 ${i + 1}`, fact_id: `f${i}`, statement: "卖方分批把设备运到约定地点，买方仓库人员逐批签收并在单据上写明数量与外观情况", on: "2025-09-12", confirmed: false, stance: null, source: null }));
  const claims: any = [{ no: "我方 1", issue_id: "i", type: "ours", text: "支付货款", source: null, elements: [{ no: "我方 1-1", element_id: "e", text: "货物已经交付并验收合格", burden: "us", basis: null, state: "contested", state_label: "待质证", gap: null, rebut: null, facts, evidence: Array.from({ length: 11 }, (_, i) => doc(i, "证据")), counter: Array.from({ length: 7 }, (_, i) => doc(i, "反证材料")) }] }];
  const [s, ...rest] = proofScenes({ claims })!;
  assert.equal(rest.length, 0);
  for (const i of s!.items) if (i.kind === "box") assert.ok(i.y >= 0 && i.y + i.h <= PAGE.h, `${i.id} 画到页面外：${i.y + i.h}`);
  const text = s!.items.flatMap((i) => (i.kind === "box" ? i.blocks.map((b) => b.text) : [])).join("\n");
  assert.match(text, /另有 \d+ 份证据、\d+ 份反证没有画出/);
  assert.match(text, /另有 \d+ 条事实没有画出/);
});

test("几项请求排在同一页；要一页的按内容加高，高过 A4 竖版就说放不下", () => {
  const fact = (n: number): any => ({ no: `事实 ${n}`, fact_id: `f${n}`, statement: "双方于约定地点交接，买方仓库人员签收", on: "2025-09-12", confirmed: true, stance: null, source: null });
  const claim = (k: number, elements: number): any => ({ no: `我方 ${k}`, issue_id: `i${k}`, type: "ours", text: `第 ${k} 项请求`, source: null, elements: Array.from({ length: elements }, (_, i) => ({ no: `我方 ${k}-${i + 1}`, element_id: `e${k}-${i}`, text: "要证明的一件事", burden: "us", basis: null, state: "in_hand", state_label: "证据在手", gap: null, rebut: null, facts: [fact(1), fact(2)], evidence: [], counter: [] })) });
  const small = proofScenes({ claims: [claim(1, 1), claim(2, 1), claim(3, 1)] }, { title: "甲案证据关系图" })!;
  assert.equal(small.length, 1);
  assert.equal(small[0]!.title, "甲案证据关系图");
  assert.equal(small[0]!.h, PAGE.h);
  const many = { claims: [claim(1, 4), claim(2, 4), claim(3, 3)] };
  assert.ok(proofScenes(many)!.length > 1);
  const one = proofScenes(many, { title: "甲案证据关系图", onePage: true })!;
  assert.equal(one.length, 1);
  assert.ok(one[0]!.h > PAGE.h && one[0]!.h <= Math.round(PAGE.w * 1.414));
  for (const s of [...small, ...one]) {
    const boxes = s.items.flatMap((i) => (i.kind === "box" && i.tone !== "none" ? [i] : []));
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.y + a.h <= s.h, `${a.id} 画到页面外`);
      for (const b of boxes.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} 与 ${b.id} 重叠`);
    }
  }
  assert.equal(proofScenes({ claims: Array.from({ length: 8 }, (_, i) => claim(i + 1, 5)) }, { onePage: true }), null);
});

test("给法官看的时间轴：一次出两张——庭审用的只放我方证据载明的、字大、不带争议标记和推算的届满日；内部那张都在", () => {
  const src = { document: "借款合同.docx", quote: "甲方向乙方出借人民币伍佰万元" };
  const ev = (date: string, event: string, o: object = {}) => ({ date, event, source: src, ...o });
  const base = { chart: "timeline" as const, title: "甲案时间轴", for_court: true };
  const at = (events: object[], o: object = {}): string => chartProblems({ ...base, events, ...o } as CaseChartInput, FACTS).join("；");
  assert.match(chartProblems(base, FACTS).join(), /要自己列 events/);
  assert.match(at([ev("2024-01-01", "签约"), ev("2024-02-01", "乙方称没有收到", { disputed: true })]), /只有 1 格/);
  assert.equal(at([ev("2024-01-01", "签约"), ev("2024-02-01", "乙方称没有收到", { disputed: true, court: "物流单载明乙方签收" })]), "");
  assert.match(at(Array.from({ length: 11 }, (_, i) => ev(`2024-01-${String(i + 10)}`, `第 ${i} 件事`))), /至多 10 格（现在 11 格）/);
  assert.equal(at(Array.from({ length: 11 }, (_, i) => ev(`2024-01-${String(i + 10)}`, `第 ${i} 件事`, i === 3 ? { inside: true } : {}))), "");
  assert.match(at([ev("2024-01-01", "签约"), ev("2024-02-01", "付款")], { headline: "尚欠 700 万元" }), /headline 写了 700 万元，材料里没有/);
  assert.match(at([ev("2024-01-01", "签约"), ev("2024-02-01", "付款", { court: "付款 700 万元" })]), /700 万元/, "上庭的说法里的数一样要核");

  const e = (i: number) => ({ on: `2024-0${(i % 9) + 1}-1${i % 9}`, text: "甲公司向乙公司转账支付第二期股权转让款 200 万元", lane: 0 as const, tone: "plain" as const, source: "招商银行电子回单 第 1 页" });
  for (const n of [2, 5, 8, 10]) {
    const s = courtTimeline("甲公司诉乙公司股权转让余款案", "应付 960 万元，已付 672 万元，尚欠 288 万元", Array.from({ length: n }, (_, i) => e(i)));
    tidy(s);
    const size = solid(s)[0]!.blocks[0]!.size;
    assert.ok(size >= 14, `${n} 格时字号 ${size}`);
    assert.ok(solid(s).every((b) => b.tone === "plain" && !b.blocks.some((x) => x.text.endsWith("…"))));
  }
});

test("今天落在哪两格之间画出来；整项站不住的主张标红，给合议庭看的不画", () => {
  const e = (on: string) => ({ on, text: "一件事", lane: 0 as const, tone: "plain" as const, source: "合同" });
  const s = timelineScenes("甲案时间轴", "", ["经过", "有争议"], [e("2024-01-01"), e("2024-03-01"), e("2027-01-01")], [], "2026-12-24");
  s.forEach(tidy);
  assert.equal(boxes(s[0]!).filter((b) => b.blocks[0]?.text === "今天").length, 1);
  const src: any = { no: "", document_version_id: "d", filename: "保证合同.pdf", party: "unset", page: 1, at: null, quote: null };
  const claims: any = [{ no: "我方 2", issue_id: "i", type: "ours", text: "请求保证人承担保证责任", doubt: "保证期间已过，没有期间内起诉或仲裁的凭证", source: null, elements: [{ no: "我方 2-1", element_id: "e", text: "保证成立", burden: "us", basis: null, state: "in_hand", state_label: "证据在手", gap: null, rebut: null, facts: [], evidence: [src], counter: [] }] }];
  const [p] = proofScenes({ claims })!;
  const box = boxes(p!).find((b) => b.id === "claim0")!;
  assert.equal(box.tone, "bad");
  assert.match(box.blocks.map((b) => b.text).join(), /按现有材料基本不成立：保证期间已过/);
  const shown = forCourt(claims);
  assert.equal(shown.claims.length, 0);
  assert.match(shown.left_out.join(), /基本不成立，没有画/);
});

test("一份材料里既有我方的话又有对方的话：引的不是同一句，支持照画；反证写出是哪一句（V57 股权代持真实任务）", () => {
  const src = (quote: string, id = "d4", filename = "04-微信记录与对方答辩.docx"): any => ({ no: "", document_version_id: id, filename, party: "unset", page: null, at: null, quote });
  const fact = { no: "事实 1", fact_id: "f1", statement: "恒枫公司法定代表人转让前在股东群提到代持", on: "2025-09-21", confirmed: false, stance: null, source: src("老聂的 30% 一直挂在以南名下") };
  const el = (counter: any[]): any => ({ no: "我方 1-1", element_id: "e", text: "受让人知道代持", burden: "us", basis: null, state: "contested", state_label: "待质证", gap: null, rebut: "有聊天记录", facts: [fact], evidence: [], counter });
  const draw = (counter: any[]): SceneBox[] => solid(proofScenes({ claims: [{ no: "我方 1", issue_id: "i", type: "ours", text: "转让协议无效", source: null, elements: [el(counter)] }] as any })![0]!);
  const both = draw([src("我公司不知道代持的事")]).filter((b) => b.id.includes("d"));
  assert.deepEqual(both.map((b) => b.tone), ["ours", "bad"]);
  assert.match(both[1]!.blocks.map((x) => x.text).join("｜"), /反证：04-微信记录与对方答辩｜“我公司不知道代持的事”/);
  // 事实本身就是从那句反证里来的，不当成支持
  assert.deepEqual(draw([src("老聂的 30% 一直挂在以南名下")]).filter((b) => b.id.includes("d")).map((b) => b.tone), ["bad"]);
});

test("长图例写全；弯引号按一格量；只差一点的少摆一页；一页只有一行的往中间放", () => {
  const claims: any = [{ no: "我方 2", issue_id: "i", type: "ours", text: "确认协议无效", doubt: "没有无效事由", source: null, elements: [{ no: "我方 2-1", element_id: "e", text: "恶意串通", burden: "us", basis: null, state: "contested", state_label: "待质证", gap: null, rebut: null, facts: [], evidence: [], counter: [{ no: "", document_version_id: "d", filename: "答辩状.pdf", party: "unset", page: 1, at: null, quote: "不知情" }] }] }];
  const text = boxes(proofScenes({ claims })![0]!).filter((b) => b.id.startsWith("lgt")).flatMap((b) => b.blocks.flatMap((x) => x.lines)).join("｜");
  assert.match(text, /红框的主张按现有材料基本不成立/);
  assert.equal(widthOf("“”", 10), 20);
  const e = (i: number, n: number) => ({ on: `2024-${String(i + 1).padStart(2, "0")}-10`, text: "字".repeat(n), lane: (i % 2) as 0 | 1, tone: "plain" as const, source: "银行流水" });
  const s = timelineScenes("甲案时间轴", "", ["经过", "有争议"], Array.from({ length: 10 }, (_, i) => e(i, i % 2 ? 44 : 30)), []);
  s.forEach(tidy);
  assert.equal(s.length, 1, "十格两行放在一页");
});

test("庭审用的那张：对方在答辩里抓着的字眼摆上去了，提醒换个说法；对方没提的、内部那张不提醒", () => {
  const m = ["2021年4月16日裘雪转1000000元附言借款", "微信记录你把股权卖了答辩状3000000元是我向聂衡夫妇的借款裘雪那笔附言写得很清楚"];
  assert.match(courtWatch([{ date: "2021-04-16", text: "原告配偶向名义股东转款100万元，附言“借款”" }], m).join(), /对方答辩里也说“借款”/);
  assert.deepEqual(courtWatch([{ date: "2021-04-20", text: "名义股东向公司转款300万元，附言“投资款”" }, { date: "2021-04-16", text: "原告配偶向名义股东转款100万元" }], m), []);
  assert.deepEqual(courtWatch([{ date: "2021-04-16", text: "附言“借款”" }], [m[0]!]), []);
});

test("分了几页的前面加一页总览：每项请求一行，写够不够、最要紧的一处；给合议庭看的、一页画得完的不加", () => {
  const el = (no: string, o: object = {}): any => ({ no, element_id: no, text: "要证明的一件事", burden: "us", basis: null, state: "in_hand", state_label: "证据在手", gap: null, rebut: null, facts: [], evidence: [{ no: "", document_version_id: "d1", filename: "转账回单.pdf", party: "unset", page: 1, at: null, quote: "转账" }], counter: [], ...o });
  const c = (no: string, o: object, elements: any[]): any => ({ no, issue_id: no, type: "ours", text: `${no} 的请求`, source: null, elements, ...o });
  const claims = [
    c("我方 1", {}, [el("我方 1-1"), el("我方 1-2", { state: "none", evidence: [], gap: "付款凭证" }), el("我方 1-3"), el("我方 1-4")]),
    c("我方 2", { rewrite: "改为确认处分行为无效、恢复登记到名义股东名下" }, [el("我方 2-1"), el("我方 2-2"), el("我方 2-3"), el("我方 2-4")]),
    c("我方 3", {}, [el("我方 3-1"), el("我方 3-2"), el("我方 3-3"), el("我方 3-4"), el("我方 3-5")]),
    c("我方 4", { doubt: "保证期间已过，没有期间内起诉的凭证" }, [el("我方 4-1"), el("我方 4-2")]),
    c("对方 1", { type: "opponent" }, [el("对方 1-1", { burden: "them", state: "none", evidence: [] })]),
  ];
  assert.deepEqual(claims.map((x) => claimStanding(x).word), ["缺证据", "请求要改写", "证据在手", "基本站不住", "对方还缺证据"]);
  assert.match(claimStanding(claims[0]!).why, /1-2[\s\S]*付款凭证/);
  const plain = proofScenes({ claims }, { title: "甲案证据关系图" })!;
  const list = proofScenes({ claims }, { title: "甲案证据关系图", overview: true })!;
  assert.equal(list.length, plain.length + 1);
  tidy(list[0]!);
  assert.match(list[0]!.title, /总览/);
  const text = boxes(list[0]!).flatMap((b) => b.blocks.map((x) => x.text)).join("｜");
  for (const w of ["缺证据", "请求要改写", "证据在手", "基本站不住", "对方还缺证据", `1 / ${list.length}`]) assert.ok(text.includes(w), w);
  assert.ok(boxes(list[1]!).some((b) => b.blocks[0]?.text === `2 / ${list.length}`), "后面几页接着编");
  assert.equal(proofScenes({ claims: [claims[4]!] }, { overview: true })!.length, 1);
  const court = forCourt(claims);
  assert.match(court.left_out.join(), /我方 2[\s\S]*请求要改写/);
  assert.ok(court.claims.every((x) => !x.rewrite), "要不要改写是律师的事，不画给合议庭");
});

test("庭审那张写着“材料记载”“对方”这类自己人的说法，提醒换成法庭上的称呼", () => {
  assert.match(courtWatch([{ date: "2024-05-17", text: "36万元到名义股东账户，材料记载没有转付" }], ["银行流水"]).join(), /材料记载[\s\S]*自己人的说法/);
  assert.deepEqual(courtWatch([{ date: "2024-05-17", text: "36万元到被告账户，未转付原告" }], ["银行流水"]), []);
});
