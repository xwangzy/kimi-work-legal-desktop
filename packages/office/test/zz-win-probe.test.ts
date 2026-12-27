/** 一次性排查：Windows 上字体扫描把清单写到了哪（查清即删）。 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDocx } from "@zr-legal/docx-engine";
import { OfficeConverter } from "../src/index.ts";
import { keepFont, narrowIndex, readSelection } from "../src/font-catalog.ts";

const win = process.platform === "win32";
const src = fileURLToPath(new URL(`../../../vendor-office/engine-${process.platform}-${process.arch}`, import.meta.url));
const fonts = win ? "C:\\Windows\\Fonts" : "/System/Library/Fonts/Supplemental";
const list = (d: string): string[] => readdirSync(d, { recursive: true, encoding: "utf8" }).filter((n) => statSync(join(d, n)).isFile()).map((n) => `${n} ${statSync(join(d, n)).size}`).sort();
const base = mkdtempSync(join(tmpdir(), "kwl-probe-"));
const bare = (w: string): NodeJS.ProcessEnv => ({ TMPDIR: w, TEMP: w, TMP: w, LANG: "zh_CN.UTF-8", ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) });

test("探查", { timeout: 280_000 }, async () => {
  let good: string | null = null;
  const go = (name: string, f: (w: string, e: string) => { args: string[]; cwd?: string; env?: NodeJS.ProcessEnv; before?: () => void }): void => {
    const w = join(base, name);
    const e = join(base, `${name}-engine`);
    mkdirSync(join(w, "raw"), { recursive: true });
    cpSync(src, e, { recursive: true });
    writeFileSync(join(w, "scan.docbuilder"), 'builder.CreateFile("docx");\nbuilder.CloseFile();\n');
    const o = f(w, e);
    o.before?.();
    const was = new Set(list(e));
    const t = Date.now();
    const r = spawnSync(join(e, win ? "docbuilder.exe" : "docbuilder"), [...o.args, join(w, "scan.docbuilder")], { cwd: o.cwd ?? w, env: o.env ?? bare(w), timeout: 60_000, windowsHide: true });
    const out = Buffer.concat([r.stdout ?? Buffer.alloc(0), r.stderr ?? Buffer.alloc(0)]).toString("utf8").slice(0, 400);
    console.log(`\n### ${name} 退出=${r.status} ${r.status !== null && r.status > 255 ? `0x${r.status.toString(16)}` : ""} 信号=${r.signal} 错=${r.error?.message ?? ""} ${Date.now() - t}ms`);
    if (out) console.log(`输出：${out}`);
    console.log("工作目录：", list(w).filter((x) => !x.startsWith("scan.docbuilder")).join(" | ").slice(0, 500));
    console.log("引擎目录多出：", list(e).filter((x) => !was.has(x)).join(" | ").slice(0, 500));
    for (const p of [join(w, "raw"), w, join(e, "sdkjs", "common")]) if (!good && existsSync(join(p, "AllFonts.js")) && existsSync(join(p, "font_selection.bin"))) good = p;
  };
  const F = ["--fonts-system=false", `--fonts-dir=${fonts}`];
  go("now", (w) => ({ args: [...F, `--work-directory=${w}`, `--all-fonts-path=${join(w, "raw")}/`] }));
  go("back", (w) => ({ args: [...F, `--work-directory=${w}`, `--all-fonts-path=${join(w, "raw")}\\`] }));
  go("file", (w) => ({ args: [...F, `--work-directory=${w}`, `--all-fonts-path=${join(w, "raw", "AllFonts.js")}`] }));
  go("plain", () => ({ args: F }));
  go("plain-cwd-engine", (_w, e) => ({ args: F, cwd: e }));
  go("check", (w) => ({ args: [...F, "--check-fonts", `--work-directory=${w}`, `--all-fonts-path=${join(w, "raw")}/`] }));
  go("fullenv", (w) => ({ args: [...F, `--work-directory=${w}`, `--all-fonts-path=${join(w, "raw")}/`], env: { ...process.env } }));
  go("config-abs", (w, e) => ({
    args: [...F, `--work-directory=${w}`],
    before: () => writeFileSync(join(e, "DoctRenderer.config"), readFileSync(join(e, "DoctRenderer.config"), "utf8").replace(/<allfonts>[^<]*/, `<allfonts>${join(w, "raw", "AllFonts.js")}`)),
  }));
  console.log("\n可用的清单在：", good);
  if (!good) return;
  const all = readFileSync(join(good, "AllFonts.js"), "utf8");
  const sel = readSelection(readFileSync(join(good, "font_selection.bin")));
  console.log("清单里的路径：", all.slice(all.indexOf("__fonts_files"), all.indexOf("__fonts_files") + 260));
  console.log("选择表里的路径：", JSON.stringify(sel.slice(0, 3).map((x) => [x.name, x.path])), sel.length);
  const made = narrowIndex(all, sel.filter((x) => keepFont(x.path)));
  console.log("留下的字体：", made.files.length, made.files.slice(0, 40).join(" "));
  const ready = join(base, "ready");
  mkdirSync(ready);
  writeFileSync(join(ready, "AllFonts.js"), made.script);
  writeFileSync(join(ready, "font_selection.bin"), made.selection);
  const was = new Set(list(src));
  const c = new OfficeConverter({ home: src, fontIndex: join(ready, "AllFonts.js"), fontFiles: made.files, tempRoot: join(base, "conv") });
  const doc = createDocx("自检", [{ heading: "一、转换", paragraphs: ["核对转换引擎。"] }]);
  for (const to of ["editor", "pdf"] as const) {
    const r = await c.convert({ from: doc, fromExt: "docx", to }).then((x) => `${x.bytes.length} 字节 ${x.bytes.subarray(0, 8).toString("latin1")} ${x.ms}ms`, (e: any) => `没成 ${e.code} ${e.message} ${JSON.stringify(e.detail)}`);
    console.log(`转 ${to}：`, r);
  }
  console.log("转换后引擎目录多出：", list(src).filter((x) => !was.has(x)).join(" | "));
});
