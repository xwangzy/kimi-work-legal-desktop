/** V56 第 4 项（D-493）：合适的方法自动用上已开通的数据库；没开通不提；自然人不查；查不到不写“无风险”。名称均为虚构。 */
process.env.ZR_INTERNAL_SECRET = process.env.ZR_INTERNAL_SECRET ?? "v56-steps-secret-0123456789abcdef";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MatterTokenizer } from "@zr-legal/tokenizer";
import { externalSteps } from "../src/services/external-steps.ts";
import { agentGoalPrompt, researchLine } from "../src/executor/executor.ts";
import { skillSnapshot, type SkillInfo } from "../src/skills-bundle.ts";
import { createLegalWorkflow } from "../src/executor/executor.ts";
import { TaskQueue } from "../src/queue.ts";
import { matterSide } from "../src/services/route-context.ts";
import { makeKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { AI_SUBPROCESSORS } from "../src/services/ai-authorization.ts";
import type { RouteContext } from "../src/services/intent-route.ts";

const skillsDir = new URL("../../../content/skills/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("dist/skills.manifest.json", skillsDir), "utf8")) as { skills: SkillInfo[] };
const of = (id: string) => manifest.skills.find((s) => s.id === id)!;
const open: RouteContext = { dataLevel: "L2", basisComplete: true, researchSources: ["tianyancha", "yuandian_law"], prodbSources: ["pkulaw"], lawdb: true, office: { ok: true, reason: null }, aiBlocked: null, hasMatter: true, counterparty: { org: true, person: false, names: ["石桥重工有限公司"] } };
const steps = (id: string, over: Partial<RouteContext> = {}): string => externalSteps(of(id).data_sources ?? [], { ...open, ...over });

/** 差距清单第 4 项：方法 → 外部库。 */
const PLAN: Record<string, string[]> = {
  "contract-review": ["company"], "contract-draft": ["company"], "citation-check": ["citation"],
  "case-analysis": ["case"], "appeal-draft": ["case"], "agency-statement": ["case"],
  "preservation-application": ["company"], "enforcement-application": ["company"],
  "performance-check": ["company"], "closing-checklist": ["company"],
  "client-advice": ["law"], "policy-review": ["law"], "privacy-compliance": ["law"],
};

test("每个方法声明了该用的外部库，正文有对应做法、没有与之相反的旧话", () => {
  for (const [id, want] of Object.entries(PLAN)) {
    assert.deepEqual((of(id).data_sources ?? []).map((d) => d.id).filter((x) => x !== "lawdb"), want, id);
    const body = readFileSync(new URL(`${id}/SKILL.md`, skillsDir), "utf8");
    assert.match(body, /\*\*外部查询\*\*（任务说明里有【外部查询】一节时才做/, id);
    assert.doesNotMatch(body, /你不联网查询对方的|不联网查询(对方|被执行人|登记|审批)|案例只引律师提供的(，|（本产品)/, id);
    if (want.includes("company")) assert.match(body, /自然人[^。]*不(能作为|作为|查)/, id);
    assert.match(body, /不写“无风险”/, id);
  }
});

test("对方是企业：写明查谁、用途、哪个工具、每次先请律师确认；对方里的个人不在主体里", () => {
  const t = steps("contract-review", { counterparty: { org: true, person: true, names: ["石桥重工有限公司"] } });
  assert.match(t, /石桥重工有限公司/);
  assert.match(t, /research\.start/);
  assert.match(t, /contract_review/);
  assert.match(t, /天眼查/);
  assert.match(t, /每次.*律师确认/);
  assert.match(t, /个人不查/);
  assert.match(t, /不写“无风险”/);
  assert.match(steps("case-analysis"), /类案/);
  assert.match(steps("case-analysis"), /prodb\.query/);
  assert.match(steps("citation-check"), /citation_verify/);
  assert.match(steps("client-advice"), /新规与地方规定|地方规定/);
});

test("用不了的不提：没开通、对方是个人、没登记对方、当事人限制、依据不齐，一句都不写", () => {
  const none: Partial<RouteContext>[] = [
    { researchSources: [], prodbSources: [] },
    { researchSources: null, prodbSources: [] },
    { counterparty: { org: false, person: true } },
    { counterparty: { org: false, person: false } },
    { dataLevel: "L3b" },
    { dataLevel: "L4" },
    { basisComplete: false },
  ];
  for (const o of none) assert.equal(steps("contract-review", o), "", JSON.stringify(o));
  for (const o of [none[0]!, none[4]!, none[6]!]) for (const id of Object.keys(PLAN)) assert.equal(steps(id, o), "", id);
  // 只开了订阅库：类案、引用核验照用，不提 KHA 那条路
  const only = steps("case-analysis", { researchSources: [] });
  assert.match(only, /prodb\.query/);
  assert.doesNotMatch(only, /research\.start/);
});

test("没开通时这些方法的任务说明不写“没有开通、列为律师待办”；尽调等以外部核查为主的照旧写明", () => {
  assert.match(researchLine([], true), /不要调用 research\.start/);
  assert.doesNotMatch(researchLine([], true), /律师待办|未经专业数据库核查/);
  const base = { stance: "买方", jurisdiction: "内地民商事", asOf: "2026-12-18", facts: "", goal: "审合同", methodLine: "【方法】\n", rulesBlock: "", prefsLine: "" };
  const quiet = agentGoalPrompt({ ...base, researchSources: [], external: "" });
  assert.doesNotMatch(quiet, /律师待办，交付件写明/);
  assert.match(agentGoalPrompt({ ...base, researchSources: [] }), /律师待办/);
  assert.ok(agentGoalPrompt({ ...base, researchSources: ["tianyancha"], external: steps("contract-review") }).includes(steps("contract-review")));
});

test("方法声明的数据源随任务快照走；旧包没有就不写", () => {
  const bundle = { ok: true, skills: manifest.skills, contentSha256: "x", dir: "" } as never;
  assert.deepEqual(skillSnapshot(bundle, "contract-review").skill_sources, of("contract-review").data_sources);
  assert.equal("skill_sources" in skillSnapshot({ ok: true, skills: [{ ...of("contract-review"), data_sources: undefined }], contentSha256: "x" } as never, "contract-review"), false);
});

test("这一节的固定文字不会被当成人名换成代号", () => {
  const t = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [], table: [] });
  for (const id of Object.keys(PLAN)) {
    const s = steps(id);
    assert.equal(t.tokenize(s).text, s, id);
  }
});

test("真实内核：发起审合同 → 交给助手的任务说明里写着查哪家企业；没开通、对方是个人时没有这一节", { timeout: 60_000 }, async () => {
  const k = await makeKernel({ ZR_MODEL_PROVIDER: "mock", ZR_KERNEL_TCP: "off" }, "v56-steps");
  try {
    const run = async (counterparty: string, sources: string[], searchOff = false, core = false): Promise<string> => {
      const M = await newMatter(k, { client_name: "星澜精密仪器有限公司", counterparty });
      assert.equal(matterSide(k.kernel.db, M, false).basisComplete, true);
      // D-513：测试内核没接外部数据库，授权按核心清单记；这里模拟“记录时数据库已接入、按完整清单告知过客户”
      if (!core) k.kernel.db.run(`UPDATE matters SET basis_notice_version = ? WHERE matter_id = ?`, [AI_SUBPROCESSORS.version, M]);
      const rid = `run_steps_${Math.random().toString(36).slice(2)}`;
      const bundle = { ok: true, skills: manifest.skills, contentSha256: "x", dir: "" } as never;
      k.kernel.db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, created_by) VALUES (?,?,?,'a1.agent_task','t','queued',?,?,?)`, [
        rid, k.kernel.identity.tenantId, M, `idem-${rid}`, JSON.stringify({ goal: "审一下这份供货合同", skill: "contract-review", ...skillSnapshot(bundle, "contract-review") }), k.kernel.identity.userId,
      ]);
      let seen = "";
      const agent = { start: async (...x: unknown[]) => ((seen = JSON.stringify(x)), "agt_x"), poll: async () => ({ status: "failed" as const, events: [], next_cursor: 0, preview_text: "", error: "x", reason: "x", artifacts: [] }), cancel: async () => {} };
      const q = new TaskQueue(k.kernel.db, { concurrency: 1 });
      q.register("legalRun", createLegalWorkflow({ searchOff: () => searchOff, db: k.kernel.db, blobs: k.kernel.blobs, broker: {} as never, agentClient: agent as never, lawdb: { packageVersion: "test" } as never, signer: k.kernel.signer, researchSources: () => sources, prodbSources: () => [] } as never));
      q.enqueue(rid);
      for (let i = 0; i < 200 && !seen; i++) await new Promise((r) => setTimeout(r, 50));
      await q.shutdown();
      assert.ok(seen.includes("审一下这份供货合同"));
      return seen;
    };
    const on = await run("石桥重工有限公司", ["tianyancha"]);
    assert.match(on, /【外部查询】下面是.*对方企业：石桥重工有限公司。用 research\.start/);
    // 负责人关掉了外部检索：与没开通同一写法，免得律师点了同意才被闸门拦下
    for (const t of [await run("石桥重工有限公司", []), await run("柏青禾", ["tianyancha"]), await run("石桥重工有限公司", ["tianyancha"], true)]) assert.doesNotMatch(t, /【外部查询】下面是|律师待办，交付件写明/);
    // 按核心清单记的授权（记录时没接入数据库）：不让助手去查，免得闸门拦下；要律师按完整清单重新确认
    const old = await run("石桥重工有限公司", ["tianyancha"], false, true);
    assert.doesNotMatch(old, /【外部查询】下面是|本所已开通/);
    assert.match(old, /【专业数据库】这个事项现在不能查外部数据库（还没告知客户会用外部数据库[^）]*）：不要调用 research\.start 和 prodb\.query/);
  } finally {
    await k.kernel.close();
  }
});
