/** PDF 的生成内容标识：原文件不动、末尾追加；引擎写出的那种结构才认，认不出就抛错。真实引擎的成品见 kernel 的 v57-pdf-export。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { markPdf } from "../src/index.ts";

/** 照引擎的写法拼一份最小的 PDF：交叉引用流、流长度另存一个对象、带 XMP。 */
function tiny(o: { meta?: boolean; title?: string } = {}): Buffer {
  const meta = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"></rdf:RDF></x:xmpmeta><?xpacket end="r"?>`;
  const z = deflateSync(Buffer.from(meta));
  const bodies: Buffer[] = [
    Buffer.from(`<</Type /Catalog /Pages 2 0 R${o.meta === false ? "" : " /Metadata 4 0 R"}>>`),
    Buffer.from("<</Type /Pages /Kids [] /Count 0>>"),
    Buffer.from(`<</Title (${o.title ?? "a \\) b >> c"}) /Producer (x)>>`),
    Buffer.concat([Buffer.from("<</Type /Metadata /Subtype /XML /Filter /FlateDecode /Length 5 0 R>> stream\n"), z, Buffer.from("\nendstream")]),
    Buffer.from(String(z.length)),
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-2.0\n")];
  const at: number[] = [];
  let off = parts[0]!.length;
  bodies.forEach((b, i) => {
    at.push(off);
    const x = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), b, Buffer.from("\nendobj\n")]);
    parts.push(x);
    off += x.length;
  });
  const rows = Buffer.alloc(7 * 7);
  [...at, off].forEach((p, i) => {
    rows[(i + 1) * 7] = 1;
    rows.writeUInt32BE(p, (i + 1) * 7 + 1);
  });
  const x = deflateSync(rows);
  parts.push(Buffer.from(`6 0 obj\n<</Type /XRef /Size 7 /Root 1 0 R /Info 3 0 R /W [1 4 2] /Index [0 7] /Filter /FlateDecode /Length ${x.length}>> stream\n`), x, Buffer.from(`\nendstream\nendobj\nstartxref\n${off}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const RECORD = '{"Label":"1","ContentProducer":"虚构服务"}';

test("原文件一个字节不动，文件信息与 XMP 各写一份；标题里的括号、尖括号不会读错", () => {
  const pdf = tiny();
  const out = markPdf(pdf, RECORD);
  assert.ok(out.subarray(0, pdf.length).equals(pdf));
  const tail = out.subarray(pdf.length).toString("utf8");
  assert.ok(tail.includes(`<TC260:AIGC>${RECORD.replaceAll('"', "&quot;")}</TC260:AIGC>`));
  assert.match(tail, /3 0 obj\n<<\/Title \(a \\\) b >> c\) \/Producer \(x\)\n\/AIGC <FEFF[0-9A-F]+>>>/);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(out.toString("latin1"))![1]);
  assert.match(out.subarray(start, start + 200).toString("latin1"), new RegExp(`^\\d+ 0 obj\\n<</Type /XRef .*/Prev ${pdf.toString("latin1").match(/startxref\n(\d+)/)![1]} `));
});

test("没有 XMP 的补一份；写过标识的、结构认不出的都抛错，不悄悄放过", () => {
  assert.match(markPdf(tiny({ meta: false }), RECORD).toString("utf8"), /\/Metadata \d+ 0 R/);
  assert.throws(() => markPdf(markPdf(tiny(), RECORD), RECORD));
  assert.throws(() => markPdf(Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 1\ntrailer\n<<>>\nstartxref\n30\n%%EOF\n"), RECORD), /pdf_layout/);
  assert.throws(() => markPdf(Buffer.from("不是 PDF"), RECORD), /pdf_layout/);
});
