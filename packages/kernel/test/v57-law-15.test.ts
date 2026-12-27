/**
 * V57 第十五轮律师评审：错汇款、收购生产线、裁员三件新案里点名的系统问题。
 * 每一条都带着“不该动的”样本：以前加规则时漏放反例，误伤过对的成果。人名、公司名全部虚构。
 */
process.env.ZR_INTERNAL_SECRET = "v57-law-15-secret-0123456789";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { MatterTokenizer } from "@zr-legal/tokenizer";
import { importText, makeKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";
import { asOfLine, dayWords } from "../src/executor/prompt-text.ts";
import { clerical, docFindings, FINDINGS_MAX, mergeFindings } from "../src/executor/doc-reconcile.ts";
import { checkCrossDeliverables } from "../src/services/cross-deliverable-check.ts";
import { followUpMessages } from "../src/services/independent-review.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { lawPoints, topicsOf } from "../src/services/must-check.ts";
import { pageLimitTarget } from "../src/services/page-limit.ts";
import { reasonGrounds } from "../src/services/reply-handling.ts";
import { handEditedTables } from "../src/services/table-learning.ts";
import { worstIssues } from "../src/services/worst-check.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const catalog = (filename: string, names: string[]): any => ({ filename, kind: "xlsx", text: "", paragraphs: [], rows: names.map((n, i) => ({ where: `证据目录 第 ${i + 1} 行`, cells: [i + 1, n], columns: ["证据编号", "证据名称"] })) });
const word = (filename: string, texts: string[]): any => ({ filename, kind: "docx", paragraphs: texts.map((text, i) => ({ where: `正文 第 ${i + 1} 段`, text })), rows: [] });

test("页数说的是哪一份：职务加姓名、叫“一页纸”的那份都认得出；听取意见的方案不是给老板看的短文", () => {
  const cut = ["冲压车间裁减人员方案（听取意见稿）.docx", "冲压车间裁减决策一页纸.docx", "冲压车间裁减步骤与金额表.xlsx"];
  assert.deepEqual(pageLimitTarget("帮我写三样：一份可以提交工会听意见的裁减人员方案；一张表；再给总经理祝南浔一页纸：1 月 31 日能不能清完、要多少钱", cut), { filename: "冲压车间裁减决策一页纸.docx", limit: 1 });
  const wire = ["执行异议书.docx", "民事起诉状.docx", "给裴以宁的说明.docx", "财产保全申请书.docx"];
  assert.deepEqual(pageLimitTarget("先写执行异议书，再写一份起诉状备着；再给总经理裴以宁一页纸：这钱能不能要回来", wire), { filename: "给裴以宁的说明.docx", limit: 1 });
  // 两份都像给人看的短文、又都没写着他的名字：不猜
  assert.equal(pageLimitTarget("再给总经理祝南浔一页纸：能不能清完", ["车间情况说明.docx", "预算说明.docx"])!.filename, null);
  // 给法官的不拿写给客户的顶上
  assert.equal(pageLimitTarget("再给法官一页纸：说清经过", ["给裴以宁的说明.docx", "起诉状.docx"])!.filename, null);
});

test("同一编号的证据对不上，几份目录合成一条；改好其中一份、还剩一份不同的仍算同一条", () => {
  const A = ["转账回单", "采购合同", "对账函", "账户冻结裁定与流水", "确认函草稿"];
  const B = ["转账回单", "采购合同", "对账函", "确认函草稿", "账户冻结裁定与流水"];
  const ev = (docs: any[]): any[] => checkCrossDeliverables(docs).filter((x) => x.key.startsWith("evcat|"));
  const all = ev([catalog("起诉状证据目录.xlsx", A), catalog("起诉证据目录（二）.xlsx", A), catalog("起诉证据目录（三）.xlsx", B), catalog("起诉证据目录（四）.xlsx", B)]);
  assert.equal(all.length, 2, "四份目录、两个编号：原来报八条");
  assert.match(all[0].problem, /《起诉状证据目录\.xlsx》[^，]*、《起诉证据目录（二）\.xlsx》[^，]*写“账户冻结裁定与流水”，《起诉证据目录（三）/);
  assert.deepEqual(ev([catalog("起诉状证据目录.xlsx", A), catalog("起诉证据目录（四）.xlsx", B)]).map((x) => x.key), all.map((x) => x.key));
  assert.equal(ev([catalog("起诉状证据目录.xlsx", A), catalog("起诉证据目录（二）.xlsx", A)]).length, 0);
});

test("名额：编号、措辞排在要回材料判断的必须改后面；金额、期限、页数这类照旧在前", () => {
  const issue = (key: string, judge = false): any => ({ key, filename: "起诉状.docx", where: "正文", text: "", problem: key, fix: "改", must: true, ...(judge ? { judge: true } : {}) });
  const doc = docFindings([...Array.from({ length: 6 }, (_, i) => issue(`evcat||${i}`)), issue("wording|a|b"), issue("deadline|x"), issue("page-limit|x"), ...Array.from({ length: 4 }, (_, i) => issue(`look-fallback|${i}`, true))], 6, 40);
  assert.deepEqual(doc.slice(0, 6).map((f) => (f.machine_key ?? f.hint_key)!.split("|")[0]), ["deadline", "page-limit", "look-fallback", "look-fallback", "look-fallback", "look-fallback"]);
  const reviewer: any[] = Array.from({ length: 5 }, (_, i) => ({ no: i + 1, where: "", problem: `意见${i}`, basis: "", fix: "", must: i < 4 }));
  const got = mergeFindings(reviewer, [], doc);
  assert.equal(got.findings.length, FINDINGS_MAX);
  assert.ok(got.dropped.every((f) => !f.hint_key || f.must === false) && got.findings.filter((f) => f.hint_key).length === 4, "要回材料判断的四条都进得来");
  assert.equal(clerical("page-limit|x") || clerical("eq|x") || clerical("served|x") || clerical(undefined), false);
});

test("材料里写着同一刻、同一件事的，不因为清单写“尚未经律师确认”就说没有依据；材料没有的照报", () => {
  const list = { filename: "提交前核对清单-棠砚文具执行异议.xlsx", text: "12月8日18时05分银行通话及查询经过尚未经律师确认，补通话记录、银行查询记录。货物损耗的数量材料没有记载。" };
  const suit = { filename: "执行异议书.docx", text: "申请人于当日18时05分发现误付并联系银行，随后立即向被执行人索回。货物损耗三成是对方造成的。" };
  const facts = [{ filename: "01-付款与账户情况.docx", text: "12 月 8 日 18:05 梅拾禾发现付错，打电话给开户行，银行说已经入账，退不回来。" }];
  const line = "没核｜12月8日18时05分银行通话及查询经过尚未经律师确认｜执行异议书.docx｜申请人于当日18时05分发现误付并联系银行｜删去";
  assert.equal(parseInsiderClash(line, [suit, list], facts).length, 0);
  assert.equal(parseInsiderClash(line, [suit, list], [{ filename: "01-付款与账户情况.docx", text: "12 月 9 日上午发现付错，打电话给开户行。" }]).length, 1, "时刻对不上的照报");
  assert.equal(parseInsiderClash(line, [suit, list], [{ filename: "02-往来.docx", text: "18:05 仓库关门。" }]).length, 1, "只是时刻碰巧一样的照报");
  assert.equal(parseInsiderClash("没核｜货物损耗的数量材料没有记载｜执行异议书.docx｜货物损耗三成是对方造成的｜删去", [suit, list], facts).length, 1);
});

test("客户问了最坏，说明里“最坏”那句要有数；写着数、写明算不出、不是给客户看的不提", () => {
  const asked = ["最坏会怎么样，你直接告诉我。"];
  const bad = word("给裴以宁的说明.docx", ["86万元能追，但不能保证到账。", "最坏会怎么样？若案款被执行且异议、后续诉讼均未排除执行，即使胜诉也可能因包装无财产收不回；纸业债务和违约金仍在。今天先核实61万元尚未发放并请求暂缓。"]);
  const hit = worstIssues([bad], asked);
  assert.equal(hit.length, 1);
  assert.equal(hit[0]!.must, true);
  assert.equal(worstIssues([bad], ["请写一份说明"])[0]!.must, false, "客户没问的只是建议");
  for (const p of [
    ["最坏会怎么样？最坏是86万元一分收不回，还要再付纸业866,450元，一共1,726,450元。"],
    ["一共 20 万元。", "五、最坏情况和限制", "最大的障碍是协议第九条。法院认可的话，本次2,389,713.00元暂时都要不到。"],
    ["预算 330 万元。", "6.“会不会闹？最坏要赔多少？”——群体争议风险较高。静态2N为7,080,120.00元。"],
    ["已售1,870袋，货款 3 万元。", "最坏退款金额因材料未载单价，现无法量化。"],
    ["现在能不能解除；最坏要赔多少；能不能用自己的号开播。", "最坏赔多少", "对方要价362万元是名义上限。"],
  ]) assert.deepEqual(worstIssues([word("给裴以宁的说明.docx", p)], asked), [], p.join("／"));
  assert.deepEqual(worstIssues([word("给裴以宁的说明.docx", ["最坏是见不到孩子。", "可以先申请调解。"])], asked), [], "全篇没有钱的事");
  assert.deepEqual(worstIssues([word("执行异议书.docx", ["最坏是款项被分配，86万元。", "最坏的结果是无法挽回。"]), word("审查意见书（内部稿）.docx", ["86万元", "最坏会怎样很难说。"])], asked), []);
});

test("不改的理由里引的材料原话，程序找得到的告诉回看的人；改编过的、没说不改的不列", () => {
  const reply = ["好了。", "", "## 独立复核处理情况", "- 18. 未改｜《01-付款与账户情况.docx》明确记载“12月8日18:05……发现付错，打电话给开户行”，与正文一致。", "- 19. 未改｜材料写着“对方当天就把钱退回来了”。", "- 20. 已改｜照“发现付错，打电话给开户行”改了。"].join("\n");
  const mats = [{ filename: "01-付款与账户情况.docx", text: "12 月 8 日 18:05 梅拾禾发现付错，打电话给开户行，银行说已经入账。" }];
  const got = reasonGrounds(reply, [18, 19, 20], mats);
  assert.equal(got.length, 1);
  assert.match(got[0]!, /^第 18 条：.*《01-付款与账户情况\.docx》里确有这句/);
  assert.deepEqual(reasonGrounds(reply, [19], mats), []);
  const f = { no: 18, where: "正文", problem: "没有依据", basis: "", fix: "删去", must: true } as any;
  const say = (grounds: string[]): string => followUpMessages({ findings: [f], handling: reply, docs: [{ filename: "执行异议书.docx", text: "正文" }], hints: [], grounds } as any)[1]!.content;
  assert.match(say(got), /系统到材料里找过、确有其文/);
  assert.doesNotMatch(say([]), /确有其文/);
});

test("“今天”写明星期几；不上班的给出下一个工作日，放假的跳过去", () => {
  assert.equal(dayWords("2026-12-24"), "（周四）");
  assert.equal(dayWords("2026-12-25"), "（周五，下一个工作日是 2026-12-28 周一）");
  assert.equal(dayWords("2026-12-26"), "（周六，不上班，下一个工作日是 2026-12-28 周一）");
  assert.equal(dayWords("待定"), "");
  assert.match(asOfLine("2026-12-26"), /分析截止日 2026-12-26（周六/);
});

test("钱打进被冻结的账户：给起草的人列出“银行存款按账户名称判断”那一条，不再只有执行异议之诉的解释", () => {
  const topics = topicsOf("会计把 86 万货款错打进了一个被法院冻结的账户，写交给法院的执行异议书", []);
  assert.ok(topics.some((t) => t.id === "execution-objection" && t.notes.some((n) => n.includes("银行存款按账户名称判断"))));
  assert.ok(lawPoints(topics).some((x) => x.law.includes("执行异议和复议案件") && x.article === 25), "法条列得进名额");
  assert.ok(!topicsOf("买方把货款付进了我方的基本户，请写一份对账函", []).some((t) => t.id === "execution-objection"));
});

test("早先存下的原文表格，开工前连着列头补认；助手写的不读，较早的几版也认（比对删了哪些话时会用到）", async () => {
  const tk = await makeKernel({ ZR_KERNEL_TCP: "off" }, "v57law15");
  try {
    const db = tk.kernel.db;
    const mid = await newMatter(tk);
    await importText(tk.inv, mid, "陈述.txt", "请列交接表。");
    const sheet = (name: string): Buffer => createXlsx([{ name: "交接", rows: [["事项", "经办人"], ["交货", name]] }] as any);
    const m = db.get(`SELECT tenant_id AS t, created_by AS u FROM matters WHERE matter_id = ?`, [mid]) as any;
    const put = (filename: string, bytes: Buffer, form: string | null, kind = "agent_table"): void => void putArtifact(tk, mid, bytes, { tenant: m.t, user: m.u, filename, kind, manifest: form ? { draft: { form } } : { tool: "xlsx.render_table" } });
    put("交接表.xlsx", sheet("洪岳涛"), "original");
    put("交接表.xlsx", sheet("樊青"), "original");
    put("助手表.xlsx", sheet("何苗"), null);
    put("名单.docx", createDocx("名单", [{ heading: "名单", paragraphs: ["见下表"], table: { columns: ["事项", "经办人"], rows: [["验收", "柏冬"]] } } as any]), "original", "agent_report");
    const texts = handEditedTables({ db, blobs: tk.kernel.blobs }, mid);
    const all = texts.join("\n");
    assert.ok(all.includes("樊青") && all.includes("柏冬") && !all.includes("何苗") && all.includes("洪岳涛"), all);
    assert.ok(all.indexOf("樊青") < all.indexOf("洪岳涛"), "最新一版在前");
    const tz = new MatterTokenizer({ matterKey: randomBytes(32), parties: [] });
    for (const t of texts) assert.doesNotMatch(tz.tokenize(t).text, /樊青|柏冬/);
  } finally {
    await tk.kernel.close();
  }
});
