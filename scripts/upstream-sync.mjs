#!/usr/bin/env node
/**
 * 跟随上游 Kimi Code（V56）：看有没有新的稳定版、试着把我们的补丁重放上去、列出新冒出来的进程/出网/监听/文件等入口、核对界面改动还对不对得上。
 *
 *   node scripts/upstream-sync.mjs check                                    只看版本（GitHub releases，引擎与 Desktop 两条线）
 *   node scripts/upstream-sync.mjs report [--ref <tag 或提交>] [--upstream <本机克隆>] [--out <目录>]   全套：版本 + 重放 + 扫描，写报告
 *   node scripts/upstream-sync.mjs apply --dir <已检出锁定提交的上游目录>       按序打上本仓库的补丁（只暂存，不提交）
 *   node scripts/upstream-sync.mjs export --dir <逐条提交了补丁的上游目录> --out <目录>   每个提交导出成一个补丁文件
 *
 * report 的退出码：0 已是最新；10 有新版本，补丁全部直接套上、没有新入口、界面改动也都对得上；11 有新版本，需要人看；3 没查成（例如连不上 GitHub），重跑即可。
 * 这里只读上游、只在临时目录里试，不改 third_party/kimi-code，也不换制品。升级步骤见 docs/引擎升级跟随与回归.md。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { engineLock } from "./engine-regression.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = "MoonshotAI/kimi-code";
/** 上游的两条版本线：引擎（我们嵌入的）与 Desktop（界面参照）。 */
export const LINES = { engine: "@moonshot-ai/kimi-code@", desktop: "kimi-code-desktop@" };

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const tryGit = (dir, ...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });

// ─── 版本 ───

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** 某条版本线的最新稳定版（草稿、预发布、canary 都不算）。 */
export function latestStable(releases, prefix) {
  return releases
    .filter((r) => !r.draft && !r.prerelease && r.tag_name.startsWith(prefix) && /^\d+\.\d+\.\d+$/.test(r.tag_name.slice(prefix.length)))
    .map((r) => ({ tag: r.tag_name, version: r.tag_name.slice(prefix.length), published_at: r.published_at }))
    .sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;
}

/** 读一页发布列表；断线或 GitHub 一时出错再试两次。 */
export async function releasePage(page, { attempts = 3, waitMs = 5_000 } = {}) {
  for (let i = 1; ; i++) {
    let problem;
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "node", ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
      });
      if (r.ok) return await r.json();
      problem = `HTTP ${r.status}`;
      if (r.status < 500) i = attempts;
    } catch (e) {
      problem = e.cause?.code ?? e.message;
    }
    if (i >= attempts) throw new Error(`读取上游发布列表失败：${problem}`);
    await new Promise((done) => setTimeout(done, waitMs));
  }
}

async function fetchReleases() {
  const all = [];
  // 预发布很密：往回翻到两条线都见到稳定版为止
  for (let page = 1; page <= 10; page++) {
    const items = await releasePage(page);
    all.push(...items);
    if (items.length < 100 || Object.values(LINES).every((p) => latestStable(all, p))) break;
  }
  return all;
}

// ─── 补丁系列 ───

/** 当前锁定版本的补丁目录。 */
export const seriesDir = () => join(ROOT, "third_party/patches", `kimi-code-${engineLock().version}`);

export const seriesFiles = (dir) => readdirSync(dir).filter((f) => /^\d{4}-ZP-.+\.patch$/.test(f)).sort();

/** 上游目录相对 HEAD 的全部改动的摘要（含未跟踪的源文件）；BUILD.json 用它把制品与补丁对上。 */
export function patchDigest(dir) {
  const diff = git(dir, "-c", "core.abbrev=40", "diff", "--no-ext-diff", "--no-color", "--full-index", "--binary", "HEAD");
  const untracked = git(dir, "ls-files", "--others", "--exclude-standard")
    .split("\n")
    .filter((f) => f.endsWith(".ts") && f.includes("/src/"))
    .map((f) => `${f}\n${readFileSync(join(dir, f), "utf8")}`)
    .join("\n");
  return createHash("sha256").update(diff).update(untracked).digest("hex");
}

/** 按序打上全部补丁，只暂存。任何一条套不上就停。 */
export function applySeries(dir, patches = seriesDir()) {
  for (const f of seriesFiles(patches)) git(dir, "apply", "--index", join(patches, f));
}

/** base 之后的每个提交导出成一个补丁文件（提交标题形如“ZP-4 宿主策略接口”，按提交次序编号）。 */
export function exportSeries(dir, base, out) {
  const commits = git(dir, "rev-list", "--reverse", `${base}..HEAD`).trim().split("\n").filter(Boolean);
  mkdirSync(out, { recursive: true });
  for (const f of seriesFiles(out)) rmSync(join(out, f));
  return commits.map((c, i) => {
    const title = git(dir, "show", "-s", "--format=%s", c).trim();
    const id = /^(ZP-\w+) /.exec(title)?.[1];
    if (!id) throw new Error(`提交标题要以补丁编号开头：${title}`);
    const file = `${String(i + 1).padStart(4, "0")}-${id}.patch`;
    const diff = git(dir, "-c", "core.abbrev=40", "diff", "--no-ext-diff", "--no-color", "--full-index", "--binary", `${c}~1`, c);
    writeFileSync(join(out, file), `${title}\n\n${diff}`);
    return file;
  });
}

/**
 * 在干净目录里逐条试重放（目录须已检出目标提交）。clean = 直接套上；merged = 上下文变了、三方合并能合上（要人看一遍）；
 * conflict = 套不上，列出文件并跳过这一条继续（后面的补丁若依赖它，也会跟着报冲突）。
 */
export function replay(dir, patches = seriesDir()) {
  const commit = () => git(dir, "-c", "user.name=upstream-sync", "-c", "user.email=upstream-sync@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "replay");
  return seriesFiles(patches).map((file) => {
    const path = join(patches, file);
    const title = readFileSync(path, "utf8").split("\n", 1)[0];
    if (tryGit(dir, "apply", "--index", path).status === 0) {
      commit();
      return { file, title, status: "clean", files: [] };
    }
    const r = tryGit(dir, "apply", "--index", "--3way", path);
    if (r.status === 0) {
      const files = git(dir, "diff", "--cached", "--name-only").trim().split("\n");
      commit();
      return { file, title, status: "merged", files };
    }
    const unmerged = git(dir, "diff", "--name-only", "--diff-filter=U").trim().split("\n").filter(Boolean);
    const named = [...r.stderr.matchAll(/^error: (?:patch failed: )?([^\s:]+)(?::\d+|: )/gm)].map((m) => m[1]).filter((f) => f.includes("/"));
    git(dir, "reset", "-q", "--hard", "HEAD");
    return { file, title, status: "conflict", files: [...new Set([...unmerged, ...named])].sort() };
  });
}

// ─── 入口扫描 ───

const importOf = (names) => new RegExp(`(?:from|import|import\\(|require\\()\\s*['"](?:node:)?(${names})(?:/[^'"]*)?['"]`, "g");
/** 每类入口：在源码里怎么认、为什么要看。 */
export const ENTRANCES = {
  process: { title: "起进程或线程", re: importOf("child_process|worker_threads|cluster|cross-spawn|execa|node-pty"), why: "引擎不得自己起进程，命令只走执行域（ZP-16）" },
  network: { title: "底层网络模块", re: importOf("net|tls|dgram|dns|https?|http2"), why: "出网只有宿主出口一处" },
  http_client: { title: "HTTP 客户端库", re: importOf("undici|ws|socks|axios|got|node-fetch|eventsource|[\\w-]*proxy-agent"), why: "可能自建调度器绕开宿主出口（ZP-23）" },
  listen: { title: "监听端口", re: /\.(listen)\(|\b(createServer)\(/g, why: "宿主不监听任何端口（ZP-19、ZP-21）" },
  files: { title: "直接读写本机文件", re: importOf("fs"), why: "可能绕开事项文件与加密存储" },
  database: { title: "本机数据库", re: importOf("sqlite|better-sqlite3"), why: "会在磁盘上留下明文（ZP-29）" },
  env: { title: "环境变量开关", re: /\b(KIMI_[A-Z0-9_]+)\b/g, why: "可能是新的放行、地址或遥测开关", byValue: true },
  host: { title: "写死的网址主机", re: /['"`](?:https?|wss?):\/\/([\w.-]+\.\w+)/g, why: "可能是新的云端回落、遥测或更新地址", byValue: true },
  flag: { title: "实验开关", re: /(?:_FLAG_ID = |: FlagDefinitionInput = \{\s*id: )'([\w-]+)'/g, why: "逐个写进 EXPERIMENTAL_LOCK", byValue: true },
  tool: { title: "内置工具", re: /^ {2}readonly name(?:: string)? = '([A-Z]\w+)'/gm, why: "逐个决定开或锁，写进 tool-table.ts", byValue: true },
  policy: { title: "权限策略", re: /\bclass (\w+Policy(?:Service)?)\b[^{]*\bimplements \w*PermissionPolicy/g, why: "默认放行类策略须移出策略链（ZP-14）", byValue: true },
  route: { title: "kap-server 路由", re: /\bpath: '(\/[^']+)'/g, why: "嵌入形态只登记四组路由；已登记的路由文件里若有新增，须看是否进宿主白名单", byValue: true },
};

/** 从 kap-server 起沿工作区依赖收集会进引擎的包。 */
export function enginePackages(dir) {
  const byName = new Map();
  for (const d of readdirSync(join(dir, "packages"))) {
    const file = join(dir, "packages", d, "package.json");
    if (existsSync(file)) byName.set(JSON.parse(readFileSync(file, "utf8")).name, { dir: d, pkg: JSON.parse(readFileSync(file, "utf8")) });
  }
  const seen = new Set();
  const visit = (name) => {
    const hit = byName.get(name);
    if (!hit || seen.has(hit.dir)) return;
    seen.add(hit.dir);
    for (const [dep, range] of Object.entries({ ...hit.pkg.dependencies, ...hit.pkg.devDependencies })) if (range.startsWith("workspace:")) visit(dep);
  };
  visit("@moonshot-ai/kap-server");
  return [...seen].sort();
}

/** 扫描会进引擎的源码：类别 → 条目（“文件 <- 取值”，按取值算的类别只记取值）。 */
export function scanEntrances(dir) {
  const found = Object.fromEntries(Object.keys(ENTRANCES).map((k) => [k, new Set()]));
  const packages = enginePackages(dir);
  for (const p of packages) {
    const src = join(dir, "packages", p, "src");
    if (!existsSync(src)) continue;
    const consts = new Map();
    const named = [];
    for (const name of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.ts$/.test(name) || /\.(test|bench|d)\.ts$/.test(name) || /(^|[\\/])(test|__tests__)[\\/]/.test(name)) continue;
      const text = readFileSync(join(src, name), "utf8");
      const file = `packages/${p}/src/${name.split("\\").join("/")}`;
      for (const [kind, { re, byValue }] of Object.entries(ENTRANCES))
        for (const m of text.matchAll(re)) {
          const value = m.slice(1).find(Boolean);
          found[kind].add(byValue ? value : `${file} <- ${value}`);
        }
      // 工具名写成常量的（readonly name = READ_TOOL_NAME）：同一个包里找常量的值；找不到的照样列出来，不漏报
      for (const m of text.matchAll(/\bconst ([A-Z][A-Z0-9_]*TOOL_NAME) = '([\w-]+)'/g)) consts.set(m[1], m[2]);
      for (const m of text.matchAll(/^ {2}(?:override )?readonly name(?:: string)? = ([A-Z][A-Z0-9_]*TOOL_NAME)\b/gm)) named.push([m[1], file]);
    }
    for (const [c, file] of named) found.tool.add(consts.get(c) ?? `${c}（没找到取值） <- ${file}`);
  }
  return { packages, entrances: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, [...v].sort()])) };
}

export function diffScan(before, after) {
  const minus = (a, b) => a.filter((x) => !b.includes(x));
  return {
    packages: { added: minus(after.packages, before.packages), removed: minus(before.packages, after.packages) },
    entrances: Object.fromEntries(
      Object.keys(ENTRANCES).map((k) => [k, { added: minus(after.entrances[k], before.entrances[k]), removed: minus(before.entrances[k], after.entrances[k]) }]),
    ),
  };
}

// ─── 原厂界面 ───

/** 我方对原厂输入框的改动（KU 系列、宿主接口、文案键）在这份源码上还对不对得上；返回对不上的条目。只看文本，不出制品。 */
export function checkUi(dir) {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts/build-kimi-ui.mjs"), "--check"], { encoding: "utf8", env: { ...process.env, KWL_KC: dir } });
  if (r.status === 0) return [];
  // 1 = 查完了、有对不上的；其余是脚本自己没跑成
  if (r.status === 1 && r.stdout.trim() !== "") return r.stdout.trim().split("\n");
  return [`没查成：${/^Error: (.+)$/m.exec(r.stderr)?.[1] ?? r.stderr.trim().slice(0, 300)}`];
}

// ─── 报告 ───

export function renderReport(r) {
  const out = [`# 上游跟随报告`, "", `- 锁定：${r.lock.version}（${r.lock.commit}）`];
  for (const [k, title] of [["engine", "引擎"], ["desktop", "Desktop"]]) if (r.latest?.[k]) out.push(`- ${title}最新稳定版：${r.latest[k].version}（${r.latest[k].published_at.slice(0, 10)}）`);
  out.push(`- 本次对照：${r.target.ref}（${r.target.commit}）`, `- 结论：${r.verdict}`, "");
  if (!r.replay) return `${out.join("\n")}\n`;
  const label = { clean: "直接套上", merged: "合并后套上，须看一遍", conflict: "冲突，须重新定位" };
  out.push("## 补丁重放", "", "| 补丁 | 结果 | 文件 |", "|---|---|---|", ...r.replay.map((p) => `| ${p.title} | ${label[p.status]} | ${p.files.map((f) => `\`${f}\``).join("、")} |`), "");
  out.push("## 新入口", "");
  if (r.scan.packages.added.length) out.push(`- 新进引擎的包：${r.scan.packages.added.join("、")}`);
  if (r.scan.packages.removed.length) out.push(`- 不再进引擎的包：${r.scan.packages.removed.join("、")}`);
  for (const [k, { title, why }] of Object.entries(ENTRANCES)) {
    const { added, removed } = r.scan.entrances[k];
    if (!added.length && !removed.length) continue;
    out.push("", `### ${title}（新增 ${added.length}，去掉 ${removed.length}）`, "", `${why}。`, "", ...added.map((x) => `- 新增 \`${x}\``), ...removed.map((x) => `- 去掉 \`${x}\``));
  }
  out.push("", "## 原厂界面（输入框）", "", ...(r.ui.length === 0 ? ["改动点、宿主接口与文案键都对得上，重新构建即可。"] : r.ui.map((x) => `- ${x}`)));
  out.push("", "## 接下来", "", "按 `docs/引擎升级跟随与回归.md` 的步骤做：改补丁系列、重建制品、跑 `npm run test:engine`，再用真实模型验。", "");
  return out.join("\n");
}

/** 取得上游克隆：给了就用给的，没给就现取一份（只取提交，文件内容用到时再取）。 */
function cloneUpstream(given, work) {
  const dir = given ? resolve(given) : join(work, "upstream.git");
  if (!given) execFileSync("git", ["clone", "-q", "--filter=blob:none", "--bare", `https://github.com/${REPO}.git`, dir], { stdio: "inherit" });
  return dir;
}

async function report({ ref, upstream, out }) {
  const lock = engineLock();
  const releases = await fetchReleases();
  const latest = { engine: latestStable(releases, LINES.engine), desktop: latestStable(releases, LINES.desktop) };
  const work = mkdtempSync(join(tmpdir(), "kwl-upstream-"));
  const trees = [];
  try {
    const target = ref ?? latest.engine.tag;
    const r = { kind: "kwl-upstream-sync", at: new Date().toISOString(), lock, latest, target: { ref: target, commit: "" } };
    if (!ref && compareVersions(latest.engine.version, lock.version) <= 0) {
      r.target.commit = lock.commit;
      r.verdict = "已是最新稳定版";
      return finish(r, out, 0);
    }
    const repo = cloneUpstream(upstream, work);
    const checkout = (name, commit) => {
      const dir = join(work, name);
      git(repo, "worktree", "add", "-q", "--detach", dir, commit);
      trees.push([repo, dir]);
      return dir;
    };
    const before = checkout("before", lock.commit);
    const after = checkout("after", `${target}^{commit}`);
    r.target.commit = git(after, "rev-parse", "HEAD").trim();
    // 先扫描再重放：扫的是上游原样
    r.scan = diffScan(scanEntrances(before), scanEntrances(after));
    r.ui = checkUi(after);
    r.replay = replay(after);
    const blocked = r.replay.filter((p) => p.status !== "clean").length;
    const opened = r.scan.packages.added.length + Object.values(r.scan.entrances).reduce((n, e) => n + e.added.length, 0);
    const clean = blocked + opened + r.ui.length === 0;
    r.verdict = clean ? "补丁全部直接套上，没有新入口，界面改动都对得上" : `需要人看：${blocked} 条补丁不能直接套上，${opened} 处新入口，界面 ${r.ui.length} 处对不上`;
    return finish(r, out, clean ? 10 : 11);
  } finally {
    for (const [repo, dir] of trees) tryGit(repo, "worktree", "remove", "--force", dir);
    rmSync(work, { recursive: true, force: true });
  }
}

function finish(r, out, code) {
  const text = renderReport(r);
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "upstream-sync.json"), `${JSON.stringify(r, null, 2)}\n`);
    writeFileSync(join(out, "upstream-sync.md"), text);
  }
  console.log(text);
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opt = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
  const need = (k) => opt(k) ?? (console.error(`缺少 ${k}`), process.exit(2));
  const command = process.argv[2];
  process.on("uncaughtException", (e) => {
    console.error(`没有完成：${e.message}`);
    process.exit(3);
  });
  if (command === "check") {
    const lock = engineLock();
    const releases = await fetchReleases();
    const engine = latestStable(releases, LINES.engine);
    const desktop = latestStable(releases, LINES.desktop);
    console.log(`锁定 ${lock.version}（${lock.commit}）；上游最新稳定版：引擎 ${engine.version}（${engine.published_at.slice(0, 10)}），Desktop ${desktop.version}（${desktop.published_at.slice(0, 10)}）`);
    process.exit(compareVersions(engine.version, lock.version) > 0 ? 10 : 0);
  } else if (command === "report") {
    process.exit(await report({ ref: opt("--ref"), upstream: opt("--upstream"), out: opt("--out") }));
  } else if (command === "apply") {
    const dir = resolve(need("--dir"));
    const head = git(dir, "rev-parse", "HEAD").trim();
    if (!head.startsWith(engineLock().commit)) throw new Error(`${dir} 的 HEAD 是 ${head}，不是锁定的 ${engineLock().commit}`);
    applySeries(dir);
    console.log(`已暂存 ${seriesFiles(seriesDir()).length} 条补丁（${basename(seriesDir())}），改动摘要 ${patchDigest(dir)}`);
  } else if (command === "export") {
    const files = exportSeries(resolve(need("--dir")), opt("--base") ?? engineLock().commit, resolve(need("--out")));
    console.log(files.join("\n"));
  } else {
    console.error("用法：upstream-sync.mjs check | report [--ref] [--upstream] [--out] | apply --dir | export --dir --out [--base]");
    process.exit(2);
  }
}
