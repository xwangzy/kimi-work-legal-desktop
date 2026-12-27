/**
 * 第 78 批 D-381 诉讼可视化（viz.case_board）：来源必须是本事项材料、日期不晚于截至日、金额分方向合计且“未显示”不按 0 计；
 * 输出是零脚本、零外部资源的单文件 HTML（预览隔离框架与打印都能显示），文字一律转义。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildCaseBoard, caseBoardStats, resultWordOf, fmtWan, fmtYuan, matchMaterial, parseBoardDate, parseBoardSpan, validateCaseBoard, type CaseBoardInput } from "../src/tools/tools/case-board.ts";
import { findTool, validateParams } from "../src/tools/registry.ts";
import { LEGAL_MCP_TOOLS } from "@zr-legal/domain";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelDb } from "../src/db.ts";
import { BlobStore } from "../src/blobs.ts";

const materials = ["国禾-执行和解协议.pdf", "（2021）苏01民初101号民事判决书.pdf", "青帆-二审上诉状.docx", "【对方1】-调解书.pdf"];

const input = (): CaseBoardInput => ({
  title: "诉讼全景-启澜SAP业务收购-2022-06-30",
  as_of: "2022-06-30",
  subject: "启澜科技（北京）股份有限公司",
  audience: "management",
  summary: ["国禾：和解款与原判金额二选一，不得相加"],
  limits: ["材料不含银行流水"],
  cases: [
    {
      name: "国禾技术服务合同纠纷（执行）",
      case_no: "（2022）苏01执555号",
      role: "申请执行人",
      stage: "执行",
      status: "执行和解，付款期已届满",
      direction: "receivable",
      amounts: { claimed: 1_903_439.36, adjudicated: 1_903_439.36, settled: 903_247.74 },
      risk: "high",
      next_step: { item: "核实和解款是否到账" },
      events: [
        { date: "2021-11", event: "一审判决", kind: "judgment", source: { document: "（2021）苏01民初101号民事判决书" } },
        { date: "2022-05-20", event: "签订执行和解协议", kind: "settlement", amount: 903_247.74, source: { document: "国禾-执行和解协议.pdf", page: "1", quote: "被执行人于2022年6月15日前……支付人民币903247.74元" } },
      ],
    },
    {
      name: "青帆二审",
      role: "被上诉人",
      stage: "二审",
      status: "二审审理中",
      direction: "payable",
      amounts: { claimed: 1_847_000 },
      events: [{ date: "2022-03-01", event: "对方提起上诉", kind: "filing", source: { document: "青帆-二审上诉状" } }],
    },
    {
      name: "<script>alert(1)</script>某案",
      role: "原告",
      stage: "调解",
      status: "调解结案",
      direction: "receivable",
      events: [{ date: "2022-01-10", event: "达成调解 & 结案", kind: "settlement", source: { document: "【对方1】-调解书" } }],
    },
  ],
});

test("日期：YYYY-MM-DD 是一天，YYYY-MM 是整个月（V57：不再放在 15 日），2 月 30 日之类不合法", () => {
  assert.equal(parseBoardDate("2022-06-30"), Date.UTC(2022, 5, 30));
  assert.equal(parseBoardDate("2022-06"), null);
  assert.deepEqual(parseBoardSpan("2022-06"), { from: Date.UTC(2022, 5, 1), to: Date.UTC(2022, 5, 30) });
  assert.deepEqual(parseBoardSpan("2024-02"), { from: Date.UTC(2024, 1, 1), to: Date.UTC(2024, 1, 29) });
  assert.equal(parseBoardSpan("2022-13"), null);
  assert.equal(parseBoardDate("2022-02-30"), null);
  assert.equal(parseBoardDate("2022/06/30"), null);
  assert.equal(parseBoardDate(20220630), null);
});

test("金额格式：元带千分位与两位小数、万元去尾零", () => {
  assert.equal(fmtYuan(903_247.74), "903,247.74 元");
  assert.equal(fmtYuan(1_847_000), "1,847,000 元");
  assert.equal(fmtWan(903_247.74), "90.3248 万元");
  assert.equal(fmtWan(1_500_000), "150 万元");
  assert.equal(fmtWan(903_247.74, 2), "90.32 万元");
});

test("来源比对：去扩展名与书名号后相等，或含 4 字以上的包含关系；代号形态的文件名也认", () => {
  assert.equal(matchMaterial("国禾-执行和解协议", materials), "国禾-执行和解协议.pdf");
  assert.equal(matchMaterial("《国禾-执行和解协议》", materials), "国禾-执行和解协议.pdf");
  assert.equal(matchMaterial("(2021)苏01民初101号民事判决书", materials), "（2021）苏01民初101号民事判决书.pdf");
  assert.equal(matchMaterial("【对方1】-调解书.pdf", materials), "【对方1】-调解书.pdf");
  assert.equal(matchMaterial("执行和解", materials), "国禾-执行和解协议.pdf");
  assert.equal(matchMaterial("判决", materials), null, "少于 4 个字不做包含匹配");
  assert.equal(matchMaterial("银行流水", materials), null);
});

test("核对：来源不是材料、晚于截至日、金额不合法、方向缺失都逐条报出", () => {
  assert.deepEqual(validateCaseBoard(input(), materials), []);
  const bad = input();
  bad.cases[0]!.events.push({ date: "2022-07-15", event: "截至日后", source: { document: "国禾-执行和解协议.pdf" } });
  bad.cases[1]!.events[0]!.source.document = "银行流水";
  bad.cases[1]!.amounts = { claimed: -5 };
  (bad.cases[2] as any).direction = "both";
  const p = validateCaseBoard(bad, materials);
  assert.ok(p.some((x) => /晚于截至日/.test(x)));
  assert.ok(p.some((x) => /不是本事项的材料/.test(x)));
  assert.ok(p.some((x) => /amounts\.claimed/.test(x)));
  assert.ok(p.some((x) => /一案双向的拆成两条/.test(x)));
  assert.throws(() => buildCaseBoard(bad, materials, "2026-12-08"), /图表没有生成/);
});

test("汇总：分方向合计，和解优先于裁判，未显示的单列件数、不按 0 计", () => {
  const s = caseBoardStats(input(), materials);
  assert.equal(s.cases, 3);
  assert.equal(s.events, 4);
  assert.equal(s.documents, 4);
  assert.equal(s.receivable.cases, 2);
  assert.equal(s.receivable.claimed, 1_903_439.36);
  assert.equal(s.receivable.claimed_unknown, 1);
  assert.equal(s.receivable.outcome, 903_247.74, "国禾按执行和解金额，不按原判");
  assert.equal(s.receivable.outcome_unknown, 1);
  assert.equal(s.receivable.paid_unknown, 2);
  assert.equal(s.payable.claimed, 1_847_000);
  assert.equal(s.payable.outcome_unknown, 1);
  assert.equal(s.high_risk, 1);
  assert.deepEqual(s.by_stage, { 执行: 1, 二审: 1, 调解: 1 });
});

test("输出：单文件 HTML，零脚本、零外部资源，内联 SVG 两张图，文字转义，大事记按日期编号并写来源", () => {
  const { html } = buildCaseBoard(input(), materials, "2026-12-08");
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(!/<script/i.test(html), "不含脚本（含转义后的案名）");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i.test(html), "不引用外部资源");
  assert.ok(!/url\(/i.test(html));
  assert.ok((html.match(/<svg /g) ?? []).length >= 3, "金额（收、付）与时间线");
  assert.ok(html.includes("截至 2022-06-30"));
  assert.ok(html.includes("《国禾-执行和解协议》 第 1 页"));
  assert.ok(html.includes("903,247.74 元"));
  assert.ok(html.includes("另 1 件未显示"));
  assert.ok(html.includes("已付 材料未显示（2 件）"), "一件也没显示的不写 0 元");
  assert.ok(!html.includes("已付 0 元"));
  const order = ["2021-11", "2022-01-10", "2022-03-01", "2022-05-20"].map((d) => html.indexOf(`nowrap">${d}<`));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]!)), "大事记按日期排序");
  assert.ok(html.includes("达成调解 &amp; 结案"));
});

test("注册：工具在清单里，schema 只收约定字段，金额不接受负数与字符串", () => {
  assert.ok(LEGAL_MCP_TOOLS.includes("viz.case_board"));
  const t = findTool("viz.case_board")!;
  assert.equal(t.sideEffect, "write_draft");
  assert.doesNotThrow(() => validateParams(t.inputSchema, input()));
  const extra = { ...input(), html: "<p>x</p>" };
  assert.throws(() => validateParams(t.inputSchema, extra));
  const neg = input();
  neg.cases[0]!.amounts = { claimed: -1 };
  assert.throws(() => validateParams(t.inputSchema, neg));
  const str = input() as any;
  str.cases[0].amounts = { claimed: "100万" };
  assert.throws(() => validateParams(t.inputSchema, str));
});

test("首屏只计未结案件（第 78 批盲评 T3：已结、已败诉的历史诉请加进“收款诉请合计”误导管理层）；页码不重复“第 / 页”；写明引用几份、事项共几份", () => {
  const inp = input();
  inp.cases.push({
    name: "远康旧案（已结）",
    role: "原告",
    stage: "已结",
    status: "一审驳回，已生效",
    direction: "receivable",
    amounts: { claimed: 20_000_000, adjudicated: 0 },
    events: [{ date: "2020-05-01", event: "一审判决驳回", kind: "judgment", source: { document: "国禾-执行和解协议.pdf", page: "第1页" } }],
  });
  const s = caseBoardStats(inp, materials);
  assert.equal(s.receivable.claimed, 21_903_439.36, "全部案件照常合计（历史对照）");
  assert.equal(s.receivable_open.cases, 2);
  assert.equal(s.receivable_open.claimed, 1_903_439.36, "已结案件不进未结合计");
  assert.equal(s.receivable_open.outcome, 903_247.74);
  assert.equal(s.payable_open.claimed, 1_847_000);
  const { html } = buildCaseBoard(inp, materials, "2026-12-08", 34);
  const cards = html.slice(html.indexOf('<div class="cards">'), html.indexOf('<div class="box">'));
  assert.ok(cards.includes("90.32 万元"), "未结收款卡片看裁判 / 和解");
  assert.ok(!cards.includes("2,190") && !cards.includes("2190"), "卡片不含已结的 2,000 万诉请");
  assert.ok(html.includes("全部案件（含已结）·我方收款"));
  assert.ok(html.includes("依据材料 4 份（本事项共 34 份）"));
  assert.ok(!html.includes("按助手整理") && !html.includes("由系统计算"), "页脚不写系统用语（第 6 轮 T3）");
  assert.ok(html.includes("》 第 1 页"));
  assert.ok(!html.includes("第 第"));
});

test("金额图无结果金额时按现状写结果：驳回、撤诉、调解了结不再标“结果未显示”（第 6 轮 T3）", () => {
  assert.equal(resultWordOf({ stage: "已结", status: "二审维持原判，驳回我方全部诉请" }), "结果：驳回");
  assert.equal(resultWordOf({ stage: "已结", status: "一审判决不予支持对方反诉请求" }), "结果：驳回");
  assert.equal(resultWordOf({ stage: "已结", status: "对方已撤诉" }), "结果：撤诉");
  assert.equal(resultWordOf({ stage: "调解", status: "已调解结案，调解书未载金额" }), "调解了结·金额未显示");
  assert.equal(resultWordOf({ stage: "一审", status: "一审部分支持，部分驳回" }), null, "部分支持不能写成驳回");
  assert.equal(resultWordOf({ stage: "一审", status: "已开庭，等待判决" }), null);
  const inp = input();
  inp.cases[0]!.amounts = { claimed: 100_000 };
  inp.cases[0]!.status = "一审驳回对方全部诉请，已生效";
  const { html } = buildCaseBoard(inp, materials, "2026-12-08", 34);
  const svg = html.slice(html.indexOf("<svg"), html.indexOf("</svg>"));
  assert.ok(svg.includes("结果：驳回"));
});

test("viz.case_board 说明：驳回填 0、日期照原件落款不用文件名", () => {
  const t = findTool("viz.case_board")!;
  assert.match(t.description, /全部驳回的 adjudicated 写 0/);
  assert.match(t.description, /不用文件名里的日期/);
});

test("V57 D-702 只知年月的画成横跨整月的一段、图例与大事记都写明；到日的照旧画成点", () => {
  const { html } = buildCaseBoard(input(), materials, "2026-12-08");
  const timeline = html.slice(html.indexOf('aria-label="诉讼时间线"'));
  assert.equal((timeline.match(/data-span="month"/g) ?? []).length, 1, "四个节点里只有一审判决只知年月");
  assert.match(timeline, /1\. 2021-11（只知年月） 一审判决/);
  assert.match(html, /只知年月<\/span><\/td>/);
  // 截至日在当月中间：当月发生、只知年月的节点不算晚于截至日（以前按 15 日算，截至 10 日就被退回）
  const p = input();
  p.as_of = "2022-06-10";
  p.cases[0]!.events.push({ date: "2022-06", event: "收到首笔付款", kind: "payment", source: { document: "国禾-执行和解协议.pdf" } });
  assert.deepEqual(validateCaseBoard(p, materials), []);
  p.cases[0]!.events[2]!.date = "2022-07";
  assert.match(validateCaseBoard(p, materials).join(), /晚于截至日/);
  p.as_of = "2022-06";
  assert.match(validateCaseBoard(p, materials).join(), /as_of 须写成/);
});

test("V57 D-702 引文须在所写的那份材料里逐字找到，找不到整份退回并说清是哪一句", () => {
  const seen: [string, string][] = [];
  const has = (m: string, q: string) => (seen.push([m, q]), q.includes("903247.74"));
  assert.deepEqual(validateCaseBoard(input(), materials, has), []);
  assert.deepEqual(seen, [["国禾-执行和解协议.pdf", "被执行人于2022年6月15日前……支付人民币903247.74元"]]);
  const bad = input();
  bad.cases[1]!.events[0]!.source.quote = "上诉人请求撤销原判";
  const p = validateCaseBoard(bad, materials, has);
  assert.equal(p.length, 1);
  assert.match(p[0]!, /第 2 件（青帆二审）节点 1：quote“上诉人请求撤销原判”在《青帆-二审上诉状\.docx》里找不到/);
  assert.throws(() => buildCaseBoard(bad, materials, "2026-12-08", 4, has), /图表没有生成/);
});

test("V57 D-702 工具入口：按所写那份材料的解析文字核引文；代号形态的文件名与引文照样核得上，写到别的材料名下的退回", () => {
  const dir = mkdtempSync(join(tmpdir(), "kwl-v57-board-"));
  const db = new KernelDb(join(dir, "l.db"));
  db.migrate();
  db.run(`INSERT INTO tenants (tenant_id, name) VALUES ('ten_x','虚构律所')`);
  db.run(`INSERT INTO users (user_id, tenant_id, display_name) VALUES ('usr_x','ten_x','测试律师')`);
  db.run(`INSERT INTO matters (matter_id, tenant_id, title, stance, created_by) VALUES ('mat_x','ten_x','虚构事项','买方','usr_x')`);
  [["dv1", "催告函-林知远.docx", "林知远于2025年3月收到催告函，承诺在2025年4月30日前付清货款。"], ["dv2", "收货单.pdf", "货已收，数量无误。"]].forEach(([id, name, text], i) => {
    db.run(`INSERT INTO document_versions (document_version_id, matter_id, tenant_id, filename, sha256, size_bytes, mime, storage_mode, storage_uri, uploaded_by) VALUES (?, 'mat_x','ten_x',?,?,1,'x','import','blob://x','usr_x')`, [id, name, `x${i}`]);
    db.run(`INSERT INTO parse_versions (parse_version_id, document_version_id, parser, parser_version, text_uri) VALUES (?,?,'p','1','x')`, [`p${i}`, id]);
    db.run(`INSERT INTO parse_texts (parse_version_id, content) VALUES (?, ?)`, [`p${i}`, text]);
  });
  const tokens = { tokenizer: () => ({ tokenize: (s: string) => ({ text: s.replaceAll("林知远", "〔自然人·KX92PA〕") }) }) };
  const ctx = { claims: { mid: "mat_x", tid: "ten_x", uid: "usr_x" }, db, blobs: new BlobStore(join(dir, "blobs")), tokens } as unknown as Parameters<NonNullable<ReturnType<typeof findTool>>["invoke"]>[1];
  const run = (document: string, quote: string) =>
    findTool("viz.case_board")!.invoke({ title: "货款", as_of: "2025-06-30", cases: [{ name: "货款纠纷", role: "原告", stage: "未起诉", status: "催告中", direction: "receivable", events: [{ date: "2025-03", event: "收到催告函", source: { document, quote } }] }] }, ctx) as { stats: { events: number } };
  assert.equal(run("催告函-〔自然人·KX92PA〕.docx", "〔自然人·KX92PA〕于2025年3月收到催告函……承诺在2025年4月30日前付清货款").stats.events, 1);
  assert.equal(run("收货单", "货已收").stats.events, 1, "不足八个字的引文整句核");
  assert.throws(() => run("收货单", "承诺在2025年4月30日前付清货款"), /在《收货单\.pdf》里找不到/);
  assert.throws(() => run("催告函-林知远.docx", "承诺在2025年5月30日前付清货款"), /找不到/);
  assert.throws(() => run("收货单", "已签收"), /找不到/);
});
