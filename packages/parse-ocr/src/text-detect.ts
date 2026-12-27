/**
 * 文字框检测（V57）：直接跑 PP-OCR 检测模型的 ONNX，后处理自己做，不再经 ppu-paddle-ocr。
 *
 * 为什么换掉：①它把位图先压成 PNG 再解开、用 OpenCV 的 WebAssembly 找轮廓，内存每页涨约 70 MB 不还，
 * 长文档只好每 10 页换一个进程、重新装一遍模型；②它把概率图里只要不是 0 的点都算进框，再上下各扩 40%，
 * 裁出来的行上下留白太宽，识别时整字消失（第 79 批只好每行认两遍）；③它只给正放的矩形，扫描放歪 1° 时
 * 一长行的框就把上一行、下一行也裁了进来。
 *
 * 这里按模型说明的方法做：概率高于门槛的点连成块，块内平均概率够高才留，按面积与周长外扩回真实大小；
 * 再由各块自己的走向算出整页歪了多少，框都放在“摆正后”的坐标里，裁图时顺手转正。
 */
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import * as ort from "onnxruntime-node";

export interface TextBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Detection {
  /** 摆正后的坐标（原图像素为单位）。 */
  boxes: TextBox[];
  /** 整页歪了多少（弧度，顺时针为正）；裁图时把原图绕左上角转回去。 */
  skew: number;
}
export interface DetectOptions {
  /** 送检测的长边上限（像素）。 */
  maxSide: number;
  /** 点的门槛、块的平均概率门槛、外扩比例——照模型自带的说明。 */
  pixel: number;
  block: number;
  unclip: number;
  threads: number;
}

export interface Component {
  /** 逐列的上下沿与点数，算走向用。 */
  n: number;
  sum: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 一次矩（算走向的最小二乘）。 */
  sx: number;
  sy: number;
  sxx: number;
  sxy: number;
  pixels: number[];
}

/** 概率高于门槛的点按八邻域连成块。 */
export function components(prob: ArrayLike<number>, w: number, h: number, pixel: number): Component[] {
  const seen = new Uint8Array(w * h);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || prob[s]! <= pixel) continue;
    const c: Component = { n: 0, sum: 0, minX: w, maxX: 0, minY: h, maxY: 0, sx: 0, sy: 0, sxx: 0, sxy: 0, pixels: [] };
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w, y = (i - x) / w;
      c.n++;
      c.sum += prob[i]!;
      c.sx += x;
      c.sy += y;
      c.sxx += x * x;
      c.sxy += x * y;
      if (x < c.minX) c.minX = x;
      if (x > c.maxX) c.maxX = x;
      if (y < c.minY) c.minY = y;
      if (y > c.maxY) c.maxY = y;
      c.pixels.push(i);
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          if (!seen[j] && prob[j]! > pixel) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    out.push(c);
  }
  return out;
}

/** 整页的歪斜：各长行自己的走向，按长度加权取中位。只看宽远大于高的块；不足三行不判。 */
export function pageSkew(cs: readonly Component[]): number {
  const rows = cs
    .filter((c) => c.maxX - c.minX > 40 && c.maxX - c.minX > 5 * (c.maxY - c.minY))
    .map((c) => ({ k: (c.n * c.sxy - c.sx * c.sy) / (c.n * c.sxx - c.sx * c.sx), len: c.maxX - c.minX }))
    .filter((r) => Number.isFinite(r.k))
    .sort((a, b) => a.k - b.k);
  if (rows.length < 3) return 0;
  const half = rows.reduce((n, r) => n + r.len, 0) / 2;
  let at = 0;
  for (const r of rows) {
    at += r.len;
    if (at >= half) return Math.abs(r.k) < 0.0015 ? 0 : Math.atan(r.k);
  }
  return 0;
}

/** 块 → 框：转到摆正后的坐标里取边，再按 面积×比例÷周长 外扩回真实大小。 */
export function boxOf(c: Component, w: number, skew: number, unclip: number): TextBox {
  const cos = Math.cos(skew), sin = Math.sin(skew);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  if (skew === 0) [x0, x1, y0, y1] = [c.minX, c.maxX, c.minY, c.maxY];
  else
    for (const i of c.pixels) {
      const x = i % w, y = (i - x) / w;
      const u = x * cos + y * sin, v = y * cos - x * sin;
      if (u < x0) x0 = u;
      if (u > x1) x1 = u;
      if (v < y0) y0 = v;
      if (v > y1) y1 = v;
    }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const d = (bw * bh * unclip) / (2 * (bw + bh));
  return { x: x0 - d, y: y0 - d, width: bw + 2 * d, height: bh + 2 * d };
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

export class TextDetector {
  private session: ort.InferenceSession | null = null;
  private readonly modelPath: string;
  private readonly o: DetectOptions;

  constructor(modelPath: string, o: DetectOptions) {
    this.modelPath = modelPath;
    this.o = o;
  }

  async detect(src: Canvas): Promise<Detection> {
    this.session ??= await ort.InferenceSession.create(this.modelPath, { enableCpuMemArena: false, enableMemPattern: false, graphOptimizationLevel: "all", ...(this.o.threads ? { intraOpNumThreads: this.o.threads } : {}) });
    const k = Math.min(1, this.o.maxSide / Math.max(src.width, src.height));
    const w = Math.max(32, Math.round((src.width * k) / 32) * 32), h = Math.max(32, Math.round((src.height * k) / 32) * 32);
    const c = createCanvas(w, h);
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, src.width, src.height, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const n = w * h;
    const t = new Float32Array(3 * n);
    for (let i = 0, p = 0; i < n; i++, p += 4) for (let ch = 0; ch < 3; ch++) t[ch * n + i] = (px[p + ch]! / 255 - MEAN[ch]!) / STD[ch]!;
    const input = new ort.Tensor("float32", t, [1, 3, h, w]);
    const out = await this.session.run({ [this.session.inputNames[0]!]: input });
    const prob = out[this.session.outputNames[0]!]!.data as Float32Array;
    const cs = components(prob, w, h, this.o.pixel).filter((x) => x.n >= 12 && x.sum / x.n >= this.o.block);
    const skew = pageSkew(cs);
    // 横竖两向的缩放可能差一点点（凑 32 的倍数），歪斜很小时按各自比例还原即可
    const fx = src.width / w, fy = src.height / h;
    const boxes = cs.map((x) => boxOf(x, w, skew, this.o.unclip)).map((b) => ({ x: b.x * fx, y: b.y * fy, width: b.width * fx, height: b.height * fy }));
    return { boxes, skew };
  }

  async close(): Promise<void> {
    await this.session?.release();
    this.session = null;
  }
}
