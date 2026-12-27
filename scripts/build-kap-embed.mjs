/**
 * kap-embed 制品（v9 第 04 篇 §3.2：kap-server 无端口私有嵌入）。
 * 输入：third_party/kimi-code（`@moonshot-ai/kimi-code@2.11.0` 5ee2c92e3 + 中软补丁，见 third_party/PATCHES.md）。
 * 输出：packages/kap-host/vendor/kap-embed/kap-embed.mjs + inputs.json（静态面检查用：制品中每个输入文件
 * 及其对 child_process / worker_threads、底层网络模块、HTTP 客户端库（自建调度器的入口，ZP-23）、本机文件模块的导入）+ BUILD.json（上游提交、补丁摘要、输入数）。
 * 用法：node scripts/build-kap-embed.mjs
 * 可选环境变量（缺省行为不变，供“候选上游”构建）：KWL_KC 指定 kimi-code 源目录，KWL_KAP_EMBED_OUT 指定输出目录；
 * inputs.json 中源目录内的文件一律记为 third_party/kimi-code/… 以保持静态面口径。
 */
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { patchDigest } from "./upstream-sync.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const KC = process.env.KWL_KC ? resolve(process.env.KWL_KC) : resolve(root, "third_party/kimi-code");
const outDir = process.env.KWL_KAP_EMBED_OUT ? resolve(process.env.KWL_KAP_EMBED_OUT) : resolve(root, "packages/kap-host/vendor/kap-embed");
mkdirSync(outDir, { recursive: true });

const kcPrefix = `${KC}/`;
/** 源目录内的文件记为 third_party/kimi-code/…，其余相对 platform 根：制品与 inputs.json 不含构建机的绝对路径（换目录构建结果逐字节一致）。 */
const portable = (abs) => (abs.startsWith(kcPrefix) ? `third_party/kimi-code/${relative(KC, abs)}` : relative(root, abs)).replaceAll("\\", "/");

const rawText = {
  name: "raw-text",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (a) => {
      const abs = resolve(a.resolveDir, a.path.replace(/\?raw$/, ""));
      return { path: portable(abs), namespace: "raw", pluginData: abs };
    });
    b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: `export default ${JSON.stringify(readFileSync(a.pluginData, "utf8"))};`, loader: "js" }));
  },
};

// 只重定向入口文件自己的导入；kimi-code 内部（含子路径导入）按其自身 pnpm node_modules 正常解析
const entryFile = resolve(root, "packages/kap-host/vendor-entry/kap-embed-entry.ts");
const entryImports = {
  name: "entry-imports",
  setup(b) {
    const map = {
      "@moonshot-ai/kap-server/embed": resolve(KC, "packages/kap-server/src/embed.ts"),
      "@moonshot-ai/agent-core-v2": resolve(KC, "packages/agent-core-v2/src/index.ts"),
      // 落盘加密（审计 S3）：存储与查询库的 DI 标识、查询过滤函数（与引擎同一源文件，打包后同一模块实例）
      "@moonshot-ai/agent-core-v2/storage": resolve(KC, "packages/agent-core-v2/src/persistence/interface/storage.ts"),
      "@moonshot-ai/agent-core-v2/query-store": resolve(KC, "packages/agent-core-v2/src/persistence/interface/queryStore.ts"),
      "@moonshot-ai/agent-core-v2/query-match": resolve(KC, "packages/agent-core-v2/src/persistence/interface/queryMatch.ts"),
      "@moonshot-ai/agent-core-v2/rg-locator": resolve(KC, "packages/agent-core-v2/src/os/backends/node-local/tools/rgLocator.ts"),
    };
    b.onResolve({ filter: /^@moonshot-ai\// }, (a) => (a.importer === entryFile ? { path: map[a.path] } : undefined));
    // 包的缺省入口是 UMD（内部按相对路径动态 require，打不进单文件）；与上游自己的构建一样改用它的 ESM 入口
    b.onResolve({ filter: /^jsonc-parser$/ }, (a) => b.resolve("jsonc-parser/lib/esm/main.js", { kind: a.kind, resolveDir: a.resolveDir }));
    b.onResolve({ filter: /^google-auth-library$/ }, () => ({ path: resolve(root, "scripts/stubs/google-auth-library.mjs") }));
    b.onResolve({ filter: /^@aws\/bedrock-token-generator$/ }, () => ({ path: resolve(root, "scripts/stubs/bedrock-token-generator.mjs") }));
  },
};

const result = await build({
  entryPoints: [entryFile],
  outfile: resolve(outDir, "kap-embed.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: false,
  legalComments: "eof",
  metafile: true,
  logLevel: "warning",
  plugins: [rawText, entryImports],
  external: ["fsevents"],
  banner: {
    js: [
      "import { createRequire as __kwlCreateRequire } from 'node:module';",
      "import { fileURLToPath as __kwlFileURLToPath } from 'node:url';",
      "import { dirname as __kwlDirname } from 'node:path';",
      "const require = __kwlCreateRequire(import.meta.url);",
      "const __filename = __kwlFileURLToPath(import.meta.url);",
      "const __dirname = __kwlDirname(__filename);",
    ].join("\n"),
  },
});

const PROCESS_MODULES = /^(node:)?(child_process|worker_threads|cluster)$/;
// 出网面（第 04 篇 §5.1 第②级“CI 扫描出网面”，审查 R-14）：直接导入底层网络模块的输入文件
const NETWORK_MODULES = /^(node:)?(net|tls|dgram|dns|dns\/promises|http|https|http2)$/;
// 自建出网调度器的入口（ZP-23，Z2 评审 N-1）：直接导入 HTTP 客户端库（undici 的 Agent/EnvHttpProxyAgent/ProxyAgent、ws、socks 等）的输入文件；按导入说明符记录
const HTTP_CLIENT_MODULES = /^(undici|ws|socks|node-fetch|axios|got|https-proxy-agent|http-proxy-agent|socks-proxy-agent|proxy-agent)(\/.*)?$/;
// 直接读写本机文件的入口：绕过宿主文件系统与存储种子的可能来源
const FILE_MODULES = /^(node:)?fs(\/promises)?$/;
const inputFile = (file) => (file.startsWith("raw:") ? file : portable(resolve(process.cwd(), file)));
const inputs = Object.entries(result.metafile.inputs).map(([file, info]) => ({
  file: inputFile(file),
  processImports: info.imports.filter((i) => PROCESS_MODULES.test(i.path)).map((i) => i.path),
  networkImports: info.imports.filter((i) => NETWORK_MODULES.test(i.path)).map((i) => i.path),
  fileImports: info.imports.filter((i) => FILE_MODULES.test(i.path)).map((i) => i.path),
  httpClientImports: info.imports.filter((i) => HTTP_CLIENT_MODULES.test(i.original ?? i.path)).map((i) => i.original ?? i.path),
}));
writeFileSync(resolve(outDir, "inputs.json"), JSON.stringify(inputs, null, 1));

let upstream = "unknown";
try {
  upstream = execFileSync("git", ["-C", KC, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
} catch {
  // 无 git（离线制品）
}
let patch = "unknown";
try {
  patch = patchDigest(KC);
} catch {
  // 同上
}
const bundle = readFileSync(resolve(outDir, "kap-embed.mjs"));
writeFileSync(
  resolve(outDir, "BUILD.json"),
  JSON.stringify(
    {
      upstream_commit: upstream,
      patch_digest_sha256: patch,
      bundle_sha256: createHash("sha256").update(bundle).digest("hex"),
      inputs: inputs.length,
      built_at: new Date().toISOString(),
    },
    null,
    2,
  ),
);
console.log(`[build-kap-embed] ${inputs.length} inputs → ${relative(root, resolve(outDir, "kap-embed.mjs"))} (${(bundle.length / 1e6).toFixed(1)} MB)`);
