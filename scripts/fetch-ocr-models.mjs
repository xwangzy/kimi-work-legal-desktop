/**
 * 拉取本机 OCR 模型：PP-OCRv6 small 的检测与识别（PaddlePaddle 官方导出的 ONNX，Apache-2.0，2026-06 发布），
 * 从官方在 ModelScope 的仓库取，逐个核对 SHA256（与 HuggingFace 官方仓库同一份）。
 * 识别模型的字典写在它的 inference.yml 里，核对后抽成每行一个字的文本。
 * 产物在 content/ocr-models/（不进仓库，随安装包分发，约 30 MB）。用法：npm run fetch:ocr-models。
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { OCR_MODEL_FILES } from "../packages/parse-ocr/src/models.ts";

const outDir = fileURLToPath(new URL("../content/ocr-models", import.meta.url));
const from = (repo, file) => `https://www.modelscope.cn/models/PaddlePaddle/${repo}/resolve/master/${file}`;
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** inference.yml 的 character_dict 是一串 “  - 字”，个别字加了单引号或双引号。 */
function dictOf(yml) {
  const lines = yml.toString("utf8").split("\n");
  const out = [];
  for (const l of lines.slice(lines.findIndex((x) => x.includes("character_dict:")) + 1)) {
    if (!l.startsWith("  - ")) break;
    const v = l.slice(4);
    out.push(/^'.*'$/s.test(v) && v.length > 1 ? v.slice(1, -1).replaceAll("''", "'") : /^".*"$/s.test(v) && v.length > 1 ? JSON.parse(v) : v);
  }
  if (out.length !== 18_708) throw new Error(`字典应有 18708 字，实得 ${out.length}`);
  return Buffer.from(out.join("\n") + "\n");
}

const FILES = [
  { name: OCR_MODEL_FILES.det, url: from("PP-OCRv6_small_det_onnx", "inference.onnx"), sha256: "d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e" },
  { name: OCR_MODEL_FILES.rec, url: from("PP-OCRv6_small_rec_onnx", "inference.onnx"), sha256: "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634" },
  { name: OCR_MODEL_FILES.dict, url: from("PP-OCRv6_small_rec_onnx", "inference.yml"), sha256: "ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1", make: dictOf, made: "b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d" },
];
// 早先版本的模型：换代后不再用，留着会让人以为还在用
const RETIRED = ["ch_PP-OCRv5_det_mobile.onnx", "ch_PP-OCRv5_rec_mobile.onnx", "ch_ppocr_mobile_v2.0_cls_mobile.onnx", "ppocrv5_dict.txt", "ppocr_keys_v1.txt"];

mkdirSync(outDir, { recursive: true });
for (const f of FILES) {
  const dest = join(outDir, f.name);
  if (existsSync(dest) && sha256(readFileSync(dest)) === (f.made ?? f.sha256)) {
    console.log(`[fetch:ocr-models] 已有且核对无误：${f.name}`);
    continue;
  }
  const res = await fetch(f.url, { redirect: "follow" });
  if (!res.ok) throw new Error(`下载失败 ${f.name}：HTTP ${res.status}（${f.url}）`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha256(buf) !== f.sha256) throw new Error(`${f.name} 摘要不符：应为 ${f.sha256}，实得 ${sha256(buf)}；没有写盘`);
  const out = f.make ? f.make(buf) : buf;
  if (f.made && sha256(out) !== f.made) throw new Error(`${f.name} 抽出的内容摘要不符：应为 ${f.made}，实得 ${sha256(out)}`);
  writeFileSync(dest, out);
  console.log(`[fetch:ocr-models] ${f.name}（${(out.length / 1048576).toFixed(1)} MB）`);
}
for (const n of RETIRED) rmSync(join(outDir, n), { force: true });
