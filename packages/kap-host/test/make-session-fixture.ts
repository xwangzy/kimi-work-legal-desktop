/**
 * 会话夹具：升级引擎之前，用当前的制品真实跑两轮（待办、写文件、改文件），存成 fixtures/session-<版本>.json，
 * 升级后由 session-migration.test.ts 打开、续写。跑的是真引擎，模型是本机的脚本替身；只把本机目录换成占位符。
 *
 *   node packages/kap-host/test/make-session-fixture.ts        # 须在换制品之前跑
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { setGlobalDispatcher } from "undici";
import { ManifestRegistry } from "@zr-legal/host-policy";
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { engineLock } from "../../../scripts/engine-regression.mjs";
import { HostEgressDispatcher } from "../src/host-egress.ts";
import { KapRuntime } from "../src/runtime.ts";
import { answeredToolCalls, startFakeModel, type FakeStep } from "./fake-model.ts";
import { ipcPath } from "./ipc-path.ts";

const lock = engineLock()!;
const build = JSON.parse(readFileSync(new URL("../vendor/kap-embed/BUILD.json", import.meta.url), "utf8")) as { upstream_commit: string };
if (!build.upstream_commit.startsWith(lock.commit)) throw new Error("制品与 scripts/build-kap-embed.mjs 写的版本不是同一个提交：请在换制品之前跑");

const DESKTOP = { channel: "desktop" as const, userId: "u_lawyer" };
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "kh-fix-")));
const root = join(base, "m_fixture");
const home = join(root, "home");
const work = join(root, "work");
const notes = join(work, "核对笔记.md");
writeFileSync(join(base, ".kwl-host-search"), "entry\n");

const model = await startFakeModel(ipcPath(base, "m.sock"));
model.setScript((body): FakeStep => {
  const all = JSON.stringify(body.messages);
  const done = answeredToolCalls(body);
  const step = (id: string, name: string, args: unknown): FakeStep | null => (done.has(id) ? null : { toolCalls: [{ id, name, args }] });
  if (all.includes("第二轮：")) {
    return step("c3", "Edit", { path: notes, old_string: "日千分之五", new_string: "日千分之五，可请求调减" }) ?? { text: "第二轮结论：笔记已补充调减的依据。" };
  }
  return (
    step("c1", "TodoList", { todos: [{ title: "核对违约金", status: "in_progress" }] }) ??
    step("c2", "Write", { path: notes, content: "# 核对笔记\n违约金条款：日千分之五\n" }) ?? { text: "第一轮结论：违约金条款约定为日千分之五，明显偏高。" }
  );
});

const runtime = new KapRuntime({
  matterLayout: () => ({ homeDir: home, materialsDir: join(root, "materials"), workDir: work }),
  matterPolicy: () => ({ dataLevel: "L2", basisComplete: true, fetchAllowlist: [], allowedPreauthorizations: [], budget: { maxToolCalls: 200 }, maxMode: "auto", purpose: "legal_analysis" }),
  modelToken: (r) => `tok-${r.runId}`,
  toolsToken: () => null,
  manifests: new ManifestRegistry([]),
  trustedRgPath: join(base, ".kwl-host-search"),
  logLevel: "silent",
});
const egress = new HostEgressDispatcher({ modelSocket: model.socket, toolsSocket: ipcPath(base, "t.sock"), authority: runtime.authority });
setGlobalDispatcher(egress);

let session: string | undefined;
for (const goal of ["第一轮：请核对违约金条款", "第二轮：请补充调减依据"]) {
  const run = await runtime.startRun({ matter_id: "m_fixture", goal, mode: "auto", plan_first: false, ...(session ? { continue_session_id: session } : {}) }, DESKTOP);
  session = run.session_id;
  const deadline = Date.now() + 60_000;
  for (;;) {
    const r = runtime.events(run.run_id, 0, DESKTOP);
    if (r.status === "succeeded") break;
    if (!["running", "waiting_approval", "waiting_input"].includes(r.status) || Date.now() > deadline) throw new Error(`${goal}：${r.status} ${JSON.stringify(r.events.map((e) => [e.type, e.payload]))}`);
    await new Promise((x) => setTimeout(x, 30));
  }
}
await runtime.close();
await egress.close();
await model.close();

const workspaceKey = `wd_work_${createHash("sha256").update(work.replaceAll("\\", "/")).digest("hex").slice(0, 12)}`;
const portable = (s: string) => s.replaceAll(home, "{{HOME}}").replaceAll(work, "{{WORK}}").replaceAll(root, "{{ROOT}}").replaceAll(workspaceKey, "{{WD}}");
const files = readdirSync(home, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name))
  .sort()
  .map((f) => ({ path: portable(relative(home, f).split("\\").join("/")), text: portable(readFileSync(f, "utf8")) }));
const fixture = { engine: `@moonshot-ai/kimi-code@${lock.version} (${lock.commit})`, session_id: session, note: readFileSync(notes, "utf8"), files };
const text = JSON.stringify(fixture, null, 1);
if (text.includes(base) || text.includes(process.env.HOME ?? "\0")) throw new Error("夹具里还有本机目录，先查清是哪个字段再存");
const out = new URL(`./fixtures/session-${lock.version}.json`, import.meta.url);
writeFileSync(out, `${text}\n`);
rmSync(base, { recursive: true, force: true });
console.log(`${out.pathname}：${files.length} 个文件，${text.length} 字`);
process.exit(0);
