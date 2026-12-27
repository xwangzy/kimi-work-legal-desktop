/**
 * 旧格式材料的收法（V57 D-698）：.doc、.xls、WPS、RTF、ODF、带宏的 Word 与 Excel、演示文稿，导入时在本机转成能读、能改的新格式。
 *
 * 原先叫律师自己“另存为”再导入——对方发来的合同、法院和政府网站上的附件很多还是 .doc，一个案卷里几十份，等于不能用。
 * - 文字类转 .docx，表格类转 .xlsx，演示文稿转 .pdf（材料只读不改，按页看得最准）。
 * - 事项里存的是转出来的那一份；原文件的名字与摘要一起登记，律师电脑上的原文件不动。同一份旧文件再导入，按原文件摘要认出来。
 * - 带宏的只留内容，宏不带进来。设了打开密码的、Outlook 邮件不在这里，仍由解析时说明。
 */
import { extname } from "node:path";
import type { OfficeEngine } from "./office-engine.ts";
import { isOle, isPasswordedOrMail } from "./parser.ts";

type To = "docx" | "xlsx" | "pdf";
const GROUPS: readonly (readonly [To, readonly string[]])[] = [
  ["docx", ["doc", "dot", "wps", "wpt", "rtf", "odt", "docm", "dotx", "dotm"]],
  ["xlsx", ["xls", "xlt", "et", "ett", "ods", "xlsm", "xlsb", "xltx", "xltm"]],
  ["pdf", ["ppt", "pps", "dps", "odp", "pptx", "pptm", "ppsx", "potx"]],
];
const TO = new Map(GROUPS.flatMap(([to, exts]) => exts.map((e) => [e, to] as const)));
const MIME: Record<To, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};
/** 引擎不认的扩展名换成同类里它认的那个（内容格式相同）。 */
const AS: Readonly<Record<string, string>> = { wps: "doc", wpt: "doc", dot: "doc", et: "xls", ett: "xls", xlt: "xls", dps: "ppt", pps: "ppt" };

/** 能转的扩展名（文件夹同步、压缩包据此收）。 */
export const CONVERTIBLE_EXT: ReadonlySet<string> = new Set(TO.keys());

/** 这份文件要不要转、从什么格式转成什么；不用转为 null。改了扩展名的旧文件（.doc 改名成 .docx）看文件头。 */
export function modernTarget(filename: string, bytes: Buffer): { from: string; to: To } | null {
  if (isPasswordedOrMail(filename, bytes)) return null;
  const ext = extname(filename).slice(1).toLowerCase();
  if (bytes.subarray(0, 5).toString("latin1") === "{\\rtf") return { from: "rtf", to: "docx" };
  if (isOle(bytes)) {
    const to = TO.get(ext) ?? (ext === "xlsx" ? "xlsx" : ext === "docx" ? "docx" : null);
    return to ? { from: to === "docx" ? "doc" : to === "xlsx" ? "xls" : "ppt", to } : null;
  }
  const to = TO.get(ext);
  return to ? { from: AS[ext] ?? ext, to } : null;
}

export interface Modern {
  filename: string;
  bytes: Buffer;
  mime: string;
  /** 原文件：名字与扩展名 */
  origin: { filename: string; ext: string };
}

/** 转成新格式；不用转、或这台电脑没有文档组件时返回 null（没有组件的，解析时会说明怎么办）。 */
export async function modernize(engine: Pick<OfficeEngine, "convert" | "available"> | undefined, filename: string, bytes: Buffer): Promise<Modern | null> {
  const t = modernTarget(filename, bytes);
  if (!t || !engine?.available) return null;
  const out = (await engine.convert({ from: bytes, fromExt: t.from, to: t.to, title: filename.slice(0, filename.length - extname(filename).length) })).bytes;
  const stem = filename.slice(0, filename.length - extname(filename).length) || filename;
  return { filename: `${stem}.${t.to}`, bytes: out, mime: MIME[t.to], origin: { filename, ext: extname(filename).slice(1).toLowerCase() || t.from } };
}
