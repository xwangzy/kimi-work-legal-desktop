/** 随包的 Windows 原生程序要的动态库都得随包（D-1337）：缺 VC++ 运行库在构建机上看不出来，到干净的电脑上转换引擎与 OCR 才起不来。 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addVcRuntime, missingDlls, newestVcRuntime, peImports, vcRuntimeDir } from "../../../scripts/lib/win-dlls.mjs";

/** 只有导入表的最小 PE（x64）。 */
function pe(imports: string[], delayed: string[] = []): Buffer {
  const b = Buffer.alloc(0x2000);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.write("PE\0\0", 0x80, "latin1");
  b.writeUInt16LE(1, 0x86); // 一个节
  b.writeUInt16LE(240, 0x94); // 可选头长度
  const opt = 0x98;
  b.writeUInt16LE(0x20b, opt);
  b.writeUInt32LE(16, opt + 108);
  const sec = opt + 240;
  b.writeUInt32LE(0x1000, sec + 8);
  b.writeUInt32LE(0x5000, sec + 12); // 虚拟地址与文件位置不同，换算错了就读不到
  b.writeUInt32LE(0x1000, sec + 16);
  b.writeUInt32LE(0x1000, sec + 20);
  let names = 0x1800;
  const table = (list: string[], dir: number, at: number, step: number, field: number) => {
    if (!list.length) return;
    b.writeUInt32LE(at + 0x4000, opt + 112 + 8 * dir);
    list.forEach((n, i) => {
      b.writeUInt32LE(names + 0x4000, at + step * i + field);
      b.write(`${n}\0`, names, "latin1");
      names += n.length + 1;
    });
  };
  table(imports, 1, 0x1000, 20, 12);
  table(delayed, 13, 0x1400, 32, 4);
  return b;
}

test("读得出导入表与延迟导入表；不是 PE 的文件当作没有", () => {
  assert.deepEqual(peImports(pe(["KERNEL32.dll", "MSVCP140.dll"], ["VCRUNTIME140_1.dll"])), ["kernel32.dll", "msvcp140.dll", "vcruntime140_1.dll"]);
  assert.deepEqual(peImports(pe([])), []);
  assert.deepEqual(peImports(Buffer.from("不是程序")), []);
});

test("缺的库补到用它的程序旁边，补进去的库自己要的也补；系统自带的与宿主进程的不算；旁边已有的不动", () => {
  const root = mkdtempSync(join(tmpdir(), "kwl-dll-"));
  const vc = mkdtempSync(join(tmpdir(), "kwl-vc-"));
  for (const d of ["office/engine", "parse/ort"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "office/engine/x2t.exe"), pe(["KERNEL32.dll", "api-ms-win-crt-heap-l1-1-0.dll", "Kernel.dll", "MSVCP140.dll"]));
  writeFileSync(join(root, "office/engine/kernel.dll"), pe(["ADVAPI32.dll"]));
  writeFileSync(join(root, "parse/ort/binding.node"), pe(["node.exe", "VCRUNTIME140.dll"]));
  writeFileSync(join(vc, "msvcp140.dll"), pe(["VCRUNTIME140.dll"]));
  writeFileSync(join(vc, "vcruntime140.dll"), pe(["KERNEL32.dll"]));
  writeFileSync(join(vc, "concrt140.dll"), pe([]));
  assert.throws(() => addVcRuntime(root, null), /msvcp140\.dll（x2t\.exe 要用）.*没找到 VC\+\+ 运行库/);
  assert.equal(addVcRuntime(root, vc).length, 3);
  assert.deepEqual(missingDlls(root), []);
  assert.deepEqual(readdirSync(join(root, "office/engine")).sort(), ["kernel.dll", "msvcp140.dll", "vcruntime140.dll", "x2t.exe"]);
  assert.deepEqual(readdirSync(join(root, "parse/ort")).sort(), ["binding.node", "vcruntime140.dll"]);
  assert.deepEqual(addVcRuntime(root, vc), [], "已经齐的不再动");
});

test("运行库里没有的新依赖让构建停下，说清是谁要用", () => {
  const root = mkdtempSync(join(tmpdir(), "kwl-dll-"));
  writeFileSync(join(root, "a.dll"), pe(["somelib.dll"]));
  assert.throws(() => addVcRuntime(root, root), /somelib\.dll（a\.dll 要用）/);
});

test("几个版本并存取最高的（按数值比，不按字面）；KWL_VCRT_DIR 优先；不是 Windows 又没指定的说没有", () => {
  const at = (v: string, vc: string) => `C:\\VS\\VC\\Redist\\MSVC\\${v}\\x64\\Microsoft.VC${vc}.CRT\\vcruntime140.dll`;
  assert.equal(newestVcRuntime([at("14.9.1", "141"), at("14.50.35710", "145"), at("14.44.35112", "143")]), "C:\\VS\\VC\\Redist\\MSVC\\14.50.35710\\x64\\Microsoft.VC145.CRT");
  assert.equal(newestVcRuntime([]), null);
  assert.equal(vcRuntimeDir({ KWL_VCRT_DIR: "/x" }, "darwin"), "/x");
  assert.equal(vcRuntimeDir({}, "darwin"), null);
});
