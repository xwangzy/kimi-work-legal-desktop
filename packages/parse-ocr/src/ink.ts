/**
 * 红墨与黑墨分开（V57）。
 *
 * 公章压在落款日期、签名上是法律文件的常态。整页一起认，章和字搅在一起，“2023 年 11 月 06 日”认成“2023年1月06”；
 * 章上的单位名是绕着圈写的，逐框去认只会冒出“装”“材”“州”几个散字夹在正文里。
 * 分成两张图就都好办：黑墨图里红章几乎消失，压着的字照常认；红墨图里只剩章和红头，把章上的字沿圆展开成一行再认。
 * 章是谁盖的，律师本来就要看。黑白扫描、复印件里的章分不出来，照原样处理。
 */
import type { RgbaBitmap } from "./pdf-render.ts";

export interface Inks {
  /** 黑墨图：每像素一字节，0 黑 255 白；红墨处提亮。 */
  black: Uint8Array;
  /** 红墨图：同上，只有红墨是深色；全页几乎没有红色时为空。 */
  red: Uint8Array | null;
}
export interface Seal {
  cx: number;
  cy: number;
  r: number;
}

/** 红墨占全页的比例低于它就当没有（彩色扫描的色边、零星杂点）。 */
const RED_SHARE = 0.0008;

export function separateInks(b: RgbaBitmap): Inks {
  const n = b.width * b.height, d = b.data;
  const black = new Uint8Array(n), red = new Uint8Array(n);
  let hits = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p]!, over = r - (d[p + 1]! + d[p + 2]!) / 2;
    // 与自身亮度比：拍照偏暗的地方红印泥也暗
    if (over > 0.22 * r && r > 80) {
      hits++;
      black[i] = Math.min(255, r * 1.22);
      red[i] = Math.max(0, 255 - over * 2.4);
    } else {
      black[i] = r;
      red[i] = 255;
    }
  }
  return { black, red: hits > n * RED_SHARE ? red : null };
}

/** 孤零零的黑点占全页多少才算“麻点重”：干净扫描件里几乎没有，老复印件、传真件每千个像素里有一两个。 */
const SPECKLE = 0.0004;

/** 复印件的麻点：四邻都是白的单个黑点。多到会打断找字时，整页过一遍 3×3 加权平滑——麻点淡掉，断开的细笔画接上。 */
export function despeckle(g: Uint8Array, w: number, h: number): Uint8Array {
  let lone = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) if (g[i]! < 110 && g[i - 1]! > 200 && g[i + 1]! > 200 && g[i - w]! > 200 && g[i + w]! > 200) lone++;
  if (lone < w * h * SPECKLE) return g;
  const out = Uint8Array.from(g);
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++)
    out[i] = (4 * g[i]! + 2 * (g[i - 1]! + g[i + 1]! + g[i - w]! + g[i + w]!) + g[i - w - 1]! + g[i - w + 1]! + g[i + w - 1]! + g[i + w + 1]!) >> 4;
  return out;
}

/** 找圆章：红点连成一片、外形近圆、一圈上大半有红。椭圆章、方章（人名章）不在此列。 */
export function findSeals(red: Uint8Array, w: number, h: number): Seal[] {
  const S = 3, gw = Math.floor(w / S), gh = Math.floor(h / S);
  const on = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * S * w + x * S;
    if (Math.min(red[i]!, red[i + 1]!, red[i + w]!, red[i + w + 1]!) < 190) on[y * gw + x] = 1;
  }
  const unit = Math.max(w, h) / 1700 / S;
  const seen = new Uint8Array(gw * gh);
  const out: Seal[] = [];
  const stack: number[] = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || seen[s]) continue;
    let x0 = gw, x1 = 0, y0 = gh, y1 = 0;
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, x = i % gw, y = (i - x) / gw;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      // 断开的圈隔一两格也接上
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const j = ny * gw + nx;
        if (on[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, r = (bw + bh) / 4;
    // 直径约 25～60 毫米（整页按 A4 折算）
    if (r < 70 * unit || r > 200 * unit || bw / bh > 1.2 || bh / bw > 1.2) continue;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    let ring = 0;
    for (let a = 0; a < 120; a++) {
      const t = (a * Math.PI) / 60;
      for (let k = 0.88; k <= 1.03; k += 0.02) {
        const x = Math.round(cx + Math.cos(t) * r * k), y = Math.round(cy + Math.sin(t) * r * k);
        if (x >= 0 && y >= 0 && x < gw && y < gh && on[y * gw + x]) { ring++; break; }
      }
    }
    if (ring >= 72) out.push({ cx: cx * S, cy: cy * S, r: r * S });
  }
  return out;
}

const REC_H = 48;
const sample = (g: Uint8Array, w: number, h: number, x: number, y: number): number => {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) return 255;
  const fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (g[i]! * (1 - fx) + g[i + 1]! * fx) * (1 - fy) + (g[i + w]! * (1 - fx) + g[i + w + 1]! * fx) * fy;
};

/** 章上绕圈的字展开成一行（从正下方起顺时针一圈，外圈的边不带进来；from 是改从一圈的几分之几处剪开）。高 48，灰度。 */
export function unrollSeal(red: Uint8Array, w: number, h: number, s: Seal, from = 0): { width: number; height: number; gray: Uint8Array } {
  const outer = s.r * 0.91, inner = s.r * 0.55;
  const W = Math.round((2 * Math.PI * ((outer + inner) / 2) * REC_H) / (outer - inner));
  const gray = new Uint8Array(W * REC_H);
  for (let x = 0; x < W; x++) {
    const t = Math.PI / 2 + 2 * Math.PI * (from + x / W), c = Math.cos(t), n = Math.sin(t);
    for (let y = 0; y < REC_H; y++) {
      const r = outer - ((outer - inner) * y) / (REC_H - 1);
      gray[y * W + x] = sample(red, w, h, s.cx + c * r, s.cy + n * r);
    }
  }
  return { width: W, height: REC_H, gray };
}
