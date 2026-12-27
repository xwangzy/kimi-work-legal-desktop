/**
 * 文字识别：自己跑 PP-OCR 识别模型的 ONNX，保留逐字概率（认不准的字、对不上的金额与证件号要能标出来，见 ocr-checks.ts）。
 * 输入是一条 48 像素高的灰度图，宽按比例；三通道填同一份灰度。
 */
import { readFileSync } from "node:fs";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import * as ort from "onnxruntime-node";

export interface RecChar {
  c: string;
  /** 该字所在帧的最大概率。 */
  p: number;
  /** 在整条里的位置（0～1）。 */
  at?: number;
}

export interface RecResult {
  text: string;
  /** 逐字概率均值（无字为 0）。 */
  score: number;
  chars: RecChar[];
}

const REC_H = 48;
/** 单段最大宽度（像素，缩放后）：超过按比例压，防畸形长框拖垮内存。 */
const REC_MAX_W = 3200;

export function loadRecDictionary(dictPath: string): string[] {
  const lines = readFileSync(dictPath, "utf8").split(/\r?\n/);
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  // 0 = CTC 空白；末位 = 空格（use_space_char）
  return ["", ...lines, " "];
}

/** 贪心 CTC 解码，带逐字概率；skip 里的类不参与取最大（缺省无）。导出供用例。 */
export function ctcDecode(data: Float32Array | number[], T: number, C: number, dict: string[], skip: ReadonlySet<number> = new Set()): RecResult {
  const chars: RecChar[] = [];
  let last = -1;
  for (let t = 0; t < T; t++) {
    const base = t * C;
    let best = 0;
    let bestP = -Infinity;
    for (let c = 0; c < C; c++) {
      if (skip.has(c)) continue;
      const v = data[base + c]!;
      if (v > bestP) { bestP = v; best = c; }
    }
    if (best === 0) { last = 0; continue; }
    if (best === last) {
      const cur = chars[chars.length - 1];
      if (cur && bestP > cur.p) cur.p = bestP;
      continue;
    }
    last = best;
    const ch = dict[best] ?? "";
    if (!ch) continue;
    chars.push({ c: ch, p: bestP, at: t / T });
  }
  // 首尾空格去掉，连续空格并一个
  const merged: RecChar[] = [];
  for (const ch of chars) {
    if (ch.c === " " && (merged.length === 0 || merged[merged.length - 1]!.c === " ")) continue;
    merged.push(ch);
  }
  while (merged.length && merged[merged.length - 1]!.c === " ") merged.pop();
  const scored = merged.filter((c) => c.c !== " ");
  return { text: merged.map((c) => c.c).join(""), score: scored.length ? scored.reduce((n, c) => n + c.p, 0) / scored.length : 0, chars: merged };
}

export class CtcRecognizer {
  private session: ort.InferenceSession | null = null;
  private readonly dict: string[];
  private readonly modelPath: string;
  private readonly threads: number;

  constructor(modelPath: string, dictPath: string, threads = 0) {
    this.modelPath = modelPath;
    this.threads = threads;
    this.dict = loadRecDictionary(dictPath);
  }

  private async ensure(): Promise<ort.InferenceSession> {
    this.session ??= await ort.InferenceSession.create(this.modelPath, { enableCpuMemArena: false, enableMemPattern: false, graphOptimizationLevel: "all", ...(this.threads ? { intraOpNumThreads: this.threads } : {}) });
    return this.session;
  }

  /** 认一个框：框在“摆正后”的坐标里（text-detect.ts），整页歪了 skew 弧度，裁的时候转正；竖长的框按竖写处理，逆时针转 90° 再认。 */
  async recognizeBox(src: Canvas, b: { x: number; y: number; width: number; height: number }, skew: number): Promise<RecResult> {
    const vertical = b.height >= b.width * 1.5;
    const [bw, bh] = vertical ? [b.height, b.width] : [b.width, b.height];
    const W = Math.min(REC_MAX_W, Math.max(8, Math.ceil((bw * REC_H) / bh)));
    const canvas = createCanvas(W, REC_H);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, REC_H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.scale(W / bw, REC_H / bh);
    if (vertical) {
      ctx.translate(0, bh);
      ctx.rotate(-Math.PI / 2);
    }
    ctx.translate(-b.x, -b.y);
    if (skew) ctx.rotate(-skew);
    ctx.drawImage(src, 0, 0);
    const px = ctx.getImageData(0, 0, W, REC_H).data;
    const gray = new Uint8Array(W * REC_H);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = px[p]!;
    return this.recognizeStrip(gray, W);
  }

  /** 认一条已经是 48 高的灰度图。 */
  async recognizeStrip(gray: Uint8Array, W: number): Promise<RecResult> {
    const session = await this.ensure();
    const n = W * REC_H;
    const tensor = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) tensor[i] = gray[i]! / 127.5 - 1;
    tensor.copyWithin(n, 0, n);
    tensor.copyWithin(2 * n, 0, n);
    const out = await session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", tensor, [1, 3, REC_H, W]) });
    const o = out[session.outputNames[0]!]!;
    const [, T, C] = o.dims as number[];
    return ctcDecode(o.data as Float32Array, T!, C!, this.dict);
  }

  async close(): Promise<void> {
    await this.session?.release();
    this.session = null;
  }
}
