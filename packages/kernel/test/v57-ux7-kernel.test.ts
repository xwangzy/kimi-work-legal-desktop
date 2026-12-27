/** V57 第六轮界面评审（内核侧）：待填写在哪一方名下、跳过的题、成果里的数在材料里写着。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { skippedQuestions } from "../src/executor/kap-agent-client.ts";
import { createXlsx, readZipEntries, withFrozenCols, writeZip } from "@zr-legal/docx-engine";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { splitHandling } from "../src/services/reply-handling.ts";
import { extractCitations, joinCitationCells, unrecognizedArticleRefs } from "../src/tools/tools/citations.ts";
import { threadAbout, threadName } from "../src/services/artifact-lineage.ts";
import { artifactFactMarks, withSources } from "../src/services/artifact-facts.ts";
import { blanksIn, cellNames } from "../src/services/placeholders.ts";
import { submitFacts } from "../src/services/review-cards.ts";
import { importText, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";

const at = (...lines: string[]) => blanksIn(lines.map((text, i) => ({ key: `b${i}`, no: i + 1, text }))).map((b) => b.whose ?? (b.above ? `上一行 ${b.above}` : null));

test("待填写在谁名下：保证人、配偶、出具人各是各的；认不出的给上一行原文，不猜", () => {
  assert.deepEqual(at("甲方（出借人）：岚湾贸易有限公司", "统一社会信用代码：【待填】", "乙方一（保证人）：荀伯衡", "身份证号：【待填】", "乙方二：云州启樾物流有限公司", "法定代表人：【待填】", "乙方配偶（知悉并同意）：【待填】", "身份证号：【待填】").filter(Boolean), [
    "甲方 岚湾贸易有限公司",
    "乙方一 荀伯衡",
    "乙方二 云州启樾物流有限公司",
    "乙方配偶",
  ]);
  assert.deepEqual(at("出具人：【待填：姓名】", "身份证号：【待填】").at(-1), "出具人");
  assert.match(at("6.1 甲方应将借款汇入乙方指定的下列账户：", "开户行：【待填】")[0]!, /^上一行 .*下列账户/);
  assert.match(at("甲方（盖章）：岚湾贸易　　乙方（盖章）：启樾物流", "法定代表人：【待填】")[0]!, /^上一行 /, "并排两方，分不出是谁的");
  assert.deepEqual(at("乙方：荀伯衡", "日期：【待填】"), [null]);
});

test("没答的题记下是第几题、问的什么，整张跳过的也记；全答了的不记", () => {
  const q = { questions: [{ id: "a", question: "给几天？" }, { id: "b", question: "抬头写谁？" }, { id: "c", question: "要不要抄送？" }] } as never;
  assert.deepEqual(skippedQuestions(q, { a: { kind: "single", option_id: "1" }, b: { kind: "skipped" } }), [{ no: 2, q: "抬头写谁？" }, { no: 3, q: "要不要抄送？" }]);
  assert.deepEqual(skippedQuestions(q, { a: { kind: "single" }, b: { kind: "single" }, c: { kind: "other" } }), []);
  assert.deepEqual(skippedQuestions(q, {}).map((x) => x.no), [1, 2, 3]);
  assert.deepEqual(skippedQuestions(undefined, {}), []);
});

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "ux7-firm");
});
after(async () => {
  await tk.kernel.close();
});

test("成果里的数：没确认的事实写着的挂上那一条；材料里写着的说在哪一份；写稿当天的日期不算；自己算的照说", { timeout: 60_000 }, async () => {
  const { inv, kernel } = tk;
  const m = (await inv("matters.create", { title: "对账（虚构）", stance: "原告", consent_status: "agreed" })).matter.matter_id;
  await importText(inv, m, "对账单.txt", "2026年3月对账\n钢卷 单价 4,800.00 合计 96,000.00\n仓储费 7,350 元\n");
  const live = liveTaskIdentity(tk, m, "ux7");
  submitFacts({ db: kernel.db, blobs: kernel.blobs }, { tenantId: live.tid, matterId: m, runId: live.rid }, {
    facts: [
      { statement: "被告于2026年5月8日提走钢卷二十吨。", kind: "event", occurred_on: "2026-05-08" },
      { statement: "双方约定货款总额为 96,000 元。", kind: "event" },
    ],
  } as never);
  for (const f of (await inv("facts.list", { matter_id: m })).facts as { fact_id: string; statement: string }[]) if (f.statement.startsWith("被告")) await inv("facts.decide", { matter_id: m, fact_id: f.fact_id, decision: "confirm" });
  const text = ["被告于2026年5月8日提走钢卷，尚欠 96,000 元。", "被告于2026年5月8日提走钢卷，仓储费 7,350 元未付。", "被告于2026年5月8日提走钢卷，利息为 1,234 元。", "被告于2026年5月8日提走钢卷，违约金暂计至2026年12月25日。"].join("\n");
  const marks = withSources(kernel.db, m, artifactFactMarks(kernel.db, m, text, { from: "2026-12-24", to: "2026-12-25" }));
  const of = (n: number) => marks.find((x) => x.para === n)!;
  assert.deepEqual([of(0).unmatched, of(0).facts.some((f) => f.status === "proposed" && f.statement.includes("96,000"))], [undefined, true], "没确认的事实写着它：去确认那一条");
  assert.deepEqual([of(1).unmatched, of(1).sourced], [["7,350 元"], [{ value: "7,350 元", filename: "对账单.txt" }]]);
  assert.deepEqual([of(2).unmatched, of(2).sourced], [["1,234 元"], undefined]);
  assert.equal(of(3).unmatched, undefined, "写稿那天的暂计日不算案件事实");
  assert.deepEqual(artifactFactMarks(kernel.db, m, text).find((x) => x.para === 3)?.unmatched, ["2026年12月25日"], "不知道哪天写的，照旧列出");
});

test("依据表里条号很长的一格也接得上法名（五个条号三十多字，原先整格不认）", () => {
  const t = "法源及施行日\n条号\n《中华人民共和国民法典》（2021年1月1日施行）\n第一百八十八条、第二百零一条、第二百零三条、第二百零四条、第三百一十一条\n规定三年诉讼时效";
  assert.match(joinCitationCells(t), /施行）第一百八十八条、第二百零一条/);
  assert.equal(extractCitations(joinCitationCells(t)).length, 5);
  assert.doesNotMatch(joinCitationCells("《中华人民共和国民法典》\n第一百八十八条规定的诉讼时效期间为三年，自权利人知道或者应当知道权利受到损害以及义务人之日起计算"), /典》第一百八十八条/, "下一段是一句话的不接");
});

test("早先做的宽表只冻了表头行：只看时补冻左边几列，存着的不动；窄表、已冻好的原样", () => {
  const row = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? "序号" : `第${i}栏`));
  const body = (n: number) => Array.from({ length: n }, (_, i) => `${i}`);
  const now = createXlsx([{ name: "甲", rows: [row(9), body(9)] }, { name: "乙", rows: [row(4), body(4)] }] as never);
  assert.equal(withFrozenCols(now), now, "现在做的已经冻好");
  const files = readZipEntries(now);
  const old = writeZip([...files].map(([name, data]) => ({ name, data: Buffer.from(name.includes("worksheets/") ? data.toString("utf8").replace(/<pane xSplit[^>]*>/, '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>') : data.toString("latin1"), name.includes("worksheets/") ? "utf8" : "latin1") })));
  const seen = readZipEntries(withFrozenCols(old));
  assert.equal(seen.get("xl/worksheets/sheet1.xml")!.toString("utf8"), files.get("xl/worksheets/sheet1.xml")!.toString("utf8"), "补回去和现在做的一样");
  assert.doesNotMatch(seen.get("xl/worksheets/sheet2.xml")!.toString("utf8"), /xSplit/, "四列的不冻列");
});

test("内部稿没核的四句：委托手续待办、律师口述不报；数没核到最新的只提醒，不说整句要删", () => {
  const body = ["本所依法接受云州沐禾花艺有限公司的委托，现就贵司支付花材款事宜致函。", "按一年期LPR 3.00%加计50%即年利率4.50%计算，自2026年12月1日起暂计至2026年12月25日。", "该理由有仓库签收单为证。"];
  const inner = ["委托手续未提供，待办", "现有报价数据核至2026年10月20日，之后报价未核实", "签收单没有原件，没有依据"];
  const docs = [{ filename: "律师函.docx", text: body.join("\n") }, { filename: "依据与发送前核对.xlsx", text: inner.join("\n") }];
  const got = inner.map((x, i) => parseInsiderClash(`没核｜${x}｜律师函.docx｜${body[i]!.replace(/。$/, "")}｜删去这一句`, docs as never, []));
  assert.equal(got[0]!.length, 0);
  assert.equal(got[1]![0]?.must, false);
  assert.match(got[1]![0]!.problem + got[1]![0]!.fix, /核到最新/);
  assert.doesNotMatch(JSON.stringify(got), /塌/);
});

test("答复里那句独立复核：一个字没动的不说“都改过了”；有几条核过不用改的分开说", () => {
  const reply = "写好了。\n\n## 独立复核处理情况\n\n1. 文件里本来就这么写：合同第 3 条。\n2. 已有来源：对方回函。\n";
  const one = (o: Parameters<typeof splitHandling>[1]) => splitHandling(reply, o).reply;
  assert.match(one({ asked: [1, 2], settled: [1, 2], open: [], unknown: [], justified: 2, untouched: true }), /助手逐条核过，文件没有再改/);
  assert.match(one({ asked: [1, 2], settled: [1, 2], open: [], unknown: [], justified: 1 }), /改了 1 条，1 条核过不用改/);
  assert.match(one({ asked: [1, 2], settled: [1, 2], open: [], unknown: [] }), /助手都改过了/);
});

test("最近任务：追问归到最初那件；同一张卡片做过两回的带上成果写的对象，代号还原", async () => {
  const k = await makeKernel({ ZR_MODEL_PROVIDER: "fake" });
  try {
    const mid = (await k.inv("matters.create", { title: "合成花材款", stance: "seller" })).matter.matter_id;
    const db = k.kernel.db;
    const at = db.get<{ tenant_id: string; created_by: string }>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [mid])!;
    const run = (title: string, prev?: string): string => {
      const id = `run_${randomUUID()}`;
      db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by) VALUES (?,?,?,'a1.agent_task','v1','succeeded',?,?,?)`, [id, at.tenant_id, mid, id, JSON.stringify({ title, goal: "请起草。", ...(prev ? { followup_of: prev } : {}) }), at.created_by]);
      return id;
    };
    let n = 0;
    const file = (runId: string, kind: string, filename: string): void => {
      const put = k.kernel.blobs.put(Buffer.from(filename), mid);
      db.run(`INSERT INTO artifact_versions (artifact_version_id, tenant_id, matter_id, run_id, kind, version, audience, status, filename, sha256, storage_uri, open_items, manifest, created_by, lineage) VALUES (?,?,?,?,?,?,'internal','draft',?,?,?,'[]','{}',?,?)`, [`av_${randomUUID()}`, at.tenant_id, mid, runId, kind, (n += 1), filename, put.sha256, put.storage_uri, at.created_by, randomUUID()]);
    };
    const one = run("律师函 / 催告函");
    file(one, "agent_report", "律师函.docx");
    file(one, "agent_table", "依据与发送前核对-花材供应货款-截至2026-12-24.xlsx");
    const two = run("律师函 / 催告函");
    file(two, "agent_table", "依据与发送前核对-2026年10月花材款.xlsx");
    const more = run("律师函 / 催告函", two);
    const lone = run("起草起诉状");
    file(lone, "agent_report", "民事起诉状-花材款.docx");
    // 同事电脑的钟慢了：追问记的时间比它接着的那次还早
    db.run(`UPDATE runs SET created_at = '2020-01-01T00:00:00Z' WHERE run_id = ?`, [more]);
    const rows = new Map<string, any>((await k.inv("runs.list_recent", { limit: 100 })).runs.map((r: any) => [r.run_id, r]));
    assert.deepEqual([rows.get(one).thread, rows.get(more).thread, rows.get(two).thread], [one, two, two]);
    assert.deepEqual([rows.get(one).about, rows.get(two).about, rows.get(more).about], ["花材供应货款", "2026年10月花材款", "2026年10月花材款"]);
    assert.ok(!("about" in rows.get(lone)), "没有重名的不加");
    assert.equal(threadName(db, more), "律师函 / 催告函 · 2026年10月花材款");
    const three = run("律师函 / 催告函");
    file(three, "agent_table", "核对-〔自然人·4AB8P6〕欠款.xlsx");
    assert.equal(threadAbout(db, three), "", "没法还原的不把代号给律师看");
    // 成果页、等我处理用同一份名字（V57 第七轮界面评审该改 2）；第一次还在做的先不带对象：先出的附表名字未必是这一封的。追问在跑时照带
    const arts = new Map<string, any>((await k.inv("artifacts.list", { matter_id: mid })).artifacts.map((a: any) => [a.run_id, a]));
    assert.deepEqual([arts.get(one)?.run_about, arts.get(two)?.run_about, arts.get(lone)?.run_about ?? null], ["花材供应货款", "2026年10月花材款", null]);
    const aboutNow = async (): Promise<unknown[]> => {
      const now = new Map<string, any>((await k.inv("runs.list_recent", { limit: 100 })).runs.map((r: any) => [r.run_id, r]));
      return [now.get(one).about, now.get(more).about];
    };
    db.run(`UPDATE runs SET status = 'running' WHERE run_id = ?`, [more]);
    assert.deepEqual(await aboutNow(), ["花材供应货款", "2026年10月花材款"]);
    db.run(`UPDATE runs SET status = 'running' WHERE run_id = ?`, [two]);
    assert.deepEqual(await aboutNow(), ["花材供应货款", ""]);
  } finally {
    await k.kernel.close();
  }
});

test("清单里没有的日期、金额记下在稿子里第几处；法规名称里的条号不算没写明出处；格子的列名只叫“内容”的不写", () => {
  const row = (i: number, day: string | null, statement: string) => ({ fact_id: `f${i}`, statement, status: "confirmed", occurred_on: day, quote: null, filename: null, decided_by: null, party: null, amount_yuan: null });
  const facts = [row(1, "2026-09-12", "LC-03于2026年9月12日交付石禾公司。"), row(2, "2026-09-10", "砺川公司于2026年9月10日向迅屿公司交付三台数控铣床。")];
  const text = "时效自2026年10月13日起算，对外写2027年10月13日。\n砺川公司于2026年9月10日向迅屿公司交付三台数控铣床，石禾公司于2027年10月13日前可主张。";
  const marks = artifactFactMarks({ all: (sql: string) => (/calc_results/.test(sql) ? [] : facts) } as never, "m", text);
  const spots = marks.flatMap((m) => m.spots ?? []);
  assert.ok(spots.length > 0);
  for (const s of spots) assert.ok(text.split(s.value).length > s.nth, `${s.value} 第 ${s.nth} 处`);
  assert.ok(marks.some((m) => m.unmatched?.includes("2027年10月13日") && m.spots?.some((s) => s.value === "2027年10月13日" && s.nth === 2)), JSON.stringify(marks));
  assert.equal(unrecognizedArticleRefs("依据《最高人民法院关于〈中华人民共和国公司法〉第八十八条第一款不溯及适用的批复》处理。", []), 0);
  assert.equal(unrecognizedArticleRefs("依照第五百八十五条处理。", []), 1);
  const cells = [["项目", "内容"], ["不动产坐落", "【待填】"]].flatMap((r, i) => r.map((t, j) => ({ text: t, cell: { table: 1, row: i + 1, col: j + 1 } })));
  assert.equal(cellNames(cells).at(-1), "“不动产坐落”");
});
