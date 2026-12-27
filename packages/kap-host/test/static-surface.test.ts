/**
 * 制品静态面检查（v9 第 04 篇 ZP-17“`node:child_process` 只允许出现在白名单文件”的 CI 静态检查；
 * §5.1 第②级“CI 扫描出网面”，覆盖 vendor 与依赖——审查 R-14）。
 *
 * 白名单是**精确集合**：上游升级或依赖变化引入新的进程/网络入口时测试失败，须经评审更新本表与补丁台账。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const VENDOR = fileURLToPath(new URL("../vendor/kap-embed/", import.meta.url));
const inputs = JSON.parse(readFileSync(`${VENDOR}inputs.json`, "utf8")) as { file: string; processImports: string[]; networkImports: string[]; httpClientImports: string[]; fileImports: string[] }[];
const bundle = readFileSync(`${VENDOR}kap-embed.mjs`, "utf8");
const build = JSON.parse(readFileSync(`${VENDOR}BUILD.json`, "utf8")) as { upstream_commit: string; inputs: number; bundle_sha256: string };

const strip = (f: string) => f.replace(/^third_party\/kimi-code\//, "").replace(/node_modules\/\.pnpm\/[^/]+\/node_modules\//, "npm:");

test("制品锁定上游提交 5ee2c92e3（@moonshot-ai/kimi-code@2.11.0 的 tag，与 kimi-code-desktop@1.8.0 同一提交）", () => {
  assert.match(build.upstream_commit, /^5ee2c92e37516b7cb4dbc3315d1e6de9959caee2$/);
  assert.equal(build.inputs, inputs.length);
  // 本表核的就是 BUILD.json 记下的那一份制品（复核 A-18 ③；打包随包运行时 build-runtime.mjs 也按同一摘要拒收不符的制品）
  assert.equal(createHash("sha256").update(readFileSync(`${VENDOR}kap-embed.mjs`)).digest("hex"), build.bundle_sha256);
});

test("ZP-17：node:child_process 只出现在默认进程服务（由种子替换为执行域路由）", () => {
  const importers = inputs.filter((i) => i.processImports.some((m) => /child_process$/.test(m))).map((i) => strip(i.file));
  // 上游 2.4 起默认进程服务改用 cross-spawn（Windows 参数转义）；它只被默认进程服务引用（下面核对），随之一起被种子替换
  assert.deepEqual(importers.sort(), ["npm:cross-spawn/index.js", "packages/agent-core-v2/src/os/backends/node-local/hostProcessService.ts"]);
  // 文本层：只有这两处导入，没有经 createRequire / process.binding 的旁路
  assert.equal(bundle.match(/child_process/g)?.length, 2);
  assert.equal(bundle.match(/\brequire_cross_spawn\(\)/g)?.length, 1, "cross-spawn 只有默认进程服务一个使用者");
  assert.doesNotMatch(bundle, /process\.binding\(|spawn_sync|process\.dlopen\(/);
});

test("worker_threads / cluster 导入者为固定集合（库内部用途，不运行模型代码）", () => {
  const importers = inputs
    .filter((i) => i.processImports.some((m) => /(worker_threads|cluster)$/.test(m)))
    .map((i) => strip(i.file))
    .sort();
  assert.deepEqual(importers, [
    "npm:pino/lib/tools.js",
    "npm:thread-stream/index.js",
    "npm:undici/lib/util/runtime-features.js",
    "npm:undici/lib/web/webidl/index.js",
  ]);
});

test("出网面：第一方源码不导入能连网或监听的模块；第三方网络入口为固定集合", () => {
  const firstParty = inputs.filter((i) => i.networkImports.length > 0 && !i.file.includes("node_modules")).map((i) => strip(i.file));
  // 2.11.0 起 serialize.ts 从 node:http 取状态码的英文名（把网关返回的整页 HTML 错误改写成“HTTP 502 Bad Gateway”），只取这一个常量，不连网、不监听
  assert.deepEqual(firstParty, ["packages/agent-core-v2/src/_base/errors/serialize.ts"], "第一方源码出现直接网络导入（例如本机直连抓取、OAuth 回调监听）——须经评审");
  assert.deepEqual(
    [...bundle.matchAll(/^import .* from "(?:node:)?(?:http|https|http2|net|tls|dgram)";$/gm)].map((m) => m[0]).filter((l) => !/^import \* as (?:http|net) from/.test(l)),
    ['import { STATUS_CODES } from "node:http";'],
    "制品顶层的网络模块导入变了",
  );
  const thirdParty = inputs
    .filter((i) => i.networkImports.length > 0 && i.file.includes("node_modules"))
    .map((i) => strip(i.file))
    .sort();
  assert.deepEqual(thirdParty, [
    "npm:fastify/fastify.js",
    "npm:fastify/lib/error-handler.js",
    "npm:fastify/lib/server.js",
    "npm:light-my-request/lib/response.js",
    "npm:socks/build/client/socksclient.js",
    "npm:socks/build/common/helpers.js",
    "npm:undici/lib/core/connect.js",
    "npm:undici/lib/core/socks5-utils.js",
    "npm:undici/lib/core/util.js",
    "npm:undici/lib/dispatcher/client-h2.js",
    "npm:undici/lib/dispatcher/client.js",
    "npm:undici/lib/dispatcher/socks5-proxy-agent.js",
    "npm:undici/lib/interceptor/dns.js",
    "npm:undici/lib/mock/mock-utils.js",
    "npm:undici/lib/web/fetch/index.js",
    "npm:ws/lib/websocket-server.js",
    "npm:ws/lib/websocket.js",
  ]);
});

test("ZP-23：引擎不自建出网调度器——KIMI_CODE_LLM_HEADERS_TIMEOUT_MS 的独立 undici 调度器封闭，首包头超时只在宿主出口设；第一方源码直接导入 HTTP 客户端库的为固定集合", () => {
  assert.ok(inputs.every((i) => Array.isArray(i.httpClientImports)), "inputs.json 须由记录 httpClientImports 的构建脚本生成");
  const importers = (thirdParty: boolean) =>
    inputs
      .filter((i) => i.httpClientImports.length > 0 && i.file.includes("node_modules") === thirdParty)
      .map((i) => `${strip(i.file)} <- ${[...new Set(i.httpClientImports)].sort().join(",")}`)
      .sort();
  // 第一方：只有 proxy.ts（代理环境变量解析与子进程代理环境；它的建调度器、装全局调度器、SOCKS 连接函数不进制品，见下）。
  // 上游新增“第一方 new Agent / EnvHttpProxyAgent / ProxyAgent / WebSocket 客户端”时这里失败：须经评审（不得绕过宿主 HostEgressDispatcher）
  assert.deepEqual(importers(false), ["packages/agent-core-v2/src/_base/utils/proxy.ts <- socks,undici"], "第一方源码新增了 HTTP 客户端库的值导入（可能自建出网调度器）——须经评审");
  assert.deepEqual(importers(true), ["npm:@google/genai/dist/node/index.mjs <- ws"]);
  assert.doesNotMatch(bundle, /createProxyDispatcher|installGlobalProxyDispatcher|resolveSocksProxy/, "proxy.ts 的建调度器函数进入了制品");
  // 文本层：环境变量名与按超时建调度器的代码都不在（模型请求因而不带 dispatcher，走宿主全局调度器）
  assert.doesNotMatch(bundle, /KIMI_CODE_LLM_HEADERS_TIMEOUT_MS|getLlmHeadersTimeoutDispatcher|resolveLlmHeadersTimeoutMs/);
  assert.doesNotMatch(bundle, /headersTimeout: timeoutMs/);
  // 宿主侧：首包头超时的唯一设置点是出口的模型 Agent
  const egress = readFileSync(fileURLToPath(new URL("../src/host-egress.ts", import.meta.url)), "utf8");
  assert.match(egress, /keepAliveMaxTimeout: 60_000, headersTimeout: MODEL_HEADERS_TIMEOUT_MS \}/);
});

test("已删除的直连路径不在制品中：ripgrep CDN 下载（ZP-20）、本机直连抓取（ZP-11）、MCP OAuth 回调监听（ZP-21）", () => {
  assert.doesNotMatch(bundle, /downloadAndInstallRg|downloadRgWithLock/);
  assert.doesNotMatch(bundle, /LocalFetchURLProvider/);
  // 2.11.0 新增的网页标题读取（直接连目标网站、不经闸门）与它的网页解析库也不进制品（ZP-11）；云端运行配置的取回客户端同样不在（ZP-19、ZP-27）
  assert.doesNotMatch(bundle, /fetchUrlMetadata|ClientConfigClient/);
  assert.ok(!inputs.some((i) => /linkedom|urlMetadata/.test(i.file)), "网页标题读取的源码进入了制品");
  assert.match(bundle, /MCP OAuth is disabled in this distribution/);
  assert.match(bundle, /trusted ripgrep is not configured/);
});

test("ZP-4b：宿主策略的裁决在工具执行链里先于任何前置钩子与工具自带确认——它们的放行不能越过裁决；ZP-22：拒绝按本机路径附件", () => {
  const at = ['this.decide("permitting"', 'this.decide("starting"', 'beforeExecute?.(this.decisionContext('].map((m) => {
    assert.equal(bundle.split(m).length, 2, `制品里应恰有一处 ${m}`);
    return bundle.indexOf(m);
  });
  assert.ok(at[0]! < at[1]! && at[1]! < at[2]! && at[2]! - at[0]! < 4_000, "裁决 → 工具自带确认 → 执行前钩子的次序变了");
  assert.match(bundle, /attachment by local path is disabled in this distribution/);
});

/**
 * 第一方源码里直接用 node:fs 的文件（不经宿主文件系统与存储种子）。逐组说明为什么不会把事项内容明文落盘或读到工作区之外；
 * 运行时另有磁盘扫描（会话结束后引擎目录里没有明文文件，见 p2-w-domain 与 session-migration 用例）。
 */
const DIRECT_FS: Record<string, readonly string[]> = {
  "只读启动信息或探测路径是否存在（程序位置、系统版本、配置文件名），不写": [
    "packages/agent-core-v2/src/_base/execEnv/environmentProbe.ts",
    "packages/agent-core-v2/src/app/bootstrap/bootstrap.ts",
    "packages/agent-core-v2/src/app/config/configService.ts",
    "packages/agent-core-v2/src/app/flag/flagService.ts",
    "packages/agent-core-v2/src/app/project/fileProjectPersistence.ts",
    "packages/agent-core-v2/src/environment/programPath.ts",
    "packages/agent-core-v2/src/features/cron/internal/clock.ts",
    "packages/agent-core-v2/src/os/backends/node-local/hostClockService.ts",
    "packages/agent-core-v2/src/os/backends/node-local/tools/rgLocator.ts",
  ],
  "只读宿主给出的可信技能目录（签名方法包，ZP-18）": [
    "packages/agent-core-v2/src/features/skill/catalog/fileSkillDiscovery.ts",
    "packages/agent-core-v2/src/features/skill/catalog/skillRoots.ts",
    "packages/agent-core-v2/src/features/skill/project/configuredSkillRootWatcher.ts",
  ],
  "默认实现，由宿主种子（文件系统、进程、存储、日志）或补丁（会话占用，ZP-28）整体替换": [
    "packages/agent-core-v2/src/_base/log/fileLog.ts",
    "packages/agent-core-v2/src/os/backends/node-local/hostFsService.ts",
    "packages/agent-core-v2/src/os/backends/node-local/hostProcessService.ts",
    "packages/agent-core-v2/src/persistence/backends/node-fs/sessionLockService.ts",
    "packages/core/src/store/backend/node.ts",
    "packages/core/src/utils/fs.ts",
  ],
  "后台命令的输出尾部：输出经存储种子加密落盘（ZP-30），这里只在明文输出文件存在时读": ["packages/agent-core-v2/src/agent/tools/os/bash/bashTool.ts"],
  "随账号登录使用；嵌入形态不登录 Kimi 账号、地域探测关闭（KIMI_CODE_REGION_MARKER=off），请求头不带设备号（ZP-19）": [
    "packages/account/src/client-configs.ts", // 只有解析与默认值进制品；取回云端配置的客户端不在（上面有断言）
    "packages/account/src/identity.ts",
    "packages/account/src/oauth-manager.ts",
    "packages/account/src/region-cache.ts",
    "packages/account/src/region-resolver.ts",
    "packages/account/src/region.ts",
    "packages/account/src/storage.ts",
    "packages/account/src/token-identity.ts",
  ],
  "插件安装、下载与市场；嵌入形态没有插件来源、安装路由不注册、下载能力撤掉（ZP-3、ZP-26）": [
    "packages/agent-core-v2/src/features/plugin/app/archive.ts",
    "packages/agent-core-v2/src/features/plugin/app/availability.ts",
    "packages/agent-core-v2/src/features/plugin/app/commands.ts",
    "packages/agent-core-v2/src/features/plugin/app/git-resolver.ts", // 按 Git 地址装插件：起 git 的那一步已封死（ZP-16）
    "packages/agent-core-v2/src/features/plugin/app/manager.ts",
    "packages/agent-core-v2/src/features/plugin/app/manifest.ts",
    "packages/agent-core-v2/src/features/plugin/app/marketplace.ts",
    "packages/agent-core-v2/src/features/plugin/app/packageCache.ts",
    "packages/agent-core-v2/src/features/plugin/app/store.ts",
    "packages/agent-core-v2/src/features/plugin/app/subpath.ts",
  ],
  "本机组织策略目录；不读取（ZP-25）": [
    "packages/agent-core-v2/src/app/managedPolicy/managedPlugins.ts",
    "packages/agent-core-v2/src/app/managedPolicy/managedPolicyService.ts",
    "packages/agent-core-v2/src/app/managedPolicy/trust.ts",
  ],
  "多 Agent 工作树编排（Tower）：功能不登记（ZP-19 裁剪），开关锁关，工具在锁关集合": [
    "packages/agent-core-v2/src/features/tower/bashGuard.ts",
    "packages/agent-core-v2/src/features/tower/protocol/baseWip.ts",
    "packages/agent-core-v2/src/features/tower/protocol/frontmatter.ts",
    "packages/agent-core-v2/src/features/tower/protocol/git.ts",
    "packages/agent-core-v2/src/features/tower/protocol/inboxCache.ts",
    "packages/agent-core-v2/src/features/tower/protocol/store.ts",
    "packages/agent-core-v2/src/features/tower/sandbox/ops/spawn.ts",
    "packages/agent-core-v2/src/features/tower/sandbox/ops/tracking.ts",
  ],
  "Git 工作树：只由会话工作树路由与工具触发，路由不经宿主白名单、工作区不是 Git 仓库": [
    "packages/agent-core-v2/src/features/worktree/app/worktreeInclude.ts",
    "packages/agent-core-v2/src/features/worktree/app/worktreeService.ts",
    "packages/kap-server/src/services/worktrees/sessionWorktreeService.ts",
    "packages/kap-server/src/services/worktrees/sessionWorktreeState.ts",
    "packages/kap-server/src/services/worktrees/worktreeInventory.ts",
    "packages/kap-server/src/services/worktrees/worktreeSetup.ts",
  ],
  "会话导出、按文件附媒体、目录浏览、文件监视：入口路由不注册或不在宿主白名单，监视只对可信技能目录与配置文件名": [
    "packages/agent-core-v2/src/app/hostFolderBrowser/hostFolderBrowserService.ts",
    "packages/agent-core-v2/src/app/telemetry/coreVersion.ts",
    "packages/agent-core-v2/src/features/sessionExport/file-source.ts",
    "packages/agent-core-v2/src/features/sessionExport/wire-scan.ts",
    "packages/agent-core-v2/src/features/sessionExport/zip.ts",
    "packages/agent-core-v2/src/human/utils/watch.ts",
    "packages/kap-server/src/lib/promptMedia.ts",
  ],
}

test("第一方源码直接用 node:fs 的文件为固定集合：上游新增即失败，须核实它不写事项内容、不读工作区之外，再归组登记", () => {
  const direct = inputs.filter((i) => i.fileImports.length > 0 && !i.file.includes("node_modules")).map((i) => strip(i.file)).sort();
  assert.deepEqual(direct, Object.values(DIRECT_FS).flat().sort());
});

test("ZP-29：查询库只用宿主注入的内存实现，制品里没有 SQLite；ZP-27：不向云端取系统提示", () => {
  // undici 自带一份可选的 SQLite 响应缓存（只在 new 它时才加载 node:sqlite），引擎与宿主都不用；此外不得出现 SQLite
  assert.deepEqual(inputs.filter((i) => /sqlite/i.test(i.file)).map((i) => strip(i.file)).sort(), ["npm:undici/lib/cache/sqlite-cache-store.js", "packages/agent-core-v2/src/persistence/sqliteError.ts"]);
  assert.equal(bundle.match(/new SqliteCacheStore\(|new [\w.]*DatabaseSync\(/g)?.length, 1);
  assert.match(bundle, /ENABLED_HOST_PLATFORMS = \/\* @__PURE__ \*\/ new Set\(\);/, "向云端取系统提示的宿主名单须为空（ZP-27）");
});

test("复核 B4-B08：强制取消只经内核 IPC 可达——kap-host 源码不监听端口，forceCancel 只在运行时定义与 main.ts 方法表；方法分派只认方法表自有键；内核只有 kap 适配器调用它", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const files = readdirSync(src).filter((f) => f.endsWith(".ts"));
  assert.deepEqual(files.filter((f) => readFileSync(join(src, f), "utf8").includes("forceCancel")).sort(), ["main.ts", "runtime.ts"]);
  for (const f of files) assert.doesNotMatch(readFileSync(join(src, f), "utf8"), /\bcreateServer\s*\(|\.listen\s*\(/, `${f} 不得监听端口`);
  const main = readFileSync(join(src, "main.ts"), "utf8");
  const table = main.slice(main.indexOf("const methods"), main.indexOf('process.on("message"'));
  assert.match(table, /async forceCancel\(p: \{ run_id: string; reason\?: string \}\)/, "forceCancel 在 IPC 方法表内");
  assert.equal(main.match(/forceCancel/g)?.length, 2, "main.ts 只在方法表里出现（方法名与对运行时的调用）");
  assert.match(main, /Object\.hasOwn\(methods, msg\.method\)/, "分派只认方法表自有键（不认原型键）");
  // 内核侧：只有 kap 适配器调用 forceCancel；内核 API 与其余模块不出现（没有透传宿主方法名的入口）
  const kernel = fileURLToPath(new URL("../../kernel/src/", import.meta.url));
  const users: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.ts$/.test(n) && readFileSync(p, "utf8").includes("forceCancel")) users.push(p.slice(kernel.length).split("\\").join("/"));
    }
  };
  walk(kernel);
  assert.deepEqual(users, ["executor/kap-agent-client.ts"]);
});

// 复核 A-18：上游 #4059（KIMI_CODE_TRUST_WORKSPACE，环境变量即可信任工作区）在补丁里被 revert——锁定制品里不出现这个开关
test("#4059 仍被 revert：制品里没有 KIMI_CODE_TRUST_WORKSPACE", () => {
  assert.doesNotMatch(bundle, /KIMI_CODE_TRUST_WORKSPACE/);
});
