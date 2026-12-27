/**
 * 会话迁移（V56）：以前几版引擎写过的事项会话，升级后能打开、带着原来的上下文续写。
 *
 * 夹具 fixtures/session-<版本>.json 由那一版的宿主与制品真实跑两轮得到，只把本机目录换成占位符；目录名里的工作区键由路径算出，按当前目录重新计算。
 * 加密形态按旧版写盘的方式（追加日志逐行一条记录）封装。
 * - 2.2.0：待办、写文件、子任务、改文件；
 * - 2.10.2：待办、写文件、后台子任务、WaitFor 等它做完、改文件。WaitFor 在 2.11.0 退役，旧会话里用过它的仍要能续写。
 * V57 起一律不派子任务：旧会话里留下的子任务助手不能再接着做，直接给它发话也调不动任何工具。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from "undici";
import { deriveZoneKey, isSealed, MatterKeyRing, ZONE_PURPOSES } from "@zr-legal/at-rest";
import { ManifestRegistry } from "@zr-legal/host-policy";
import { HostEgressDispatcher } from "../src/host-egress.ts";
import { KapRuntime, type RuntimeRunStatus } from "../src/runtime.ts";
import { SealedLogFiles } from "../src/sealed-storage.ts";
import { answeredToolCalls, startFakeModel, type FakeModel } from "./fake-model.ts";
import { ipcPath } from "./ipc-path.ts";

interface Fixture {
  session_id: string;
  note: string;
  files: { path: string; text: string }[];
}
const FIXTURES: { version: string; tools: string[]; fixture: Fixture }[] = [
  { version: "2.2.0", tools: ["c1", "c2", "c3", "c4"] },
  { version: "2.10.2", tools: ["c1", "c2", "c3", "c4", "c5"] },
].map((f) => ({ ...f, fixture: JSON.parse(readFileSync(new URL(`./fixtures/session-${f.version}.json`, import.meta.url), "utf8")) as Fixture }));
const DESKTOP = { channel: "desktop" as const, userId: "u_lawyer" };
const POLICY = {
  dataLevel: "L2" as const,
  basisComplete: true,
  fetchAllowlist: [],
  allowedPreauthorizations: [],
  budget: { maxToolCalls: 200 },
  maxMode: "auto" as const,
  purpose: "legal_analysis",
};

let base: string;
let model: FakeModel;
let previous: Dispatcher;
const keyring = (() => {
  const key = randomBytes(32);
  return MatterKeyRing.fromWire({ gen_current: 1, keys: { "1": Object.fromEntries(ZONE_PURPOSES.map((p) => [p, deriveZoneKey(key, p).toString("base64")])) } } as Parameters<typeof MatterKeyRing.fromWire>[0]);
})();

before(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "kh-mig-")));
  writeFileSync(join(base, ".kwl-host-search"), "entry\n");
  model = await startFakeModel(ipcPath(base, "m.sock"));
  previous = getGlobalDispatcher();
});

after(async () => {
  setGlobalDispatcher(previous);
  await model.close();
});

const workspaceKey = (workDir: string) => `wd_work_${createHash("sha256").update(workDir.replaceAll("\\", "/")).digest("hex").slice(0, 12)}`;

/** 把夹具铺到一个事项目录；加密形态逐行追加（与旧版写盘一致）。 */
async function layOut(fixture: Fixture, matterId: string, sealed: boolean): Promise<void> {
  const home = join(base, matterId, "home");
  const work = join(base, matterId, "work");
  const fill = (text: string, json: boolean) => {
    const path = (p: string) => (json ? JSON.stringify(p).slice(1, -1) : p);
    return text.replaceAll("{{HOME}}", path(home)).replaceAll("{{WORK}}", path(work)).replaceAll("{{ROOT}}", path(join(base, matterId))).replaceAll("{{WD}}", workspaceKey(work));
  };
  const write = async (file: string, text: string, zone: "engine_fs" | "work") => {
    mkdirSync(dirname(file), { recursive: true });
    if (!sealed || !text) return writeFileSync(file, text);
    if (zone === "work") return writeFileSync(file, keyring.zone(zone).seal(Buffer.from(text)));
    const files = new SealedLogFiles(keyring.zone(zone), { strict: true });
    for (const record of file.endsWith(".jsonl") ? text.split(/(?<=\n)/) : [text]) await files.append(file, Buffer.from(record));
  };
  for (const f of fixture.files) await write(join(home, fill(f.path, false)), fill(f.text, true), "engine_fs");
  await write(join(work, "核对笔记.md"), fixture.note, "work");
}

function openRuntime(): { runtime: KapRuntime; close: () => Promise<void> } {
  const runtime = new KapRuntime({
    matterLayout: (mid) => ({
      homeDir: join(base, mid, "home"),
      materialsDir: join(base, mid, "materials"),
      workDir: join(base, mid, "work"),
      ...(mid.startsWith("m_sealed") ? { keyring } : {}),
    }),
    matterPolicy: () => POLICY,
    modelToken: (r) => `tok-${r.runId}`,
    toolsToken: () => null,
    manifests: new ManifestRegistry([]),
    trustedRgPath: join(base, ".kwl-host-search"),
    logLevel: "silent",
  });
  const egress = new HostEgressDispatcher({ modelSocket: model.socket, toolsSocket: ipcPath(base, "t.sock"), authority: runtime.authority });
  setGlobalDispatcher(egress);
  return {
    runtime,
    close: async () => {
      await runtime.close();
      await egress.close();
    },
  };
}

const TERMINAL: RuntimeRunStatus[] = ["succeeded", "partial", "failed", "cancelled"];
async function finish(runtime: KapRuntime, runId: string) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const r = runtime.events(runId, 0, DESKTOP);
    if (TERMINAL.includes(r.status)) return r;
    if (Date.now() > deadline) throw new Error(`运行未结束：${JSON.stringify(r.events.map((e) => e.type))}`);
    await new Promise((x) => setTimeout(x, 30));
  }
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

for (const { version, tools, fixture, sealed } of FIXTURES.flatMap((f) => [false, true].map((sealed) => ({ ...f, sealed })))) {
  const matterId = `${sealed ? "m_sealed" : "m_plain"}_old_${version.replaceAll(".", "_")}`;
  test(`${version} 写过的会话${sealed ? "（加密落盘）" : ""}：新引擎打开后带着原上下文续写，重启后还能再续；会话里留下的子任务助手调不动任何工具`, { timeout: 60_000 }, async () => {
    await layOut(fixture, matterId, sealed);
    const notes = join(base, matterId, "work", "核对笔记.md");
    const first = openRuntime();
    model.setScript((body) =>
      JSON.stringify(body.messages).includes("call_edit")
        ? { text: "第三轮结论：已写入主张依据。" }
        : !JSON.stringify(body.messages).includes("call_wait")
        ? { toolCalls: [{ id: "call_wait", name: "WaitFor", args: { timeout: 1 } }] }
        : { toolCalls: [{ id: "call_edit", name: "Edit", args: { path: notes, old_string: "可请求调减", new_string: "可请求调减（民法典第五百八十五条）" } }] },
    );
    const from = model.requests.length;
    const third = await first.runtime.startRun({ matter_id: matterId, goal: "第三轮：请写明法条依据", mode: "auto", plan_first: false, continue_session_id: fixture.session_id }, DESKTOP);
    assert.equal(third.session_id, fixture.session_id, "沿用原会话");
    const done = await finish(first.runtime, third.run_id);
    assert.equal(done.status, "succeeded", JSON.stringify(done.events.map((e) => [e.type, e.payload])));
    const messages = model.requests[from]!.body.messages as { role: string; content: unknown; tool_call_id?: string }[];
    const history = JSON.stringify(messages);
    for (const part of ["第一轮：请核对违约金条款", "第一轮结论：违约金条款约定为日千分之五", "第二轮：请补充调减依据", "第二轮结论：笔记已补充调减的依据", "第三轮：请写明法条依据"]) assert.ok(history.includes(part), `续写的请求里缺原上下文：${part}`);
    assert.deepEqual(messages.filter((m) => m.role === "tool").map((m) => m.tool_call_id), tools, "原来的工具结果都在，次序不变");
    assert.equal(messages.filter((m) => m.role === "system").length, 1);
    // WaitFor 在 2.11.0 退役：重新打开会话时按现有工具重立清单（ZP-31），旧会话里也不再有它；助手照旧例去调，引擎回“未启用”，事情照样做完
    const offered = (model.requests[from]!.body.tools as { function: { name: string } }[]).map((t) => t.function.name);
    assert.ok(offered.includes("TaskOutput") && !offered.includes("WaitFor"), offered.join(","));
    const waited = (model.requests.at(-1)!.body.messages as { tool_call_id?: string; content: unknown }[]).find((m) => m.tool_call_id === "call_wait");
    assert.match(JSON.stringify(waited), /WaitFor.*is disabled by the active tool policy/);
    await first.close();

    const second = openRuntime();
    // 主助手想接着做旧的子任务；随后停在提问上，会话还绑着，绕过宿主直接给旧的子任务助手发话
    const main: Record<string, [string, unknown]> = {
      call_resume: ["Agent", { description: "再核备注", prompt: "SUBTASK-AGAIN 再核对一次", resume: "agent-0" }],
      call_ask: ["AskUserQuestion", { questions: [{ question: "收尾吗?", header: "收尾", options: [{ label: "收尾" }, { label: "再看看" }] }] }],
    };
    const sub: Record<string, [string, unknown]> = {
      sub_read: ["Read", { path: notes }],
      sub_write: ["Write", { path: join(base, matterId, "work", "子任务.md"), content: "子任务写的" }],
      sub_agent: ["Agent", { description: "再派", prompt: "SUBTASK-NESTED" }],
    };
    let subMessages: { tool_call_id?: string; content: unknown }[] | null = null;
    model.setScript((body) => {
      const isMain = JSON.stringify(body.messages).includes("第四轮");
      const done = answeredToolCalls(body);
      const next = Object.entries(isMain ? main : sub).find(([id]) => !done.has(id));
      if (next) return { toolCalls: [{ id: next[0], name: next[1][0], args: next[1][1] }] };
      if (!isMain) subMessages = body.messages;
      return { text: isMain ? "第四轮结论：全部核对完毕。" : "子任务助手什么也没做成。" };
    });
    const again = model.requests.length;
    const fourth = await second.runtime.startRun({ matter_id: matterId, goal: "第四轮：请收尾", mode: "auto", plan_first: false, continue_session_id: fixture.session_id }, DESKTOP);
    const events = () => second.runtime.events(fourth.run_id, 0, DESKTOP);
    const until = async (what: string, ok: () => boolean) => {
      for (let i = 0; !ok(); i++) {
        assert.ok(i < 600, `${what}：${JSON.stringify(events().events.map((e) => [e.type, e.payload.reason ?? ""]))}`);
        await new Promise((x) => setTimeout(x, 25));
      }
    };
    await until("没有等到提问", () => events().events.some((e) => e.type === "run.question"));
    const engine = await second.runtime.matterEngine(matterId);
    const sent = await (engine.kap as any).server.inject("POST", `/api/v1/sessions/${fixture.session_id}/prompts`, { agent_id: "agent-0", model: "legal/k3", content: [{ type: "text", text: "接着核对备注" }] });
    assert.equal(sent.body?.code, 0, JSON.stringify(sent.body));
    await until("旧的子任务助手没有做完", () => subMessages !== null);
    const question = events().events.find((e) => e.type === "run.question")!;
    const answers = Object.fromEntries((question.payload.questions as { id: string; options: { id: string }[] }[]).map((q) => [q.id, { kind: "single" as const, option_id: q.options[0]!.id }]));
    await second.runtime.answer(fourth.run_id, { question_id: String(question.payload.question_id), answers, expected_state_version: events().state_version }, DESKTOP);
    const closed = await finish(second.runtime, fourth.run_id);
    assert.equal(closed.status, "succeeded", JSON.stringify(closed.events.map((e) => [e.type, e.payload])));
    assert.ok(JSON.stringify(model.requests[again]!.body.messages).includes("第三轮结论"), "重启后仍带着第三轮");
    assert.ok(!model.requests.slice(again).some((r) => JSON.stringify(r.body.messages).includes("SUBTASK-AGAIN") && !JSON.stringify(r.body.messages).includes("第四轮")), "没有接着做旧的子任务");
    const verdicts = new Map(engine.policy.decisions.filter((d) => d.sessionId === fixture.session_id).map((d) => [d.toolCallId, d]));
    for (const id of ["call_resume", ...Object.keys(sub)]) assert.deepEqual([id, verdicts.get(id)?.decision, verdicts.get(id)?.reason, verdicts.get(id)?.agentId], [id, "deny", "subagents_off", id === "call_resume" ? "main" : "agent-0"]);
    assert.ok(JSON.stringify(subMessages).includes("子任务结论：备注里只有违约金一项"), "确实是旧会话里的那个助手，带着它自己的上下文");
    for (const id of Object.keys(sub)) assert.match(JSON.stringify(subMessages!.find((m) => m.tool_call_id === id)), /宿主策略拒绝：这个任务不派子任务/);
    assert.ok(!existsSync(join(base, matterId, "work", "子任务.md")));
    const record = JSON.stringify(closed.events);
    assert.ok(!record.includes("sub_read") && !record.includes("什么也没做成"), "它的动静不进任务记录");
    await second.close();

    if (sealed) {
      assert.ok(!existsSync(join(base, matterId, "home", "server", "events")), "旧版的事件日志不再使用，应已清除");
      const plain = filesUnder(join(base, matterId)).filter((f) => {
        const bytes = readFileSync(f);
        return bytes.length > 0 && !isSealed(bytes);
      });
      assert.deepEqual(plain, [], "运行结束后引擎目录与工作区里不得有明文文件");
    }
  });
}
