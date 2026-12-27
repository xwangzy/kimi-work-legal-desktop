/**
 * 引擎与编辑器用哪些字体：直接用这台电脑上已有的（系统、Office/WPS 带的、律师自己装的），不复制、不随包分发商业字体。
 *
 * 引擎自带的扫描先列出全部字体，再在这里筛：去掉法律文书用不到的文种与装饰字体（列表短、打开快，也避开个别会让引擎出错的字体），
 * 并给常见却没装的字体名（仿宋_GB2312、方正小标宋……）指定最接近的替代，免得引擎按字形相似度乱猜。
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DomainError } from "@zr-legal/domain";

// ─── 字体选择表（font_selection.bin）：4 字节个数，之后每条自带长度 ───

export interface FontRecord {
  name: string;
  /** 同一字体的其他名字（中文名等）。 */
  names: string[];
  path: string;
  /** 路径之后的字形参数，原样保留。 */
  tail: Buffer;
}

export function readSelection(b: Buffer): FontRecord[] {
  const out: FontRecord[] = [];
  let at = 4;
  for (let n = b.readInt32LE(0); n > 0; n--) {
    const end = at + b.readInt32LE(at);
    let p = at + 4;
    const str = (): string => {
      const len = b.readInt32LE(p);
      const s = b.toString("utf8", p + 4, p + 4 + len);
      p += 4 + len;
      return s;
    };
    const name = str();
    const k = b.readInt32LE(p);
    p += 4;
    const names = Array.from({ length: k }, str);
    const path = str();
    out.push({ name, names, path, tail: b.subarray(p, end) });
    at = end;
  }
  return out;
}

export function writeSelection(records: readonly FontRecord[]): Buffer {
  const i32 = (n: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(n);
    return b;
  };
  const str = (s: string): Buffer => {
    const b = Buffer.from(s, "utf8");
    return Buffer.concat([i32(b.length), b]);
  };
  return Buffer.concat([i32(records.length), ...records.map((r) => {
    const body = Buffer.concat([str(r.name), i32(r.names.length), ...r.names.map(str), str(r.path), r.tail]);
    return Buffer.concat([i32(body.length + 4), body]);
  })]);
}

// ─── 筛选与替代 ───

/** 系统自带字体里留下的（按文件名）：中文正文、标题常用的几套，和西文文书常用的。 */
const KEEP_SYSTEM =
  /^(?:Arial(?: Narrow| Black| Unicode)?(?: Bold| Italic| Bold Italic)?|Times New Roman(?: Bold| Italic| Bold Italic)?|Courier New(?: Bold| Italic| Bold Italic)?|Georgia(?: Bold| Italic| Bold Italic)?|Verdana(?: Bold| Italic| Bold Italic)?|Tahoma(?: Bold)?|Helvetica(?:Neue)?|Palatino|Symbol|Webdings|Wingdings(?: [23])?|Songti|STHeiti (?:Light|Medium)|PingFang|STFANGSO|STHEITI|STXIHEI|Kaiti|SimSong|Hei|Kai)\.(?:ttf|ttc|otf)$/i;
const KEEP_WINDOWS =
  /^(?:simsun|simsunb|simfang|simkai|simhei|msyh(?:bd|l)?|deng(?:b|l)?|st(?:song|zhongs|fangso|kaiti|xihei)|fz\w*|arial\w*|ari(?:bl|aln\w*)|times\w*|cour\w*|calibri\w*|cambria\w*|georgia\w*|verdana\w*|tahoma\w*|segoeui\w*|pala\w*|symbol|webdings|wingding|garamond|gara\w*|bkant|book\w*)\.(?:ttf|ttc|otf)$/i;
/** Office 自带字体夹：中文与文书常用的西文。 */
const KEEP_OFFICE =
  /^(?:Simsun|simsunb|SimHei|Fangsong|Kaiti|Deng(?:b|l)?|msyh(?:bd|l)?|ST(?:Song|Zhongs|Fangso|Kaiti|Xihei)\w*|FZ\w*|Calibri\w*|Cambria\w*|Candara\w*|Consola\w*|Constan\w*|Corbel\w*|GARA\w*|Garamond\w*|BKANT|BOOKOS\w*|ANTQUA\w*|Times\w*|Arial\w*|cour\w*|Franklin\w*|framd\w*|GOTHIC\w*|pala\w*|symbol|wingding|WINGDNG[23]|webdings)\.(?:ttf|ttc|otf)$/i;

type Origin = "system" | "office" | "own";

export function originOf(path: string, home = homedir()): Origin {
  const p = path.replace(/\\/g, "/");
  if (/\/DFonts\//.test(p) || /\/office6\/fonts\//i.test(p)) return "office";
  if (p.startsWith("/System/") || /^[A-Za-z]:\/Windows\/Fonts\//i.test(p)) return "system";
  return p.startsWith("/Library/Fonts/") || p.startsWith(home.replace(/\\/g, "/")) ? "own" : "system";
}

export function keepFont(path: string, home = homedir()): boolean {
  const n = basename(path.replace(/\\/g, "/"));
  if (n.startsWith(".")) return false;
  switch (originOf(path, home)) {
    case "own":
      return /\.(?:ttf|ttc|otf)$/i.test(n);
    case "office":
      return KEEP_OFFICE.test(n);
    default:
      return KEEP_SYSTEM.test(n) || KEEP_WINDOWS.test(n);
  }
}

/** 文书里常写、电脑上不一定有的字体名 → 依次找哪个来代。 */
const STAND_IN: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["宋体", "SimSun", "新宋体", "NSimSun", "宋体-简", "方正书宋_GBK", "方正书宋简体"], ["SimSun", "STSong", "Songti SC", "SimSong"]],
  [["仿宋", "FangSong", "仿宋_GB2312", "FangSong_GB2312", "华文仿宋", "方正仿宋_GBK", "方正仿宋_GB2312", "方正仿宋简体"], ["FangSong", "STFangsong"]],
  [["楷体", "KaiTi", "楷体_GB2312", "KaiTi_GB2312", "华文楷体", "方正楷体_GBK", "方正楷体_GB2312", "方正楷体简体"], ["KaiTi", "STKaiti", "Kaiti SC", "Kai"]],
  [["黑体", "SimHei", "华文黑体", "方正黑体_GBK", "方正黑体简体"], ["SimHei", "STHeiti", "Heiti SC", "Hei"]],
  [["方正小标宋_GBK", "方正小标宋简体", "方正小标宋_GB2312", "FZXiaoBiaoSong-B05S", "FZXiaoBiaoSong-B05", "小标宋", "华文中宋", "STZhongsong"], ["FZXiaoBiaoSong-B05S", "FZXiaoBiaoSong-B05", "STZhongsong", "Songti SC", "SimSun"]],
  [["微软雅黑", "Microsoft YaHei", "Microsoft YaHei UI", "微软雅黑 Light", "Microsoft YaHei Light"], ["Microsoft YaHei", "PingFang SC", "Heiti SC", "SimHei"]],
  [["等线", "DengXian", "等线 Light", "DengXian Light"], ["DengXian", "PingFang SC", "Microsoft YaHei", "Heiti SC", "SimHei"]],
  [["Calibri", "Calibri Light", "Aptos", "Aptos Display"], ["Calibri", "Arial"]],
  [["Cambria", "Cambria Math"], ["Cambria", "Times New Roman"]],
];

export function applyStandIns(records: readonly FontRecord[]): FontRecord[] {
  const out = records.map((r) => ({ ...r, names: [...r.names] }));
  const has = new Set(out.flatMap((r) => [r.name, ...r.names]).map((n) => n.toLowerCase()));
  for (const [wanted, from] of STAND_IN) {
    const pick = from.map((f) => out.find((r) => r.name.toLowerCase() === f.toLowerCase() || r.names.some((n) => n.toLowerCase() === f.toLowerCase()))).find(Boolean);
    if (!pick) continue;
    // 同一家族的粗体、斜体各是一条记录：替代名都挂上，粗体才不会落到别的字体
    const family = out.filter((r) => r.name === pick.name);
    for (const w of wanted) {
      if (has.has(w.toLowerCase())) continue;
      for (const r of family) r.names.push(w);
      has.add(w.toLowerCase());
    }
  }
  return out;
}

// ─── AllFonts.js（编辑器与引擎共用的索引） ───

type FontInfo = [string, number, number, number, number, number, number, number, number];

const block = (text: string, name: string): { from: number; to: number; body: string } => {
  const head = `window["${name}"] = `;
  const from = text.indexOf(head);
  const to = text.indexOf(";", from + head.length);
  if (from < 0 || to < 0) throw new Error(`字体索引里没有 ${name}`);
  return { from: from + head.length, to, body: text.slice(from + head.length, to) };
};
const literal = <T>(s: string): T => JSON.parse(s.trim().replace(/,\s*\]$/, "]")) as T;

/** 下拉列表里排在最前的：文书最常用的几套，其余按名字。 */
const FIRST = ["SimSun", "FangSong", "KaiTi", "SimHei", "FZXiaoBiaoSong-B05S", "STZhongsong", "Microsoft YaHei", "DengXian", "STSong", "STFangsong", "Songti SC", "PingFang SC", "Times New Roman", "Arial"];
const rank = (n: string): number => {
  const i = FIRST.indexOf(n);
  return i < 0 ? FIRST.length : i;
};

/** 把索引收窄到留下的字体，并写进替代名。 */
export function narrowIndex(allFonts: string, records: readonly FontRecord[]): { script: string; selection: Buffer; files: string[] } {
  const text = allFonts.replace(/^\ufeff/, "");
  const files = literal<string[]>(block(text, "__fonts_files").body);
  const infos = literal<FontInfo[]>(block(text, "__fonts_infos").body);
  const kept = applyStandIns(records);
  // Windows 版引擎的两份清单写同一个文件，一处用斜杠、一处用反斜杠：按字面比会一个字体都不剩（D-1339）
  const same = (p: string): string => p.replace(/\\/g, "/");
  const paths = new Set(kept.map((r) => same(r.path)));
  const map = new Map<number, number>();
  const outFiles: string[] = [];
  files.forEach((f, i) => {
    if (!paths.has(same(f))) return;
    map.set(i, outFiles.length);
    outFiles.push(f);
  });
  const outInfos = infos.flatMap((x): FontInfo[] => {
    const y = [...x] as FontInfo;
    let any = false;
    for (const k of [1, 3, 5, 7] as const) {
      const to = map.get(y[k]);
      if (to === undefined) y[k] = y[k + 1] = -1;
      else {
        y[k] = to;
        any = true;
      }
    }
    return any ? [y] : [];
  }).sort((a, b) => rank(a[0]) - rank(b[0]));
  const selection = writeSelection(kept);
  // 逐字找替补字体的区间表指向字体序号（__fonts_infos 的下标）：同样换成新下标；原来指向去掉的字体的，交给最常见的中文或西文字体
  const oldAt = new Map(outInfos.map((x, i) => [x[0], i]));
  const fallback = Math.max(0, ["SimSun", "STSong", "Songti SC", "Arial Unicode MS", "Arial"].map((n) => oldAt.get(n) ?? -1).find((i) => i >= 0) ?? 0);
  const ranges = literal<number[]>(block(text, "__fonts_ranges").body);
  for (let i = 2; i < ranges.length; i += 3) ranges[i] = oldAt.get(infos[ranges[i]!]?.[0] ?? "") ?? fallback;
  const script = [
    `window["__all_fonts_js_version__"] = ${block(text, "__all_fonts_js_version__").body};`,
    `window["__fonts_files"] = ${JSON.stringify(outFiles)};`,
    `window["__fonts_infos"] = [\n${outInfos.map((x) => JSON.stringify(x)).join(",\n")}\n];`,
    `window["__fonts_ranges"] = ${JSON.stringify(ranges)};`,
    `window["g_fonts_selection_bin"] = "${selection.toString("base64")}";`,
    "",
  ].join("\n\n");
  return { script, selection, files: outFiles };
}

// ─── 扫描 ───

/** 引擎扫描哪些文件夹。 */
export function fontFolders(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  if (platform === "darwin")
    return [
      "/System/Library/Fonts",
      "/System/Library/AssetsV2",
      "/Library/Fonts",
      join(home, "Library/Fonts"),
      "/Applications/Microsoft Word.app/Contents/Resources/DFonts",
      "/Applications/wpsoffice.app/Contents/Resources/office6/fonts",
    ];
  if (platform === "win32") return [join(env.windir ?? env.SystemRoot ?? "C:\\Windows", "Fonts"), join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Microsoft", "Windows", "Fonts")];
  return ["/usr/share/fonts", "/usr/local/share/fonts", join(home, ".fonts"), join(home, ".local/share/fonts")];
}

/** 系统后下载的字体（仿宋、楷体等）在带版本号的文件夹里，只取字体那一类。 */
async function expand(dirs: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    if (!d.endsWith("AssetsV2")) out.push(d);
    else for (const n of await readdir(d).catch(() => [] as string[])) if (/^com_apple_MobileAsset_Font\d+$/.test(n)) out.push(join(d, n));
  }
  return out;
}

export interface FontCatalog {
  /** 收窄后的 AllFonts.js（引擎用，内含本机路径）。 */
  index: string;
  files: string[];
  /** 这次是重新扫描的还是沿用上次的。 */
  fresh: boolean;
}

const xml = (s: string): string => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * 备好字体索引：字体文件夹没变就沿用上次的；变了（装了新字体、升级了引擎）重新扫描，约一秒。
 * 索引写在 outDir（应用数据目录）；引擎文件夹在安装目录里，是只读的。
 */
export async function prepareFonts(engineHome: string, outDir: string, o: { folders?: readonly string[]; keep?: (path: string) => boolean } = {}): Promise<FontCatalog> {
  const folders = await expand(o.folders ?? fontFolders());
  const stamp = createHash("sha256");
  stamp.update("3\n");
  stamp.update(engineHome);
  for (const d of folders) stamp.update(`\n${d}\t${(await stat(d)).mtimeMs}`);
  const want = stamp.digest("hex").slice(0, 16);
  const dir = join(outDir, `fonts-${want}`);
  const index = join(dir, "AllFonts.js");
  if (existsSync(index) && existsSync(join(dir, "font_selection.bin"))) return { index, files: literal<string[]>(block(await readFile(index, "utf8"), "__fonts_files").body), fresh: false };

  await mkdir(outDir, { recursive: true });
  const work = await mkdtemp(join(outDir, "scan-"));
  try {
    const sdk = join(engineHome, "sdkjs");
    const raw = join(work, "raw");
    await mkdir(raw);
    await writeFile(
      join(work, "DoctRenderer.config"),
      `<Settings><file>${xml(join(sdk, "common/Native/native.js"))}</file><file>${xml(join(sdk, "common/Native/jquery_native.js"))}</file><allfonts>${xml(join(raw, "AllFonts.js"))}</allfonts><file>${xml(join(sdk, "vendor/xregexp/xregexp-all-min.js"))}</file><sdkjs>${xml(sdk)}</sdkjs><dictionaries>${xml(join(engineHome, "dictionaries"))}</dictionaries></Settings>`,
    );
    const job = join(work, "scan.docbuilder");
    await writeFile(job, 'builder.CreateFile("docx");\nbuilder.CloseFile();\n');
    await run(join(engineHome, process.platform === "win32" ? "docbuilder.exe" : "docbuilder"), ["--fonts-system=false", ...folders.map((d) => `--fonts-dir=${d}`), `--work-directory=${work}`, job], work);
    const keep = o.keep ?? ((p: string) => keepFont(p));
    const [all, sel] = [await readFile(join(raw, "AllFonts.js"), "utf8"), await readFile(join(raw, "font_selection.bin"))];
    const made = narrowIndex(all, readSelection(sel).filter((r) => keep(r.path)));
    if (made.files.length === 0) throw new Error("没有可用的字体");
    const ready = join(work, "ready");
    await mkdir(ready);
    await writeFile(join(ready, "AllFonts.js"), made.script);
    await writeFile(join(ready, "font_selection.bin"), made.selection);
    await rm(dir, { recursive: true, force: true });
    await rename(ready, dir);
    // 旧的索引一并清掉
    for (const n of await readdir(outDir)) if (/^fonts-[0-9a-f]{16}$/.test(n) && n !== basename(dir)) await rm(join(outDir, n), { recursive: true, force: true });
    return { index, files: made.files, fresh: true };
  } catch (e) {
    throw new DomainError("office_engine", "文档组件没能读取这台电脑的字体。请重新安装客户端；仍不行请联系我们。", 500, { cause: e instanceof Error ? e.message.slice(0, 200) : "fonts" });
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

function run(command: string, args: readonly string[], tmp: string): Promise<void> {
  const env: NodeJS.ProcessEnv = { LANG: "zh_CN.UTF-8", TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  for (const k of ["SystemRoot", "SYSTEMROOT", "windir"]) if (process.env[k] !== undefined) env[k] = process.env[k];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: tmp, env, stdio: "ignore", windowsHide: true });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    // 扫描完成后那一步“新建空白文件”会失败（没带空白模板），不影响索引：成没成以索引文件为准
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
