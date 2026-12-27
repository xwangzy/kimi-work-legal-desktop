/**
 * 在一份现成的表格上就地改几格、末尾加几行（V57 第八轮界面评审必改 2 的同类问题）。
 *
 * 律师在编辑器里改过的表带着他自己的列宽、底色、公式、合并格；助手再改时不能照读到的字重做一份，只换点到的那几格的内容，
 * 别的一个字节不动。读不准的（行没有编号、带密码、宏表）返回 null，由调用方如实退回。
 */
import { escapeXml, unescapeXml } from "./textmap.ts";
import { readZipEntries, writeZip } from "./zip.ts";
import { colName, excelSerial } from "./xlsx.ts";
import { xlsxCells } from "./xlsx-text.ts";

export type SheetCell = string | number | null;
export interface OpenedSheet {
  name: string;
  /** rows[0] 是工作表第 1 行；日期格读成“2026-12-25”，其余数字是数字 */
  rows: SheetCell[][];
  /** 公式格（“B7”）和它的公式 */
  formulas: Map<string, string>;
  /** 日期格 */
  dates: Set<string>;
  /** 合并格里看不见内容的那些格 */
  covered: Set<string>;
  /** 这一格显示成日期（空着的看它自己的格式，没有这一格的看上一行）。 */
  isDate: (row: number, col: number) => boolean;
  /** 有公式（哪张表的都算）用到这一格：改了它，算出来的数就旧了 */
  feeds: (row: number, col: number) => boolean;
  /** 有公式用到这张表 */
  fed: boolean;
}
export interface CellPatch {
  sheet: string;
  /** 第几行、第几列（都从 0 起） */
  row: number;
  col: number;
  value: SheetCell;
}

const at = (ref: string): { row: number; col: number } => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  let c = 0;
  for (const ch of m[1]!) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: c - 1 };
};

interface Area {
  sheet: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}
const col = (s: string): number => at(`${s}1`).col;
/**
 * 工作簿里的公式各用到哪些格。认得出的只有直接写明的格子、区域、整列整行；写了名称、INDIRECT、OFFSET、表格结构引用的认不准，
 * 返回 null：当作每一格都用到，宁可退回给律师改，不能改了数字、合计还是旧的（架构第十七轮 N1）。
 */
function formulaAreas(sheets: readonly { name: string; xml: string }[]): Area[] | null {
  const out: Area[] = [];
  for (const sh of sheets) {
    for (const f of sh.xml.matchAll(/<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/g)) {
      const text = unescapeXml(f[2] ?? "").replace(/"[^"]*"/g, '""');
      // 共用公式往下拖的几格不写公式文字，跟着头一格算
      if (!text.trim()) continue;
      const span = /\bref="([A-Z]+\d+)(?::([A-Z]+\d+))?"/.exec(f[1]!);
      const [a, b] = span ? [at(span[1]!), at(span[2] ?? span[1]!)] : [{ row: 0, col: 0 }, { row: 0, col: 0 }];
      const [dr, dc] = /t="shared"/.test(f[1]!) ? [b.row - a.row, b.col - a.col] : [0, 0];
      if (/\b(?:INDIRECT|OFFSET)\s*\(/i.test(text)) return null;
      const rest = text.replace(/(?:('(?:[^']|'')+'|[^\s'"!()+\-*\/^&=<>,;:{}]+)!)?(?:\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?|\$?([A-Z]{1,3}):\$?([A-Z]{1,3})|\$?(\d+):\$?(\d+))(?![\w(])/g, (_m, s, c1, r1, c2, r2, wc1, wc2, wr1, wr2) => {
        const sheet = s ? String(s).replace(/^'|'$/g, "").replace(/''/g, "'") : sh.name;
        if (wc1) out.push({ sheet, r1: 0, r2: Infinity, c1: col(wc1), c2: col(wc2) + dc });
        else if (wr1) out.push({ sheet, r1: Number(wr1) - 1, r2: Number(wr2) - 1 + dr, c1: 0, c2: Infinity });
        else out.push({ sheet, r1: Number(r1) - 1, r2: Number(r2 ?? r1) - 1 + dr, c1: col(c1), c2: col(c2 ?? c1) + dc });
        return "";
      });
      if (/[A-Za-z_一-龥]/.test(rest.replace(/(?:_xlfn\.|_xlws\.)*[A-Z][A-Z0-9.]*\s*\(/gi, "").replace(/\b(?:TRUE|FALSE)\b/gi, "").replace(/\d+(?:\.\d+)?E[+-]?\d+/gi, ""))) return null;
    }
  }
  return out;
}

export function openXlsx(xlsx: Buffer): OpenedSheet[] | null {
  const read = xlsxCells(xlsx);
  if (!read || read.length === 0) return null;
  const areas = formulaAreas(read);
  return read.map((s) => {
    const mine = areas?.filter((a) => a.sheet.toLowerCase() === s.name.toLowerCase());
    const styles = new Map<string, string | undefined>();
    for (const c of s.xml.matchAll(CELL)) {
      const ref = attr(c[1]!, "r");
      if (ref) styles.set(ref, attr(c[1]!, "s"));
    }
    const isDate = (row: number, c: number): boolean => {
      for (let r = row; r >= Math.max(0, row - 50); r--) if (styles.has(`${colName(c)}${r + 1}`)) return s.dateStyle(styles.get(`${colName(c)}${r + 1}`));
      return false;
    };
    const covered = new Set<string>();
    for (const m of s.xml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
      const [a, b] = [at(m[1]!), at(m[2]!)];
      for (let r = a.row; r <= Math.min(b.row, a.row + 5000); r++) for (let c = a.col; c <= Math.min(b.col, a.col + 200); c++) if (r !== a.row || c !== a.col) covered.add(`${colName(c)}${r + 1}`);
    }
    return { name: s.name, rows: s.rows, formulas: s.formulas, dates: s.dates, covered, isDate, feeds: (r, c) => !mine || mine.some((a) => r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2), fed: !mine || mine.length > 0 };
  });
}

const ROW = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
const CELL = /<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g;
const attr = (s: string, k: string): string | undefined => new RegExp(`\\b${k}="([^"]*)"`).exec(s)?.[1];

function cellXml(ref: string, style: string | undefined, v: SheetCell, isDate: boolean): string {
  const s = style === undefined ? "" : ` s="${style}"`;
  if (v === null || v === "") return `<c r="${ref}"${s}/>`;
  if (typeof v === "number") return `<c r="${ref}"${s}><v>${v}</v></c>`;
  if (isDate && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(excelSerial(v))) return `<c r="${ref}"${s}><v>${excelSerial(v)}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`;
}

function patchSheet(xml: string, patches: readonly CellPatch[], isDate: (style: string | undefined) => boolean): string {
  const byRow = new Map<number, CellPatch[]>();
  for (const p of patches) byRow.set(p.row + 1, [...(byRow.get(p.row + 1) ?? []), p].sort((a, b) => a.col - b.col));
  const data = /<sheetData\b[^>]*?(?:\/>|>([\s\S]*)<\/sheetData>)/.exec(xml);
  if (!data) throw new Error("工作表里没有数据区");
  /** 每列上一行的样式：新加的一行照着它排 */
  const above = new Map<number, string>();
  const styled = (cells: string): void => {
    for (const c of cells.matchAll(CELL)) {
      const [ref, s] = [attr(c[1]!, "r"), attr(c[1]!, "s")];
      if (ref && s !== undefined) above.set(at(ref).col, s);
    }
  };
  let out = "";
  let last = 0;
  const fresh = (no: number, attrs = ""): string => {
    const cells = byRow.get(no)!.map((p) => cellXml(`${colName(p.col)}${no}`, above.get(p.col), p.value, isDate(above.get(p.col)))).join("");
    byRow.delete(no);
    return `<row r="${no}"${attrs}>${cells}</row>`;
  };
  for (const m of (data[1] ?? "").matchAll(ROW)) {
    const no = Number(attr(m[1]!, "r"));
    if (!(no > last)) throw new Error("行没有编号或次序不对");
    // 中间缺的行（空行常常不写出来）
    for (const k of [...byRow.keys()].filter((k) => k > last && k < no).sort((a, b) => a - b)) out += fresh(k);
    last = no;
    const mine = byRow.get(no);
    if (!mine) {
      out += m[0];
      styled(m[2] ?? "");
      continue;
    }
    const left = [...mine];
    let cells = "";
    for (const c of (m[2] ?? "").matchAll(CELL)) {
      const ref = attr(c[1]!, "r");
      if (!ref) throw new Error("格子没有编号");
      const { col } = at(ref);
      while (left[0] && left[0].col < col) {
        const p = left.shift()!;
        cells += cellXml(`${colName(p.col)}${no}`, above.get(p.col), p.value, isDate(above.get(p.col)));
      }
      if (left[0]?.col === col) cells += cellXml(ref, attr(c[1]!, "s"), left.shift()!.value, isDate(attr(c[1]!, "s")));
      else cells += c[0];
    }
    for (const p of left) cells += cellXml(`${colName(p.col)}${no}`, above.get(p.col), p.value, isDate(above.get(p.col)));
    byRow.delete(no);
    out += `<row${m[1]!.replace(/\s*\bspans="[^"]*"/, "")}>${cells}</row>`;
    styled(m[2] ?? "");
  }
  for (const k of [...byRow.keys()].sort((a, b) => a - b)) out += fresh(k);
  const head = xml.slice(0, data.index).replace(/<dimension\b[^>]*\/>/, "");
  return `${head}<sheetData>${out}</sheetData>${xml.slice(data.index + data[0].length)}`;
}

/** 就地改：只有点到的格子换了内容，样式照旧；新加的行照上一行排。改不了的抛错，由调用方退回。 */
export function patchXlsx(xlsx: Buffer, patches: readonly CellPatch[]): Buffer {
  const read = xlsxCells(xlsx);
  if (!read) throw new Error("读不出这份表格");
  const files = readZipEntries(xlsx);
  for (const s of read) {
    const mine = patches.filter((p) => p.sheet === s.name);
    if (mine.length === 0) continue;
    files.set(s.file, Buffer.from(patchSheet(files.get(s.file)!.toString("utf8"), mine, s.dateStyle), "utf8"));
  }
  return writeZip([...files].map(([name, data]) => ({ name, data })));
}
