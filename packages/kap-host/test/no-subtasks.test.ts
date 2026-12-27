/**
 * 不派子任务（V55 A3；V57 起宿主只留这一条规则）：Agent、AgentSwarm 一律拒绝，不是主助手的请求一律拒绝——不看档位、预算与“本任务内允许”。
 * 真实引擎里的两条：模型硬叫这两个工具见 p1-kap-host.test.ts；旧会话里留下的子任务助手见 session-migration.test.ts。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileBroker } from "@zr-legal/file-broker";
import { ManifestRegistry, mcpManifest } from "@zr-legal/host-policy";
import { HostPolicy, MAIN_AGENT, type RunPolicyContext } from "../src/policy.ts";
import { BUILTIN_TOOLS } from "../src/tool-table.ts";

const def = (name: string, sideEffect: "read" | "write_draft") => ({ name, inputSchema: { type: "object" }, sideEffect, resource: "matter_work" as const, version: "1", purposes: ["legal_analysis"] });
const manifests = new ManifestRegistry([def("docx.render_report", "write_draft"), def("law.search", "read")].map((d) => mcpManifest("legal", d as never)));
const LEGAL = ["mcp__legal__docx_render_report", "mcp__legal__law_search"];

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "kh-nosub-")));
const zone = (name: "work" | "engine") => ({ name, root: join(root, name), access: "rw" as const });
const policy = () => new HostPolicy({ broker: new FileBroker([zone("work"), zone("engine")]), workDir: join(root, "work"), manifests, execDomainAvailable: () => true });
const ctx = (mode: RunPolicyContext["mode"], maxToolCalls = 100): RunPolicyContext => ({
  runId: "r1",
  matterId: "m1",
  mode,
  channel: "desktop",
  purpose: "legal_analysis",
  dataLevel: "L0",
  basisComplete: true,
  preauthorized: new Set(["search_generalized", "fetch_allowlisted", "connector_readonly"]),
  fetchAllowlist: ["example.gov.cn"],
  budget: { maxToolCalls },
  planFirst: false,
});
type Verdict = { kind: string; message?: string; reason?: Record<string, unknown> };
const ask = (p: HostPolicy, agentId: string, toolName: string, args: unknown = {}) =>
  p.evaluate({ sessionId: "s1", agentId, turnId: 1, toolCallId: `${agentId}-${toolName}`, toolName, args, description: undefined, display: undefined }) as Verdict;
const refused = (v: Verdict, what: string) => {
  assert.deepEqual([v.kind, v.reason?.host_policy], ["deny", "subagents_off"], what);
  assert.match(v.message ?? "", /这个任务不派子任务，请自己完成；材料多时用 materials\.digest/, what);
};

test("不派子任务（宿主策略）：Agent、AgentSwarm 在每个档位都拒绝，前台后台、续做、指定模型都一样，“本任务内允许”也放不开", () => {
  for (const mode of ["chat", "manual", "default", "auto"] as const) {
    const p = policy();
    p.bindSession("s1", ctx(mode));
    for (const reason of ["manual_mode", "over_budget", "subagents_off"]) for (const tool of ["Agent", "AgentSwarm"]) p.allowForTask("s1", HostPolicy.allowanceKey(tool, {}, reason));
    refused(ask(p, MAIN_AGENT, "Agent", { description: "核对", prompt: "核对条款" }), mode);
    refused(ask(p, MAIN_AGENT, "Agent", { description: "核对", prompt: "接着做", resume: "agent-0", run_in_background: true, model: "primary" }), mode);
    refused(ask(p, MAIN_AGENT, "AgentSwarm", { description: "逐份核对", prompt_template: "核对 {{item}}", items: ["一", "二"] }), mode);
    refused(ask(p, MAIN_AGENT, "AgentSwarm", { description: "接着做", resume_agent_ids: { "agent-0": "继续" } }), mode);
  }
});

test("不派子任务（宿主策略）：不是主助手的请求一律拒绝——全部内置工具、法律工具、自己的计划文件都不行，也不占主助手的预算", () => {
  const p = policy();
  p.bindSession("s1", ctx("auto", 1));
  const plan = (agent: string) => ({ path: join(root, "engine", "wd", "s1", "agents", agent, "plans", "p.md"), content: "计划" });
  for (const agent of ["agent-0", "btw-1", "Main", ""]) {
    for (const tool of [...Object.keys(BUILTIN_TOOLS), ...LEGAL, "Agent", "AgentSwarm", "没登记的工具"]) refused(ask(p, agent, tool), `${agent} ${tool}`);
    refused(ask(p, agent, "Write", plan(agent)), "它自己的计划文件");
    refused(ask(p, agent, "Write", plan(MAIN_AGENT)), "主助手的计划文件");
  }
  // 预算只有一次：上面全都没占，主助手这一次照常放行
  assert.equal(ask(p, MAIN_AGENT, "Read", { path: "notes.md" }).kind, "approve");
  // 正向对照：同样的事主助手照常
  const main = policy();
  main.bindSession("s1", ctx("auto"));
  for (const tool of LEGAL) assert.equal(ask(main, MAIN_AGENT, tool).kind, "approve", tool);
  assert.equal(ask(main, MAIN_AGENT, "Write", plan(MAIN_AGENT)).kind, "approve");
  assert.equal(ask(main, MAIN_AGENT, "Write", plan("agent-0")).reason?.host_policy, "path_outside_matter", "计划文件只认主助手的那一份");
});

/** 一问捆了两件事的退回一次（V57，D-894） */
test("提问：选项是“两项均不追加”的退回一次请它拆开；再提、可多选、单件事的不拦", () => {
  const q = (question: string, labels: string[], extra: object = {}) => ({ questions: [{ question, header: "确认", options: labels.map((label) => ({ label, description: "" })), ...extra }] });
  const tied = q("2026 年 11 月工资及 2023—2025 年年休假是否本次追加？", ["两项均不追加", "只追加 11 月工资", "都追加"]);
  const p = policy();
  p.bindSession("s1", ctx("default"));
  const first = ask(p, MAIN_AGENT, "AskUserQuestion", tied);
  assert.deepEqual([first.kind, first.reason?.host_policy], ["deny", "question_ties_two_things"]);
  assert.match(first.message ?? "", /第 1 问[\s\S]*一问一件事[\s\S]*多少钱/);
  assert.equal(ask(p, MAIN_AGENT, "AskUserQuestion", tied).kind, "approve", "同一任务只退一次");
  for (const ok of [q("11 月工资要不要追加？", ["追加", "不追加"]), q("11 月工资和年休假，哪几项要追加？", ["11 月工资", "年休假", "都不追加"], { multi_select: true }), q("甲方与乙方的管辖约定改不改？", ["改为甲方所在地", "不改"])]) {
    const fresh = policy();
    fresh.bindSession("s1", ctx("default"));
    assert.equal(ask(fresh, MAIN_AGENT, "AskUserQuestion", ok).kind, "approve", JSON.stringify(ok));
  }
});
