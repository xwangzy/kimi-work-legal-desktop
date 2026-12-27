/** V56 第三轮产品评审在界面上的改动：判断都放在纯函数里，逐条验。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { comparePath, factsLeftLine, splitQuotes } from "../src/lib/signoff-page.ts";
import { parseDocTarget } from "../src/lib/doc-page.ts";
import { dateField, dateOf } from "../src/lib/deadline-page.ts";
import { suggestStance, toldStance } from "../src/lib/matter-place.ts";
import { matterDoubt } from "../src/lib/matter-fit.ts";
import { citedLines } from "../src/lib/citation-review.ts";
import { SCENARIOS, startGaps } from "../src/lib/scenarios.ts";
import { groupByRun } from "../src/lib/flow-groups.ts";
import { proceduralDue } from "../src/lib/issues-page.ts";

const STANCES = ["原告", "被告", "上诉人", "被上诉人", "申请人", "被申请人", "用人单位", "劳动者", "买方", "卖方"];

test("确认承认、放弃：写了承认的和对不上的句子先给看，其余收起；没有标记时照旧", () => {
  const q = (text: string, x: object = {}): never => ({ text, section: "", block: null, ...x }) as never;
  const a = q("甲"), b = q("乙", { admits: true }), c = q("丙", { off_scope: true }), d = q("丁");
  assert.deepEqual(splitQuotes([a, b, c, d]), { shown: [b, c], rest: [a, d] });
  assert.deepEqual(splitQuotes([a, b, c, d].slice(0, 1)).rest, []);
  assert.equal(splitQuotes([a, d, a, d]).shown.length, 1);
});

test("签发页说清还有几处事实没确认；都确认了就不说", () => {
  const m = (status: "confirmed" | "proposed", statement = "甲"): never => ({ raw: "x", nth: 1, status, facts: [{ fact_id: statement, statement, status }] }) as never;
  assert.equal(factsLeftLine([m("confirmed"), m("proposed", "乙"), m("proposed", "丙"), m("proposed", "丙")]), "稿子里写到的案件事实，有 2 条你们还没有确认过。", "同一条写在两处算一条，和下拉里的行数一样");
  assert.equal(factsLeftLine([m("confirmed")]), null);
  assert.equal(factsLeftLine(undefined), null);
});

test("“看这一版改了什么”带着上一版的编号打开成果页", () => {
  const path = comparePath("a 2", "a1");
  assert.equal(path, "/doc/a%202?from=a1");
  const t = parseDocTarget(path);
  assert.equal(t?.from, "a1");
  assert.equal(parseDocTarget("/doc/a2")?.from, undefined);
});

test("待登记的期限：改的是收到日期、起算日还是载明的日期，界面说对", () => {
  const svc = { due: "2026-12-24", as: { kind: "service", doc_type: "labor_application", served_on: "2026-12-14" } };
  assert.deepEqual([dateField(svc), dateOf(svc)], ["收到日期", "2026-12-14"]);
  const st = { due: "2027-12-01", as: { kind: "standing", rule_kind: "x", start: "2024-12-01" } };
  assert.deepEqual([dateField(st), dateOf(st)], ["起算日", "2024-12-01"]);
  assert.deepEqual([dateField({ due: "2026-12-30", as: { kind: "stated" } }), dateOf({ due: "2026-12-30" })], ["日期", "2026-12-30"]);
});

test("没有直说立场：谁告谁说清楚了就先选上，说不准的不猜", () => {
  for (const [text, want] of [
    ["供应商起诉我们要求支付货款 80 万，帮我写答辩状", "被告"],
    ["对方起诉我方，要我方付货款", "被告"],
    ["我们公司被宁波一家公司起诉了，要准备应诉", "被告"],
    ["刚收到起诉状副本和传票，下一步做什么", "被告"],
    ["员工申请仲裁要加班费和赔偿金", "用人单位"],
    ["昨天收到仲裁申请书，员工说我们违法解除劳动合同", "用人单位"],
    ["收到仲裁申请书，对方主张股权转让款", "被申请人"],
    ["我们要起诉对方拖欠货款", "原告"],
    ["公司拖欠我客户三个月工资", "劳动者"],
    ["客户被公司辞退了，想申请仲裁", "劳动者"],
    ["起草一份设备采购合同", null],
    ["整理这份判决书的裁判要点", null],
    ["被告收到起诉状后一直没有答辩，下一步怎么办", null],
    ["对方起诉后又撤诉了，查一下撤诉的后果", null],
  ] as const)
    assert.equal(toldStance(text), want, text);
  // 事项的立场选项里没有的写法不硬塞
  assert.equal(suggestStance("员工申请仲裁要加班费", ["原告", "被告"]), null);
  assert.equal(suggestStance("我方为受让方，对方起诉我方", STANCES.concat("受让方")), "受让方", "直说了的以直说的为准");
  assert.match(matterDoubt("员工申请仲裁要加班费", { title: "设备采购合同审查", stance: "买方" }) ?? "", /用人单位/);
});

test("开始之前还差什么一次说全：填的、添加的一起列，不是填好一样再冒下一样", () => {
  const card = SCENARIOS.find((c) => c.minMaterials > 0 && c.gives)!;
  const s = startGaps(card, { fields: ["我方立场", "收到日期"], needDocs: 1, wordGap: null, noCase: false });
  assert.match(s, /^还差：填写我方立场、收到日期；添加/);
  assert.ok(s.includes(card.gives!));
  assert.equal(startGaps(card, { fields: [], needDocs: 0, wordGap: null, noCase: false }), "");
  assert.equal(startGaps(card, { fields: [], needDocs: 1, wordGap: "x", noCase: false }), "还差：添加或勾选要修改的 Word 文书（.docx）");
});

test("事项的数据去向按任务归组：最近的在前，拦下的不算进发出的字数", () => {
  const r = (x: object): never => ({ outcome: "sent", chars: 100, foreign: false, ...x }) as never;
  const g = groupByRun(
    [r({ run_id: "a", created_at: "2026-12-01T01:00:00Z" }), r({ run_id: "b", created_at: "2026-12-03T01:00:00Z" }), r({ run_id: "a", created_at: "2026-12-02T01:00:00Z", outcome: "blocked", chars: 900 }), r({ run_id: "stk_1", what: "读《合同.docx》", created_at: "2026-11-01T01:00:00Z" }), r({ run_id: "stk_2", what: "认出要用的方法", created_at: "2026-10-31T01:00:00Z" })],
    [{ run_id: "a", title: "劳动仲裁答辩书" }],
  );
  assert.deepEqual(g.map((x) => x.runId), ["b", "a", null]);
  assert.equal(g[1]!.name, "劳动仲裁答辩书");
  assert.equal(g[1]!.line, "发出 1 次 · 1 次没有发出");
  assert.equal(g[2]!.name, "读材料、整理分析台等");
  assert.equal(g[2]!.records.length, 2, "后台小任务收成一组，不各占一行");
});

test("管辖异议、反请求的最后一天：还没登记的写明是按哪天收到算的", () => {
  const row = (due: object): never => ({ issue_id: "i", type: "procedural", choice: "", last_point: "答辩期满前", due }) as never;
  const now = Date.parse("2026-12-20T03:00:00Z");
  assert.equal(proceduralDue(row({ due: "2026-12-24", unregistered: "2026-12-14" }), now).text, "须在答辩期满前提出 · 12 月 24 日截止（还有 4 天） · 按 2026-12-14 收到算，还没登记");
  assert.doesNotMatch(proceduralDue(row({ due: "2026-12-24" }), now).text, /还没登记/);
});

test("引用框标出所引的那一款、那一项；对不上的整条照常显示", () => {
  const a = "应当具备下列条件：\n（一）拥护宪法；\n（二）取得资格；\n（三）实习满一年。\n此前取得的证书具有同等效力。";
  const hit = (raw: string) => citedLines(a, raw)?.filter((x) => x.hit).map((x) => x.text) ?? null;
  assert.deepEqual(hit("《某法》第五条第二款"), ["此前取得的证书具有同等效力。"]);
  assert.deepEqual(hit("《某法》第五条第一款第（二）项"), ["（二）取得资格；"]);
  assert.deepEqual(hit("《某法》第五条第三项"), ["（三）实习满一年。"]);
  assert.equal(hit("《某法》第五条第一款")!.length, 4, "这一款连同它的各项");
  assert.equal(hit("《某法》第五条"), null);
  assert.equal(hit("《某法》第五条第九款"), null);
  assert.equal(citedLines("只有一款。", "第一条第一款"), null, "只有一款的不用标");
});

test("确认行上点了“就在这个事项里开始”，不再弹一次同样的问题", async () => {
  const { readFileSync } = await import("node:fs");
  const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  assert.match(src("components/ScenarioStart.tsx"), /onStart=\{\(\) => void start\(\(quick\.elsewhere\?\.length \?\? 0\) > 0\)\}/);
  assert.match(src("components/RunSheet.tsx"), /p\.otherOk \? \{ other_matter_ok: true \}/);
  // 弹窗里那句要紧的话在确认行上也有，而且照实说：普通客户的公司名按原文发，要求保密的连公司名一起换
  assert.match(matterDoubt("写催款函", { title: "货款纠纷" }, [{ title: "某货款案" }]) ?? "", /姓名会先换成代号再发给 AI，公司名按原文发/);
  assert.match(matterDoubt("写催款函", { title: "货款纠纷" }, [{ title: "某货款案", alias: true }]) ?? "", /（包括公司名）会先换成代号/);
});
