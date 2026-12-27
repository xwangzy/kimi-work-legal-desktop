/**
 * 改稿时替换文字里的换行写成真正的段落（V56，真实任务评分）：
 * 修改轮把“一问一段”的四段结论、当事人信息的四行首部作为一次替换交上来，写进 Word 成了一个段落里的四次折行——
 * 两端对齐的段落里，短行的字被拉满整行（“法 定 代 表 人”）；字数检查仍按一段算，助手又花一轮去拆，段尾留下三个空折行。
 *
 * 只动两种段落：正文里有这次交上来的多行文字的，按折行拆成几段，格式照原段；段尾留着空折行的，去掉。手动分页符不动，别的段落字节不变。
 */
import { mapParagraph, paragraphSpans, splitParagraphRuns } from "./textmap.ts";
import { readZipEntries, writeZip } from "./zip.ts";

const BREAK_RUN = /<w:r\b[^>]*>(?:<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?<w:(?:br|cr)(?:\s+w:type="textWrapping")?\s*\/><\/w:r>/g;
const NEST = "(?:hyperlink|sdt|sdtContent|fldSimple|smartTag|customXml|ins|del|moveFrom|moveTo|dir|bdo)";
const NEST_OPEN = new RegExp(`<w:${NEST}(?:\\s[^>]*[^/>])?>`, "g");
const NEST_CLOSE = new RegExp(`</w:${NEST}>`, "g");
const flat = (t: string): string => t.replace(/\r\n/g, "\n");

function splitOne(xml: string, start: number, end: number): string | null {
  const local = xml.slice(start, end);
  const one = splitParagraphRuns(local, { xmlStart: 0, xmlEnd: local.length });
  const open = /^<w:p\b[^>]*>/.exec(one)?.[0];
  if (!open || !one.endsWith("</w:p>")) return null;
  const pPr = /^<w:pPr>[\s\S]*?<\/w:pPr>/.exec(one.slice(open.length))?.[0] ?? "";
  const body = one.slice(open.length + pPr.length, -"</w:p>".length);
  const parts = body.split(BREAK_RUN);
  if (parts.length < 2) return null;
  // 折行外面还套着内容控件、超链接、域的，拆开会把标签拆坏：不拆，保留折行（V56，D-578）
  if (parts.some((p) => (p.match(NEST_OPEN)?.length ?? 0) !== (p.match(NEST_CLOSE)?.length ?? 0))) return null;
  const filled = parts.filter((p) => /<w:t\b[^>]*>[^<]*\S[^<]*<\/w:t>|<w:drawing\b|<w:pict\b/.test(p));
  const kept = filled.length > 0 ? filled : [parts[0]!];
  // 分节属性跟着最后一段走；段落编号（w14:paraId）不能重复，只有第一段保留
  const inner = pPr.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/, "");
  return kept.map((p, i) => `${i === 0 ? open : "<w:p>"}${i === kept.length - 1 ? pPr : inner}${p}</w:p>`).join("");
}

/** proposals：这次写进去的替换文字（含换行的才起作用）。 */
export function splitWrittenBreaks(docx: Buffer, proposals: readonly string[]): Buffer {
  const multi = proposals.map((t) => flat(t).trim()).filter((t) => t.includes("\n"));
  const files = readZipEntries(docx);
  const xml = files.get("word/document.xml")?.toString("utf8");
  if (!xml || !/<w:(?:br|cr)\b/.test(xml)) return docx;
  let out = xml;
  let changed = false;
  for (const span of paragraphSpans(xml).reverse()) {
    const p = xml.slice(span.start, span.end);
    if (!/<w:(?:br|cr)\b/.test(p) || /<w:txbxContent\b/.test(p)) continue;
    const text = flat(mapParagraph(p, 0, 0).text);
    if (!multi.some((t) => text.includes(t)) && !/\S[ \t]*\n\s*$/.test(text)) continue;
    const next = multi.some((t) => text.includes(t)) ? splitOne(xml, span.start, span.end) : stripTail(p);
    if (!next || next === p) continue;
    out = out.slice(0, span.start) + next + out.slice(span.end);
    changed = true;
  }
  if (!changed) return docx;
  files.set("word/document.xml", Buffer.from(out, "utf8"));
  return writeZip([...files.entries()].map(([name, data]) => ({ name, data })));
}

function stripTail(p: string): string | null {
  const one = splitParagraphRuns(p, { xmlStart: 0, xmlEnd: p.length });
  const tail = new RegExp(`(?:\\s*(?:${BREAK_RUN.source}|<w:r\\b[^>]*>(?:<w:rPr>(?:(?!</w:rPr>)[\\s\\S])*</w:rPr>)?(?:<w:t\\b[^>]*>\\s*</w:t>)?</w:r>))+</w:p>$`);
  return tail.test(one) ? one.replace(tail, "</w:p>") : null;
}
