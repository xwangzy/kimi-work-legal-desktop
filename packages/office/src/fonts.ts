/**
 * 编辑器网页要的字体索引与字体文件。
 *
 * 引擎生成的 AllFonts.js 里是本机绝对路径；给网页的那份只给编号（不把本机文件夹结构露给编辑器），
 * 字体按编号取，并按编辑器约定把开头 32 字节做一次异或（编辑器收到后还原）。
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readSelection } from "./font-catalog.ts";

const KEY = [0xa0, 0x66, 0xd6, 0x20, 0x14, 0x96, 0x47, 0xfa, 0x95, 0x69, 0xb8, 0x50, 0xb0, 0x41, 0x49, 0x48];

export interface FontIndex {
  /** 给网页的 AllFonts.js。 */
  script: string;
  files: readonly string[];
}

export async function loadFontIndex(path: string): Promise<FontIndex> {
  const text = (await readFile(path, "utf8")).replace(/^\ufeff/, "");
  const m = /window\["__fonts_files"\]\s*=\s*(\[[^\]]*\])/.exec(text);
  if (!m) throw new Error("字体索引里没有文件表");
  // 索引由引擎生成，是一段 JS 数组字面量；末尾可能有多余的逗号
  const files = JSON.parse(m[1]!.replace(/,\s*\]$/, "]")) as string[];
  // 中文名给下拉列表用：取字体自带的那个（替代名是后挂的，排在后面）
  const labels: Record<string, string> = {};
  for (const r of readSelection(await readFile(join(dirname(path), "font_selection.bin")))) {
    const zh = r.names.find((n) => /[\u4e00-\u9fff]/.test(n));
    if (zh) labels[r.name] ??= zh;
  }
  const script = `window.__kwlFontLabels = ${JSON.stringify(labels)};\n${text.slice(0, m.index)}window["__fonts_files"] = ${JSON.stringify(files.map((_, i) => String(i)))}${text.slice(m.index + m[0].length)}`;
  return { script, files };
}

export async function fontBytes(path: string): Promise<Buffer> {
  const b = await readFile(path);
  for (let i = 0; i < Math.min(32, b.length); i++) b[i]! ^= KEY[i % 16]!;
  return b;
}
