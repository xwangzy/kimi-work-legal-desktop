/** 思考用中文（V57 D-695）：给模型的思考起个中文的头，再把这几个字补回返回的思考里。真实 HTTP 往返，上游是本机假服务。 */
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
import { LeadSplicer, SHOWN_USES, THINK_LEAD, THINK_LEADS, leadFor, mostlyChinese, wantsLead } from "../src/think-lead.ts";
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


function call(socket: string, body: object): Promise<string> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = request({ socketPath: socket, path: "/m/m1/v1/chat/completions", method: "POST", headers: { "content-type": "application/json", authorization: "Bearer task-token-ok", "content-length": Buffer.byteLength(data) } }, (res) => {
      const cs: Buffer[] = [];
      res.on("data", (c: Buffer) => cs.push(c));
      res.on("end", () => resolve(Buffer.concat(cs).toString("utf8")));
    });
    req.on("error", reject);
    req.end(data);
  });
}


const U = { role: "user", content: "写一份催告函" };
const said = (t: string) => ({ role: "assistant", content: "", reasoning_content: t, tool_calls: [{ id: "c1", type: "function", function: { name: "x", arguments: "{}" } }] });
const T = { role: "tool", tool_call_id: "c1", content: "ok" };
const EN = "Now I need to compute the default interest and then draft the letter for the client.";
const ZH = "先把三个月的违约金算出来，再起草催告函，注意留置权的条件，最后核对三条法条的条号与原文，两页以内。";

test("什么时候给开头：接到新的话都给；中途只在上一步不是中文时给；非流式、指定输出格式、已有预填的不给", () => {
  const w = (messages: unknown[], more = {}) => wantsLead({ stream: true, messages, ...more });
  assert.equal(w([U]), true);
  assert.equal(w([U, said(ZH), T]), false);
  assert.equal(w([U, said(EN), T]), true);
  assert.equal(w([U, said(EN), T, said(ZH), T]), false, "看最近一步");
  assert.equal(w([U, said("好"), T]), false, "太短的不算数");
  assert.equal(w([U, { role: "assistant", content: "{", partial: true }]), false);
  assert.equal(w([U], { response_format: { type: "json_object" } }), false);
  assert.equal(wantsLead({ messages: [U] }), false);
  assert.equal(mostlyChinese("调用 calc_ledger，per_10k=5，算到 2026-12-24，三笔本金各 86,000 元"), true);
  assert.equal(mostlyChinese("Word generated quality okay. Now generate依据与发送前核对 xlsx. Perhaps include合同原文、发票、对账单、入库单、催款往来与发送前核对事项。"), false, "引了不少中文的英文思考");
});

test("同一段对话里不重复用同一句：用过的跳过，都用过就不给——重复会让模型把那一段思考从头照抄", () => {
  const f = (messages: unknown[]) => leadFor({ stream: true, messages });
  assert.equal(f([U]), THINK_LEAD);
  assert.equal(f([U, said(`${THINK_LEAD}${ZH}`), T, said(EN), T]), THINK_LEADS[1]);
  assert.equal(f([U, said(`${THINK_LEAD}${ZH}`), T, U]), THINK_LEADS[1], "接到新的话也一样");
  assert.equal(f([U, said(`${THINK_LEAD}${ZH}`), T]), null, "上一步是中文，不用给");
  assert.equal(f([U, ...THINK_LEADS.flatMap((l) => [said(l + ZH), T]), said(EN), T]), null);
  assert.equal(new Set(THINK_LEADS).size, THINK_LEADS.length);
});

test("只给思考会让律师看到的用途：任务、修改、问答；复核、读材料、学习这些后台调用不动", () => {
  assert.deepEqual([...SHOWN_USES].sort(), ["edit", "qa", "task"]);
});

test("补回开头：补在第一段思考前面，字段切在两块里也对；模型不思考、直接作答的不补；其余一字不差", () => {
  const run = (text: string, size: number) => {
    const b = Buffer.from(text);
    const x = new LeadSplicer(THINK_LEAD);
    const out: Buffer[] = [];
    for (let i = 0; i < b.length; i += size) out.push(x.feed(b.subarray(i, i + size)));
    out.push(x.end());
    return Buffer.concat(out).toString("utf8");
  };
  const a = 'data: {"choices":[{"delta":{"role":"assistant","content":"","reasoning_content":""}}]}\n\n';
  const r = 'data: {"choices":[{"delta":{"reasoning_content":"写催告函"}}]}\n\ndata: {"choices":[{"delta":{"reasoning_content":"，两页"}}]}\n\n';
  const c = 'data: {"choices":[{"delta":{"content":"好的"}}]}\n\ndata: [DONE]\n\n';
  for (const n of [1, 7, 64, 10_000]) {
    assert.equal(run(a + r + c, n), a + r.replace("写催告函", `${THINK_LEAD}写催告函`) + c, `每块 ${n} 字节`);
    assert.equal(run(a + c + r, n), a + c + r, "先作答的不补");
    assert.equal(run("没有换行的半行", n), "没有换行的半行");
  }
});

test("经闸门：K3 系带上开头、返回的思考补全；别的模型照旧；去向记录按实际发出的算", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kwl-gate-lead-")));
  const socket = ipcPath(dir, "gate.sock");
  const seen: any[] = [];
  const up = createServer((req, res) => {
    const cs: Buffer[] = [];
    req.on("data", (c: Buffer) => cs.push(c));
    req.on("end", () => {
      seen.push(JSON.parse(Buffer.concat(cs).toString("utf8")).messages.at(-1));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"reasoning_con');
      setTimeout(() => res.end('tent":"起草函件"}}]}\n\ndata: [DONE]\n\n'), 20);
    });
  });
  await new Promise<void>((r) => up.listen(0, "127.0.0.1", () => r()));
  const auth = new Authority();
  const gate = new EgressGateServer({ authority: auth, upstreams: { model: { baseUrl: `http://127.0.0.1:${(up.address() as AddressInfo).port}/v1`, seatToken: "seat-xyz" }, search: null, fetch: "off" } as any });
  await gate.listen(socket);
  try {
    const out = await call(socket, { model: "legal/k3", stream: true, messages: [U] });
    assert.deepEqual(seen.pop(), { role: "assistant", content: "", reasoning_content: THINK_LEAD, partial: true });
    assert.equal(out, `data: {"choices":[{"delta":{"reasoning_content":"${THINK_LEAD}起草函件"}}]}\n\ndata: [DONE]\n\n`);
    assert.match(await call(socket, { model: "legal/k2.6", stream: true, messages: [U] }), /"reasoning_content":"起草函件"/);
    assert.equal(seen.pop().role, "user");
  } finally {
    await gate.close();
    up.close();
  }
});
