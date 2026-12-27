/**
 * 运行过程快照（Kimi Code 增量核查 K7-P）：引擎事件 → 工作清单、后台任务、上下文整理、方法模板、模型重试；
 * 里程碑只含编号、状态与计数（不含模型写的文字）；长度与条数有上限；不在已验签清单里的方法模板名不记。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolArg, PROGRESS_LIMITS, ProgressTracker } from "../src/progress.ts";

test("K7-P 过程快照：TodoList、压缩、后台任务、模型重试与方法模板", () => {
  const t = new ProgressTracker(new Set(["contract-review"]));
  assert.equal(t.apply("tool.call.started", { agentId: "main", name: "TodoList", args: { todos: [{ title: "读合同", status: "done" }, { title: "", status: "done" }, { title: "列风险", status: "bogus" }] } }).changed, true);
  assert.deepEqual(t.snapshot().todo, [{ title: "读合同", status: "done" }, { title: "列风险", status: "pending" }]);
  t.apply("compaction.started", { agentId: "main", trigger: "auto" });
  assert.equal(t.snapshot().compaction.running, true);
  // 上游 compaction.completed 没有 trigger 字段（只在 started）：触发方式由 started 带出（复核 B4-B01）
  const c = t.apply("compaction.completed", { agentId: "main", result: { summary: "含材料原文的摘要", tokensBefore: 200000, tokensAfter: 30000, compactedCount: 40, droppedCount: 3 } });
  assert.deepEqual(c.milestone, { type: "run.compaction", payload: { event: "completed", trigger: "auto", tokens_before: 200000, tokens_after: 30000, dropped: 3, count: 1 } });
  assert.ok(!JSON.stringify(t.snapshot()).includes("含材料原文的摘要"), "压缩摘要正文不出宿主");
  assert.deepEqual({ ...t.snapshot().compaction, last_at: null }, { count: 1, running: false, blocked: false, last_at: null, tokens_before: 200000, tokens_after: 30000 });
  t.apply("background.task.started", { info: { taskId: "b1", kind: "process", description: "导出表格", status: "running", startedAt: 1, endedAt: null } });
  t.apply("task.started", { agentId: "main", info: { taskId: "q1", kind: "question", description: "提问", status: "running", startedAt: 1, endedAt: null, questionCount: 1 } });
  assert.deepEqual(t.snapshot().tasks, [{ id: "b1", kind: "bash", description: "导出表格", status: "running" }], "提问不算后台任务");
  t.apply("background.task.terminated", { info: { taskId: "b1", kind: "process", description: "导出表格", status: "killed", startedAt: 1, endedAt: 2 } });
  assert.equal(t.snapshot().tasks[0]!.status, "stopped");
  t.apply("turn.step.retrying", { agentId: "main", turnId: 1, step: 2, failedAttempt: 1, nextAttempt: 2, maxAttempts: 5, delayMs: 1000, errorName: "APIError", errorMessage: "503", statusCode: 503 });
  assert.equal(t.snapshot().retry?.attempt, 2);
  t.apply("turn.step.completed", { agentId: "main" });
  assert.equal(t.snapshot().retry, null, "下一步成功即清除重试提示");
  assert.equal(t.apply("tool.call.started", { agentId: "main", toolCallId: "skx", name: "Skill", args: { skill: "伪造模板" } }).changed, false, "不在已验签清单里的名字不记");
  assert.equal(t.apply("tool.result", { agentId: "main", toolCallId: "skx", output: "x" }).milestone, undefined);
  const started = t.apply("tool.call.started", { agentId: "main", toolCallId: "sk1", name: "Skill", args: { skill: "contract-review" } });
  assert.equal(started.milestone, undefined, "调用发起时不记（可能被参数校验或审批拒绝）");
  const sk = t.apply("tool.result", { agentId: "main", toolCallId: "sk1", output: "方法正文" });
  assert.deepEqual(sk.milestone, { type: "run.skill", payload: { skill: "contract-review" } });
  assert.deepEqual(t.snapshot().skills, ["contract-review"]);
  t.apply("tool.call.started", { agentId: "main", toolCallId: "sk2", name: "Skill", args: { skill: "contract-review" } });
  assert.equal(t.apply("tool.result", { agentId: "main", toolCallId: "sk2", output: "方法正文" }).changed, false, "同一模板只记一次");
});

test("复核 B4-B01：压缩的触发方式只取 manual、auto；方法模板调用失败不记里程碑", () => {
  const t = new ProgressTracker(new Set(["contract-review"]));
  // 触发方式只取 manual|auto；未知值记 null
  t.apply("compaction.started", { agentId: "main", trigger: "<script>".repeat(100) });
  assert.equal(t.apply("compaction.completed", { agentId: "main", result: { summary: "s", tokensBefore: 9, tokensAfter: 1, compactedCount: 1 } }).milestone?.payload.trigger, null);
  // 方法模板：返回错误（isError 或 output.isError）不记；之后成功的调用照常记
  t.apply("tool.call.started", { agentId: "main", toolCallId: "e1", name: "Skill", args: { skill: "contract-review" } });
  assert.equal(t.apply("tool.result", { agentId: "main", toolCallId: "e1", isError: true, output: "参数无效" }).milestone, undefined);
  t.apply("tool.call.started", { agentId: "main", toolCallId: "e2", name: "Skill", args: { skill: "contract-review" } });
  assert.equal(t.apply("tool.result", { agentId: "main", toolCallId: "e2", output: { isError: true } }).milestone, undefined);
  assert.deepEqual(t.snapshot().skills, []);
  t.apply("tool.call.started", { agentId: "main", toolCallId: "e4", name: "Skill", args: { skill: "contract-review" } });
  assert.deepEqual(t.apply("tool.result", { agentId: "main", toolCallId: "e4", output: "方法正文" }).milestone, { type: "run.skill", payload: { skill: "contract-review" } });
});

test("K7-P 过程快照的上限：清单、标题、通知条数与长度", () => {
  const t = new ProgressTracker();
  t.apply("tool.call.started", { agentId: "main", name: "TodoList", args: { todos: Array.from({ length: 100 }, (_, i) => ({ title: `第${i}项`.repeat(50), status: "pending" })) } });
  const s = t.snapshot();
  assert.equal(s.todo.length, PROGRESS_LIMITS.todo);
  assert.ok(s.todo.every((x) => x.title.length <= PROGRESS_LIMITS.todoTitle));
  for (let i = 0; i < 9; i++) t.apply("tool.call.started", { agentId: "main", name: "NotifyUser", args: { message: `进展${i}` } });
  assert.deepEqual(t.snapshot().notes.map((n) => n.text), ["进展4", "进展5", "进展6", "进展7", "进展8"]);
  // 2.2.0 起 NotifyUser 可带一行标题：与正文合成一条；标题截到 noteTitle；只有标题也记；合成后总长仍受 note 上限约束
  t.apply("tool.call.started", { agentId: "main", name: "NotifyUser", args: { title: "初稿完成", message: "已列出三项风险" } });
  t.apply("tool.call.started", { agentId: "main", name: "NotifyUser", args: { title: "标".repeat(500) } });
  t.apply("tool.call.started", { agentId: "main", name: "NotifyUser", args: { title: "长", message: "文".repeat(5_000) } });
  const notes = t.snapshot().notes.map((n) => n.text);
  assert.equal(notes[2], "初稿完成：已列出三项风险");
  assert.equal(notes[3], "标".repeat(PROGRESS_LIMITS.noteTitle));
  assert.ok(notes[4]!.startsWith("长：") && notes[4]!.endsWith("…（已截断）") && notes[4]!.length <= PROGRESS_LIMITS.note);
});

test("压缩验收取证（2026-10-14）：事件顺序 started → blocked → completed——blocked 是“本步等整理完成”，不是失败：不出里程碑、不丢触发方式", () => {
  const t = new ProgressTracker(new Set());
  t.apply("compaction.started", { agentId: "main", trigger: "auto" });
  const b = t.apply("compaction.blocked", { agentId: "main", turnId: 0 });
  assert.equal(b.milestone, undefined, "不出“对话过长”的里程碑");
  assert.equal(t.snapshot().compaction.blocked, true);
  assert.equal(t.snapshot().compaction.running, true);
  const c = t.apply("compaction.completed", { agentId: "main", result: { summary: "s", tokensBefore: 38340, tokensAfter: 29194, compactedCount: 5 } });
  assert.deepEqual(c.milestone?.payload, { event: "completed", trigger: "auto", tokens_before: 38340, tokens_after: 29194, dropped: null, count: 1 });
  assert.equal(t.snapshot().compaction.blocked, false);
});


test("阶段与心跳（P0-D）：主 Agent 思考/写/执行工具/重试切换即推送；只有心跳时按 15 秒节流", async () => {
  const { ProgressTracker, HEARTBEAT_PUSH_MS } = await import("../src/progress.ts");
  const t = new ProgressTracker();
  const t0 = new Date("2026-10-15T08:00:00.000Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);
  assert.equal(t.apply("turn.started", { agentId: "main" }, at(0)).beat, true);
  assert.equal(t.snapshot().activity.phase, "thinking");
  assert.equal(t.apply("thinking.delta", { agentId: "main" }, at(1_000)).beat, false, "同一阶段、未到心跳间隔：不推");
  assert.equal(t.snapshot().activity.heartbeat_at, at(1_000).toISOString(), "快照里的心跳照样更新");
  assert.equal(t.apply("thinking.delta", { agentId: "main" }, at(HEARTBEAT_PUSH_MS + 1)).beat, true, "到了心跳间隔：推一次");
  const r = t.apply("tool.call.started", { agentId: "main", name: "ReadFile", toolCallId: "c1", args: {} }, at(20_000));
  assert.equal(r.beat, true);
  assert.equal(r.changed, false, "过程内容没有变化");
  assert.deepEqual({ phase: t.snapshot().activity.phase, tool: t.snapshot().activity.tool, since: t.snapshot().activity.since }, { phase: "tool", tool: "ReadFile", since: at(20_000).toISOString() });
  t.apply("assistant.delta", { agentId: "main", delta: "好" }, at(22_000));
  assert.equal(t.snapshot().activity.phase, "writing");
  t.apply("turn.ended", { agentId: "main" }, at(23_000));
  assert.deepEqual({ phase: t.snapshot().activity.phase, since: t.snapshot().activity.since }, { phase: null, since: null });
});

test("思考过程（V56 D-540）：边想边进快照，结束时交出全文与用时；重试丢掉没写完的一段", () => {
  const at = (ms: number) => new Date(Date.parse("2026-12-23T01:00:00.000Z") + ms);
  const t = new ProgressTracker();
  assert.equal(t.snapshot().thought, null);
  assert.equal(t.apply("thinking.delta", { agentId: "main", delta: "先看管辖，" }, at(1_000)).changed, true);
  t.apply("thinking.delta", { agentId: "main", delta: "再看期限" }, at(3_000));
  assert.deepEqual(t.snapshot().thought, { text: "先看管辖，再看期限", chars: 9, started_at: at(1_000).toISOString() });
  const done = t.apply("tool.call.started", { agentId: "main", name: "Read", toolCallId: "c1", args: {} }, at(4_500));
  assert.deepEqual(done.thought, { text: "先看管辖，再看期限", chars: 9, started_at: at(1_000).toISOString(), duration_ms: 3_500 });
  assert.equal(t.snapshot().thought, null);
  assert.equal(t.apply("assistant.delta", { agentId: "main", delta: "x" }, at(5_000)).thought, undefined, "没有在想就不交");
  t.apply("thinking.delta", { agentId: "main", delta: "断在一半" }, at(6_000));
  assert.equal(t.apply("turn.step.retrying", { agentId: "main" }, at(7_000)).thought, undefined);
  assert.equal(t.snapshot().thought, null);
  t.apply("thinking.delta", { agentId: "main", delta: `开头${"长".repeat(30_000)}` }, at(8_000));
  t.apply("thinking.delta", { agentId: "main", delta: "最后这几个字" }, at(8_500));
  assert.match(t.snapshot().thought!.text, /最后这几个字$/, "想得再长，滚动显示的始终是最新一段（V56 第五轮评审：超过两万字后停住不动）");
  const long = t.apply("turn.ended", { agentId: "main" }, at(9_000)).thought!;
  assert.ok(long.text.length <= 20_000);
  assert.ok(long.text.startsWith("开头长") && long.text.endsWith("最后这几个字"), "留开头和最后");
  assert.match(long.text, /（中间省略 \d+ 字）/);
  assert.equal(long.chars, 30_008);
});

test("工具行的细节：只给文件名、条文、检索词；方法目录、联网检索词与其他工具不给", () => {
  assert.equal(toolArg("Read", { path: "/data/kap/mat_1/materials/设备买卖合同.docx.md" }), "设备买卖合同.docx.md");
  assert.equal(toolArg("Read", { path: "/data/kap/mat_1/materials/002.txt" }, ["起诉状副本.docx", "设备买卖合同.docx"]), "设备买卖合同.docx", "盘上的编号换回律师认得的文件名");
  assert.equal(toolArg("Read", { path: "/data/kap/mat_1/materials/009.txt" }, ["起诉状副本.docx"]), null);
  assert.equal(toolArg("Read", { path: "/data/kap-trusted/skills/x/SKILL.md" }), null);
  assert.equal(toolArg("Read", { file_path: "C:\\kap\\materials\\a.txt" }), "a.txt");
  assert.equal(toolArg("mcp__legal__law_get_article", { law: "《中华人民共和国民法典》", article: 582 }), "中华人民共和国民法典 第582条");
  assert.equal(toolArg("mcp__legal__law_get_article", { law: "民法典", article: "第五百八十二条" }), "民法典 第五百八十二条");
  assert.equal(toolArg("mcp__legal__law_search", { query: "违约金 调减" }), "违约金 调减");
  assert.equal(toolArg("Grep", { pattern: "(违约|赔偿)\\s*金" }), "违约、赔偿金");
  for (const [t, a] of [["WebSearch", { query: "甲公司 失信" }], ["Bash", { command: "ls" }], ["mcp__legal__facts_submit", { facts: [] }], ["Read", null]] as const) assert.equal(toolArg(t, a), null);
  assert.equal(toolArg("mcp__legal__law_search", { query: "长".repeat(200) })!.length, 80);
});
