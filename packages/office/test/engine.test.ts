/** 真实转换引擎（vendor-office 在时才跑）：往返保真、改动合成、PDF、沙箱挡得住、有密码与坏文件说得清。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDocx, projectDocx } from "@zr-legal/docx-engine";
import { narrowIndex, OfficeConverter, prepareFonts, sandboxedLaunch } from "../src/index.ts";
import { VENDOR_FIXES, vendorFixed } from "../src/editor-host.ts";

const home = fileURLToPath(new URL(`../../../vendor-office/engine-${process.platform}-${process.arch}`, import.meta.url));
const exe = join(home, process.platform === "win32" ? "x2t.exe" : "x2t");

describe("转换引擎", { skip: existsSync(exe) ? false : "没有取引擎（node scripts/fetch-office-engine.mjs）" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "kwl-x2t-"));
  let c: OfficeConverter;
  const listing = (): string[] => readdirSync(home, { recursive: true, encoding: "utf8" }).map((n) => `${n} ${statSync(join(home, n)).size}`).sort();
  const shipped = listing();
  const doc = createDocx("答辩状", [{ heading: "一、关于付款条件", paragraphs: ["合同第5.2条约定，买方在验收合格后三十日内付款。", "原告主张已交付全部货物，显然与事实不符。"] }]);
  before(async () => {
    const cat = await prepareFonts(home, join(dir, "fonts"));
    c = new OfficeConverter({ home, fontIndex: cat.index, fontFiles: cat.files, tempRoot: join(dir, "work") });
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("docx → 编辑器格式 → docx：段落文字一字不差", async () => {
    const bin = await c.convert({ from: doc, fromExt: "docx", to: "editor" });
    const back = await c.convert({ from: bin.bytes, fromExt: "bin", to: "docx", media: bin.media });
    assert.deepEqual(projectDocx(back.bytes).blocks.map((b) => b.text), projectDocx(doc).blocks.map((b) => b.text));
    assert.equal(back.sandboxed, process.platform === "darwin");
  });

  test("PDF 批注：原件一个字节不动，批注追加在后面，写着谁写的什么（改动取自真实编辑器）", async () => {
    const src = readFileSync(fileURLToPath(new URL("../../parse-ocr/test/fixtures/mac-quartz-songti.pdf", import.meta.url)));
    const changes = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/pdf-note-changes.json", import.meta.url)), "utf8"));
    const out = await c.convert({ from: src, fromExt: "bin", to: "pdf", changes });
    assert.ok(out.bytes.length > src.length);
    assert.ok(out.bytes.subarray(0, src.length).equals(src), "原件的字节都在，只在后面追加");
    // PDF 字符串里的反斜杠转义先还原
    const tail = Buffer.from(out.bytes.subarray(src.length).toString("latin1").replace(/\\([0-7]{3})|\\(.)/gs, (_m, o: string | undefined, x: string) => (o ? String.fromCharCode(parseInt(o, 8)) : x)), "latin1");
    const has = (t: string): boolean => tail.includes(Buffer.from(t, "utf16le").swap16());
    assert.match(tail.toString("latin1"), /\/Subtype\s*\/Text/);
    assert.ok(has("这一段要核对原件"), "批注的字");
    assert.ok(has("甲律师"), "写批注的人");
  });

  test("docx → PDF：是 PDF，转完不留临时文件", async () => {
    const pdf = await c.convert({ from: doc, fromExt: "docx", to: "pdf" });
    assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
    assert.deepEqual(readdirSync(join(dir, "work")), []);
  });

  // 演示文稿排版时要读系统时区表：沙箱没放行时引擎直接退出，每一份都转不成（fixtures/slides.pptx 内容虚构）
  test("演示文稿 → PDF：沙箱里也转得成", async () => {
    const pdf = await c.convert({ from: readFileSync(fileURLToPath(new URL("./fixtures/slides.pptx", import.meta.url))), fromExt: "pptx", to: "pdf" });
    assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
    assert.equal(pdf.sandboxed, process.platform === "darwin");
  });

  // 换了编辑器版本、要改的那几处找不到了，在这里就看得见，不等律师双击时才发现稿子被改
  test("下发时改的几处编辑器脚本：每处在原件里正好一处，改完就不再命中", () => {
    for (const f of VENDOR_FIXES) {
      const body = readFileSync(fileURLToPath(new URL(`../../../vendor-office/web${f.file}`, import.meta.url)));
      const all = new RegExp(f.find.source, "g");
      assert.equal([...body.toString("utf8").matchAll(all)].length, 1, `${f.file} ${f.find.source}`);
      const out = String(vendorFixed(f.file, body));
      assert.notEqual(out, body.toString("utf8"));
      if (f.file.endsWith("sdk-all.js")) assert.equal(out.length - body.toString("utf8").length, "!0||".length + "!1&&".length);
    }
    const plain = Buffer.from("x");
    assert.equal(vendorFixed("/sdkjs/cell/sdk-all.js", plain), plain);
  });

  // 随包文件多一个、少一个、大小变了，主程序下次启动都会判“组件被改动”而拒绝运行（D-1339）
  test("扫描字体、来回转换之后，引擎文件夹里的文件一个不多一个不少", () => {
    assert.deepEqual(listing(), shipped);
  });

  // 律师电脑的用户名常是中文：安装目录、数据目录都会带中文和空格
  test("装在中文、带空格的文件夹里：字体扫得出，Word 转得成 PDF", async () => {
    const box = join(dir, "王 律师");
    const there = join(box, "引擎");
    cpSync(home, there, { recursive: true });
    const cat = await prepareFonts(there, join(box, "字体"));
    assert.ok(cat.files.length > 0);
    const pdf = await new OfficeConverter({ home: there, fontIndex: cat.index, fontFiles: cat.files, tempRoot: join(box, "临时") }).convert({ from: doc, fromExt: "docx", to: "pdf" });
    assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
  });

  test("坏文件给出律师看得懂的话，不带引擎的报错", async () => {
    await assert.rejects(c.convert({ from: Buffer.from("不是 Word"), fromExt: "docx", to: "pdf" }), (e: any) => /没能转换/.test(e.message) && e.code === "office_convert");
  });

  test("有密码的文件：没给密码、给错了、给对了，各说各的", async () => {
    const locked = (await c.convert({ from: doc, fromExt: "docx", to: "docx", protect: "甲乙-2026" })).bytes;
    assert.equal(locked.subarray(0, 4).toString("hex"), "d0cf11e0", "真的加了密");
    await assert.rejects(c.convert({ from: locked, fromExt: "docx", to: "editor" }), (e: any) => e.code === "office_password" && /请先输入密码/.test(e.message));
    await assert.rejects(c.convert({ from: locked, fromExt: "docx", to: "editor", password: "x" }), (e: any) => e.code === "office_password" && /密码不对/.test(e.message));
    assert.ok((await c.convert({ from: locked, fromExt: "docx", to: "editor", password: "甲乙-2026" })).bytes.length > 0);
  });

  test("沙箱：读不到别处的文件、写不到别处、连不了网、起不了别的程序", { skip: process.platform === "darwin" ? false : "只有 macOS 有系统沙箱命令" }, () => {
    const box = join(dir, "box");
    execFileSync("/bin/mkdir", ["-p", box]);
    writeFileSync(join(dir, "case.txt"), "案卷");
    const tryRun = (cmd: string, args: string[]): string => {
      const p = sandboxedLaunch(cmd, args, { read: [box], write: [box] });
      assert.equal(p.sandboxed, true);
      try {
        return execFileSync(p.command, p.args, { stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 }).toString();
      } catch (e: any) {
        return `拒绝:${e.status}`;
      }
    };
    writeFileSync(join(box, "ok.txt"), "可以读");
    assert.equal(tryRun("/bin/cat", [join(box, "ok.txt")]), "可以读", "先证明放行的确实能读");
    assert.match(tryRun("/bin/cat", [join(dir, "case.txt")]), /^拒绝/);
    assert.match(tryRun("/usr/bin/touch", [join(dir, "out.txt")]), /^拒绝/);
    assert.equal(existsSync(join(dir, "out.txt")), false);
    assert.match(tryRun("/usr/bin/nc", ["-z", "-w", "2", "127.0.0.1", "22"]), /^拒绝/);
    assert.match(tryRun("/bin/sh", ["-c", "/bin/cat " + join(box, "ok.txt")]), /^拒绝/);
  });
});

test("字体清单与选择表的斜杠方向不同（Windows 就是这样）：照样对得上，字体不会一个不剩", () => {
  const all = [
    'window["__all_fonts_js_version__"] = 2;',
    'window["__fonts_files"] = [\n"C:/Windows/Fonts/simsun.ttc",\n"C:/Windows/Fonts/webdings.ttf"\n];',
    'window["__fonts_infos"] = [\n["SimSun",0,0,-1,-1,-1,-1,-1,-1],\n["Webdings",1,0,-1,-1,-1,-1,-1,-1]\n];',
    'window["__fonts_ranges"] = [19968,40959,0];',
  ].join("\n\n");
  const made = narrowIndex(all, [{ name: "SimSun", names: ["宋体"], path: "C:\\Windows\\Fonts\\simsun.ttc", tail: Buffer.alloc(0) }]);
  assert.deepEqual(made.files, ["C:/Windows/Fonts/simsun.ttc"]);
  assert.match(made.script, /\["SimSun",0,/);
  assert.doesNotMatch(made.script, /Webdings/);
});
