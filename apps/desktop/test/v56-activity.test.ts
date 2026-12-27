/** V56 D-540：思考过程与步骤的排法（活动组、助手写的话、单独一行的事）、正在想的那一段接在哪儿、内部说法换成律师话。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { activityItems, liveThought } from "../src/lib/activity.ts";
import { lawyerWords, planWords } from "../src/lib/lawyer-words.ts";
import { splitPlan } from "../src/lib/plan-sections.ts";
import { buildSteps, flowOf, keyStepKeys, problemSteps } from "../src/lib/timeline.ts";
import { progressActivityKey, progressTexts, progressView } from "../src/lib/progress.ts";

let id = 0;
const ev = (type: string, payload: any, at = "2026-12-23T10:00:00+08:00") => ({ event_id: ++id, seq: id, type, payload, created_at: at }) as any;
const flow = (events: any[]) => flowOf(buildSteps(events).filter((s) => s.level === "lawyer"));
const T0 = "2026-12-23T02:00:00.000Z";

test("思考与读材料、查条文合成一组；助手写的话按正文排；联网与失败交稿各占一行", () => {
  const f = flow([
    ev("agent.thought", { text: "先看合同第八条", chars: 7, started_at: T0, duration_ms: 12_000 }),
    ev("agent.tool_started", { tool: "Read", tool_call_id: "r", arg: "买卖合同.docx" }),
    ev("agent.tool_result", { tool_call_id: "r" }),
    ev("agent.said", { text: "合同读完了，接着核对付款记录。", chars: 14 }),
    ev("agent.tool_started", { tool: "mcp__legal__law_get_article", tool_call_id: "a", arg: "民法典第五百八十五条" }),
    ev("agent.tool_started", { tool: "WebSearch", tool_call_id: "w" }),
    ev("agent.thought", { text: "网上没有新规定", chars: 7, started_at: "2026-12-23T02:03:00.000Z", duration_ms: 900 }),
  ]);
  assert.deepEqual(f.map((x) => x.kind), ["activity", "said", "activity", "step", "activity"]);
  assert.equal(f[1]!.kind === "said" && f[1]!.text, "合同读完了，接着核对付款记录。");
  const items = activityItems(f[0]!.kind === "activity" ? f[0]!.steps : [], (t) => t);
  assert.deepEqual(items.map((x) => (x.kind === "thinking" ? [x.thinking, x.durationMs, x.startedAt] : [x.tool.name, x.tool.arg, x.tool.status, x.tool.icon])), [["先看合同第八条", 12_000, T0], ["阅读材料", "买卖合同.docx", "ok", "file-text"]]);
});

test("没有正文的思考不出现（同事的电脑、材料移除后）；思考不算关键步骤，也不算没做完的事", () => {
  const events = [ev("agent.thought", { text: null, chars: 40 }), ev("agent.said", { text: null, chars: 9 })];
  assert.deepEqual(buildSteps(events), []);
  const steps = buildSteps([ev("agent.thought", { text: "想", chars: 1 }), ev("agent.tool_started", { tool: "Read", tool_call_id: "x" }), ev("agent.tool_result", { tool_call_id: "x", is_error: true })]);
  assert.equal(keyStepKeys(steps).size, 0);
  assert.deepEqual(problemSteps(steps), []);
});

test("正在想的那一段：快照里有就用它；刚结束时留着上一次的；记录里已有同一段就不重复画", () => {
  const live = { text: "正在想", chars: 3, started_at: T0 };
  const done = buildSteps([ev("agent.thought", { text: "正在想，想完了", chars: 7, started_at: T0, duration_ms: 1 })]);
  assert.equal(liveThought(live, null, []), live);
  assert.equal(liveThought(null, live, []), live);
  assert.equal(liveThought(null, live, done), null);
  assert.equal(liveThought(null, null, []), null);
  const next = { ...live, started_at: "2026-12-23T02:01:00.000Z" };
  assert.equal(liveThought(next, live, done), next);
  assert.deepEqual(activityItems(done, (t) => t, next).map((x) => x.sourceIndex), [0, 1], "接在最后，编号连着：落成记录后不会重新出现一次");
});

test("过程快照：思考的文字要还原代号；思考在长就算有进展", () => {
  const base = { todo: [{ title: "整理争点（issues.submit）", status: "in_progress" }], tasks: [], notes: [], compaction: { count: 0, running: false, blocked: false }, skills: [], retry: null } as any;
  const a = { ...base, thought: { text: "〔自然人·AB12CD〕说", chars: 3, started_at: T0 } };
  assert.ok(progressTexts(a).includes("〔自然人·AB12CD〕说"));
  assert.notEqual(progressActivityKey(a), progressActivityKey({ ...a, thought: { ...a.thought, chars: 9 } }));
  assert.equal(progressView(base).todo!.items[0]!.text, "整理争点");
});

test("内部的工具名、编号、路径换成律师话；正常的话一字不动", () => {
  assert.equal(lawyerWords("先 dry_run 一次，看 `anchor_text` 能不能定位；severity 定为重大"), "先试改一次，看对应原文能不能定位；严重程度定为重大");
  assert.equal(lawyerWords("6 条论点已 confirmed，把 placeholder 换掉"), "6 条论点已确认，把占位换掉", "孤零零的英文词换成中文");
  assert.equal(lawyerWords("The suggestion is fine and the anchor text exists"), "The suggestion is fine and the anchor text exists");
  assert.equal(lawyerWords("提交争点（issues.submit），再用 `facts.submit` 整理"), "提交争点，再用 “整理事实” 整理");
  assert.equal(lawyerWords("调用 mcp__legal__law_get_article 核对"), "调用 “查看条文原文” 核对");
  assert.equal(lawyerWords("最后用 record.write_back 写回"), "最后用 “记进事项” 写回");
  assert.equal(lawyerWords("加载方法模板后开始写"), "看这类文书的要求后开始写");
  assert.equal(lawyerWords("引用材料 docv_2b7cc555-edbc-4e0e-a0a8-1f48fc235eb2 第三条"), "引用材料第三条");
  assert.equal(lawyerWords("读 /private/tmp/kap/work/买卖合同.docx 里的第八条"), "读 买卖合同.docx 里的第八条");
  const ok = "违约金按日万分之五计（自 2026/03/01 起），对方可以申请调减；见《民法典》第五百八十五条。";
  for (const t of ["质证意见写承认/部分承认/否认/不知情", "送货单/验收单/银行回单/催款函全文缺失", "2026/01/02/03 四天"]) assert.equal(lawyerWords(t), t, "并列用的斜杠不是路径");
  assert.equal(lawyerWords(ok), ok);
});

test("计划卡：工具名、参数、字段、内部编号都不出现；折起来的步骤也看得到分几步", () => {
  const plan = `# 起草计划\n\n## 一、怎么审\n${"立场：被告。".repeat(120)}\n\n## 二、步骤\n1. 争点入库：用 \`issues.submit\` 逐项列出对方诉请（\`quote\` 逐字摘，document_version_id 用起诉状的）\n   - 细节\n2. 算违约金：用 \`calc.ledger\` 按两种口径计算\n3. 起草\n\n## 三、会交出什么\n1. 《民事答辩状》（\`docx.render_report\`）\n2. 对照表（列严格按方法 9 列）\n\n## 四、需要你决定的事\n1. 提不提管辖异议/反诉/追加第三人？`;
  const w = planWords(plan);
  assert.doesNotMatch(w, /`|issues\.|calc\.|docx\.|document_version_id|quote|按方法/);
  assert.match(w, /管辖异议\/反诉\/追加第三人/);
  const p = splitPlan(w);
  assert.deepEqual(p.steps, ["争点入库", "算违约金", "起草"]);
  assert.match(p.head, /需要你决定的事/);
});
