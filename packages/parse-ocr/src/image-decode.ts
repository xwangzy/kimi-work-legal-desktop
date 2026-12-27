/**
 * 图片解码（方案 §8.1：@napi-rs/canvas 图像解码）——JPG/PNG → RGBA 位图，供 OCR 输入。
 * 尺寸防护：单边 > 10000px 拒绝（parse_unsafe，防畸形图拖垮内存）。
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { DomainError } from "@zr-legal/domain";
import { MAX_RENDER_SIDE, type RgbaBitmap } from "./pdf-render.ts";

const MAX_IMAGE_SIDE = 10_000;

export async function decodeImage(buf: Buffer): Promise<RgbaBitmap> {
  let img;
  try {
    img = await loadImage(buf);
  } catch (e) {
    throw new DomainError("unsupported_file", `图片解码失败（支持 JPG/PNG）：${(e as Error)?.message ?? e}`, 422);
  }
  if (img.width > MAX_IMAGE_SIDE || img.height > MAX_IMAGE_SIDE) {
    throw new DomainError("parse_unsafe", `图片尺寸 ${img.width}×${img.height} 超出安全上限 ${MAX_IMAGE_SIDE}px，已拒绝`, 422);
  }
  // 与扫描页同一尺寸上限：手机照片动辄四五千像素，认字用不着，内存却要多占好几倍
  const k = Math.min(1, MAX_RENDER_SIDE / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * k)), height = Math.max(1, Math.round(img.height * k));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);
  return { width, height, data: new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer) };
}
