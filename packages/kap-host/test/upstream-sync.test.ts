/**
 * 跟随上游的脚本（scripts/upstream-sync.mjs）：选稳定版、补丁系列导出与重放（直接套上 / 合并 / 冲突）、新入口扫描、报告。
 * 用本机临时 git 仓库做真实重放，不联网。仓库里的补丁系列另核对：编号连续、与制品记录的摘要一致。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as sync from "../../../scripts/upstream-sync.mjs";

const FORK = fileURLToPath(new URL("../../../third_party/kimi-code", import.meta.url));

function write(dir: string, files: Record<string, string>): void {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
}

function repo(files: Record<string, string>): { dir: string; git: (...args: string[]) => string; commit: (title: string, change?: Record<string, string>) => string } {
  const dir = mkdtempSync(join(tmpdir(), "kwl-sync-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" });
  const commit = (title: string, change: Record<string, string> = {}) => {
    write(dir, change);
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", title);
    return git("rev-parse", "HEAD").trim();
  };
  git("init", "-q");
  commit("上游", files);
  return { dir, git, commit };
}

const lines = (from: number, to: number, change: Record<number, string> = {}) =>
  Array.from({ length: to - from + 1 }, (_, i) => change[from + i] ?? `第 ${from + i} 行`).join("\n") + "\n";

test("选最新稳定版：草稿、预发布与 canary 不算，按版本号而不是发布先后；两条版本线分开看", () => {
  const release = (tag_name: string, extra = {}) => ({ tag_name, draft: false, prerelease: false, published_at: "2026-12-15T00:00:00Z", ...extra });
  const releases = [
    release("@moonshot-ai/kimi-code@2.9.1"),
    release("@moonshot-ai/kimi-code@2.10.2"),
    release("@moonshot-ai/kimi-code@2.11.0-canary.20261217124309-de52104", { prerelease: true }),
    release("@moonshot-ai/kimi-code@2.12.0", { draft: true }),
    release("kimi-code-desktop@1.7.2"),
  ];
  assert.equal(sync.latestStable(releases, sync.LINES.engine).version, "2.10.2");
  assert.equal(sync.latestStable(releases, sync.LINES.desktop).version, "1.7.2");
  assert.equal(sync.latestStable([], sync.LINES.engine), null);
});

test("补丁系列：导出再按序套上得到同一棵树；换到新版上逐条给出直接套上、合并后套上、冲突，冲突的一条不影响后面的", () => {
  const up = repo({ "a.ts": lines(1, 40), "b.ts": lines(1, 40), "c.ts": lines(1, 40), "d.ts": lines(1, 5) });
  const base = up.git("rev-parse", "HEAD").trim();
  up.commit("ZP-1 改甲", { "a.ts": lines(1, 40, { 20: "甲补丁" }) });
  up.commit("ZP-4b 改乙", { "b.ts": lines(1, 40, { 20: "乙补丁" }) });
  up.commit("ZP-9 改丙并新增文件", { "c.ts": lines(1, 40, { 20: "丙补丁" }), "src/new.ts": "export const x = 1;\n" });
  up.commit("ZP-19 改丁", { "d.ts": lines(1, 5, { 3: "丁补丁" }) });
  const out = mkdtempSync(join(tmpdir(), "kwl-series-"));
  assert.deepEqual(sync.exportSeries(up.dir, base, out), ["0001-ZP-1.patch", "0002-ZP-4b.patch", "0003-ZP-9.patch", "0004-ZP-19.patch"]);
  const patched = up.git("rev-parse", "HEAD^{tree}").trim();

  up.git("checkout", "-q", "--detach", base);
  sync.applySeries(up.dir, out);
  assert.equal(up.git("write-tree").trim(), patched);
  assert.equal(up.git("rev-parse", "HEAD").trim(), base, "只暂存，不提交");
  const digest = sync.patchDigest(up.dir);
  assert.match(digest, /^[0-9a-f]{64}$/);
  write(up.dir, { "d.ts": "又改了\n" });
  assert.notEqual(sync.patchDigest(up.dir), digest, "改动变了摘要就变");

  up.git("reset", "-q", "--hard", base);
  up.commit("上游新版", { "a.ts": lines(1, 40, { 1: "上游改了开头" }), "b.ts": lines(1, 40, { 22: "上游改了旁边" }), "c.ts": lines(1, 40, { 20: "上游改了同一行" }) });
  const result = sync.replay(up.dir, out) as { title: string; status: string; files: string[] }[];
  assert.deepEqual(
    result.map((r) => [r.title, r.status]),
    [["ZP-1 改甲", "clean"], ["ZP-4b 改乙", "merged"], ["ZP-9 改丙并新增文件", "conflict"], ["ZP-19 改丁", "clean"]],
  );
  assert.deepEqual(result[2]!.files, ["c.ts"]);
  assert.match(readFileSync(join(up.dir, "c.ts"), "utf8"), /上游改了同一行/, "冲突的一条整条退回，不留半截");
});

test("入口扫描：只看会进引擎的包；新增的进程、监听、文件、环境变量、地址、开关、工具与策略逐条列出，用例文件不算", () => {
  const pkg = (name: string, deps: Record<string, string> = {}) => JSON.stringify({ name, dependencies: deps });
  const at = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "kwl-scan-"));
    write(dir, files);
    return sync.scanEntrances(dir);
  };
  const base = {
    "packages/kap-server/package.json": pkg("@moonshot-ai/kap-server", { "@x/core": "workspace:^", zod: "^4" }),
    "packages/kap-server/src/index.ts": "import { readFile } from 'node:fs/promises';\n",
    "packages/core/package.json": pkg("@x/core"),
    "packages/core/src/a.ts": "export const a = 1;\n",
    "packages/tui/package.json": pkg("@x/tui"),
    "packages/tui/src/a.ts": "import 'node:child_process';\n",
  };
  const next = {
    ...base,
    "packages/kap-server/src/routes.ts": "createServer().listen(0);\nroute({ path: '/remote' });\n",
    "packages/core/package.json": pkg("@x/core", { "@x/cloud": "workspace:*" }),
    "packages/core/src/a.ts": [
      "import { spawn } from 'node:child_process';",
      "const u = env['KIMI_CODE_TRUST_ALL'] ?? 'https://relay.example.com/v1';",
      "export const REMOTE_FLAG_ID = 'remote_run';",
      "export class T {",
      "  readonly name = 'RemoteRun' as const;",
      "}",
      "export class U {",
      "  readonly name = REMOTE_READ_TOOL_NAME;",
      "}",
      "export class V {",
      "  override readonly name: string = LOST_TOOL_NAME;",
      "}",
      "export class AllowAllPolicy implements PermissionPolicy {}",
    ].join("\n"),
    "packages/core/src/names.ts": "export const REMOTE_READ_TOOL_NAME = 'RemoteRead';\n",
    "packages/core/src/a.test.ts": "import 'undici';\n",
    "packages/cloud/package.json": pkg("@x/cloud"),
    "packages/cloud/src/x.ts": "import { Agent } from 'undici';\nimport { DatabaseSync } from 'node:sqlite';\n",
  };
  const before = at(base);
  assert.deepEqual(before.packages, ["core", "kap-server"], "界面包不进引擎");
  assert.deepEqual(before.entrances.files, ["packages/kap-server/src/index.ts <- fs"]);
  assert.deepEqual(before.entrances.process, []);
  const d = sync.diffScan(before, at(next));
  assert.deepEqual(d.packages, { added: ["cloud"], removed: [] });
  const added = Object.fromEntries(Object.entries(d.entrances as Record<string, { added: string[] }>).map(([k, v]) => [k, v.added]));
  assert.deepEqual(added, {
    process: ["packages/core/src/a.ts <- child_process"],
    network: [],
    http_client: ["packages/cloud/src/x.ts <- undici"],
    listen: ["packages/kap-server/src/routes.ts <- createServer", "packages/kap-server/src/routes.ts <- listen"],
    files: [],
    database: ["packages/cloud/src/x.ts <- sqlite"],
    env: ["KIMI_CODE_TRUST_ALL"],
    host: ["relay.example.com"],
    flag: ["remote_run"],
    tool: ["LOST_TOOL_NAME（没找到取值） <- packages/core/src/a.ts", "RemoteRead", "RemoteRun"],
    policy: ["AllowAllPolicy"],
    route: ["/remote"],
  });
  const text = sync.renderReport({
    lock: { version: "2.10.2", commit: "817e5b32b" },
    latest: {},
    target: { ref: "x", commit: "y" },
    verdict: "需要人看",
    replay: [{ title: "ZP-9 改丙", status: "conflict", files: ["c.ts"] }],
    scan: d,
    ui: ["KU-1 对不上"],
  }) as string;
  for (const part of ["| ZP-9 改丙 | 冲突，须重新定位 | `c.ts` |", "新进引擎的包：cloud", "- 新增 `KIMI_CODE_TRUST_ALL`", "- KU-1 对不上"]) assert.ok(text.includes(part), part);
});

const noFork = process.env.KWL_REQUIRE_FORK !== "1" && !existsSync(FORK) && "third_party/kimi-code 不在（嵌套仓库不入库）";

test("原厂界面的改动：锁定的源码上全对得上；原厂改了一处写法、一个文案键、多用一个宿主成员、删了一个文件，逐条报出", { skip: noFork }, () => {
  assert.deepEqual(sync.checkUi(FORK), []);
  const { vendorFiles } = JSON.parse(readFileSync(new URL("../../kimi-ui/vendor/BUILD.json", import.meta.url), "utf8")) as { vendorFiles: string[] };
  const dir = mkdtempSync(join(tmpdir(), "kwl-ui-"));
  cpSync(join(FORK, "packages/app-i18n/src/locales/zh"), join(dir, "packages/app-i18n/src/locales/zh"), { recursive: true });
  for (const f of [...vendorFiles, "packages/app-core/src/lib/slashCommands.ts"]) if (existsSync(join(FORK, f))) cpSync(join(FORK, f), join(dir, f));
  assert.deepEqual(sync.checkUi(dir), []);
  const edit = (file: string, from: string, to: string) => {
    const text = readFileSync(join(dir, file), "utf8");
    assert.ok(text.includes(from), from);
    writeFileSync(join(dir, file), text.replace(from, to));
  };
  const composer = "packages/app-components/src/composer/Composer.vue";
  edit(composer, "const hasUpload = computed(() => !!uploadImage);", "const hasUpload = computed(() => Boolean(client.uploadGate.value));");
  edit("packages/app-i18n/src/locales/zh/composer.ts", "inputLabel:", "inputName:");
  const gone = vendorFiles.find((f) => f.endsWith("useBrowserTabTitle.ts"))!;
  rmSync(join(dir, gone));
  const found = sync.checkUi(dir) as string[];
  assert.equal(found.length, 4, found.join("\n"));
  for (const part of ["KU-2 对不上", "host.ts 缺 uploadGate", "文案键 composer.inputLabel", gone]) assert.ok(found.some((x) => x.includes(part)), part);
  rmSync(join(dir, composer));
  assert.match((sync.checkUi(dir) as string[]).join(), /没查成：没有原厂界面源码/);
});

test("仓库里的补丁系列：编号连续、每条一个编号；制品记录的摘要与源码目录当前的改动一致", { skip: noFork }, () => {
  const files = sync.seriesFiles(sync.seriesDir()) as string[];
  assert.ok(files.length > 0);
  files.forEach((f, i) => assert.ok(f.startsWith(String(i + 1).padStart(4, "0")), f));
  assert.equal(new Set(files.map((f) => f.slice(5))).size, files.length, "同一编号只有一个文件");
  const ledger = readFileSync(new URL("../../../third_party/PATCHES.md", import.meta.url), "utf8");
  for (const f of files) assert.ok(ledger.includes(`| ${f.slice(5, -".patch".length)} |`), `补丁台账没有登记 ${f}`);
  const build = JSON.parse(readFileSync(new URL("../vendor/kap-embed/BUILD.json", import.meta.url), "utf8")) as { patch_digest_sha256: string };
  assert.equal(sync.patchDigest(FORK), build.patch_digest_sha256, "源码目录与制品对不上：改了补丁没有重建制品，或源码目录没有按系列打补丁");
});

test("读发布列表：断线或 GitHub 一时出错会再试；没有权限这类错误直接说明，不空等", async (t) => {
  let calls = 0;
  const answers = [() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); }, () => new Response("", { status: 502 }), () => Response.json([{ tag_name: "x" }])];
  t.mock.method(globalThis, "fetch", async () => answers[calls++]!());
  assert.deepEqual(await sync.releasePage(1, { waitMs: 1 }), [{ tag_name: "x" }]);
  assert.equal(calls, 3);
  calls = 0;
  t.mock.method(globalThis, "fetch", async () => (calls++, new Response("", { status: 403 })));
  await assert.rejects(sync.releasePage(1, { waitMs: 1 }), /HTTP 403/);
  assert.equal(calls, 1);
});
