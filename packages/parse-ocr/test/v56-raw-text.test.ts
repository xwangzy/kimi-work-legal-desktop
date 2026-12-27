/** V56 第八轮安全评审（D-597）：折行的证件号、电话不在解析时接回去——律师看到的、引用核对用的，都是材料原样。号码为虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfText } from "../src/pdf-text.ts";

/** 一页、几行英文数字的最小 PDF。 */
function pdf(lines: readonly string[]): Buffer {
  const stream = `BT /F1 12 Tf 14 TL 72 760 Td ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

test("折行的号码：抽出来仍是两行，数字不挪、不接", async () => {
  const lines = ["No Name ID Tel", "1 Wang 1101011990030 139123456", "76632 78", "2 Li 320501198506123417 13800001111"];
  const text = (await extractPdfText(pdf(lines))).pages[0]!.text;
  assert.deepEqual(text.split("\n").map((l) => l.trim()).filter(Boolean), lines);
});
