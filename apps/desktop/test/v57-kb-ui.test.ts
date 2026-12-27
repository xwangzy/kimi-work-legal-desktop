/** V57 本地知识库的界面：纯函数与源码约束（D-742～D-747）。名字全部虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Graph, GraphNode, LawRef, NoteView, RunNote } from "../src/api-kb.ts";
import { lawHref, lawShort, shortLawLabel } from "../src/lib/kb-href.ts";
import { layout, nodeHref, visible } from "../src/lib/kb-graph.ts";
import { askWho, bodyParts, checkWhy, importText, knowledgeArg, NO_KNOWLEDGE, noteRows, PICK_MAX, pickNote, reachOptions, splitNames, titleFrom } from "../src/lib/kb-page.ts";
import { startExtras } from "../src/lib/pending-options.ts";
import { againBody } from "../src/lib/run-again.ts";
import { searchGroups } from "../src/lib/search.ts";

const src = (f: string): string => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const law = (x: Partial<LawRef> = {}): LawRef => ({ raw: "《民法典》第五百八十五条", target: "t585", law_name: "中华人民共和国民法典", article: 585, state: "ok", note: "现行（2021-01-01 施行）", lsv_id: "l", effective: "2021-01-01", text: "……", ...x });
const view = (x: Partial<NoteView> = {}): NoteView => ({ note: { status: "active" }, laws: [law()], links: { notes: [], matters: [], artifacts: [], cases: [] }, ...x }) as NoteView;

test("正文里点得动的：双链显示别名、连到标题；法条长的写法优先认；同一条的别的写法也点得动", () => {
  const v = view({ laws: [law({ raw: "《民法典》第五百八十五条第二款", also: ["《民法典》第585条"] })], links: { notes: [], matters: [], artifacts: [], cases: [{ label: "（2023）某01民终100号", key: "2023某01民终100" }] } as never });
  const p = bodyParts("见 [[损失怎么证明#算法|损失]]，按《民法典》第五百八十五条第二款和《民法典》第585条，参考（2023）某01民终100号。", v);
  assert.deepEqual(p.map((x) => [x.text, x.to?.kind ?? ""]), [["见 ", ""], ["损失", "note"], ["，按", ""], ["《民法典》第五百八十五条第二款", "law"], ["和", ""], ["《民法典》第585条", "law"], ["，参考", ""], ["（2023）某01民终100号", "case"], ["。", ""]]);
  assert.equal(p[1]!.to!.kind === "note" && p[1]!.to.label, "损失怎么证明");
});

test("要重新核对的原因写在正文上面：一条时写全，几条时指到右边；没变的不提示", () => {
  assert.equal(checkWhy(view()), "");
  assert.match(checkWhy(view({ laws: [law({ state: "newer", note: "现行版 2024-07-01 起施行，在你核对之后" })] })), /^《民法典》第五百八十五条：现行版 2024-07-01 起施行，在你核对之后。$/);
  assert.match(checkWhy(view({ laws: [law({ state: "changed" }), law({ state: "repealed" }), law()] })), /^引的 2 条法条有变化/);
  assert.match(checkWhy(view({ note: { status: "doubt" } as never })), /待核对/);
});

test("法条写在窄地方：条号一定留着，缩短的是法名", () => {
  assert.equal(shortLawLabel("《中华人民共和国民法典》第七百九十九条"), "《民法典》第七百九十九条");
  assert.equal(shortLawLabel("《最高人民法院关于审理买卖合同纠纷案件适用法律问题的解释》第二十条"), "《买卖合同纠纷案件解释》第二十条");
  assert.equal(lawShort("最高人民法院关于适用中华人民共和国民法典合同编通则若干问题的解释", 64, 8), "《民法典合同编通…》第64条");
  assert.equal(shortLawLabel("违约金过高怎么调"), "违约金过高怎么调");
});

const node = (id: string, kind: GraphNode["kind"], hop: number, x: Partial<GraphNode> = {}): GraphNode => ({ id, kind, label: id, hop, ...x }) as GraphNode;
const g: Graph = {
  center: "note:a",
  nodes: [node("note:a", "note", 0, { label: "违约金过高怎么调" }), node("law:1", "law", 1, { law: "中华人民共和国民法典", article: 585 }), node("law:2", "law", 1, { law: "中华人民共和国民法典", article: 584 }), node("matter:m", "matter", 2, { label: "云栖机电诉石桥重工货款" })],
  edges: [{ from: "note:a", to: "law:1" }, { from: "note:a", to: "law:2" }, { from: "law:1", to: "matter:m" }],
  left: 0,
} as Graph;
test("关系图：关掉一类，只连着它的也收起来；同一份数据排出来一样；字不叠；放不下的写明还有几个", () => {
  assert.deepEqual(visible(g, new Set(["law"])).nodes.map((n) => n.id), ["note:a"]);
  const a = layout(g, { w: 960, h: 540 });
  assert.deepEqual(a, layout(g, { w: 960, h: 540 }));
  assert.deepEqual(a.nodes.filter((n) => n.kind === "law").map((n) => n.short).sort(), ["《民法典》第584条", "《民法典》第585条"]);
  for (const [i, x] of a.nodes.entries()) for (const y of a.nodes.slice(i + 1)) assert.ok(Math.abs(x.x - y.x) > 60 || Math.abs(x.y - y.y) > 28, `${x.id} 与 ${y.id} 叠在一起`);
  for (const n of a.nodes) assert.ok(n.x > a.box.x && n.x < a.box.x + a.box.w && n.y > a.box.y && n.y < a.box.y + a.box.h, "都在画布里");
  const many: Graph = { center: "note:a", left: 3, nodes: [node("note:a", "note", 0), ...Array.from({ length: 30 }, (_, i) => node(`note:${i}`, "note", 1))], edges: Array.from({ length: 30 }, (_, i) => ({ from: "note:a", to: `note:${i}` })) } as Graph;
  const m = layout(many, { w: 280, h: 200 }, new Set(), 11);
  assert.deepEqual([m.nodes.length, m.more], [11, 23]);
  const t = performance.now();
  layout({ ...many, nodes: many.nodes.concat(Array.from({ length: 90 }, (_, i) => node(`law:x${i}`, "law", 2))), edges: many.edges.concat(Array.from({ length: 90 }, (_, i) => ({ from: `note:${i % 30}`, to: `law:x${i}` }))) }, { w: 960, h: 540 });
  assert.ok(performance.now() - t < 1500, "120 个点一次算完");
});
test("关系图：点哪个去哪个；没有地方可去的不当链接", () => {
  assert.equal(nodeHref(g.nodes[1]!), lawHref("中华人民共和国民法典", 585));
  assert.equal(nodeHref(node("note:kbn_1", "note", 1)), "/kb/kbn_1");
  assert.equal(nodeHref(node("matter:mat_1", "matter", 1)), "/matter/mat_1");
  assert.equal(nodeHref(node("case:x", "case", 1)), null);
});

test("开工前勾选：不能带的勾不上，要看名字的勾上才算看过，最多六条；一条没勾就不写进请求", () => {
  const n = (id: string, may: RunNote["may"]) => ({ id, may });
  const ask = { state: "ask", source_title: "乙的案子（虚构）", members: ["周明远"] } as const;
  let c = pickNote(NO_KNOWLEDGE, n("a", { state: "ok" }), true);
  c = pickNote(c, n("b", { ...ask, members: [...ask.members] }), true);
  assert.deepEqual(c, { use: ["a", "b"], ok: ["b"] });
  assert.deepEqual(pickNote(c, n("x", { state: "no", why: "别的客户" }), true), c);
  assert.deepEqual(pickNote(c, n("b", { ...ask, members: [] }), false), { use: ["a"], ok: [] });
  for (let i = 0; i < 9; i++) c = pickNote(c, n(`n${i}`, { state: "ok" }), true);
  assert.equal(c.use.length, PICK_MAX);
  assert.match(askWho({ ...ask, members: ["周明远"] }), /来自〈乙的案子（虚构）〉，周明远不在那个事项里。勾上就是同意/);
  assert.deepEqual([knowledgeArg(NO_KNOWLEDGE), knowledgeArg(undefined)], [{}, {}]);
  assert.deepEqual(startExtras({ knowledge: { use: ["a"], ok: [] } } as never).knowledge, { use: ["a"], ok: [] }, "从表单到确认框、排队都带着");
});

test("从头再来：上次勾的知识条目与确认一起带上，没有就不写", () => {
  const run = (knowledge?: unknown): any => ({ run_id: "r1", matter_id: "m1", scenario: "a1.agent_task", input_snapshot: { goal: "写意见", document_version_ids: [], ...(knowledge ? { knowledge } : {}) } });
  assert.deepEqual((againBody(run({ items: [{ id: "a" }, { id: "b" }], confirmed: { b: ["周明远"] } })) as any).knowledge, { use: ["a", "b"], ok: ["b"] });
  assert.equal("knowledge" in (againBody(run()) as any), false);
});

test("全局搜索：知识与法条各一组，点开到知识库页", () => {
  const gs = searchGroups({ matters: [], runs: [], deliverables: [], notes: [{ id: "kbn_1", title: "违约金过高怎么调", snippet: "约定的违约金", library: "商事组" }], laws: [{ law: "中华人民共和国民法典", article: 585, name: "《中华人民共和国民法典》第五百八十五条", snippet: "当事人可以约定" }] } as never, 0, {} as never, "违约金");
  assert.deepEqual(gs.map((x) => [x.kind, x.items[0]!.title, x.items[0]!.href]), [["note", "违约金过高怎么调", "/kb/kbn_1"], ["law", "《民法典》第五百八十五条", lawHref("中华人民共和国民法典", 585)]]);
});

test("小处：标题取问题第一句；别名分隔；能用在哪；导入结果；团队页按段对比", () => {
  assert.equal(titleFrom("## 对方说违约金太高怎么办？\n还有别的"), "对方说违约金太高怎么办");
  assert.deepEqual(splitNames("违约金调减、调低违约金，违约金调减"), ["违约金调减", "调低违约金"]);
  assert.deepEqual(reachOptions(null, false).map((o) => o.value), ["any", "matter"]);
  assert.deepEqual(reachOptions("云栖机电有限公司", true).map((o) => o.value), ["client", "matter", "any"]);
  assert.equal(importText({ added: 2, same: 1, renamed: [], skipped: [{ path: "a", why: "b" }], images: 0 }), "导进来 2 条；1 条和已有的一样，没有再存；1 份没有导。");
  assert.deepEqual(noteRows({ body: "甲\n\n乙" }, { body: "甲\n\n丙" }).map((x) => `${x.mark}${x.text}`), ["same甲", "new丙", "gone乙"]);
});

const FILES = ["pages/Kb.tsx", "components/KbEditor.tsx", "components/KbForm.tsx", "components/KbSave.tsx", "components/KbGraph.tsx", "components/KbRelated.tsx", "components/KbForRun.tsx", "components/KbOfMatter.tsx", "lib/kb-page.ts", "lib/kb-graph.ts", "lib/kb-href.ts"];
test("文案：不出现工程词，不许诺，没有占位；正文按不可信内容处理，不直接塞网页代码", () => {
  for (const f of FILES) {
    const text = src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(text, /dangerouslySetInnerHTML|innerHTML|window\.open/, f);
    const zh = [...text.matchAll(/[^\n]*[一-鿿][^\n]*/g)].map((m) => m[0]).join("\n");
    assert.doesNotMatch(zh, /保证(?!人|期)|不漏|即将推出|V57|D-\d{3}|节点|图谱|向量|召回/, f);
    for (const s of zh.match(/["`>][^"`<>]*[一-鿿][^"`<>]*["`<]/g) ?? []) assert.doesNotMatch(s.replace(/\$\{[^}]*\}/g, ""), /\b(run|token|hash|diff|markdown|id)\b/i, `${f}: ${s}`);
  }
});

test("找到的法条按所属的法归在一起，次序照最先出现的那一条；认不出条号的照原样", async () => {
  const { byLaw } = await import("../src/lib/kb-href.ts");
  const got = byLaw([{ name: "《甲法》第二十六条" }, { name: "《乙规定》第三条" }, { name: "《甲法》第五条之一" }, { name: "某个说明" }]);
  assert.deepEqual(got.map((g) => [g.law, g.rows.map((r) => r.no)]), [["甲法", ["第二十六条", "第五条之一"]], ["乙规定", ["第三条"]], ["某个说明", ["某个说明"]]]);
});
