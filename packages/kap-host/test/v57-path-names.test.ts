/** V57 D-774：发给模型的请求里没有这台电脑的真实路径；换一个事项，不变的前缀逐字节相同；模型按短名写的路径落到真实目录。 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { request } from "undici";
import { HostEgressDispatcher } from "../src/host-egress.ts";
import { PathNames, SHORT } from "../src/path-names.ts";
import { ipcPath } from "./ipc-path.ts";

const dirsOf = (mid: string) => {
  const base = `/Users/someone/Library/Application Support/KimiWorkLegal/某某律所/kap/${mid}`;
  return { work: `${base}/work`, materials: `${base}/materials`, home: `${base}/home`, trusted: "/Users/someone/Library/Application Support/KimiWorkLegal/某某律所/kap-trusted/ab12" };
};
const mac = (mid: string) => new PathNames(dirsOf(mid), "posix", "/Users/someone");
const body = (mid: string): string => {
  const d = dirsOf(mid);
  const args = JSON.stringify({ path: `${d.work}/答辩状.md`, content: `见 ${d.materials}/001.txt` });
  return JSON.stringify({
    messages: [
      { role: "system", content: `工作目录 ${d.work}\n<!-- From: ${d.trusted}/AGENTS.md -->\n技能目录 ${d.trusted}/skills；日志 /Users/someone/x.log；邻居 /Users/someone-else/y` },
      { role: "assistant", tool_calls: [{ function: { name: "Write", arguments: args } }] },
      { role: "tool", content: `已写入 ${d.work}/答辩状.md；计划 ${d.home}/sessions/a/plan.md` },
    ],
  });
};
const sse = (o: unknown): string => `data: ${JSON.stringify(o)}\n\n`;
const call = (index: number, args: string, name?: string): string => sse({ id: "c", choices: [{ index: 0, delta: { tool_calls: [{ index, ...(name ? { id: `t${index}` } : {}), function: { ...(name ? { name } : {}), arguments: args } }] } }] });
/** 把流里各次工具调用的参数拼起来 */
const argsOf = (text: string): string[] => {
  const out: string[] = [];
  for (const m of text.matchAll(/^data: (\{.*)$/gm)) for (const t of JSON.parse(m[1]!).choices?.[0]?.delta?.tool_calls ?? []) out[t.index] = (out[t.index] ?? "") + (t.function.arguments ?? "");
  return out;
};

test("出去的请求：真实目录、用户名、事项编号都不在里面；两个事项换出来逐字节相同", () => {
  const [a, b] = [mac("mat_aaa").hide(body("mat_aaa")), mac("mat_bbb").hide(body("mat_bbb"))];
  assert.equal(a, b);
  for (const w of ["/Users/someone/", "某某律所", "Application Support", "mat_aaa", "ab12"]) assert.ok(!a.includes(w), w);
  assert.match(a, /工作目录 \/matter\/work\\n<!-- From: \/methods\/AGENTS\.md -->\\n技能目录 \/methods\/skills；日志 ~\/x\.log；邻居 \/Users\/someone-else\/y/);
  assert.match(a, /\{\\"path\\":\\"\/matter\/work\/答辩状\.md\\",\\"content\\":\\"见 \/matter\/materials\/001\.txt\\"\}/);
  assert.match(a, /计划 \/matter\/state\/sessions\/a\/plan\.md/);
  assert.doesNotThrow(() => JSON.parse(a));
});

test("目录名只是前一段相同的，不当成本目录", () => {
  const d = dirsOf("mat_aaa");
  const s = mac("mat_aaa").hide(JSON.stringify(`${d.work}-old/z ${d.work}2 ${d.work}`));
  assert.ok(s.endsWith(` ${SHORT.work}"`) && !s.includes(`${SHORT.work}-old`) && !s.includes(`${SHORT.work}2`), s);
});

test("回来的工具参数：只换装路径的那一个，写进文件的内容、命令文字、法律工具都不动；换回去与模型写的一样", () => {
  const n = mac("mat_aaa");
  const w = `{"content":"目录是 /matter/work，写作 \\"path\\": \\"/matter/work/x\\"","path": "/matter/work/答辩状.md"}`;
  const real = n.reveal("Write", w);
  assert.equal(JSON.parse(real).path, `${dirsOf("mat_aaa").work}/答辩状.md`);
  assert.equal(JSON.parse(real).content, JSON.parse(w).content);
  assert.equal(n.hide(JSON.stringify(real)), JSON.stringify(w), "下一次请求里与模型上次写的逐字节相同");
  const bash = `{"command":"cat /matter/work/a.md","cwd":"/matter/work"}`;
  assert.deepEqual(JSON.parse(n.reveal("Bash", bash)), { command: "cat /matter/work/a.md", cwd: dirsOf("mat_aaa").work });
  for (const s of [`{"path":"/matter/workshop/a"}`, `{"path":"a.md"}`, `{"pattern":"/matter/work","path":"/tmp"}`]) assert.equal(n.reveal("Grep", s), s);
  assert.equal(n.reveal("mcp__legal__docx_create", `{"path":"/matter/work/a"}`), `{"path":"/matter/work/a"}`);
});

test("流式：在任何一个字节处切开结果都一样；其余事件原样；长文件内容照样一段段出来", () => {
  const n = mac("mat_aaa");
  const text = sse({ choices: [{ index: 0, delta: { content: "先看 /matter/work" } }] });
  const parts = [`{"pa`, `th":"/mat`, `ter/materials/00`, `1.txt","li`, `mit":20}`];
  const src =
    text +
    call(0, "", "Read") + parts.map((p) => call(0, p)).join("") +
    call(1, `{"path":"/matter/work/长.md","content":"第一段`, "Write") + call(1, "第二段") + call(1, `第三段"}`) +
    call(2, `{"q":"/matter/work"}`, "mcp__legal__search") +
    sse({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { total_tokens: 9 } }) + "data: [DONE]\n\n";
  const bytes = Buffer.from(src);
  const run = (cuts: number[]): string => {
    const s = n.stream();
    const out: Buffer[] = [];
    let at = 0;
    for (const c of [...cuts, bytes.length]) out.push(s.push(bytes.subarray(at, (at = c))));
    return Buffer.concat([...out, s.end()]).toString("utf8");
  };
  const whole = run([]);
  assert.ok(whole.startsWith(text) && whole.endsWith("data: [DONE]\n\n"));
  const [read, write, legal] = argsOf(whole);
  assert.deepEqual(JSON.parse(read!), { path: `${dirsOf("mat_aaa").materials}/001.txt`, limit: 20 });
  assert.deepEqual(JSON.parse(write!), { path: `${dirsOf("mat_aaa").work}/长.md`, content: "第一段第二段第三段" });
  assert.equal(legal, `{"q":"/matter/work"}`);
  assert.ok(whole.includes(call(1, "第二段")), "路径收全以后原样放行");
  for (let i = 1; i < bytes.length; i++) assert.equal(run([i]), whole, `切在第 ${i} 个字节`);
});

test("流式：没写路径的调用、收尾时才交的，参数一个字不丢；半路断了不补发", () => {
  const n = mac("mat_aaa");
  for (const tail of [sse({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }), "data: [DONE]\n\n"]) {
    const s = n.stream();
    const out = s.push(Buffer.from(call(0, `{"command":`, "Bash") + call(0, `"ls"}`) + tail)).toString();
    assert.deepEqual(argsOf(out), [`{"command":"ls"}`]);
    assert.ok(out.endsWith(tail));
  }
  const s = n.stream();
  assert.deepEqual(argsOf(s.push(Buffer.from(call(0, `{"command":"l`, "Bash"))).toString()), [""]);
  assert.equal(s.end().length, 0);
});

test("Windows：反斜杠、正斜杠、盘符大小写、嵌在参数里的写法都换；子路径改成正斜杠；换回来是能用的路径", () => {
  const base = "C:\\Users\\Some One\\AppData\\KimiWorkLegal\\firm\\kap\\mat_1";
  const n = new PathNames({ work: `${base}\\work`, materials: `${base}\\materials`, home: `${base}\\home`, trusted: null }, "win32", "C:\\Users\\Some One");
  const inner = JSON.stringify({ path: `${base}\\work\\sub\\a.md`, content: "第一行\n第二行" });
  const src = JSON.stringify({ a: `在 ${base}\\work\\sub\\a.md\n下一行`, b: inner, c: "/c/Users/Some One/AppData/KimiWorkLegal/firm/kap/mat_1/work/x", d: `${base.replaceAll("\\", "/").replace("C:", "c:")}/work/y`, e: "C:\\Users\\Some One\\z" });
  const out = JSON.parse(n.hide(src));
  assert.deepEqual(out, { a: "在 /matter/work/sub/a.md\n下一行", b: JSON.stringify({ path: "/matter/work/sub/a.md", content: "第一行\n第二行" }), c: "/matter/work/x", d: "/matter/work/y", e: "~/z" });
  assert.equal(JSON.parse(n.reveal("Read", `{"path":"/matter/work/sub/a.md"}`)).path, "C:/Users/Some One/AppData/KimiWorkLegal/firm/kap/mat_1/work/sub/a.md");
});

test("经宿主出口走一遍：闸门收到的是短名，引擎收到的是真实路径", async () => {
  const sock = ipcPath(mkdtempSync(join(tmpdir(), "pn-")), "g.sock");
  let got = "";
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      got = Buffer.concat(chunks).toString("utf8");
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      const out = Buffer.from(call(0, `{"path":"/matter/materials/00`, "Read") + call(0, `1.txt"}`) + sse({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }) + "data: [DONE]\n\n");
      res.write(out.subarray(0, 60));
      setTimeout(() => res.end(out.subarray(60)), 20);
    });
  });
  await new Promise<void>((r) => srv.listen(sock, r));
  const eg = new HostEgressDispatcher({ modelSocket: sock, toolsSocket: sock, authority: { modelBinding: () => ({ matterId: "mat_aaa", runId: "r", token: "T", names: mac("mat_aaa") }), toolsToken: () => null } });
  after(async () => {
    await eg.close();
    srv.close();
  });
  const r = await request("http://gate.kwl/m/mat_aaa/v1/chat/completions", { method: "POST", dispatcher: eg, body: JSON.stringify({ prompt_cache_key: "s", messages: JSON.parse(body("mat_aaa")).messages }) });
  assert.deepEqual(argsOf(await r.body.text()).map((s) => JSON.parse(s)), [{ path: `${dirsOf("mat_aaa").materials}/001.txt` }]);
  assert.ok(got.includes("/matter/work/答辩状.md") && !got.includes("/Users/someone/Library/Application Support/KimiWorkLegal/某某律所/kap/mat_aaa/work/"), got.slice(0, 400));
});
