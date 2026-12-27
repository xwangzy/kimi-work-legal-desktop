/**
 * 问答与答复摘要用的轻量 Markdown 分块（第 71 批第二轮从 components/Markdown.tsx 抽出补用例）。纯函数。
 *
 * 第 71 批第二轮（区域 2）：有序列表编号全是“1.”——模型常在列表项之间空一行（宽松列表），原先空行就把列表拆成几个，各自从 1 起编；
 * 现在空行后面紧跟的仍是有序列表项就接着算同一个列表，并保留原文的起始编号（`start`）：流式分块时半截文字里的列表、
 * 或正文被段落隔开后从“3.”接着写的列表，都按原文编号显示，不再重置成 1。
 *
 * V56：列表项下缩进的内容（下一级列表、补充段落）归到这一项里（kids，与 items 同序），原先会被拆成并列的列表。
 */
export type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "ul"; items: string[]; kids?: (Block[] | undefined)[] }
  | { t: "ol"; items: string[]; start: number; kids?: (Block[] | undefined)[] }
  | { t: "quote"; text: string }
  | { t: "code"; text: string }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "hr" };

/** 有序列表项：“1. ”“2) ”或中文“1、”（“3.5 万元”这种小数不算）。 */
const OL = /^\s*(\d+)(?:[.)](?!\d)|、)\s*/;
const UL = /^\s*[-*+]\s+/;
const indentOf = (l: string): number => /^\s*/.exec(l.replace(/\t/g, "    "))![0].length;

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) buf.push(lines[i++]!);
      i++;
      out.push({ t: "code", text: buf.join("\n") });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push({ t: "h", level: h[1]!.length, text: h[2]! });
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]!)) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      out.push({ t: "table", head, rows });
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) buf.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      out.push({ t: "quote", text: buf.join("\n") });
      continue;
    }
    const ul = UL.test(line);
    const olm = ul ? null : OL.exec(line);
    if (ul || olm) {
      const mark = ul ? UL : OL;
      const own = indentOf(line);
      const items: string[] = [];
      const kids: (Block[] | undefined)[] = [];
      while (i < lines.length) {
        // 同级或更浅的列表项：接着算这个列表
        if (mark.test(lines[i]!) && indentOf(lines[i]!) <= own + 1) {
          items.push(lines[i++]!.replace(mark, ""));
          kids.push(undefined);
          continue;
        }
        // 缩进比这一项深的：这一项里的下级内容
        const sub: string[] = [];
        while (i < lines.length && (indentOf(lines[i]!) > own + 1 || (lines[i]!.trim() === "" && sub.length > 0))) sub.push(lines[i++]!);
        while (sub.length > 0 && sub.at(-1)!.trim() === "") {
          sub.pop();
          i--;
        }
        if (sub.length > 0) {
          const cut = Math.min(...sub.filter((l) => l.trim() !== "").map(indentOf));
          const text = sub.map((l) => l.replace(/\t/g, "    ").slice(cut)).join("\n");
          kids[kids.length - 1] = [...(kids.at(-1) ?? []), ...parseBlocks(text)];
          continue;
        }
        // 宽松列表：中间隔着空行，下一行是同级列表项或这一项的下级内容的，接着算同一个列表
        let j = i;
        while (j < lines.length && lines[j]!.trim() === "") j++;
        if (j > i && j < lines.length && ((mark.test(lines[j]!) && indentOf(lines[j]!) <= own + 1) || indentOf(lines[j]!) > own + 1)) {
          i = j;
          continue;
        }
        break;
      }
      const nested = kids.some(Boolean) ? { kids } : {};
      out.push(olm ? { t: "ol", items, start: Number(olm[1]) || 1, ...nested } : { t: "ul", items, ...nested });
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    const buf: string[] = [];
    // 段落遇到列表项就断开（原先有序列表项会被并进上一段）
    while (i < lines.length && lines[i]!.trim() !== "" && !/^(#{1,6})\s+|^\s*```|^\s*>\s?/.test(lines[i]!) && !UL.test(lines[i]!) && !(buf.length > 0 && OL.test(lines[i]!))) buf.push(lines[i++]!);
    out.push({ t: "p", text: buf.join("\n") });
  }
  return out;
}

