/**
 * OCR 模型路径与就绪判定（无原生依赖：内核经 `@zr-legal/parse-ocr/client` 引用，安装包里内核不装载 OCR 原生模块，W6）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface OcrModelPaths {
  det: string;
  rec: string;
  dict: string;
}

/** 模型目录里的文件名：只在这里写一次（拉取脚本、打包脚本、内核与用例都从这里取）。 */
export const OCR_MODEL_FILES: OcrModelPaths = { det: "ppocrv6-small-det.onnx", rec: "ppocrv6-small-rec.onnx", dict: "ppocrv6-dict.txt" };

export const ocrModelPathsIn = (dir: string): OcrModelPaths => ({ det: join(dir, OCR_MODEL_FILES.det), rec: join(dir, OCR_MODEL_FILES.rec), dict: join(dir, OCR_MODEL_FILES.dict) });

export function ocrModelsAvailable(paths: OcrModelPaths): boolean {
  try {
    readFileSync(paths.det);
    readFileSync(paths.rec);
    readFileSync(paths.dict);
    return true;
  } catch {
    return false;
  }
}
