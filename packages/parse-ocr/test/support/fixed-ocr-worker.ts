/** 用例用的解析进程：每一扫描页都“认”成同一句话，其余与产品的解析进程完全一样。内核用例经 KWL_PARSE_WORKER_ENTRY 指到这里。 */
import type { OcrEngine } from "../../src/ocr-engine.ts";
import { serve } from "../../src/parse-serve.ts";

const text = "模拟OCR文本（用例引擎）";
const engine: OcrEngine = { recognize: async () => ({ text, lines: [{ text, score: 0.99, box: [] }], meanScore: 0.99 }) };
void serve(() => engine);
