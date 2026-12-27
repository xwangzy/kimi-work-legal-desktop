/**
 * Windows 随包原生程序的动态库齐不齐（D-1337）。
 *
 * 文档转换引擎（x2t.exe 与同目录的 DLL）和 OCR 推理库（onnxruntime.dll）都依赖微软 VC++ 运行库。它不是 Windows 自带的，
 * 而构建机与多数开发机恰好装过，所以缺了在流水线上看不出来，到干净的律师电脑上才起不来。
 * 做法：逐个读 PE 导入表（含延迟导入），同目录没有、又不是系统自带的，从 Visual Studio 的可再发行目录补到同一目录
 * （按用户安装没有管理员权限，不跑微软的运行库安装程序）；补不上就让构建失败。
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Windows 10 起系统自带的库（System32）。这里没有的一律要随包：新依赖先让构建停下，由人判断该不该加进来。 */
const SYSTEM = new Set(
  "advapi32 bcrypt bcryptprimitives combase comctl32 comdlg32 crypt32 cryptui d3d11 d3d12 dbghelp directml dnsapi dwrite dxcore dxgi gdi32 gdiplus imm32 iphlpapi kernel32 mswsock ncrypt normaliz ntdll ole32 oleaut32 powrprof propsys psapi rpcrt4 secur32 setupapi shell32 shlwapi synchronization urlmon user32 userenv usp10 uxtheme version winhttp wininet winmm wintrust ws2_32"
    .split(" ")
    .map((n) => `${n}.dll`)
    // 原生模块（.node）向宿主进程借的入口，不是要随包的文件
    .concat("node.exe", "winspool.drv"),
);
export const isSystemDll = (name) => /^(api|ext)-ms-/i.test(name) || SYSTEM.has(name.toLowerCase());

/** 一个 PE 文件导入的库名（小写、去重）；不是 PE 的返回空。 */
export function peImports(b) {
  if (b.length < 0x40 || b.readUInt16LE(0) !== 0x5a4d) return [];
  const pe = b.readUInt32LE(0x3c);
  if (pe + 24 > b.length || b.readUInt32LE(pe) !== 0x4550) return [];
  const opt = pe + 24;
  const dirs = opt + (b.readUInt16LE(opt) === 0x20b ? 112 : 96);
  const nDirs = b.readUInt32LE(dirs - 4);
  const secs = opt + b.readUInt16LE(pe + 20);
  const sections = Array.from({ length: b.readUInt16LE(pe + 6) }, (_, i) => {
    const o = secs + 40 * i;
    return { size: Math.max(b.readUInt32LE(o + 8), b.readUInt32LE(o + 16)), va: b.readUInt32LE(o + 12), raw: b.readUInt32LE(o + 20) };
  });
  const at = (rva) => {
    const s = sections.find((x) => rva >= x.va && rva < x.va + x.size);
    if (!s) throw new Error("PE 导入表指向文件之外");
    return rva - s.va + s.raw;
  };
  const str = (rva) => b.toString("latin1", at(rva), b.indexOf(0, at(rva))).toLowerCase();
  const out = new Set();
  // 导入目录（第 1 项）：每条 20 字节，库名在第 12 字节；延迟导入目录（第 13 项）：每条 32 字节，库名在第 4 字节
  for (const [index, step, field] of [[1, 20, 12], [13, 32, 4]]) {
    const rva = index < nDirs ? b.readUInt32LE(dirs + 8 * index) : 0;
    if (!rva) continue;
    for (let o = at(rva); b.readUInt32LE(o + field) !== 0; o += step) out.add(str(b.readUInt32LE(o + field)));
  }
  return [...out];
}

function binaries(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    return d.isDirectory() ? binaries(p) : d.isFile() && /\.(exe|dll|node)$/i.test(d.name) ? [p] : [];
  });
}

/** 目录树里每个原生文件缺的库：[{ dir, name, by }]。只认同目录——原生模块与子进程都从自己所在目录开始找。 */
export function missingDlls(root) {
  const out = new Map();
  for (const f of binaries(root)) {
    const dir = dirname(f);
    const here = new Set(readdirSync(dir).map((n) => n.toLowerCase()));
    for (const name of peImports(readFileSync(f))) {
      if (isSystemDll(name) || here.has(name)) continue;
      const k = `${dir}\0${name}`;
      if (!out.has(k)) out.set(k, { dir, name, by: basename(f) });
    }
  }
  return [...out.values()];
}

/** 微软可再发行的 VC++ 运行库目录（…\VC\Redist\MSVC\<版本>\x64\Microsoft.VC1xx.CRT）；KWL_VCRT_DIR 可直接指定（在 Mac 上交叉构建时用）。 */
export function vcRuntimeDir(env = process.env, platform = process.platform) {
  if (env.KWL_VCRT_DIR) return env.KWL_VCRT_DIR;
  if (platform !== "win32") return null;
  const vswhere = join(env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio\\Installer\\vswhere.exe");
  if (!existsSync(vswhere)) return null;
  const found = execFileSync(vswhere, ["-all", "-products", "*", "-find", "VC\\Redist\\MSVC\\*\\x64\\Microsoft.VC*.CRT\\vcruntime140.dll"], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  return newestVcRuntime(found);
}

/** 几个版本并存时取版本号最高的（运行库向后兼容）。 */
export function newestVcRuntime(files) {
  const version = (p) => (/[\\/]MSVC[\\/](\d+(?:\.\d+)*)[\\/]/i.exec(p)?.[1] ?? "0").split(".").map(Number);
  const cmp = (a, b) => [0, 1, 2].map((i) => (a[i] ?? 0) - (b[i] ?? 0)).find((d) => d !== 0) ?? 0;
  const best = [...files].sort((x, y) => cmp(version(y), version(x)))[0];
  return best ? best.replace(/[\\/][^\\/]+$/, "") : null;
}

/** 补齐一棵目录树：返回补进去的文件；还有缺的就抛错。补进去的库自己也可能依赖别的库，所以补到不再缺为止。 */
export function addVcRuntime(root, vcDir) {
  const redist = new Map(vcDir ? readdirSync(vcDir).filter((n) => /\.dll$/i.test(n)).map((n) => [n.toLowerCase(), join(vcDir, n)]) : []);
  const added = [];
  for (;;) {
    const missing = missingDlls(root);
    if (missing.length === 0) return added;
    const no = missing.filter((m) => !redist.has(m.name));
    if (no.length > 0) {
      const list = no.map((m) => `${m.name}（${m.by} 要用）`).join("、");
      throw new Error(`随包的 Windows 程序缺动态库：${list}。${vcDir ? `在 ${vcDir} 里也没有` : "没找到 VC++ 运行库：装有 C++ 工具的 Visual Studio，或用 KWL_VCRT_DIR 指向 Microsoft.VC1xx.CRT 目录"}`);
    }
    for (const m of missing) {
      const dest = join(m.dir, m.name);
      cpSync(redist.get(m.name), dest);
      added.push(dest);
    }
  }
}

/** 补进去的库须是微软签名、签名有效（只有 Windows 上核得了）。 */
export function checkMicrosoftSigned(files) {
  // 从 pwsh 继承来的 PSModulePath 会让 Windows PowerShell 装不上自己的模块：去掉，由它用缺省值
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "psmodulepath"));
  const script = "$ErrorActionPreference='Stop'; $env:KWL_FILES -split '\\|' | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_; \"$($s.Status)`t$($s.SignerCertificate.Subject)\" }";
  const lines = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...env, KWL_FILES: files.join("|") } }).trim().split(/\r?\n/);
  files.forEach((f, i) => {
    if (!/^Valid\t.*O=Microsoft Corporation/.test(lines[i] ?? "")) throw new Error(`${basename(f)} 不是有效的微软签名：${lines[i] ?? "没有结果"}`);
  });
}
