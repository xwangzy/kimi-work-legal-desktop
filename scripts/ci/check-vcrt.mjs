#!/usr/bin/env node
/**
 * 核对装好的程序用的是随包的 VC++ 运行库，不是构建机碰巧装过的那份（D-1337）：
 *
 *   node scripts/ci/check-vcrt.mjs <安装目录>
 *
 * ① 随包运行时里每个原生程序要的动态库都在它自己旁边；② 用随包的解析进程真装载一次 OCR 推理库，看系统实际装的是哪个文件。
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { missingDlls } from "../lib/win-dlls.mjs";

const runtime = join(process.argv[2] ?? "", "resources", "runtime");
const missing = missingDlls(runtime);
if (missing.length) {
  for (const m of missing) console.error(`✗ 缺 ${m.name}（${m.by} 要用）`);
  process.exit(1);
}
const binding = join(runtime, "parse/node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node");
const code = `require(${JSON.stringify(binding)}); console.log(JSON.stringify(process.report.getReport().sharedObjects))`;
// Windows 报的路径可能带 \\?\ 前缀
const loaded = JSON.parse(execFileSync(join(runtime, "node/kwl-parse.exe"), ["-e", code], { encoding: "utf8" })).map((f) => f.replace(/^\\\\\?\\/, "")).filter((f) => /[\\/](msvcp|vcruntime)140[^\\/]*\.dll$/i.test(f));
for (const f of loaded) console.log(`装载：${f}`);
if (!loaded.length || loaded.some((f) => !f.toLowerCase().startsWith(runtime.toLowerCase()))) {
  console.error("✗ OCR 推理库装载的不是随包的 VC++ 运行库");
  process.exit(1);
}
console.log("✓ 随包原生程序要的动态库都在，装载的是随包那份");
