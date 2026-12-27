/**
 * 取 ONLYOFFICE 办公套件（D-688）：编辑器网页（Docs 的 web-apps 与 sdkjs）与本机转换引擎（Document Builder 里的 x2t）。
 *
 * - 只从 ONLYOFFICE 官方发布页下载，逐个核对 SHA-256（写死在下面，取自官方发布页的摘要）；对不上就删掉报错，不放行。
 * - 产物落 vendor-office/（不入库），build-runtime.mjs 再放进安装包。只留本产品用得到的部分：
 *   不带绘图编辑器、移动版、内嵌帮助、宏编辑器和中英以外的界面语言。
 * - 授权：正式对外交付用商业授权（见 docs/ONLYOFFICE接入说明.md）；这里取的是官方公开构建，商业构建到位后改 SOURCES 即可。
 *
 * 用法：node scripts/fetch-office-engine.mjs [--target darwin-arm64|win32-x64] [--cache <已下载文件夹>]
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

const root = fileURLToPath(new URL("..", import.meta.url));
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const target = arg("--target") ?? `${process.platform}-${process.arch}`;
const cache = arg("--cache") ?? join(root, ".cache", "office");
const outRoot = arg("--out") ?? join(root, "vendor-office");
const log = (m) => console.log(`[fetch-office] ${m}`);

export const DOCS_VERSION = "10.0.0";
export const BUILDER_VERSION = "10.0.5";
const GH = "https://github.com/ONLYOFFICE";
const SOURCES = {
  web: {
    file: `documentserver-${DOCS_VERSION}-arm64.deb`,
    url: `${GH}/DocumentServer/releases/download/v${DOCS_VERSION}/onlyoffice-documentserver_arm64.deb`,
    sha256: "ea27422f3f4749cead8dce7a738eb1f6950b0c42d441ba930f338eeb40f34a9f",
  },
  "darwin-arm64": {
    file: `documentbuilder-${BUILDER_VERSION}-macos-arm64.tar.xz`,
    url: `${GH}/DocumentBuilder/releases/download/v${BUILDER_VERSION}/onlyoffice-documentbuilder-macos-arm64.tar.xz`,
    sha256: "d2a9b2075c4774eb1a774c71645f777ab8a394b80a52e714504cd1d692f01379",
  },
  "win32-x64": {
    file: `documentbuilder-${BUILDER_VERSION}-windows-x64.zip`,
    url: `${GH}/DocumentBuilder/releases/download/v${BUILDER_VERSION}/onlyoffice-documentbuilder-windows-x64.zip`,
    sha256: "57e85d229511816e682c35d22d26aecbfdd2244e44792facda6130ae21037bfd",
  },
};
if (!SOURCES[target]) throw new Error(`没有 ${target} 的转换引擎`);

async function sha256(file) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

async function fetchOne(s) {
  mkdirSync(cache, { recursive: true });
  const dest = join(cache, s.file);
  if (existsSync(dest) && (await sha256(dest)) === s.sha256) return dest;
  log(`下载 ${s.url}`);
  const res = await fetch(s.url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`下载失败：HTTP ${res.status}`);
  const part = `${dest}.part`;
  await pipeline(res.body, createWriteStream(part));
  const got = await sha256(part);
  if (got !== s.sha256) {
    rmSync(part, { force: true });
    throw new Error(`${s.file} 的 SHA-256 对不上：应为 ${s.sha256}，实际 ${got}（已删除）`);
  }
  renameSync(part, dest);
  return dest;
}

/**
 * 解包：macOS 与 Windows 自带的 tar 都是 bsdtar，认得 deb、xz、zip。Windows 上写全路径，免得用到 Git 带的 GNU tar（不认 zip，还把 C: 当主机名）。
 * only：只解这几样。
 */
const TAR = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
function unpack(file, dir, only = []) {
  mkdirSync(dir, { recursive: true });
  execFileSync(TAR, ["-xf", file, "-C", dir, ...only.map((p) => `./${p}`)], { stdio: "inherit" });
}

/**
 * 官方安装包里只取这几样。etc/ 下的服务配置是指向别处的符号链接，用不到，在 Windows 上也解不出来（0.22.0 首次在 Windows 上构建时撞上，D-1336）。
 */
const DS = "var/www/onlyoffice/documentserver";
const DS_KEEP = ["web-apps", "sdkjs", "license", "LICENSE.txt", "3rd-Party.txt"].map((n) => `${DS}/${n}`);

const WEB_DROP = [
  /^web-apps\/apps\/visioeditor\//,
  /^web-apps\/apps\/[a-z]+\/(?:mobile|embed|forms)\//,
  /^web-apps\/apps\/[a-z]+\/main\/(?:ie|resources\/help)\//,
  /^web-apps\/apps\/common\/(?:mobile|embed|forms)\//,
  /^web-apps\/apps\/common\/main\/resources\/help\//,
  /^web-apps\/vendor\/(?:monaco|socketio)\//,
  /^sdkjs\/(?:visio|common\/spell|common\/serviceworker)\//,
  // 老浏览器用的替身（Chromium 直接用 wasm）、主题的源文件（运行时用的是编译好的 theme.bin）
  /_ie\.js$/,
  /^sdkjs\/slide\/themes\/src\//,
  /\/(?:build\.txt|[^/]+\.map|[^/]+\.md)$/,
];
const LOCALE = /\/locale\/([^/]+)\.json$/;
const keepWeb = (rel) => !WEB_DROP.some((re) => re.test(rel)) && (!LOCALE.test(rel) || /^(?:zh|en)$/.test(LOCALE.exec(rel)[1]));

/** 引擎只留转换要用的：不带各语言的绑定、头文件、示例字体和绘图编辑器。 */
const ENGINE_DROP = [/^docbuilder\.(?:jar|py)$/, /^docbuilder\.(?:c|jni|net|com|python|java)\b/, /^(?:include|empty|fonts)(?:\/|$)/, /^sdkjs\/visio\//, /\.(?:lib|h|hpp|md)$/, /^dictionaries\/(?!en_US|LICENSE)/];
const keepEngine = (rel) => !ENGINE_DROP.some((re) => re.test(rel));

function copyTree(from, to, keep) {
  cpSync(from, to, {
    recursive: true,
    // 框架目录里的符号链接只给 Finder 与 Xcode 用；引擎按 Versions/A 下的真实路径装载，安装包里也不好核验链接
    filter: (src) => {
      const rel = relative(from, src).split("\\").join("/");
      if (lstatSync(src).isSymbolicLink()) return false;
      return rel === "" || (statSyncSafe(src)?.isDirectory() ? keep(`${rel}/`) : keep(rel));
    },
  });
}
const statSyncSafe = (p) => {
  try {
    return statSync(p);
  } catch {
    return null;
  }
};
const find = (dir, name, depth = 4) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.name === name) return p;
    if (e.isDirectory() && depth > 0) {
      const hit = find(p, name, depth - 1);
      if (hit) return hit;
    }
  }
  return null;
};
const sizeOf = (dir) => readdirSync(dir, { withFileTypes: true, recursive: true }).reduce((n, e) => n + (e.isFile() ? statSync(join(e.parentPath, e.name)).size : 0), 0);

const [web, engine] = [await fetchOne(SOURCES.web), await fetchOne(SOURCES[target])];
const tmp = mkdtempSync(join(tmpdir(), "kwl-office-"));
try {
  const deb = join(tmp, "deb");
  unpack(web, deb);
  const data = readdirSync(deb).find((n) => /^data\.tar/.test(n));
  if (!data) throw new Error("官方安装包里没有 data.tar");
  const raw = join(tmp, "raw");
  unpack(join(deb, data), raw, DS_KEEP);
  const ds = join(raw, ...DS.split("/"));
  const webOut = join(outRoot, "web");
  rmSync(webOut, { recursive: true, force: true });
  copyTree(join(ds, "web-apps"), join(webOut, "web-apps"), (r) => keepWeb(`web-apps/${r}`));
  copyTree(join(ds, "sdkjs"), join(webOut, "sdkjs"), (r) => keepWeb(`sdkjs/${r}`));
  // 官方启动脚本里要填的版本号占位：本机没有缓存问题，填一个固定值
  const api = join(webOut, "web-apps", "apps", "api", "documents");
  if (existsSync(join(api, "api.js.tpl"))) renameSync(join(api, "api.js.tpl"), join(api, "api.js"));
  for (const n of ["LICENSE.txt", "3rd-Party.txt"]) if (existsSync(join(ds, n))) cpSync(join(ds, n), join(webOut, n));
  if (existsSync(join(ds, "license"))) cpSync(join(ds, "license"), join(webOut, "license"), { recursive: true });

  const eng = join(tmp, "engine");
  unpack(engine, eng);
  const tar = readdirSync(eng).find((n) => n.endsWith(".tar"));
  if (tar) unpack(join(eng, tar), eng);
  const x2t = find(eng, target.startsWith("win32") ? "x2t.exe" : "x2t");
  if (!x2t) throw new Error("引擎包里没有 x2t");
  const engOut = join(outRoot, `engine-${target}`);
  rmSync(engOut, { recursive: true, force: true });
  copyTree(dirname(x2t), engOut, keepEngine);
  writeFileSync(
    join(outRoot, `office-${target}.json`),
    `${JSON.stringify({ target, docs: { version: DOCS_VERSION, url: SOURCES.web.url, sha256: SOURCES.web.sha256 }, builder: { version: BUILDER_VERSION, url: SOURCES[target].url, sha256: SOURCES[target].sha256 } }, null, 2)}\n`,
  );
  log(`网页 ${(sizeOf(webOut) / 1048576).toFixed(0)} MB，引擎 ${(sizeOf(engOut) / 1048576).toFixed(0)} MB → ${outRoot}（${basename(engOut)}）`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
