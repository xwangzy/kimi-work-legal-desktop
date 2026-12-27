/**
 * 法律工具在会话里始终可用（V56）。
 *
 * 引擎 2.9 起把会话第一次请求时的工具清单记进会话日志，之后一直用这一份（为了上游的提示词缓存），连接 MCP 缺省只等 2 秒。
 * 对我们有两个后果：本机忙、法律工具服务晚几秒应答，这个会话就再也没有法规检索；客户端升级后新增或改了入参的工具，旧事项追问时看不到。
 * 前一个靠配置（engine-config.ts 的 mcp.startup_wait_ms），后一个靠补丁 ZP-31（每次打开会话按当前工具重算）。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from "undici";
import { mcpManifest, ManifestRegistry, qualifyMcpToolName } from "@zr-legal/host-policy";
import { HostEgressDispatcher } from "../src/host-egress.ts";
import { KapRuntime, type RuntimeRunStatus } from "../src/runtime.ts";
import { startFakeModel, type FakeModel } from "./fake-model.ts";
import { ipcPath } from "./ipc-path.ts";

const DESKTOP = { channel: "desktop" as const, userId: "u_lawyer" };
const VERSION = "law.get_version";
const ARTICLE = "law.get_article";
const schema = (...keys: string[]) => ({ type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: ["law"], additionalProperties: false });

let base: string;
let model: FakeModel;
let server: Server;
let previous: Dispatcher;
let tools: { name: string; description: string; inputSchema: ReturnType<typeof schema> }[] = [];
let listDelayMs = 0;
let offline = false;

before(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "kh-tl-")));
  writeFileSync(join(base, ".kwl-host-search"), "entry\n");
  model = await startFakeModel(ipcPath(base, "m.sock"));
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      if (offline) return void res.writeHead(503).end();
      if (req.method !== "POST") return void res.writeHead(405).end();
      const msg = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (String(msg.method).startsWith("notifications/")) return void res.writeHead(202).end();
      if (msg.method === "tools/list") await new Promise((r) => setTimeout(r, listDelayMs));
      const result = msg.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "legal", version: "1" } } : msg.method === "tools/list" ? { tools } : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    });
  });
  await new Promise<void>((r) => server.listen(ipcPath(base, "t.sock"), () => r()));
  previous = getGlobalDispatcher();
});

after(async () => {
  setGlobalDispatcher(previous);
  await model.close();
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

/** 打开引擎跑一轮，返回会话编号与模型看到的工具说明；每次都是新进程形态（重新装配引擎）。 */
async function oneTurn(matterId: string, goal: string, sessionId?: string) {
  const runtime = new KapRuntime({
    matterLayout: (mid) => ({ homeDir: join(base, mid, "home"), materialsDir: join(base, mid, "materials"), workDir: join(base, mid, "work"), legalMcpTools: tools.map((t) => t.name) }),
    matterPolicy: () => ({ dataLevel: "L2" as const, basisComplete: true, fetchAllowlist: [], allowedPreauthorizations: [], budget: { maxToolCalls: 20 }, maxMode: "auto" as const, purpose: "legal_analysis" }),
    modelToken: (r) => `tok-${r.runId}`,
    toolsToken: (mid) => `tools-${mid}`,
    manifests: new ManifestRegistry(tools.map((t) => mcpManifest("legal", { name: t.name, inputSchema: t.inputSchema, sideEffect: "read", resource: "lawdb", version: "1", purposes: ["legal_analysis"] }))),
    trustedRgPath: join(base, ".kwl-host-search"),
    logLevel: "silent",
  });
  const egress = new HostEgressDispatcher({ modelSocket: model.socket, toolsSocket: ipcPath(base, "t.sock"), authority: runtime.authority });
  setGlobalDispatcher(egress);
  try {
    model.setScript(() => ({ text: "已核对。" }));
    const from = model.requests.length;
    const run = await runtime.startRun({ matter_id: matterId, goal, mode: "auto", plan_first: false, ...(sessionId ? { continue_session_id: sessionId } : {}) }, DESKTOP);
    const terminal: RuntimeRunStatus[] = ["succeeded", "partial", "failed", "cancelled"];
    for (let i = 0; ; i++) {
      const r = runtime.events(run.run_id, 0, DESKTOP);
      if (terminal.includes(r.status)) {
        assert.equal(r.status, "succeeded", JSON.stringify(r.events.map((e) => [e.type, e.payload])));
        break;
      }
      assert.ok(i < 900, "运行没有结束");
      await new Promise((x) => setTimeout(x, 30));
    }
    const sent = (model.requests[from]!.body.tools ?? []) as { function: { name: string; parameters: unknown } }[];
    return { sessionId: run.session_id, history: JSON.stringify(model.requests[from]!.body.messages), tools: new Map(sent.map((t) => [t.function.name, JSON.stringify(t.function.parameters)])) };
  } finally {
    await runtime.close();
    await egress.close();
  }
}

const id = (name: string) => qualifyMcpToolName("legal", name);

test("法律工具服务晚 4 秒应答：第一次请求仍带着法律工具", { timeout: 60_000 }, async () => {
  tools = [{ name: VERSION, description: "查法规现行版本", inputSchema: schema("law") }];
  listDelayMs = 4_000;
  try {
    const { tools: seen } = await oneTurn("m_slow", "核实法规版本");
    assert.ok(seen.has(id(VERSION)), `模型看到的工具：${[...seen.keys()].join("、")}`);
  } finally {
    listDelayMs = 0;
  }
});

test("客户端升级后追问旧会话：新增的工具看得到，改过的入参是新的，撤下的不再出现", { timeout: 60_000 }, async () => {
  tools = [
    { name: VERSION, description: "查法规现行版本", inputSchema: schema("law") },
    { name: "law.old", description: "旧工具", inputSchema: schema("law") },
  ];
  const first = await oneTurn("m_upgrade", "第一轮");
  assert.ok(first.tools.has(id(VERSION)) && first.tools.has(id("law.old")));
  tools = [
    { name: VERSION, description: "查法规现行版本", inputSchema: schema("law", "as_of") },
    { name: ARTICLE, description: "取法条原文", inputSchema: schema("law", "article") },
  ];
  const second = await oneTurn("m_upgrade", "第二轮", first.sessionId);
  assert.equal(second.sessionId, first.sessionId);
  assert.ok(second.tools.has(id(ARTICLE)), `追问看到的工具：${[...second.tools.keys()].join("、")}`);
  assert.match(second.tools.get(id(VERSION))!, /as_of/, "入参说明是新的");
  assert.ok(!second.tools.has(id("law.old")), "撤下的工具不再给模型");
  assert.doesNotMatch(second.history, /not applied in this session|tools_added|tools_removed/, "不把“工具变了、本会话用不了”的提醒塞给模型");
});

test("重新打开会话时法律工具服务连不上：这一次不开始、写明原因；连上以后清单照旧", { timeout: 60_000 }, async () => {
  tools = [{ name: VERSION, description: "查法规现行版本", inputSchema: schema("law") }];
  const first = await oneTurn("m_offline", "第一轮");
  offline = true;
  try {
    // 没有材料、没有法条的回答标成“已完成”，律师会当成查过了（V56 第七轮界面评审 R1，D-598）
    await assert.rejects(oneTurn("m_offline", "第二轮", first.sessionId), /工具没有连上/);
  } finally {
    offline = false;
  }
  const third = await oneTurn("m_offline", "第三轮", first.sessionId);
  assert.ok(third.tools.has(id(VERSION)), [...third.tools.keys()].join("、"));
  assert.doesNotMatch(third.history, /not applied in this session|tools_added|tools_removed/);
});
