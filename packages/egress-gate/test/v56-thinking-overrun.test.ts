/** 思考写满输出上限、没有任何结果：同一个请求再发时降思考强度（D-546）。真实 HTTP 往返，上游是本机假服务。 */
import { useFor } from "./use-for.ts";
import type { GatePurpose } from "../src/index.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdtempSync, realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EgressGateServer } from "../src/server.ts";
import { OverrunWatch } from "../src/thinking-overrun.ts";
import type { AuthorizeResult, GateAuthority, GateEgressRecord, MatterEgressContext } from "../src/types.ts";
import { ipcPath } from "./ipc-path.ts";

const KEY = Buffer.alloc(32, 7).toString("base64");
const CTX: MatterEgressContext = {
  tenantId: "t1",
  matterId: "m1",
  runId: "r1",
  userId: "u1",
  use: "task", anonMatterId: "anon-7f3a",
  dataLevel: "L2",
  basisComplete: true,
  modelEndpoint: "standard",
  preauth: { searchGeneralized: false, images: false },
  l3aStandardAllowed: false,
  fetchAllowlist: [],
  policyVersion: 3,
  tokenizer: { keyB64: KEY, parties: [], table: [], fullPseudonym: false, tableVersion: 1 },
};

class Authority implements GateAuthority {
  readonly records: GateEgressRecord[] = [];
  async authorize(req: { purpose: GatePurpose }): Promise<AuthorizeResult> {
    return { ok: true, ctx: { ...CTX, use: useFor(req.purpose) } };
  }
  record(rec: GateEgressRecord): void {
    this.records.push(rec);
  }
  tokens(): void {}
}


function call(socket: string, body: object): Promise<number> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = request({ socketPath: socket, path: "/m/m1/v1/chat/completions", method: "POST", headers: { "content-type": "application/json", authorization: "Bearer task-token-ok", "content-length": Buffer.byteLength(data) } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end(data);
  });
}

test("同一个请求想满后再发：先降到“高”，再降到“低”；换了内容、写出了结果的不受影响；不支持强度的模型不动", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kwl-gate-over-")));
  const socket = ipcPath(dir, "gate.sock");
  const seen: (string | undefined)[] = [];
  let reply: "overrun" | "ok" = "overrun";
  const up = createServer((req, res) => {
    const cs: Buffer[] = [];
    req.on("data", (c: Buffer) => cs.push(c));
    req.on("end", () => {
      seen.push(JSON.parse(Buffer.concat(cs).toString("utf8")).reasoning_effort);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"reasoning_content":"想了很久"}}]}\n\n');
      if (reply === "ok") res.write('data: {"choices":[{"delta":{"content":"结论"}}]}\n\n');
      res.end('data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"completion_tokens":32000}}\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => up.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(up.address() as AddressInfo).port}/v1`;
  const gate = new EgressGateServer({ authority: new Authority(), upstreams: { model: { baseUrl: url, seatToken: "seat-xyz" }, search: null, fetch: "off" } as any });
  await gate.listen(socket);
  try {
    const ask = (q: string, model = "legal/k3") => call(socket, { model, stream: true, messages: [{ role: "user", content: q }] });
    for (let i = 0; i < 4; i++) assert.equal(await ask("审合同"), 200);
    assert.deepEqual(seen.splice(0), [undefined, "high", "low", "low"]);
    await ask("下一步");
    assert.deepEqual(seen.splice(0), [undefined], "换了内容照常发");
    for (let i = 0; i < 2; i++) await ask("旧模型", "legal/k2.6");
    assert.deepEqual(seen.splice(0), [undefined, undefined]);
    reply = "ok";
    for (let i = 0; i < 2; i++) await ask("写到一半被截断");
    assert.deepEqual(seen.splice(0), [undefined, undefined], "写出了正文、被截断的不算想满");
  } finally {
    await gate.close();
    up.close();
  }
});

test("字段被切在两块里也认得；有工具调用的不算想满；正常停下的不算", () => {
  const w = (ps: string[]) => {
    const x = new OverrunWatch();
    for (const p of ps) x.feed(p);
    return x.overran;
  };
  assert.equal(w(['{"reasoning_content":"想"}', '{"finish_rea', 'son":"length"}']), true);
  assert.equal(w(['{"tool_calls":[{"index":0', '}]}', '{"finish_reason":"length"}']), false);
  assert.equal(w(['{"reasoning_content":"他说 \\"content\\": \\"x\\""}', '{"finish_reason":"length"}']), true);
  assert.equal(w(['{"finish_reason":"stop"}']), false);
});
