/**
 * 把一段放回上一版的样子（V57）：律师接受或拒绝了一处，后来又想改回“待处理”。
 * 按原样搬回那一段的 XML（修订、批注、格式都在），而不是用文字重写一遍：重写会丢掉当时的理由和作者。
 */
import { DomainError } from "@zr-legal/domain";
import { writeZip, readZipEntries } from "./zip.ts";
import { mapParagraphs, paragraphCells } from "./textmap.ts";
import { assertWellFormed, ensureCommentsInfrastructure } from "./revise.ts";
import { keepHouseMark } from "./house-style.ts";

const DOC = "word/document.xml";
const text = (files: Map<string, Buffer>, name: string): string => files.get(name)?.toString("utf8") ?? "";
const cannot = (why: string): DomainError => new DomainError("not_plain_text", `这一段里有${why}，不能单独改回。可以放弃这次改动，回到打开时的样子。`, 409);

/** 编辑器重写过的文件里，关系编号、样式编号都可能变：指向同一个东西才照搬。 */
function relTargets(files: Map<string, Buffer>): Map<string, string> {
  return new Map([...text(files, "word/_rels/document.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]*)"/.exec(m[0])?.[1] ?? "", /\bTarget="([^"]*)"/.exec(m[0])?.[1] ?? ""]));
}

/** 原来那一段上的批注：还在的沿用，已经随那处修改收掉的补回来。返回旧编号 → 现在的编号。 */
function bringComments(files: Map<string, Buffer>, base: Map<string, Buffer>, ids: readonly string[], next: () => number): Map<string, string> {
  const parse = (xml: string): { id: string; el: string; key: string }[] =>
    [...xml.matchAll(/<w:comment\b([^>]*)>[\s\S]*?<\/w:comment>/g)].map((m) => ({
      id: /w:id="(\d+)"/.exec(m[1]!)?.[1] ?? "",
      el: m[0],
      key: `${/w:author="([^"]*)"/.exec(m[1]!)?.[1] ?? ""}\n${[...m[0].matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join("")}`,
    }));
  const was = parse(text(base, "word/comments.xml"));
  const now = parse(text(files, "word/comments.xml"));
  const out = new Map<string, string>();
  const add: string[] = [];
  for (const id of ids) {
    const c = was.find((x) => x.id === id);
    if (!c) continue;
    const kept = now.find((x) => x.key === c.key);
    const to = kept?.id ?? String(next());
    out.set(id, to);
    if (!kept) add.push(c.el.replace(/w:id="\d+"/, `w:id="${to}"`).replace(/ w\d+:[A-Za-z]+="[^"]*"/g, ""));
  }
  if (add.length > 0) {
    const cur = text(files, "word/comments.xml") || `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:comments>`;
    const open = /<w:comments\b[^>]*\/>/.exec(cur);
    const body = open ? cur.replace(open[0], `${open[0].slice(0, -2)}>${add.join("")}</w:comments>`) : cur.replace(/<\/w:comments>\s*$/, `${add.join("")}</w:comments>`);
    assertWellFormed(body, "word/comments.xml");
    files.set("word/comments.xml", Buffer.from(body, "utf8"));
    ensureCommentsInfrastructure(files);
  }
  return out;
}

/**
 * docx 的第 at 段换成 base 的第 from 段；place 为 after 时插在第 at 段之后，before 时插在它之前（原来那一段已整段不在）。
 */
export function putBackBlock(docx: Buffer, at: number, base: Buffer, from: number, place: "replace" | "after" | "before"): Buffer {
  const files = readZipEntries(docx);
  const old = readZipEntries(base);
  const xml = text(files, DOC);
  const p = mapParagraphs(xml)[at];
  const src = text(old, DOC);
  const q = mapParagraphs(src)[from];
  if (!p || !q) throw new DomainError("stale_change", "这一段已经不在这一版里了，请刷新后再处理", 409);
  let px = src.slice(q.xmlStart, q.xmlEnd);
  if (/<w:(?:footnote|endnote)Reference\b/.test(px)) throw cannot("脚注");
  if (/<w:(?:moveFrom|moveTo)/.test(px)) throw cannot("移动的文字");
  if (/<w:sectPr\b/.test(px) || (place === "replace" && /<w:sectPr\b/.test(xml.slice(p.xmlStart, p.xmlEnd)))) throw cannot("分节");
  if (place !== "replace" && paragraphCells(src)[from]) throw cannot("表格");
  const was = relTargets(old);
  const now = relTargets(files);
  for (const m of px.matchAll(/\br:[a-z]+="([^"]+)"/g)) if (!was.get(m[1]!) || was.get(m[1]!) !== now.get(m[1]!)) throw cannot("图片或链接");
  // 段落编号由 Word 另存，前缀在新文件里未必声明过：都不带
  px = px.replace(/ w1[4-6](?:cex|cid|se|du|sdtdh)?:[A-Za-z]+="[^"]*"/g, "");
  const root = /<w:document\b[^>]*>/.exec(xml)?.[0] ?? "";
  for (const m of px.matchAll(/<\/?([A-Za-z0-9]+):/g)) if (!root.includes(`xmlns:${m[1]}=`)) throw cannot("图形");
  const styles = text(files, "word/styles.xml");
  px = px.replace(/<w:(?:pStyle|rStyle) w:val="([^"]*)"\/>/g, (t, id: string) => (styles.includes(`w:styleId="${id}"`) ? t : ""));
  if (place === "replace") {
    // 编号由编辑器重排过：沿用这一段现在的编号，别换成别的列表
    const num = /<w:numPr>[\s\S]*?<\/w:numPr>/;
    const cur = num.exec(xml.slice(p.xmlStart, p.xmlEnd))?.[0];
    if (cur) px = px.replace(num, cur);
  }
  let max = 0;
  for (const [n, d] of files) if (/^word\/[^/]+\.xml$/.test(n)) for (const m of d.toString("utf8").matchAll(/w:id="(\d+)"/g)) max = Math.max(max, Number(m[1]) + 1);
  const next = (): number => max++;
  const ids = [...new Set([...px.matchAll(/<w:comment(?:RangeStart|RangeEnd|Reference)\b[^>]*w:id="(\d+)"/g)].map((m) => m[1]!))];
  const map = bringComments(files, old, ids, next);
  px = px.replace(/(<w:comment(?:RangeStart|RangeEnd|Reference)\b[^>]*w:id=")(\d+)"/g, (t, head: string, id: string) => (map.has(id) ? `${head}${map.get(id)!}"` : t));
  px = px.replace(/(<w:(?:ins|del|rPrChange|pPrChange)\b[^>]*w:id=")\d+"/g, (_t, head: string) => `${head}${next()}"`);
  const [s, e] = place === "replace" ? [p.xmlStart, p.xmlEnd] : place === "after" ? [p.xmlEnd, p.xmlEnd] : [p.xmlStart, p.xmlStart];
  const out = xml.slice(0, s) + px + xml.slice(e);
  assertWellFormed(out, DOC);
  files.set(DOC, Buffer.from(out, "utf8"));
  return keepHouseMark(docx, writeZip([...files.entries()].map(([name, data]) => ({ name, data }))));
}
