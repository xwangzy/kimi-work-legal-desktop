/**
 * 扫描页与图片的识别（V57 重做；PP-OCRv6 small，Apache-2.0，经 onnxruntime-node 在本机跑，不联网）。
 *
 * 一页的顺序：分开红墨与黑墨（ink.ts）→ 找字（text-detect.ts）→ 找表格线（ruled-table.ts）→ 逐框认（ctc-rec.ts）
 * → 按格子与位置还原成文本（layout.ts）→ 标出认不准的字与校验不过的关键字段（ocr-checks.ts）。
 * 量化依据：eval/ocr（56 页合成基准）与 43 页真实扫描件逐处看图裁定，见 research/2026-12-24-V57-专项能力升级/08。
 */
import { availableParallelism } from "node:os";
import type { OcrModelPaths } from "./models.ts";
import type { RgbaBitmap } from "./pdf-render.ts";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { CtcRecognizer, type RecChar, type RecResult } from "./ctc-rec.ts";
import { layoutPage, type LayoutLine } from "./layout.ts";
import { TextDetector, type TextBox } from "./text-detect.ts";
import { findTables, splitAtRules } from "./ruled-table.ts";
import { despeckle, findSeals, separateInks, unrollSeal, type Seal } from "./ink.ts";
import { uncertainInLine, keyFieldIssues, type UncertainSpan } from "./ocr-checks.ts";

export interface OcrLine {
  text: string;
  score: number;
  box: number[][] | { x: number; y: number; width: number; height: number };
  /** 逐字概率（第 79 批起；旧桩可无）。 */
  chars?: RecChar[];
}

/** 低于此值的框视为噪声丢弃（底纹、条码、花边读成的字约 0.2～0.45；与上游 drop_score 同口径，但只丢明显的噪声）。 */
export const OCR_DROP_BELOW = 0.4;

export interface OcrPageResult {
  text: string;
  lines: OcrLine[];
  /** 行置信度均值（无行时为 0）。 */
  meanScore: number;
  /** 认不准的字与关键字段校验不过处（按本页文本的字符区间；第 79 批起，旧引擎与桩可无）。 */
  uncertain?: UncertainSpan[];
  /** 横着的框占几成：整页横放时大多是竖长的框（V57）。 */
  upright?: number;
}

export interface OcrEngine {
  recognize(bitmap: RgbaBitmap): Promise<OcrPageResult>;
  close?(): Promise<void> | void;
}

export { ocrModelPathsIn, ocrModelsAvailable, type OcrModelPaths } from "./models.ts";

/** 检测与识别各开几个线程：再多只是互相等（18 核机器实测：开满比开 4 个还慢，CPU 多用三倍）。 */
export const ocrThreads = (): number => Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));

const grayCanvas = (g: Uint8Array, w: number, h: number): Canvas => {
  const c = createCanvas(w, h), x = c.getContext("2d"), im = x.createImageData(w, h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    im.data[p] = im.data[p + 1] = im.data[p + 2] = g[i]!;
    im.data[p + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return c;
};
/** a 有几成落在 b 里。 */
const overlap = (a: TextBox, b: TextBox): number =>
  (Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))) / (a.width * a.height || 1);
/** 证书花边、回纹会读成一串同样的字（“2222222”）：字全一样，且多得离谱、或字距对不上、或竖着的，不是文字。 */
const isBorder = (text: string, b: TextBox): boolean => {
  const c = [...text.replace(/\s/g, "")];
  if (c.length < 4 || new Set(c).size > 1) return false;
  const [long, short] = b.width >= b.height ? [b.width, b.height] : [b.height, b.width];
  return c.length >= 10 || b.height > b.width || long / short / c.length > 1.2;
};
const inside = (b: TextBox, x: number, y: number, r: number): boolean => Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y) < r;

/** 扫描页识别（V57）：分墨色 → 找字 → 找表格线 → 逐框认 → 按格子与位置还原。 */
export class PageOcrEngine implements OcrEngine {
  private readonly det: TextDetector;
  private readonly rec: CtcRecognizer;

  constructor(paths: OcrModelPaths, opts: { threads?: number; maxSide?: number; pixel?: number; block?: number; unclip?: number } = {}) {
    const threads = opts.threads ?? ocrThreads();
    this.det = new TextDetector(paths.det, { maxSide: opts.maxSide ?? 1280, pixel: opts.pixel ?? 0.2, block: opts.block ?? 0.45, unclip: opts.unclip ?? 1.4, threads });
    this.rec = new CtcRecognizer(paths.rec, paths.dict, threads);
  }

  async recognize(bitmap: RgbaBitmap): Promise<OcrPageResult> {
    const { width: w, height: h } = bitmap;
    const inks = separateInks(bitmap);
    inks.black = despeckle(inks.black, w, h);
    const src = grayCanvas(inks.black, w, h);
    const { boxes, skew } = await this.det.detect(src);
    let gray = inks.black;
    if (skew) {
      const c = createCanvas(w, h), x = c.getContext("2d");
      x.fillStyle = "#fff";
      x.fillRect(0, 0, w, h);
      x.rotate(-skew);
      x.drawImage(src, 0, 0);
      const d = x.getImageData(0, 0, w, h).data;
      gray = new Uint8Array(w * h);
      for (let i = 0; i < gray.length; i++) gray[i] = d[i * 4]!;
    }
    const tables = findTables(gray, w, h);
    // 红墨：先认章，再认红字（红头、红色编号）
    const seals: LayoutLine<OcrLine>[] = [];
    const reds: OcrLine[] = [];
    let both: Canvas | null = null;
    if (inks.red) {
      const found = findSeals(inks.red, w, h);
      const red = grayCanvas(inks.red, w, h);
      const d = await this.det.detect(red);
      const texts: OcrLine[] = [];
      for (const b of d.boxes) {
        if (b.width < b.height * 2.5) continue;
        const r = await this.rec.recognizeBox(red, b, d.skew);
        if (r.score >= RED_KEEP && [...r.text.trim()].length >= 2) texts.push({ text: r.text, score: r.score, box: b, chars: r.chars });
      }
      const sealed = (t: OcrLine): boolean => found.some((s) => inside(t.box as TextBox, s.cx, s.cy, s.r));
      for (const s of found) {
        // 绕圈的单位名，加上章里横排的“合同专用章”等
        const parts = [await this.sealName(inks.red, w, h, s), ...texts.filter((t) => inside(t.box as TextBox, s.cx, s.cy, s.r))].filter((x) => x !== null);
        const chars = parts.flatMap((p, i) => [...(i > 0 ? [{ c: " ", p: 1 }] : []), ...(p.chars ?? []).filter((c) => !/[★☆*\s]/.test(c.c))]);
        if (chars.length === 0) continue;
        const line: OcrLine = { text: chars.map((c) => c.c).join(""), score: Math.min(...parts.map((p) => p.score)), box: { x: s.cx - s.r, y: s.cy - s.r, width: 2 * s.r, height: 2 * s.r }, chars };
        seals.push({ text: `【印章：${line.text}】`, items: [line], offsets: [4], minScore: line.score, y: s.cy });
      }
      reds.push(...texts.filter((t) => !sealed(t)));
      if (reds.length > 0) {
        const g = new Uint8Array(w * h);
        for (let i = 0; i < g.length; i++) g[i] = Math.min(inks.black[i]!, inks.red[i]!);
        both = grayCanvas(g, w, h);
      }
    }
    const lines: OcrLine[] = [];
    for (const b of boxes.flatMap((x) => splitAtRules(x, tables))) {
      if (b.width < 3 || b.height < 3) continue;
      // 一行里黑字接着红字（“No.”后面的红色编号）：两种墨一起认，红字那一条不再单列
      const mixed = reds.filter((t) => overlap(t.box as TextBox, b) > 0.5);
      const r = await this.rec.recognizeBox(mixed.length > 0 ? both! : src, b, skew);
      if (!r.text.trim() || r.score < OCR_DROP_BELOW || isBorder(r.text, b)) continue;
      for (const t of mixed) reds.splice(reds.indexOf(t), 1);
      const chars = tidyFigures(r.chars);
      lines.push({ text: chars.map((c) => c.c).join(""), score: r.score, box: b, chars });
    }
    lines.push(...reds);
    return assemble([...layoutPage(lines, tables), ...seals].sort((a, b) => a.y - b.y));
  }

  /**
   * 圆章上绕圈的单位名。先从正下方剪开认一遍；单位名长的会绕过正下方、章底还可能有一串编号，
   * 所以再按字与字之间最宽的空当重新剪开认一遍，只留汉字与括号。
   */
  private async sealName(red: Uint8Array, w: number, h: number, s: Seal): Promise<RecResult | null> {
    const read = async (from: number): Promise<{ r: RecResult; keep: { c: string; p: number; at: number }[] }> => {
      const strip = unrollSeal(red, w, h, s, from);
      const r = await this.rec.recognizeStrip(strip.gray, strip.width);
      return { r, keep: r.chars.filter((c) => /[\p{Script=Han}()（）]/u.test(c.c) && c.p >= 0.35).map((c) => ({ c: c.c, p: c.p, at: c.at ?? 0 })) };
    };
    let { keep } = await read(0);
    if (keep.length < 4) return null;
    const gaps = keep.map((c, i) => ({ mid: i === 0 ? (keep.at(-1)!.at - 1 + c.at) / 2 : (keep[i - 1]!.at + c.at) / 2, size: i === 0 ? c.at + 1 - keep.at(-1)!.at : c.at - keep[i - 1]!.at }));
    const cut = gaps.reduce((a, b) => (b.size > a.size ? b : a));
    if (cut !== gaps[0]) ({ keep } = await read(cut.mid));
    const score = keep.reduce((n, c) => n + c.p, 0) / Math.max(1, keep.length);
    return keep.length >= 4 && score >= RED_KEEP ? { text: keep.map((c) => c.c).join("").replaceAll("(", "（").replaceAll(")", "）"), score, chars: keep } : null;
  }

  async close(): Promise<void> {
    await this.det.close();
    await this.rec.close();
  }
}

const num = /\d{1,3}(?: ?[.,，] ?\d{3})+ ?[.,] ?\d{2}(?!\d)/g;
/** 四段都不超过 255、没有多余的 0、中间全是句点：是网络地址，不是金额 */
const ip = (s: string): boolean => /^\d+(?:\.\d+){3}$/.test(s) && s.split(".").every((x) => Number(x) <= 255 && String(Number(x)) === x);
const day = /(?<!\d)(?:19|20)\d{2} ?[-~—–] ?\d{1,2} ?[-~—–] ?\d{1,2}(?!\d)/g;
/**
 * 金额、日期里的标点看写法就能定：三位一节、末尾两位小数的，节与节之间是逗号、最后是小数点；
 * 四位年份后面用横线隔开的是短横。扫描糊了，逗号和句点分不清，“1.286,400.00”照这个规矩还原成 1,286,400.00。
 * 只动标点和多出来的空格，数字一个不改；“405.000 元”这种两可的、“192.168.100.25”这种网络地址不动。
 */
export function tidyFigures(chars: RecChar[]): RecChar[] {
  const text = chars.map((c) => c.c).join("");
  // 字典里都是单个字，逐字与文本一一对应；有例外（组合字符）就不动
  if (text.length !== chars.length) return chars;
  const out: (RecChar | null)[] = [...chars];
  const each = (re: RegExp, mark: (at: number, last: boolean) => string): void => {
    for (const m of text.matchAll(re)) {
      if (ip(m[0])) continue;
      const at = [...m[0]].map((c, k) => (/\d/.test(c) ? -1 : k)).filter((k) => k >= 0);
      const marks = at.filter((k) => m[0][k] !== " ");
      for (const k of at) out[m.index + k] = m[0][k] === " " ? null : { ...chars[m.index + k]!, c: mark(k, k === marks.at(-1)) };
    }
  };
  each(num, (_k, last) => (last ? "." : ","));
  each(day, () => "-");
  // “2‰”常被拆成“2%o”：百分号后面不会紧跟着一个 o 或单独的 0
  for (const m of text.matchAll(/(?<=\d ?)[%％][oO0](?![\d.])/g)) {
    out[m.index] = { ...chars[m.index]!, c: "‰" };
    out[m.index + 1] = null;
  }
  return out.filter((c) => c !== null);
}

/** 红墨图里的字至少要有这么准才留：章的花纹、骑缝章的边容易读成几个假字。 */
const RED_KEEP = 0.75;

/** 各行拼成整页文本，并把认不准的字、对不上的关键字段标出来。 */
function assemble(rows: LayoutLine<OcrLine>[]): OcrPageResult {
  const uncertain: UncertainSpan[] = [];
  let at = 0;
  for (const row of rows) {
    row.items.forEach((it, k) => {
      if (it.chars) uncertain.push(...uncertainInLine(it.chars, it.text, at + row.offsets[k]!));
    });
    at += row.text.length + 1;
  }
  const text = rows.map((l) => l.text).join("\n");
  for (const iss of keyFieldIssues(text)) uncertain.push({ start: iss.start, end: iss.end, text: iss.text, context: iss.text, minP: 1, key: true, issue: iss.issue });
  uncertain.sort((a, b) => a.start - b.start);
  const lines = rows.flatMap((r) => r.items);
  const flat = lines.filter((l) => { const b = l.box as TextBox; return b.width >= b.height; }).length;
  return { text, lines, meanScore: lines.length > 0 ? lines.reduce((n, l) => n + l.score, 0) / lines.length : 0, uncertain, upright: lines.length > 0 ? flat / lines.length : 1 };
}
