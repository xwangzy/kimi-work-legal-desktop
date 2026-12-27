/**
 * 导出 PDF（V57）：用与编辑器同一套排版（ONLYOFFICE），所以分页、行距、修订痕迹与律师在“版面”里看到的一致。
 *
 * 只收已经加好标识、还原真名、清理过的成品（内部版或对外版），这里不再改内容。AI 生成内容的隐式标识照搬成品里的那一条；
 * 用过 AI 却写不上标识的，不给出文件。
 */
import { extname } from "node:path";
import { markPdf, readAigc } from "@zr-legal/docx-engine";
import { DomainError } from "@zr-legal/domain";
import type { OfficeEngine } from "./office-engine.ts";

/** 能排成 PDF 的成果。 */
export const PDF_SOURCES = new Set(["docx", "xlsx", "pptx"]);

export async function pdfOf(engine: Pick<OfficeEngine, "convert">, f: { filename: string; bytes: Buffer }, ai: boolean): Promise<{ filename: string; bytes: Buffer }> {
  const ext = extname(f.filename).slice(1).toLowerCase();
  if (!PDF_SOURCES.has(ext)) throw new DomainError("unsupported_file", "这种文件不能导出 PDF，请直接下载原文件", 422);
  const title = f.filename.slice(0, -ext.length - 1);
  const pdf = (await engine.convert({ from: f.bytes, fromExt: ext, to: "pdf", title })).bytes;
  if (!ai) return { filename: `${title}.pdf`, bytes: pdf };
  const record = readAigc(f.bytes);
  try {
    if (!record) throw new Error("no_record");
    return { filename: `${title}.pdf`, bytes: markPdf(pdf, record) };
  } catch (e) {
    throw new DomainError("internal", "这份 PDF 写不上生成内容标识，没有导出。请改为下载 Word 或 Excel，并把这个情况告诉我们。", 500, { cause: (e as Error).message });
  }
}
