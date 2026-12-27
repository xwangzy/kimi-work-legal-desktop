/**
 * 给导出的 PDF 写上 AI 生成内容的隐式标识（D-528；与 Word、Excel 成果同一条 AIGC 记录，见 marks.ts）。
 *
 * 做法是 PDF 的“增量更新”：原文件一个字节不动，在末尾追加文件信息与 XMP 元数据两处——阅读器与检测工具两种读法都认得。
 * 只处理 ONLYOFFICE 转换引擎写出的这一种（交叉引用流）；认不出就抛错，由调用方按“没有写上标识”处理，不悄悄放过。
 */
import { inflateSync } from "node:zlib";

const latin = (s: string): Buffer => Buffer.from(s, "latin1");
/** PDF 文本串：UTF-16BE 十六进制，任何字符都安全。 */
const hex = (s: string): string => `<FEFF${[...Buffer.from(s, "utf16le").swap16()].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}>`;
const xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const RDF = (record: string): string => `<rdf:Description rdf:about="" xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/"><TC260:AIGC>${xml(record)}</TC260:AIGC></rdf:Description>`;

export function markPdf(pdf: Buffer, record: string): Buffer {
  const s = pdf.toString("latin1");
  const prev = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s.slice(-64))?.[1]);
  const bad = (why: string): Error => new Error(why);
  if (!Number.isInteger(prev) || !/^\d+ 0 obj/.test(s.slice(prev, prev + 20))) throw bad("pdf_layout");
  /** 对象在文件里的位置（交叉引用流读出来之后才可用）。 */
  let at0: (n: number) => number = () => {
    throw bad("pdf_stream");
  };
  /** 对象的字典内容（不含外层 << >>）与流；对象之外的写法一律不认。 */
  const read = (off: number, n: number | null): { dict: string; stream: Buffer | null } => {
    const head = /^(\d+) 0 obj\s*<</.exec(s.slice(off, off + 40));
    if (!head || (n !== null && Number(head[1]) !== n)) throw bad("pdf_object");
    let depth = 1;
    let i = off + head[0].length;
    const from = i;
    for (; depth > 0; i++) {
      if (i >= s.length) throw bad("pdf_object");
      if (s[i] === "(") {
        // 文本串里可能有任何字符，整段跳过
        for (let d = 1; d > 0; ) {
          i++;
          if (i >= s.length) throw bad("pdf_object");
          if (s[i] === "\\") i++;
          else if (s[i] === "(") d++;
          else if (s[i] === ")") d--;
        }
      } else if (s.startsWith("<<", i)) (depth++, i++);
      else if (s.startsWith(">>", i)) (depth--, i++);
    }
    const dict = s.slice(from, i - 2);
    const st = /^\s*stream\r?\n/.exec(s.slice(i, i + 20));
    if (!st) return { dict, stream: null };
    const at = i + st[0].length;
    const l = /\/Length (\d+)( 0 R)?/.exec(dict);
    // 长度可以另存成一个只有数字的对象
    const len = l?.[2] ? Number(/^\d+ 0 obj\s+(\d+)\s+endobj/.exec(s.slice(at0(Number(l[1])), at0(Number(l[1])) + 60))?.[1]) : Number(l?.[1]);
    if (!Number.isInteger(len)) throw bad("pdf_stream");
    const raw = pdf.subarray(at, at + len);
    if (/\/DecodeParms/.test(dict)) throw bad("pdf_stream");
    return { dict, stream: /\/Filter\s*\/FlateDecode/.test(dict) ? inflateSync(raw) : /\/Filter/.test(dict) ? null : raw };
  };
  const x = read(prev, null);
  const num = (k: string): number => Number(new RegExp(`/${k} (\\d+)`).exec(x.dict)?.[1]);
  const [size, root, info] = [num("Size"), num("Root"), num("Info")];
  const w = /\/W \[\s*(\d+) (\d+) (\d+)\s*\]/.exec(x.dict)?.slice(1).map(Number);
  if (!/\/Type\s*\/XRef/.test(x.dict) || !x.stream || !w || ![size, root, info].every(Number.isInteger) || !new RegExp(`/Index \\[\\s*0 ${size}\\s*\\]`).test(x.dict)) throw bad("pdf_layout");
  const table = x.stream;
  at0 = (n) => {
    const row = n * (w[0]! + w[1]! + w[2]!);
    if (row + w[0]! + w[1]! > table.length || table.readUIntBE(row, w[0]!) !== 1) throw bad("pdf_object");
    return table.readUIntBE(row + w[0]!, w[1]!);
  };
  const obj = (n: number): ReturnType<typeof read> => read(at0(n), n);
  const catalog = obj(root).dict;
  const infoDict = obj(info).dict;
  if (/\/AIGC\b/.test(infoDict)) throw bad("pdf_marked");
  const metaNo = Number(/\/Metadata (\d+) 0 R/.exec(catalog)?.[1]);
  const objs: [number, Buffer][] = [[info, latin(`<<${infoDict}\n/AIGC ${hex(record)}>>`)]];
  let meta: Buffer;
  if (Number.isInteger(metaNo)) {
    const was = obj(metaNo).stream?.toString("utf8") ?? "";
    const end = was.lastIndexOf("</rdf:RDF>");
    if (end < 0) throw bad("pdf_metadata");
    meta = Buffer.from(was.slice(0, end) + RDF(record) + was.slice(end), "utf8");
  } else {
    meta = Buffer.from(`<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${RDF(record)}</rdf:RDF></x:xmpmeta>\n<?xpacket end="r"?>`, "utf8");
    objs.push([root, latin(`<<${catalog}\n/Metadata ${size} 0 R>>`)]);
  }
  const at = Number.isInteger(metaNo) ? metaNo : size;
  objs.push([at, Buffer.concat([latin(`<</Type /Metadata /Subtype /XML /Length ${meta.length}>> stream\n`), meta, latin("\nendstream")])]);
  objs.sort((a, b) => a[0] - b[0]);
  const xrefNo = at === size ? size + 1 : size;
  const out: Buffer[] = [pdf, latin("\n")];
  let off = pdf.length + 1;
  const rows: Buffer[] = [];
  const add = (n: number, body: Buffer): void => {
    const row = Buffer.alloc(7);
    row[0] = 1;
    row.writeUInt32BE(off, 1);
    rows.push(row);
    const b = Buffer.concat([latin(`${n} 0 obj\n`), body, latin("\nendobj\n")]);
    out.push(b);
    off += b.length;
  };
  for (const [n, body] of objs) add(n, body);
  const start = off;
  const self = Buffer.alloc(7);
  self[0] = 1;
  self.writeUInt32BE(start, 1);
  const data = Buffer.concat([...rows, self]);
  const index = [...objs.map(([n]) => n), xrefNo].map((n) => `${n} 1`).join(" ");
  out.push(latin(`${xrefNo} 0 obj\n<</Type /XRef /Size ${xrefNo + 1} /Root ${root} 0 R /Info ${info} 0 R /Prev ${prev} /W [1 4 2] /Index [${index}] /Length ${data.length}>> stream\n`), data, latin(`\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`));
  return Buffer.concat(out);
}
