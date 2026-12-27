/** V57 第九轮界面评审：表格改了哪几格看得出、同一件事列在一组、小改轮写明只核这几处。案情为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DiffRow } from "../src/api-doc.ts";
import { groupByTask } from "../src/lib/deliverables.ts";
import { diffCounts, diffSummary } from "../src/lib/doc-page.ts";
import { draftChoice } from "../src/lib/matter-ask.ts";
import { changedCells } from "../src/lib/office-view.ts";
import { revisionLine } from "../src/lib/run-conclusion.ts";
import { systemChecks } from "../src/lib/system-checks.ts";
import { buildSteps } from "../src/lib/timeline.ts";

const cell = (o: Partial<DiffRow>): DiffRow => ({ key: `${o.sheet}!${o.ref}`, kind: "changed", no: null, before: "", after: "", ...o }) as DiffRow;
const rows = [
  cell({ sheet: "依据清单", ref: "F5", at: "序号 4 的“核验状态”", before: "已对照原文", after: "已核，仅内部用" }),
  cell({ sheet: "发送前核对", ref: "D12", at: "序号 11 的“当前状态”", before: "【待填】", after: "" }),
  cell({ sheet: "发送前核对", ref: "A14", at: "序号 13 ", kind: "added", after: "13｜用印", cells: ["13", "用印"] }),
  cell({ sheet: "发送前核对", ref: "A9", at: "序号 8 ", kind: "removed", before: "8｜委托手续", cells: ["8", "委托手续"] }),
];

test("改了几格：数格子、不写成几段；每一格给位置、旧字、新字，点了能跳；删掉的行没地方跳", () => {
  assert.match(diffSummary(rows), /改了 2 格/);
  assert.doesNotMatch(diffCounts(rows).join(), /段/);
  const l = changedCells(rows);
  assert.deepEqual(l.map((x) => [x.label, x.hint, x.to]), [
    ["序号 4 的“核验状态”（依据清单）", "已对照原文 → 已核，仅内部用", { cell: { sheet: "依据清单", ref: "F5" } }],
    ["序号 11 的“当前状态”（发送前核对）", "【待填】 → 空", { cell: { sheet: "发送前核对", ref: "D12" } }],
    ["序号 13（发送前核对）", "新加的一行", { cell: { sheet: "发送前核对", ref: "A14" } }],
    ["序号 8（发送前核对）", "删掉了", null],
  ]);
  assert.equal(changedCells([rows[0]!])[0]!.label, "序号 4 的“核验状态”", "只动了一张表就不写表名");
});

test("任务页的一句：表格写是哪几格，文书照旧写第几段", () => {
  assert.equal(revisionLine({ changes: rows.slice(0, 2), from: { version: 4 } } as any, "依据与发送前核对"), "《依据与发送前核对》比第 4 版改了 2 格：序号 4 的“核验状态”、序号 11 的“当前状态”。");
  assert.match(revisionLine({ changes: [{ kind: "changed" }], places: ["第 6 段"], from: { version: 2 } } as any, "律师函")!, /改了 1 段，在第 6 段/);
});

test("成果页：追问和它接着的那次列在一组，取最新一次；另起的一件照旧分开", () => {
  const r = (run: string, thread: string, at: string) => ({ run_id: run, run_thread: thread, run_created_at: at, created_at: at });
  const g = groupByTask([r("r3", "r1", "3"), r("x", "x", "2"), r("r2", "r1", "2"), r("r1", "r1", "1")]);
  assert.deepEqual(g.map((t) => [t.run_id, t.rows.length]), [["r3", 3], ["x", 1]]);
  assert.deepEqual(groupByTask([{ run_id: "a", created_at: "1" }, { run_id: null, created_at: "1" }]).map((t) => t.run_id), ["a", null], "旧内核没有这一项，按任务分");
});

test("时间线写明只核这几处；自己存的一版不说“与生成时一致”", () => {
  const ev = (type: string, payload: unknown) => ({ event_id: 1, type, payload, created_at: "2026-12-25T00:00:00.000Z" }) as any;
  const small = JSON.stringify(buildSteps([ev("review.started", { small: true, changed: 3 }), ev("review.completed", { findings: 0, must: 0 })] as any));
  assert.match(small, /改动不大：只核对改过的几处和它们牵连到的地方，不整份重核/);
  assert.match(small, /改过的几处没有发现实质问题/);
  assert.doesNotMatch(small, /独立复核未发现/);
  assert.match(JSON.stringify(buildSteps([ev("review.started", {})] as any)), /独立复核/);
  const said = (o: object) => systemChecks({ materials: [], citations: { total: 0 }, open_items: [], file_integrity: "ok", ...o }, true).find((c) => c.label === "文件未被改动")!.text;
  assert.equal(said({}), "与生成时一致");
  assert.equal(said({ saved_by_hand: true }), "这一版存下以后没有被改动过");
});

test("点名认稿：名字里没写是哪种文书的，不打书名号、只说前半截也认得；照着它改别的不算点它", () => {
  const all = ["律师函 · 2026年8月绿植租摆费", "依据与发送前核对-2026年8月绿植租摆费", "金额测算-三笔到期款项", "律师函 · 2026年10月花材款", "依据与发送前核对-2026年10月花材款", "金额测算-2026年10月花材款"].map((title, i) => ({ title, version: 1, artifact_version_id: `artv_${i}`, main: /律师函/.test(title) }));
  const pick = (words: string): string | null => {
    const r = draftChoice(words, all.slice(0, 3) as never, all as never)!;
    return r.title === null ? null : [r.title, ...(r.also ?? []).map((x) => x.title)].join("＋");
  };
  assert.equal(pick("把依据与发送前核对第9项的五日内改成七日内"), null, "两笔各有一张同名的表，没说哪一笔：先问（该改 7）");
  assert.equal(pick("把8月绿植的依据与发送前核对第9项的五日内改成七日内"), all[1]!.title);
  assert.equal(pick("10月花材款的依据与发送前核对第9项改成七日"), all[4]!.title);
  assert.equal(pick("把8月的发送前核对第9项改成七日内"), all[1]!.title);
  assert.equal(pick("金额测算里的利率改成4%"), null);
  assert.equal(pick("三笔到期款项的金额测算里利率改成4%"), all[2]!.title);
  assert.equal(pick("依据与发送前核对第3项改成10月5日"), null, "要写进去的日期不是在说哪一笔");
  assert.equal(pick("按依据与发送前核对第9项，把8月的律师函期限改成七日"), all[0]!.title);
  assert.equal(pick("依据与发送前核对第9项和8月绿植的律师函期限都改成七日"), `${all[0]!.title}＋${all[1]!.title}`);
  assert.equal(pick("8月的依据与发送前核对第3项里律师函的日期写错了，改成12月"), all[1]!.title);
  assert.equal(pick("改一下律师函，把付款期限改成十日"), null);
});

test("架构第十八轮 N3：公式算出来的跟着变，另说一句，先说合计；不算进改了几格", () => {
  const more = [
    cell({ sheet: "工资", ref: "B2", at: "“月计薪天数”一行的“数值”", before: "21.75", after: "20.83" }),
    cell({ sheet: "工资", ref: "D5", at: "“2026-09”一行的“应付”", before: "1275.86", after: "1332.21", computed: true }),
    cell({ sheet: "工资", ref: "D8", at: "“合计”一行的“应付”", before: "3827.59", after: "3996.64", computed: true }),
  ];
  assert.equal(diffSummary(more), "改了 1 格，算出来的数跟着变了 2 格");
  assert.equal(revisionLine({ changes: more, from: { version: 1 } } as any, "加班费测算"), "《加班费测算》比第 1 版改了 1 格：“月计薪天数”一行的“数值”。算出来的数跟着变了 2 格，其中“合计”一行的“应付”由 3827.59 变成 3996.64。");
  assert.equal(changedCells(more)[2]!.hint, "3827.59 → 3996.64 · 跟着算出来的");
});

test("清单里字多的格子，给变了的那一截，不是两边各取前四十字", () => {
  const long = "核对对账单原件、送货签收单、开票记录与付款流水是否逐笔对得上，金额以双方盖章的对账单为准，";
  const [l] = changedCells([cell({ sheet: "核对", ref: "D9", at: "序号 9 的“要求”", before: `${long}写明出处`, after: `${long}写明出处与页码` })]);
  assert.match(l!.hint, /写明出处 → .*写明出处与页码$/);
  assert.ok(l!.hint.length < 90, l!.hint);
  assert.equal(changedCells([cell({ sheet: "核对", ref: "F1", at: "表头", before: "", after: "新加一列“经办人”" })])[0]!.hint, "新加一列“经办人”");
});
