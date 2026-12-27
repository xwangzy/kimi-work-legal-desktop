/** V56 产品评审 P1-4：引用按法条归组、系统回看认出已改的怎么写。 */
import test from "node:test";
import assert from "node:assert/strict";
import { lawGroups, type CitationItem } from "../src/lib/citation-review.ts";
import { doneText } from "../src/lib/signoff-page.ts";

const c = (key: string, o: Partial<CitationItem> = {}): CitationItem => ({ raw: "《中华人民共和国劳动合同法》第四十条", state: "verified", reason: null, kind: "ok", key, law_name: "中华人民共和国劳动合同法", effective: "2013-07-01", article_text: "第四十条原文", section: "一、关于解除", ...o }) as CitationItem;

test("同一条法条合成一张、条文只列一遍；不通过的、库外的、已定的、要另核时点的不进组，也不丢", () => {
  const items = [c("a"), c("b", { raw: "《中华人民共和国劳动合同法》第四十条第一项", section: "三、关于补偿" }), c("n", { raw: "第四十七条", article_text: "第四十七条原文" }), c("o", { raw: "《劳动争议调解仲裁法》第二十七条", law_name: "中华人民共和国劳动争议调解仲裁法" }), c("w", { kind: "wrong" }), c("d", { kind: "outside" }), c("e", { decision: "supported" }), c("h", { timing: "按事件时点核对" }), c("k", { kind: "case", law_name: null })];
  const r = lawGroups(items);
  assert.deepEqual(r.groups.map((g) => [g.law, g.articles.map((a) => [a.title, a.items.map((i) => i.key)])]), [["劳动合同法", [["第四十条", ["a", "b"]], ["第四十七条", ["n"]]]], ["劳动争议调解仲裁法", [["第二十七条", ["o"]]]]]);
  assert.deepEqual(r.rest.map((i) => i.key).sort(), ["d", "e", "h", "k", "w"]);
});

test("系统回看认出已落实的：写系统，不写成同事点过", () => {
  assert.equal(doneText({ kind: "reviewer", done: { by: "", at: "t", action: "system", note: null } }, {}, () => "12-18 10:00"), "系统回看：已改到（12-18 10:00）");
});

test("签发页“去处理”落到第一条要处理的那一行，不落到整区", async () => {
  const { undoneRows } = await import("../src/lib/signoff-page.ts");
  const v = {
    checked: [
      { item: "rq:done", kind: "reviewer", done: { by: "", at: "", action: "system", note: null }, recheck: false },
      { item: "rq:1", kind: "reviewer", done: null, recheck: false },
      { item: "adm:1", kind: "admission", done: null, recheck: false },
    ],
    confirm: [
      { item: "c1", confirmed: true, returned: null },
      { item: "c2", confirmed: false, returned: null },
    ],
  } as any;
  assert.deepEqual(undoneRows({ code: "reviewer_open", text: "" }, v), ["so-rq:1"]);
  assert.deepEqual(undoneRows({ code: "check_open", text: "" }, v), ["so-adm:1"]);
  assert.deepEqual(undoneRows({ code: "check_open", text: "写一句理由" }, v), []);
  assert.deepEqual(undoneRows({ code: "confirm", text: "还有几项要你逐条确认" }, v), ["so-c2"]);
});

test("问答没取得回答：话不说两遍；能再试一次，“已停止生成”不算失败", async () => {
  const { noticeText, failedNotice } = await import("../src/lib/chat-notice.ts");
  assert.equal(noticeText("未能取得回答：AI 服务暂时不可用，这次没有取得回答：请稍后再问"), "AI 服务暂时不可用，这次没有取得回答：请稍后再问");
  assert.equal(noticeText("未能取得回答：回答中途中断"), "未能取得回答：回答中途中断");
  assert.equal(failedNotice("未能取得回答：回答中途中断"), true);
  assert.equal(failedNotice("已停止生成：还没有生成内容"), false);
});

test("审阅表先试填：标了内部的排在最后，不拿它当第一份", async () => {
  const { blankDocs } = await import("../src/lib/table-review.ts");
  assert.deepEqual(blankDocs([{ document_version_id: "a", internal: true }, { document_version_id: "b" }, { document_version_id: "c" }], [{ document_version_id: "c" }]), ["b", "a"]);
});

test("签发页能一起点的组：系统拦下的同一种情况、同一类不必单独点的取舍，两条以上才归组；承认、已处理的不进组", async () => {
  const { batchGroups } = await import("../src/lib/signoff-page.ts");
  const v = {
    checked: [
      { item: "a1", kind: "admission", group: "g", done: null, recheck: false },
      { item: "a2", kind: "admission", group: "g", done: null, recheck: false },
      { item: "a3", kind: "admission", group: "g", done: { by: "", at: "", action: "false_positive", note: null }, recheck: false },
      { item: "a4", kind: "admission", group: "h", done: null, recheck: false },
      { item: "r1", kind: "reviewer", group: "r", done: null, recheck: false },
    ],
    confirm: [
      { item: "p1", kind: "procedural", alone: false, confirmed: false, returned: null },
      { item: "p2", kind: "procedural", alone: false, confirmed: false, returned: null },
      { item: "p3", kind: "partial", alone: true, confirmed: false, returned: null },
      { item: "ad", kind: "admit", alone: true, confirmed: false, returned: null },
      { item: "x1", kind: "partial", alone: true, confirmed: false, returned: null },
    ],
  } as any;
  const g = batchGroups(v);
  assert.deepEqual(g.checks.map((x) => x.map((r) => r.item)), [["a1", "a2"]]);
  assert.deepEqual(g.confirms.map((x) => x.map((r) => r.item)), [["p1", "p2"]]);
});

test("预览里事实上标放到这一小句末尾，不插在句中；和前一个字绑在一起；法条角标仍紧跟", async () => {
  const { placeMarks } = await import("../src/lib/cite-scan.ts");
  const text = "认可经济补偿差额10,667.47元，超出部分请求驳回。依据第四十条。";
  const f = { fact: "proposed" as const, id: "f" };
  const c = { id: "c" } as { id: string; fact?: undefined };
  const show = (ps: any[]) => ps.map((p) => (p.k === "text" ? p.s : p.k === "at" ? `[${p.s}]` : `${p.glue ? p.glue.s : ""}^${p.c.id}${p.tail ?? ""}`)).join("");
  const at = text.indexOf("差额");
  const law = text.indexOf("第四十条");
  assert.equal(show(placeMarks<any>(text, [{ start: at, end: at + 2, c: f }, { start: law, end: law + 4, c }])), "认可经济补偿[差额]10,667.47元^f，超出部分请求驳回。依据第四十条^c。");
  // 事实处就在句末：上标和事实处最后一个字绑在一起
  const t2 = "于2026年4月15日";
  assert.deepEqual(placeMarks<any>(t2, [{ start: 1, end: t2.length, c: f }]).map((p) => p.k), ["text", "at", "sup"]);
  // 一句里两处都已确认：并成一枚，悬停两条都在；状态不同的各留一枚
  const t3 = "合同于4月20日签订、8月31日解除；";
  const d1 = { fact: "confirmed" as const, id: "a", title: "签订日" };
  const d2 = { fact: "confirmed" as const, id: "b", title: "解除日" };
  const at1 = { start: 3, end: 8 };
  const at2 = { start: t3.indexOf("8月"), end: t3.indexOf("解除") };
  const two = placeMarks<any>(t3, [{ ...at1, c: d1 }, { ...at2, c: d2 }]).filter((p) => p.k === "sup") as any[];
  assert.deepEqual(two.map((p) => [p.c.title, p.tail]), [["签订日\n解除日", "；"]]);
  assert.equal(placeMarks<any>(t3, [{ ...at1, c: d1 }, { ...at2, c: { ...d2, fact: "proposed" } }]).filter((p) => p.k === "sup").length, 2);
});

test("任务页写出取不到条文的是哪几条；旧内核只给次数时照旧", async () => {
  const { lawMissingText } = await import("../src/lib/run-account.ts");
  assert.equal(lawMissingText({ law: { searches: 0, articles: 3, missing: 5, missing_names: ["《企业职工患病或非因工负伤医疗期规定》第三条", "《企业职工患病或非因工负伤医疗期规定》第四条"] } }), "《企业职工患病或非因工负伤医疗期规定》第三条、《企业职工患病或非因工负伤医疗期规定》第四条：法规库里没有原文，请对照官方文本核对");
  assert.equal(lawMissingText({ law: { searches: 0, articles: 3, missing: 5 } }), "有 5 次没取到条文，用到时请查官方文本");
  assert.equal(lawMissingText({ law: { searches: 0, articles: 3, missing: 0 } }), null);
});

test("任务页材料浮层点外面、按 Esc 收起", async () => {
  const { readFileSync } = await import("node:fs");
  const rv = readFileSync(new URL("../src/pages/RunView.tsx", import.meta.url), "utf8");
  assert.match(rv, /useDismiss<HTMLSpanElement>\(matsOpen, \(\) => setMatsOpen\(false\)\)/);
  assert.match(rv, /className="mats-chip-wrap" ref=\{matsRef\}/);
});

test("版本署名：任务里写出来的写“AI 生成 · 某某发起”，不记成“我”", async () => {
  const { versionWho } = await import("../src/lib/doc-page.ts");
  assert.equal(versionWho({ by: "u1", ai: true }, { u2: "林律师" }, "u1"), "AI 生成 · 我发起");
  assert.equal(versionWho({ by: "u2", ai: true }, { u2: "林律师" }, "u1"), "AI 生成 · 林律师发起");
  assert.equal(versionWho({ by: "u1", ai: false }, {}, "u1"), "我");
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../src/components/DocCompare.tsx", import.meta.url), "utf8"), /versionWho\(x, page\.names, page\.me\)/);
});

test("替你定了什么：没填的选项与按缺省办的事项口径合在一处，计入要留意的条数", async () => {
  const { decidedForYou, accountFlags } = await import("../src/lib/run-account.ts");
  const a = { tracked: true, read: [], unread: [], law: { searches: 0, articles: 0, missing: 0 }, calc: [], external: [], defaults: ["管辖地没填：没有按地域核对地方性规定"] };
  assert.deepEqual(decidedForYou(a, ["审查立场", "篇幅"]), ["审查立场、篇幅：你没填，由助手按材料判断", "管辖地没填：没有按地域核对地方性规定"]);
  assert.equal(accountFlags(a, ["审查立场"]), 2);
  assert.deepEqual(decidedForYou({}, []), []);
});

test("首页待我决定：没做成的任务一行，写任务名、为什么停、去哪看", async () => {
  const { inboxGroups, inboxCount } = await import("../src/lib/home-inbox.ts");
  const v = { today: "2026-12-20", drafts: [], dates: [], decide: [{ kind: "failed" as const, run_id: "r1", matter_id: "m1", matter_title: "买卖合同纠纷（虚构）", scenario: "a1.agent_task", goal: "起草答辩状", title: null, status: "timed_out", at: new Date(Date.now() - 3_600_000).toISOString(), from: null, due: null }] };
  const row = inboxGroups(v)[0]!.rows[0]!;
  assert.equal(row.text, "“起草答辩状”没做成");
  assert.equal(row.sub, "超时停下 · 去看原因，可以重新运行 · 1 小时前");
  assert.equal(row.to, "/run/r1/m1");
  assert.equal(inboxCount(v), 1);
});

test("任务结论补一行：对方主张认了多少（按争点页）", async () => {
  const { issueTally } = await import("../src/lib/run-conclusion.ts");
  const is = (type: string, choice: string) => ({ type, choice }) as any;
  assert.equal(issueTally([is("opponent", "admit"), is("opponent", "partial"), is("opponent", "deny"), is("opponent", "deny"), is("opponent", "undecided"), is("ours", "lead")]), "对方 5 项主张：认 1 项、部分认 1 项、不认 2 项、1 项你还没定");
  assert.equal(issueTally([is("ours", "lead")]), null);
});

test("要件页：案件类型没定时说像哪一类、从哪看出来；猜不出就请律师先选", async () => {
  const { caseTypeHint } = await import("../src/lib/analysis-page.ts");
  const types = { labor: "劳动争议" };
  assert.equal(caseTypeHint({ guess: "labor", guess_from: "material" }, types), "要件清单按案件类型列，现在还没定。看材料开头写的案由，像是劳动争议：");
  assert.match(caseTypeHint({ guess: "labor" }, types), /看事项和材料的名称/);
  assert.match(caseTypeHint({ guess: null }, types), /先在上面选案件类型/);
});

test("事实：同一天、说法大半相同的并成一组；金额对不上的算说法不一致；连过“说法不一致”的原文也算", async () => {
  const { mergeFacts, conflictingFacts } = await import("../src/lib/facts.ts");
  const f = (id: string, statement: string, on: string | null, amount: number | null, doc: string, quote: string | null = null) => ({ fact_id: id, statement, occurred_on: on, amount_yuan: amount, document_version_id: doc, status: "proposed" as const, quote });
  const list = [
    f("a", "公司向林某发出解除劳动合同通知书", "2026-05-20", null, "d1"),
    f("b", "公司向林某发出《解除劳动合同通知书》", "2026-05-20", null, "d2"),
    f("c", "公司支付经济补偿 10,667.47 元", "2026-05-25", 10667.47, "d1"),
    f("d", "公司支付经济补偿 9,800 元", "2026-05-25", 9800, "d3"),
    f("e", "林某提交病假条", "2026-05-20", null, "d1"),
    f("g", "林某提交病假条", null, null, "d4", "病假条一张，自五月一日起"),
  ];
  const g = mergeFacts(list);
  assert.deepEqual(g.map((x) => [x.lead.fact_id, ...x.rest.map((y) => y.fact_id)]), [["a", "b"], ["c", "d"], ["e"], ["g"]]);
  assert.deepEqual(g[1]!.conflict, { amounts: [10667.47, 9800] });
  assert.equal(g[0]!.conflict, null);
  const odd = conflictingFacts(list, [{ rel: "conflicts", from: { document_version_id: "d4", quote: "病假条一张，自五月一日起" }, to: { document_version_id: "d5", quote: "未收到病假条" } }, { rel: "supports", from: { document_version_id: "d1", quote: "x" }, to: { document_version_id: "d2", quote: "y" } }]);
  assert.deepEqual([...odd].sort(), ["c", "d", "g"]);
});

test("事实页：可以从一条事实直接连到另一段原文；按争点、同一件事都能看完后一起确认", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/components/FactsPanel.tsx", import.meta.url), "utf8");
  assert.match(src, /<PassageLinker[\s\S]*init=\{linking\}/);
  assert.match(src, /确认这一组（/);
  assert.match(src, /data-seen=\{f\.fact_id\}/);
  const pl = readFileSync(new URL("../src/components/PassageLinker.tsx", import.meta.url), "utf8");
  assert.match(pl, /init\?: \{ document_version_id: string; quote: string \}/);
});

test("材料预览里也能把一段原文连到另一份材料", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/pages/Matter.tsx", import.meta.url), "utf8");
  assert.match(src, /把这份里的一段连到另一份/);
  assert.match(src, /init=\{\{ document_version_id: linkFrom, quote: "" \}\}/);
});

test("合并时怎么叫：一边是助手写的叫 AI；两边都是同一个人的，带上第几版；不把自己的那版叫“同事”（V57 D-1239）", async () => {
  const { sideNames } = await import("../src/lib/doc-page.ts");
  const v = (id: string, version: number, by: string, ai = false) => ({ artifact_version_id: id, version, by, ai });
  const vs = [v("a", 2, "u1", true), v("b", 4, "u1", true), v("c", 3, "u1"), v("d", 5, "u2")];
  const say = (...ids: string[]) => [...sideNames(ids, vs, { u2: "林律师" }, "u1").values()];
  assert.deepEqual(say("b", "a"), ["AI（第 4 版）", "AI（第 2 版）"]);
  assert.deepEqual(say("c", "a"), ["我", "AI"]);
  assert.deepEqual(say("c", "d"), ["我", "林律师"]);
  assert.deepEqual(say("d", "x"), ["林律师", "同事"]);
});
