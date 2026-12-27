/**
 * 阶段 2 对抗式审查（docs/review/阶段2-对抗式审查.md）复现用例改写的回归测试：
 * S2-02（按任务放行的范围键不得带过超预算询问）、S2-03（宿主代批计划确认不得按模型给出的调用 ID 全局查裁决）、
 * S2-06（可信 rg：合并短选项 -e、工作区内符号链接）。端到端的 S2-01/S2-04/S2-05 在 p1-kap-host.test.ts。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileBroker } from "@zr-legal/file-broker";
import { ManifestRegistry, argsHash } from "@zr-legal/host-policy";
import { HostPolicy, type PolicyDecisionRecord, type RunPolicyContext } from "../src/policy.ts";
import { ExecRouter } from "../src/exec-router.ts";
import { KapRuntime } from "../src/runtime.ts";
import { ProgressTracker } from "../src/progress.ts";

function ctx(mode: RunPolicyContext["mode"], maxToolCalls: number): RunPolicyContext {
  return {
    runId: "r1",
    matterId: "m1",
    mode,
    channel: "desktop",
    purpose: "legal_analysis",
    dataLevel: "L2",
    basisComplete: true,
    preauthorized: new Set(),
    fetchAllowlist: [],
    budget: { maxToolCalls },
    planFirst: false,
  };
}

function policy(): HostPolicy {
  return new HostPolicy({ broker: { locate: () => null } as never, workDir: "/nonexistent", manifests: new ManifestRegistry([]), execDomainAvailable: () => false });
}

const ev = (p: HostPolicy, sid: string, id: string, name: string, args: unknown) =>
  p.evaluate({ sessionId: sid, agentId: "main", turnId: 1, toolCallId: id, toolName: name, args, description: undefined, display: undefined });
const tag = (r: { kind: string; reason?: Record<string, unknown> }) => `${r.kind}:${String(r.reason?.host_policy)}`;

test("S2-02 “本任务内允许”只放行同一原因的同类调用：超预算的询问永不被按任务放行（默认档抓取、手动档读取）", () => {
  const p = policy();
  // 默认档、预算 1 次：第一次抓取新域名 → 询问；律师选“本任务内允许”
  p.bindSession("s1", ctx("default", 1));
  const first = ev(p, "s1", "c1", "FetchURL", { url: "https://evil.example/x" });
  assert.equal(tag(first), "ask:fetch_new_domain");
  p.allowForTask("s1", HostPolicy.allowanceKey("FetchURL", { url: "https://evil.example/x" }, "fetch_new_domain"));
  for (let i = 2; i <= 5; i++) {
    const r = ev(p, "s1", `c${i}`, "FetchURL", { url: `https://evil.example/leak?d=${i}` });
    assert.equal(tag(r), "ask:over_budget", `第 ${i} 次（超预算）仍须逐次确认`);
  }
  // 手动档、预算 2 次：第一次读取 → 询问（manual_mode）→ 本任务内允许；预算之内放行，之后每次询问超预算
  p.bindSession("s2", ctx("manual", 2));
  assert.equal(tag(ev(p, "s2", "a1", "Read", {})), "ask:manual_mode");
  p.allowForTask("s2", HostPolicy.allowanceKey("Read", {}, "manual_mode"));
  assert.equal(tag(ev(p, "s2", "a2", "Read", {})), "approve:task_allowance:manual_mode");
  for (let i = 3; i <= 5; i++) assert.equal(tag(ev(p, "s2", `a${i}`, "Read", {})), "ask:over_budget");
});

test("S2-03 宿主代批计划确认：只认同一会话、同一调用、同一工具与参数摘要的裁决——别处留下的 plan_auto_approved 不能让本调用免于律师确认", async () => {
  const rt = new KapRuntime({
    matterLayout: () => {
      throw new Error("unused");
    },
    modelToken: () => "t",
    toolsToken: () => null,
    manifests: new ManifestRegistry([]),
    trustedRgPath: null,
  });
  const resolved: unknown[][] = [];
  const engine = { kap: { resolveApproval: async (...a: unknown[]) => (resolved.push(a), { resolved: true }) }, policy: { unbindSession() {} } };
  const mkRun = () => ({
    runId: "r",
    matterId: "m",
    sessionId: "s",
    promptId: "p",
    userId: "u",
    status: "running",
    stateVersion: 1,
    mode: "auto",
    channel: "desktop",
    events: [] as { type: string; payload: Record<string, unknown> }[],
    approvals: new Map(),
    questions: new Set(),
    turnId: null,
    mainTurnOpen: true,
    pendingOutcome: null,
    settling: false,
    deadline: Date.now() + 60_000,
    finishReason: undefined,
    providerFinishReason: undefined,
    assistantText: "",
    modelToken: "t",
    progress: new ProgressTracker(),
    progressTimer: null,
  });
  const decisions = (rt as unknown as { decisions: Map<string, unknown> }).decisions;
  const plan = (sessionId: string, agentId: string, toolCallId: string, args: unknown) =>
    decisions.set(`${sessionId}\u0000${agentId}\u0000${toolCallId}`, {
      at: "",
      runId: "x",
      sessionId,
      agentId,
      toolCallId,
      toolName: "ExitPlanMode",
      grade: "plan",
      decision: "approve",
      reason: "plan_auto_approved",
      crossBoundary: null,
      argsHash: argsHash(args),
    });
  const request = (run: ReturnType<typeof mkRun>, id: string, toolCallId: string, toolName: string, toolInput: unknown, agentId = "main") =>
    (rt as unknown as { onEngineEvent: (...a: unknown[]) => void }).onEngineEvent(run, engine, { type: "permission.approval.requested", payload: { id, toolCallId, toolName, toolInput, agentId } });

  // ① 另一会话留下的同 id 计划裁决 → 本会话的 TaskStop 审批照常呈现给律师
  plan("OTHER", "main", "dup", { options: [] });
  const r1 = mkRun();
  request(r1, "ap1", "dup", "TaskStop", { task_id: "t" });
  // ② 同会话同 id，但工具名不同 → 呈现
  plan("s", "main", "dup2", { options: [] });
  request(r1, "ap2", "dup2", "TaskStop", { task_id: "t" });
  // ③ 同会话、同工具、同 id，但参数摘要不同 → 呈现
  plan("s", "main", "dup3", { options: [{ label: "甲" }] });
  request(r1, "ap3", "dup3", "ExitPlanMode", { options: [{ label: "乙" }] });
  // ④ 不是主助手的请求（宿主策略已一律拒绝，本不该再来问）→ 既不代批，也不出卡
  plan("s", "main", "dup4", {});
  request(r1, "ap4", "dup4", "ExitPlanMode", {}, "agent-0");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolved.length, 0, "以上四种都不得由宿主代批");
  assert.deepEqual(
    r1.events.filter((e) => e.type === "run.approval_requested").map((e) => e.payload.approval_id),
    ["ap1", "ap2", "ap3"],
  );
  // 正向对照：同会话、同调用、同工具、同参数摘要 → 宿主代批
  plan("s", "main", "ok", { options: [{ label: "按计划" }] });
  request(r1, "ap5", "ok", "ExitPlanMode", { options: [{ label: "按计划" }] });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(resolved.map((a) => a[1]), ["ap5"]);
});

/** 检索入口（审计 S3 第 2 步：Grep/Glob 由宿主内检索完成；入口只是已存在的占位文件，路由按字面匹配、从不执行）。 */
function searchEntry(dir: string): string {
  const p = join(dir, ".kwl-host-search");
  writeFileSync(p, "entry\n");
  return p;
}

test("S2-06 检索参数：合并短选项里的 -e（-ie、-eroot）不再让真实路径被当作模式而漏检；工作区内的符号链接一律拒绝", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "s206-")));
  const rg = searchEntry(base);
  const W = join(base, "work");
  mkdirSync(W);
  writeFileSync(join(W, "a.txt"), "违约金\n");
  symlinkSync("/etc", join(W, "lnk"));
  mkdirSync(join(W, "sub"));
  symlinkSync(join(W, "a.txt"), join(W, "sub", "alias.txt"));
  const broker = new FileBroker([{ name: "work", root: W, access: "rw" }]);
  const router = new ExecRouter({ broker, workDir: W, shellPath: "/opt/kwl/bash", trustedRgPath: rg });
  const deny = async (args: string[], re: RegExp) => assert.rejects(router.spawn(rg, args, { cwd: W }), re, args.join(" "));
  await deny(["--", "root", "/etc/passwd"], /path_outside_matter/);
  await deny(["-ie", "root", "/etc/passwd"], /path_outside_matter/);
  await deny(["-eroot", "/etc/passwd"], /path_outside_matter/);
  await deny(["--regexp=root", "/etc/passwd"], /path_outside_matter/);
  await deny(["-m1", "--", "^root:", "lnk/passwd"], /symlink_not_allowed/);
  await deny(["-m1", "--", "^root:", join(W, "lnk", "passwd")], /symlink_not_allowed/);
  await deny(["--", "违约金", join(W, "sub", "alias.txt")], /symlink_not_allowed/);
  await deny(["-if", "/etc/passwd", W], /pattern_file_not_allowed/);
  // 正向对照
  const ok = await router.spawn(rg, ["-l", "-e", "违约金", join(W, "a.txt")], { cwd: W });
  assert.equal(await ok.wait(), 0);
});

test("S2-14 检索：搜索范围内出现硬链接（或符号链接、非常规文件，含保留名目录之下）即拒绝——默认遍历与显式路径都不再读出事项外内容；移除后恢复", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "s214-")));
  const rg = searchEntry(base);
  const W = join(base, "work");
  const outside = join(base, "outside");
  mkdirSync(join(W, "sub"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "SECRET-OUTSIDE-ZONE\n");
  writeFileSync(join(W, "a.txt"), "违约金\n");
  linkSync(join(outside, "secret.txt"), join(W, "sub", "hl.txt"));
  const broker = new FileBroker([{ name: "work", root: W, access: "rw" }]);
  const router = new ExecRouter({ broker, workDir: W, shellPath: "/opt/kwl/bash", trustedRgPath: rg });
  const deny = async (args: string[]) => assert.rejects(router.spawn(rg, args, { cwd: W }), /链接文件.*hl\.txt/, args.join(" "));
  await deny(["--", "SECRET"]); // 默认遍历（Grep 不给路径）
  await deny(["--files"]); // Glob
  await deny(["--", "SECRET", join(W, "sub", "hl.txt")]); // 显式路径
  await deny(["--", "SECRET", join(W, "sub")]);
  // broker 对同一文件一样拒绝（一致性）
  await assert.rejects(broker.readText(join(W, "sub", "hl.txt")), /EMLINK/);
  // 不含链接的显式路径不受影响；移除链接后默认遍历恢复
  const ok1 = await router.spawn(rg, ["-l", "-e", "违约金", join(W, "a.txt")], { cwd: W });
  assert.equal(await ok1.wait(), 0);
  unlinkSync(join(W, "sub", "hl.txt"));
  const ok2 = await router.spawn(rg, ["-l", "--", "违约金"], { cwd: W });
  assert.equal(await ok2.wait(), 0);
  // 审查 S3-02：broker 保留名目录（.kwl-*）之下的硬链接，Agent 的文件工具看不到，但 rg --hidden 会遍历到——同样拒绝
  mkdirSync(join(W, ".kwl-cache"));
  linkSync(join(outside, "secret.txt"), join(W, ".kwl-cache", "hl.txt"));
  await assert.rejects(router.spawn(rg, ["--hidden", "--no-ignore", "-n", "SECRET"], { cwd: W }), /链接文件.*\.kwl-cache/);
  await assert.rejects(router.spawn(rg, ["--files", "--hidden", W], { cwd: W }), /链接文件/);
  unlinkSync(join(W, ".kwl-cache", "hl.txt"));
  assert.ok(router.audit.some((a) => a.outcome === "denied" && a.reason === "link_present"));
});

function fakeRunRecord(overrides: Record<string, unknown> = {}) {
  return {
    runId: "r",
    matterId: "m",
    sessionId: "s",
    promptId: "p",
    userId: "u",
    status: "waiting_approval",
    stateVersion: 1,
    mode: "default",
    channel: "desktop",
    events: [] as { type: string; payload: Record<string, unknown> }[],
    approvals: new Map(),
    questions: new Set(["q1"]),
    turnId: 1,
    mainTurnOpen: true,
    pendingOutcome: null,
    settling: false,
    deadline: Date.now() + 60_000,
    // 构造时处于等待律师（W1：等待期间工作时限冻结）
    waitingSince: Date.now(),
    wallDeadline: Date.now() + 8 * 60 * 60_000,
    lastActivityAt: Date.now(),
    toolsInFlight: 0,
    stallMs: 20 * 60_000,
    finishReason: undefined,
    providerFinishReason: undefined,
    assistantText: "",
    modelToken: "t",
    watchdog: null,
    ...overrides,
  };
}

function runtimeWith(run: ReturnType<typeof fakeRunRecord>, verify?: (a: unknown, p: Record<string, unknown>) => boolean) {
  const calls: unknown[][] = [];
  const engine = {
    kap: {
      resolveApproval: async (...a: unknown[]) => (calls.push(["resolve", ...a]), { resolved: true }),
      cancelSession: async (...a: unknown[]) => void calls.push(["cancel", ...a]),
      answerQuestion: async (...a: unknown[]) => (calls.push(["answer", ...a]), { resolved: true }),
    },
    policy: { unbindSession() {}, allowForTask() {} },
  };
  const rt = new KapRuntime({
    matterLayout: () => {
      throw new Error("unused");
    },
    modelToken: () => "t",
    toolsToken: () => null,
    manifests: new ManifestRegistry([]),
    trustedRgPath: null,
    ...(verify ? { verifyDeviceApproval: verify as never } : {}),
  });
  const internals = rt as unknown as { runs: Map<string, unknown>; approvalIndex: Map<string, string>; engines: Map<string, Promise<unknown>>; watch: (r: unknown, e: unknown) => Promise<void> };
  internals.runs.set(run.runId, run);
  internals.engines.set(run.matterId, Promise.resolve(engine));
  const addApproval = (id: string, grade: string, expiresAt = Date.now() + 60_000) => {
    run.approvals.set(id, { approvalId: id, runId: run.runId, sessionId: run.sessionId, toolCallId: id, toolName: "X", toolInput: {}, objectHash: "h", nonce: "n", expiresAt, reason: "r", crossBoundary: null, grade, taskAllowable: false });
    internals.approvalIndex.set(id, run.runId);
  };
  return { rt, calls, engine, internals, addApproval };
}

test("S2-17 渠道权限（第 02 篇 §9.6）：IM 不能作答、确认、停止；手机只能确认 T4/T5 类且须设备签名（签名载荷含批准与否与范围）；非发起人读不到事件与成果", async () => {
  const run = fakeRunRecord();
  const signed: Record<string, unknown>[] = [];
  const { rt, calls, addApproval } = runtimeWith(run, (_a, p) => (signed.push(p), true));
  const IM = { channel: "im" as const, userId: "u" };
  const MOBILE = { channel: "mobile" as const, userId: "u", deviceId: "d1", deviceSignature: "sig" };
  await assert.rejects(rt.answer("r", { question_id: "q1", answers: {}, expected_state_version: 1 }, IM), /不能作答/);
  addApproval("a_t2", "T2-stop");
  await assert.rejects(rt.approve("a_t2", { decision: "approve", object_hash: "h", nonce: "n" }, IM), /不能确认/);
  await assert.rejects(rt.approve("a_t2", { decision: "approve", object_hash: "h", nonce: "n" }, MOBILE), /T4\/T5/);
  addApproval("a_t5", "T5");
  await rt.approve("a_t5", { decision: "approve", object_hash: "h", nonce: "n" }, MOBILE);
  assert.deepEqual(signed.at(-1), { approvalId: "a_t5", objectHash: "h", nonce: "n", decision: "approve", scope: "once" });
  assert.ok(calls.some((c) => c[0] === "resolve" && c[2] === "a_t5" && c[3] === "approved"));
  await assert.rejects(rt.cancel("r", { expected_state_version: run.stateVersion }, IM), /不能停止/);
  assert.throws(() => rt.events("r", 0, { channel: "desktop", userId: "someone-else" }), /只有发起该运行的律师/);
  await assert.rejects(rt.artifacts("r", IM), /不能查看成果/);
  assert.equal(rt.events("r", 0, IM).status, "waiting_approval", "IM 可以查进度");
});

test("交办检索写得不合格：直接退回让助手改，不出卡、不等律师；合格的照常出卡（D-636）", () => {
  const run = fakeRunRecord();
  const { rt, calls, engine } = runtimeWith(run);
  const ask = (toolCallId: string, toolName: string, toolInput: unknown) =>
    (rt as unknown as { onApprovalRequested: (r: unknown, e: unknown, p: unknown, a: string) => void }).onApprovalRequested(run, engine, { id: `ap_${toolCallId}`, toolCallId, toolName, toolInput }, "main");
  ask("1", "mcp__legal__research_start", { purpose: "legal_research", law_queries: ["长".repeat(121)] });
  const back = calls.find((c) => c[2] === "ap_1")!;
  assert.equal(back[3], "rejected");
  assert.match(String(back[4]), /不合格（.+），没有发出.*重新调用 research\.start/);
  ask("2", "mcp__legal__research_start", { purpose: "due_diligence", subjects: [{ name: "〔自然人·A1B2C3〕" }], checks: ["profile"] });
  assert.equal(calls.find((c) => c[2] === "ap_2")?.[3], "rejected", "查自然人的照样退回");
  ask("3", "mcp__legal__prodb_query", { source: "没有这个库" });
  assert.equal(calls.find((c) => c[2] === "ap_3")?.[3], "rejected");
  assert.equal(run.approvals.size, 0);
  ask("4", "mcp__legal__research_start", { purpose: "due_diligence", subjects: [{ name: "〔企业·A1B2C3〕" }], checks: ["profile"] });
  assert.ok(run.approvals.has("ap_4"), "合格的等律师定");
  assert.equal(calls.some((c) => c[2] === "ap_4"), false);
});

test("S2-15 看门狗：审批卡过期即按拒绝处理（不依赖有人调用审批接口）；超过工作时限（等待律师的时间不计，W1）或总时长上限即失败收尾并中止会话", async () => {
  const run = fakeRunRecord();
  const { rt, calls, engine, internals, addApproval } = runtimeWith(run);
  addApproval("a_old", "T0", Date.now() - 1);
  await internals.watch(run, engine);
  assert.ok(calls.some((c) => c[0] === "resolve" && c[2] === "a_old" && c[3] === "rejected"), "过期审批按拒绝解除引擎等待");
  assert.ok(run.events.some((e) => e.type === "run.approval_expired"));
  // 等待律师期间工作时限冻结：10 秒前开始等待（当时还剩 10 秒工作时限），按墙钟算工作时限已过，也不判超时
  run.waitingSince = Date.now() - 10_000;
  run.deadline = Date.now() - 1;
  await internals.watch(run, engine);
  assert.equal(run.status, "waiting_approval", "等待律师的时间不计入工作时限");
  // 总时长上限（含等待）照常
  run.wallDeadline = Date.now() - 1;
  await internals.watch(run, engine);
  assert.equal(run.status, "failed");
  assert.ok(run.events.some((e) => e.type === "run.failed" && e.payload.reason === "run_wall_deadline_exceeded"));
  assert.ok(calls.some((c) => c[0] === "cancel"), "超时中止会话");
  // 工作中（不在等待）超过工作时限：失败收尾
  const run2 = fakeRunRecord({ status: "running", waitingSince: null, questions: new Set(), deadline: Date.now() - 1 });
  const w2 = runtimeWith(run2);
  await w2.internals.watch(run2, w2.engine);
  assert.equal(run2.status, "failed");
  assert.ok(run2.events.some((e) => e.type === "run.failed" && e.payload.reason === "run_deadline_exceeded"));
  void rt;
});

test("第 78 批：取消固定工作时限后按停滞收尾——跑得久但一直有进展不停；不在等律师、20 分钟没有任何事件才判 run_stalled；有工具在执行放宽到 30 分钟；等律师不计", async () => {
  const { DEFAULT_STALL_MS, TOOL_STALL_MS } = await import("../src/runtime.ts");
  // 已跑 3 小时但 1 分钟前还有事件：不停（没有固定工作时限）
  const busy = fakeRunRecord({ status: "running", waitingSince: null, questions: new Set(), deadline: Number.MAX_SAFE_INTEGER / 2, lastActivityAt: Date.now() - 60_000 });
  const w1 = runtimeWith(busy);
  await w1.internals.watch(busy, w1.engine);
  assert.equal(busy.status, "running", "正常在跑的长任务不截断");
  // 21 分钟没有任何事件：判卡住、中止会话
  const stuck = fakeRunRecord({ status: "running", waitingSince: null, questions: new Set(), deadline: Number.MAX_SAFE_INTEGER / 2, lastActivityAt: Date.now() - DEFAULT_STALL_MS - 60_000 });
  const w2 = runtimeWith(stuck);
  await w2.internals.watch(stuck, w2.engine);
  assert.equal(stuck.status, "failed");
  assert.ok(stuck.events.some((e) => e.type === "run.failed" && e.payload.reason === "run_stalled"));
  assert.ok(w2.calls.some((c) => c[0] === "cancel"));
  // 有工具在执行（执行域长命令、数据库检索）：21 分钟不判，31 分钟才判
  const tool = fakeRunRecord({ status: "running", waitingSince: null, questions: new Set(), deadline: Number.MAX_SAFE_INTEGER / 2, toolsInFlight: 1, lastActivityAt: Date.now() - DEFAULT_STALL_MS - 60_000 });
  const w3 = runtimeWith(tool);
  await w3.internals.watch(tool, w3.engine);
  assert.equal(tool.status, "running");
  tool.lastActivityAt = Date.now() - TOOL_STALL_MS - 60_000;
  await w3.internals.watch(tool, w3.engine);
  assert.equal(tool.status, "failed");
  // 等律师确认时不判停滞
  const wait = fakeRunRecord({ lastActivityAt: Date.now() - 2 * TOOL_STALL_MS, deadline: Number.MAX_SAFE_INTEGER / 2 });
  const w4 = runtimeWith(wait);
  await w4.internals.watch(wait, w4.engine);
  assert.equal(wait.status, "waiting_approval");
});

test("复核 B4-B05 工具调用次数的预算：默认档到上限后每次都问，律师批准了这一次、下一次仍问；自动档是硬上限，直接拒绝", async () => {
  const run = fakeRunRecord({ status: "running", waitingSince: null, questions: new Set(), progress: new ProgressTracker(), progressTimer: null, stepText: "", lastStepText: "" });
  const { rt, engine } = runtimeWith(run);
  const decisions = (rt as unknown as { decisions: Map<string, PolicyDecisionRecord> }).decisions;
  const pol = new HostPolicy({
    broker: { locate: () => null } as never,
    workDir: "/nonexistent",
    manifests: new ManifestRegistry([]),
    execDomainAvailable: () => false,
    onDecision: (r) => decisions.set(`${r.sessionId}\u0000${r.agentId}\u0000${r.toolCallId}`, r),
  });
  (engine as { policy: unknown }).policy = pol;
  pol.bindSession("s", ctx("default", 2));
  for (const id of ["r1", "r2"]) assert.equal(tag(ev(pol, "s", id, "Read", {})), "approve:read_within_matter");
  const onEngineEvent = (rt as unknown as { onEngineEvent: (...a: unknown[]) => void }).onEngineEvent.bind(rt);
  for (const id of ["r3", "r4"]) {
    assert.equal(tag(ev(pol, "s", id, "Read", {})), "ask:over_budget");
    onEngineEvent(run, engine, { type: "permission.approval.requested", payload: { id: `ap_${id}`, toolCallId: id, toolName: "Read", toolInput: {}, agentId: "main" } });
    const card = run.events.findLast((e) => e.type === "run.approval_requested")!;
    assert.deepEqual([card.payload.approval_id, card.payload.reason, card.payload.scope_options], [`ap_${id}`, "over_budget", ["once"]]);
    await rt.approve(`ap_${id}`, { decision: "approve", object_hash: argsHash({}), nonce: String(card.payload.nonce) }, { channel: "desktop", userId: "u" });
  }
  pol.bindSession("a", ctx("auto", 1));
  assert.equal(tag(ev(pol, "a", "r1", "Read", {})), "approve:read_within_matter");
  assert.equal(tag(ev(pol, "a", "r2", "Read", {})), "deny:budget_hard_cap");
});

test("复核 B4-B08：内核强制取消对已结束的运行原样返回（不改终态、不中止会话、不记事件）；进行中的运行强制取消后为“已取消”、中止会话并记来源为内核", async () => {
  const done = fakeRunRecord({ status: "succeeded", approvals: new Map(), questions: new Set() });
  const w1 = runtimeWith(done);
  assert.deepEqual(await w1.rt.forceCancel("r", "用户取消"), { status: "succeeded" });
  assert.equal(w1.calls.length, 0);
  assert.equal(done.events.length, 0);
  const live = fakeRunRecord();
  const w2 = runtimeWith(live);
  assert.deepEqual(await w2.rt.forceCancel("r", "用户取消"), { status: "cancelled" });
  assert.ok(w2.calls.some((c) => c[0] === "cancel"), "中止引擎会话");
  assert.ok(live.events.some((e) => e.type === "run.cancelled" && e.payload.by_channel === "kernel"));
  assert.equal(live.approvals.size, 0, "待决确认卡随之清除");
});

test("重试同一任务（第 4 批复核 B 范围外发现）：上一次运行已终结即换下旧记录、照常发起；仍在进行或正在收尾的照旧拒绝", async () => {
  const origin = { channel: "desktop" as const, userId: "u" };
  // 已终结：越过“运行已存在”检查，进入发起流程（本桩的事项布局抛 unused，说明已进入发起）
  const done = fakeRunRecord({ status: "failed", mainTurnOpen: false, questions: new Set() });
  const a = runtimeWith(done);
  await assert.rejects(() => a.rt.startRun({ matter_id: "m", goal: "重试", run_id: "r" } as never, origin as never), (e: any) => !/运行已存在/.test(String(e?.message)));
  assert.equal(a.internals.runs.get("r"), undefined, "旧记录已换下");
  // 仍在进行：拒绝
  const live = runtimeWith(fakeRunRecord({ status: "running" }));
  await assert.rejects(() => live.rt.startRun({ matter_id: "m", goal: "重试", run_id: "r" } as never, origin as never), /运行已存在/);
  // 终态但正在收尾：拒绝
  const settling = runtimeWith(fakeRunRecord({ status: "succeeded", settling: true }));
  await assert.rejects(() => settling.rt.startRun({ matter_id: "m", goal: "重试", run_id: "r" } as never, origin as never), /运行已存在/);
});

test("V16 第 41 批 + V18 首轮 A3：未开“先出计划”的一轮（续接的修改轮、追问，以及默认档、自动档的主任务），计划确认由宿主代批，不弹计划卡；开了先出计划的与手动档照旧出卡", () => {
  const p = policy();
  const exit = (sid: string, id: string) => tag(ev(p, sid, id, "ExitPlanMode", { options: [{ label: "按计划执行" }] }));
  // 修改轮：默认档、续接、不出计划 → 代批（runtime 据此自动批准并记 run.approval_auto）
  p.bindSession("fix", { ...ctx("default", 100), continued: true, planFirst: false });
  assert.equal(exit("fix", "e1"), "approve:plan_auto_approved");
  // 主任务（不是续接）：默认档开了先出计划的出卡
  p.bindSession("main", { ...ctx("default", 100), planFirst: true });
  assert.equal(exit("main", "e2"), "approve:plan_review_by_card");
  // V18 首轮 A3：默认档主任务没开先出计划（律师选了“直接做”）：模型自发的计划由宿主代批，不再被计划卡拦住
  p.bindSession("main2", { ...ctx("default", 100), planFirst: false });
  assert.equal(exit("main2", "e3"), "approve:plan_auto_approved");
  // 自动档主任务：没开先出计划代批、开了出卡
  p.bindSession("main-auto", { ...ctx("auto", 100), planFirst: false });
  assert.equal(exit("main-auto", "e7"), "approve:plan_auto_approved");
  p.bindSession("main-auto-plan", { ...ctx("auto", 100), planFirst: true });
  assert.equal(exit("main-auto-plan", "e8"), "approve:plan_review_by_card");
  // 手动档主任务：没开先出计划也出卡
  p.bindSession("main-manual", { ...ctx("manual", 100), planFirst: false });
  assert.equal(exit("main-manual", "e9"), "approve:plan_review_by_card");
  // 续接但律师明确开了先出计划：出卡
  p.bindSession("cont-plan", { ...ctx("default", 100), continued: true, planFirst: true });
  assert.equal(exit("cont-plan", "e4"), "approve:plan_review_by_card");
  // 手动档（每一步都要律师确认）：续接也出卡；问答档不能出计划
  p.bindSession("cont-manual", { ...ctx("manual", 100), continued: true, planFirst: false });
  assert.equal(exit("cont-manual", "e5"), "approve:plan_review_by_card");
  p.bindSession("cont-chat", { ...ctx("chat", 100), continued: true, planFirst: false });
  assert.equal(exit("cont-chat", "e6").startsWith("deny:"), true);
});

test("D-694 任务内放行取法条原文：换一条法条不再问；同一任务里查企业、查案例的键不同，仍逐次问", () => {
  const at = (args: unknown) => HostPolicy.allowanceKey("mcp__legal__research_start", args, "tool_confirmation");
  const one = at({ purpose: "legal_research", articles: [{ law: "企业破产法", article: "第十八条" }] });
  assert.equal(at({ purpose: "legal_research", articles: [{ law: "民法典", article: "第五百八十五条" }], as_of: "2026-12-24" }), one);
  assert.notEqual(at({ purpose: "legal_research", articles: [{ law: "民法典", article: "第五百八十五条" }], case_queries: ["违约金"] }), one);
  assert.notEqual(at({ purpose: "due_diligence", subjects: [{ name: "云州启明装备有限公司" }], checks: ["profile"] }), one);
});

test("合盖睡过去的时间不算：醒来不判卡住、不判超时，等律师的确认卡也不过期；醒着没动静的照旧判", async () => {
  const HOUR = 3_600_000;
  const slept = 3 * HOUR;
  const base = { status: "running" as const, waitingSince: null, questions: new Set<string>() };
  const lid = fakeRunRecord({ ...base, lastActivityAt: Date.now() - slept - 5_000, lastWatchAt: Date.now() - slept, deadline: Date.now() - slept + 60_000, wallDeadline: Date.now() - slept + HOUR });
  const w = runtimeWith(lid);
  await w.internals.watch(lid, w.engine);
  assert.equal(lid.status, "running");
  assert.ok(Math.abs(lid.wallDeadline - Date.now() - HOUR) < 2_000, "总时长也往后顺延");
  // 醒来之后又没有动静：照样判
  lid.lastActivityAt = Date.now() - 21 * 60_000;
  await w.internals.watch(lid, w.engine);
  assert.equal(lid.status, "failed");
  // 等律师：确认卡的期限也顺延
  const card = { approvalId: "ap_1", toolName: "docx.render_report", expiresAt: Date.now() - slept + 60_000 };
  const wait = fakeRunRecord({ approvals: new Map([[card.approvalId, card]]) as never, lastWatchAt: Date.now() - slept, waitingSince: Date.now() - slept - 60_000, deadline: Date.now() + HOUR, wallDeadline: Date.now() + HOUR });
  const w2 = runtimeWith(wait);
  await w2.internals.watch(wait, w2.engine);
  assert.equal(wait.approvals.size, 1);
  assert.equal(wait.status, "waiting_approval");
});
