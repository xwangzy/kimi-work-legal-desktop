/**
 * PDF 文本层抽取（方案 v5.0 第 4 篇 §8.1：pdfjs-dist legacy build 在 Node 中用
 * getTextContent 抽取，无需 canvas）。扫描页判定：文本层字符数低于阈值（默认 20）。
 * 防护（如实注释）：页数 > 500 或单页尺寸异常（> 10000pt 任一边，防畸形/炸弹 PDF
 * 拖垮渲染与内存）→ DomainError('parse_unsafe')，不硬撑解析。
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { DomainError } from "@zr-legal/domain";

export interface PdfTextPage {
  pageNo: number; // 1 起
  text: string;
  charCount: number;
}

export interface PdfTextOutcome {
  pages: PdfTextPage[];
  pageCount: number;
}

export const SCAN_TEXT_THRESHOLD = 20;
export const MAX_PDF_PAGES = 500;
const MAX_PAGE_SIDE_PT = 10_000;

/**
 * 康熙部首与部首补充字符折回统一汉字（V10 第 36 批）：macOS 导出的 PDF（Word for Mac、Pages
 * 经 Quartz）里，宋体、苹方等字体的同一字形同时对应部首与汉字，文本层常写成部首码位——
 * “甲⽅”“⼄⽅”“《中华⼈民共和国民法典》”看着一样，法名、条文核验、材料检索与姓名识别都对不上。
 * 只折这两个区段（逐字 NFKC；补充区里没有兼容分解的字保持原样），全角标点不动，字数与位置不变。
 */
const CJK_RADICAL_RE = /[⺀-⻳⼀-⿕]/g;
export function foldCjkRadicals(s: string): string {
  return s.replace(CJK_RADICAL_RE, (c) => {
    const n = c.normalize("NFKC");
    return n.length === 1 ? n : c;
  });
}

interface TextRun {
  str: string;
  transform: number[];
  height: number;
}
/**
 * 表格窄格子里折成两行的长号码（V56，D-577）：同一格的上下两段在文件里可能被同一行的别的格子隔开（“3205011985061 138000011 出纳 / 23418 11”），
 * 照原顺序读出来，身份证号、电话就断成两截，后面认不出来，也换不了代号。上下对齐、都只有数字、接起来正好是 18 位或 11 位号码的，把下半段挪到上半段后面。
 */
function joinSplitNumbers(items: readonly unknown[]): TextRun[] {
  const runs = items.filter((x): x is TextRun => typeof (x as TextRun).str === "string");
  const moved = new Set<TextRun>();
  const after = new Map<TextRun, TextRun>();
  const nums = runs.filter((r) => /^\d{1,17}[\dXx]?$/.test(r.str));
  for (const a of nums) {
    if (moved.has(a) || !/^\d+$/.test(a.str)) continue;
    const [ax, ay] = [a.transform[4] ?? 0, a.transform[5] ?? 0];
    const h = a.height || Math.abs(a.transform[3] ?? 10);
    const b = nums.find((r) => r !== a && !moved.has(r) && Math.abs((r.transform[4] ?? 0) - ax) < 2 && ay - (r.transform[5] ?? 0) > h * 0.7 && ay - (r.transform[5] ?? 0) < h * 2.2);
    if (!b) continue;
    const whole = a.str + b.str;
    if (/^[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(whole) || (/^1[3-9]\d{9}$/.test(whole) && a.str.length >= 7)) {
      after.set(a, b);
      moved.add(b);
    }
  }
  if (moved.size === 0) return runs;
  return runs.filter((r) => !moved.has(r)).flatMap((r) => (after.has(r) ? [r, after.get(r)!] : [r]));
}

/**
 * 预置中文编码（GBK-EUC-H、UniGB-UCS2-H 等）的对照表随 pdfjs 包一起带，但要告诉它在哪：不给就读不出这类字，也不报错。
 * V57 在 240 份真实 PDF 上比对，14 份、325 页因此少字（多为页眉页码与电子签章的文字，个别是正文）。
 */
const pdfjsDir = dirname(typeof __filename !== "undefined" ? require.resolve("pdfjs-dist/package.json") : fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")));
/** 末尾必须是“/”，Windows 上也一样：用系统分隔符结尾 pdfjs 直接报错，每一份 PDF 都读不了（D-1338）。 */
const pdfjsFolder = (name: string): string => `${join(pdfjsDir, name)}/`;

export async function extractPdfText(buf: Buffer): Promise<PdfTextOutcome> {
  const data = new Uint8Array(buf);
  const loadingTask = getDocument({ data, useSystemFonts: false, cMapUrl: pdfjsFolder("cmaps"), cMapPacked: true, standardFontDataUrl: pdfjsFolder("standard_fonts") });
  const doc = await loadingTask.promise.catch((e: unknown) => {
    // 原来把底层库的英文原样报给律师（“No password given”）
    const name = (e as Error)?.name;
    if (name === "PasswordException") throw new DomainError("unsupported_file", "这份 PDF 设了打开密码，读不出内容。请先用密码打开，另存一份不带密码的再导入", 422, { reason: "password" });
    if (name === "InvalidPDFException" || name === "FormatError") throw new DomainError("unsupported_file", "这份 PDF 读不开，文件可能不完整。请重新取一份再导入", 422, { reason: "broken" });
    throw e;
  });
  try {
    const pageCount = doc.numPages;
    if (pageCount > MAX_PDF_PAGES) {
      throw new DomainError("parse_unsafe", `PDF 页数 ${pageCount} 超出安全上限 ${MAX_PDF_PAGES}（防畸形/炸弹文件），已拒绝解析`, 422, { pages: pageCount });
    }
    const pages: PdfTextPage[] = [];
    for (let i = 1; i <= pageCount; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      if (vp.width > MAX_PAGE_SIDE_PT || vp.height > MAX_PAGE_SIDE_PT) {
        throw new DomainError("parse_unsafe", `PDF 第 ${i} 页尺寸异常（${Math.round(vp.width)}×${Math.round(vp.height)}pt），已拒绝解析`, 422);
      }
      const content = await page.getTextContent();
      let text = "";
      let lastY: number | null = null;
      for (const item of joinSplitNumbers(content.items)) {
        const y = (item.transform as number[])[5] ?? 0;
        if (lastY !== null && Math.abs(y - lastY) > 2) text += "\n";
        text += item.str;
        lastY = y;
      }
      text = foldCjkRadicals(text).trim();
      pages.push({ pageNo: i, text, charCount: text.length });
    }
    return { pages, pageCount };
  } finally {
    await loadingTask.destroy();
  }
}

/** 扫描页判定：文本层字符低于阈值即按扫描件处理（走 OCR）。 */
export function isScannedPage(page: PdfTextPage, threshold: number = SCAN_TEXT_THRESHOLD): boolean {
  return page.charCount < threshold;
}
