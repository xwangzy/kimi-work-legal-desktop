/** 隔离解析进程入口：协议与做法见 parse-serve.ts；识别引擎只有一种，模型不在就不识别，不拿别的顶替。 */
import { PageOcrEngine, ocrModelsAvailable } from "./ocr-engine.ts";
import { serve } from "./parse-serve.ts";

void serve((models) => (models && ocrModelsAvailable(models) ? new PageOcrEngine(models) : null));
