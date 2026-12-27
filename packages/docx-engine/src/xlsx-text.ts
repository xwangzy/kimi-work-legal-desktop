/** Excel → 文字：材料导入、引文核对与独立复核用。版面预览与导出 PDF 走 ONLYOFFICE（packages/office）。 */
import { unescapeXml } from "./textmap.ts";
import { readZipSelected } from "./zip.ts";

function colIndex(ref: string): number {
  const letters = /^([A-Z]+)/.exec(ref)?.[1] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 工作簿关系：r:id → 表文件路径（相对 xl/，或以 / 开头的包内绝对路径）。 */
function relTargets(rels: string): Map<string, string> {
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]*)"/.exec(m[1]!)?.[1];
    const t = /\bTarget="([^"]*)"/.exec(m[1]!)?.[1];
    if (id && t) target.set(id, t.startsWith("/") ? t.slice(1) : `xl/${t.replace(/^\.\//, "")}`);
  }
  return target;
}

/** Excel 文字里的 _xHHHH_ 转义（如 _x000D_ 回车）。 */
const xmlText = (s: string) => unescapeXml(s).replace(/_x([0-9A-Fa-f]{4})_/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
const tTexts = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)].map((t) => xmlText(t[1] ?? "")).join("");

/** 共享字符串：拼音注音（<rPh>）不算正文。 */
function sharedStrings(sst: string | undefined): string[] {
  if (!sst) return [];
  return [...sst.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((si) => tTexts((si[1] ?? "").replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")));
}

type FmtKind = "date" | "datetime" | "time" | "elapsed" | null;

/**
 * Excel 内置数字格式编号的类别：14–17 日期、22 日期时间、18–21 与 45、47 时间、46 累计时长（[h]:mm:ss）；
 * 27–36、50–58 是中日韩区域的内置日期格式（如 yyyy"年"m"月"d"日"）。其余（含 0–13 数值、货币、百分比）都不是日期。
 */
function builtinKind(id: number): FmtKind {
  if (id >= 14 && id <= 17) return "date";
  if (id === 22) return "datetime";
  if ((id >= 18 && id <= 21) || id === 45 || id === 47) return "time";
  if (id === 46) return "elapsed";
  if ((id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return "date";
  return null;
}

/**
 * 自定义格式的类别（复核 R2B-28：原判定把 [Red] 里的 d、[DBNum2] 里的 D 当成日期占位，金额被改写成日期）：
 * 只看第一段（正数段）；先去掉引号里的文字、反斜杠转义、方括号段（颜色、区域、DBNum；[h]/[m]/[s] 记为累计时长）、_x 与 *x 填充；
 * 含数字占位 0 # ? 的一律不是日期；y、d 是日期，m 与 h、s 相邻时是分钟、否则是月份。
 */
export function customFmtKind(code: string): FmtKind {
  let elapsed = false;
  const s = (code.split(";")[0] ?? "")
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, (m) => {
      const e = /^\[(h+|m+|s+)\]$/i.test(m);
      if (e) elapsed = true;
      return e ? "h" : "";
    })
    .replace(/[_*]./g, "");
  if (/[0#?]/.test(s)) return null;
  const withoutMinutes = s.replace(/h+[^a-z]*m+|m+[^a-z]*s+/gi, "hh");
  const date = /[yd]/i.test(s) || /m/i.test(withoutMinutes);
  const time = /[hs]/i.test(s) || /AM\/PM|A\/P|上午\/下午/i.test(s);
  if (elapsed) return "elapsed";
  if (date && time) return "datetime";
  if (date) return "date";
  if (time) return "time";
  return null;
}

/** 序列号 → ISO 日期 / 时间（1900 日期系统；1904 日期系统的工作簿由调用方先加 1462 天）。 */
function excelDate(serial: number, kind: Exclude<FmtKind, null>): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null;
  const hms = (frac: number, total = false) => {
    const sec = Math.round(frac * 86400);
    const h = total ? Math.floor(sec / 3600) : Math.floor(sec / 3600) % 24;
    const mm = Math.floor((sec % 3600) / 60);
    const ss = sec % 60;
    return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}${ss ? `:${String(ss).padStart(2, "0")}` : ""}`;
  };
  if (kind === "elapsed") return hms(serial, true);
  if (kind === "time") return hms(serial % 1);
  if (serial < 1) return null;
  const iso = new Date(Math.round((serial - 25569) * 86400_000)).toISOString();
  return kind === "datetime" && serial % 1 !== 0 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

/** 单元格样式序号 → 日期类别，与工作簿是否用 1904 日期系统。 */
function dateStyles(styles: string, wb: string): { xfKind: FmtKind[]; date1904: boolean } {
  // cellXfs 的第 i 个 xf 的 numFmtId → 类别（内置编号查表；自定义格式按 customFmtKind 判定，自定义优先）
  const customKind = new Map<number, FmtKind>();
  for (const m of styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) customKind.set(Number(m[1]), customFmtKind(unescapeXml(m[2]!)));
  const xfKind: FmtKind[] = [];
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  for (const m of cellXfs.matchAll(/<xf\b([^>]*)/g)) {
    const id = Number(/numFmtId="(\d+)"/.exec(m[1]!)?.[1] ?? 0);
    xfKind.push(customKind.has(id) ? customKind.get(id)! : builtinKind(id));
  }
  // 1904 日期系统（Mac 旧工作簿）：序列号比 1900 系统小 1462 天
  return { xfKind, date1904: /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb) };
}

/** 数值单元格按样式转成日期 / 时间；不是日期格或转不了返回 null。 */
function cellDate(v: string, styleIndex: string | undefined, ds: { xfKind: FmtKind[]; date1904: boolean }): string | null {
  const kind = styleIndex !== undefined ? (ds.xfKind[Number(styleIndex)] ?? null) : null;
  if (!kind) return null;
  return excelDate(Number(v) + (ds.date1904 && kind !== "time" && kind !== "elapsed" ? 1462 : 0), kind);
}

/**
 * XLSX → 纯文字（第 13 批：材料导入，评审 Z1——选择对话框允许 xlsx，解析却不支持）：每个表以“【表名】”开头，
 * 每行单元格以制表符分隔；只取值（不算公式），共享字符串与内联字符串都认。上限：50 个表、每表 20,000 行、每行 200 列、总计 200 万字，
 * 超出即截断并返回 truncated（导入页如实提示）。
 * 复核处置（B13-O01/O02）：只解压工作簿、关系、共享字符串、样式与各表（图片等不解压，每个条目以声明大小为解压上限）；
 * 表名经 workbook.xml.rels 对应到表文件（调整过顺序的工作簿也不会对错）；日期格式的数值转成日期（转不了的保留数字并记 dates_raw）。
 */
/** 数值单元格的文字：超过 15 位有效数字的二进制尾差按 Excel 的显示精度去掉（"202312345678.39999" → "202312345678.4"）；整数、普通小数原样。纯函数。 */
export function excelNumberText(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n) || !/[.eE]/.test(v)) return v;
  return String(Number(n.toPrecision(15)));
}

/**
 * 每张表用到的几列各多宽（像素，按工作簿里的顺序）：在窄栏里预览时照它缩小，免得最右边的金额列看不见（V57 第四轮界面评审必改 5）。
 * 列宽单位是“几个数字宽”，按默认字体一个数字 7 像素、左右各留一点折算；隐藏的列不算。
 */
export function xlsxSheetWidths(xlsx: Buffer): number[][] {
  const files = readZipSelected(xlsx, (n) => n === "xl/workbook.xml" || n === "xl/_rels/workbook.xml.rels" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const target = relTargets(files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "");
  return [...(files.get("xl/workbook.xml")?.toString("utf8") ?? "").matchAll(/<sheet\b([^>]*)\/?>/g)].map((m, i) => {
    const rid = /\br:id="([^"]*)"/.exec(m[1]!)?.[1];
    const xml = files.get((rid && target.get(rid)) || `xl/worksheets/sheet${i + 1}.xml`)?.toString("utf8") ?? "";
    let last = -1;
    for (const c of xml.matchAll(/<c\b[^>]*?\br="([A-Z]{1,3})\d+"[^>]*?>\s*<(?:v|is|f)\b/g)) last = Math.max(last, colIndex(c[1]!));
    if (last < 0) return [];
    const attr = (s: string, k: string): number => Number(new RegExp(`\\b${k}="([\\d.]+)"`).exec(s)?.[1] ?? NaN);
    const px = (chars: number): number => Math.round(chars * 7) + 5;
    const base = attr(/<sheetFormatPr\b[^>]*>/.exec(xml)?.[0] ?? "", "defaultColWidth");
    const cols = [...xml.matchAll(/<col\b[^>]*>/g)].map((c) => ({ min: attr(c[0], "min") - 1, max: attr(c[0], "max") - 1, w: /\bhidden="(?:1|true)"/.test(c[0]) ? 0 : px(attr(c[0], "width") || 8.43) }));
    return Array.from({ length: Math.min(last, 199) + 1 }, (_, k) => cols.find((c) => k >= c.min && k <= c.max)?.w ?? px(base || 8.43));
  });
}

/** 工作簿的各张表（经 rels 对应到表文件）、共享字符串与日期样式；图片等不解压。 */
function workbook(xlsx: Buffer): { files: Map<string, Buffer>; shared: string[]; ds: { xfKind: FmtKind[]; date1904: boolean }; sheets: { name: string; file: string }[] } {
  const files = readZipSelected(xlsx, (n) => n === "xl/workbook.xml" || n === "xl/_rels/workbook.xml.rels" || n === "xl/sharedStrings.xml" || n === "xl/styles.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const target = relTargets(files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "");
  const wb = files.get("xl/workbook.xml")?.toString("utf8") ?? "";
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m, i) => {
    const rid = /\br:id="([^"]*)"/.exec(m[1]!)?.[1];
    return { name: unescapeXml(/\bname="([^"]*)"/.exec(m[1]!)?.[1] ?? `表${i + 1}`), file: (rid && target.get(rid)) || `xl/worksheets/sheet${i + 1}.xml` };
  });
  return { files, shared: sharedStrings(files.get("xl/sharedStrings.xml")?.toString("utf8")), ds: dateStyles(files.get("xl/styles.xml")?.toString("utf8") ?? "", wb), sheets };
}

/** 逐格读一份现成的表格（给就地改格子用，xlsx-patch.ts）：行列位置照工作表的编号；读不准的返回 null。 */
export function xlsxCells(xlsx: Buffer): { name: string; file: string; xml: string; rows: (string | number | null)[][]; /** 公式格：编号→公式文字；共用公式往下拖的几格写“共用 N” */ formulas: Map<string, string>; dates: Set<string>; /** 这个样式编号显示成日期 */ dateStyle: (s: string | undefined) => boolean }[] | null {
  let w: ReturnType<typeof workbook>;
  try {
    w = workbook(xlsx);
  } catch {
    return null;
  }
  const out: NonNullable<ReturnType<typeof xlsxCells>> = [];
  for (const sh of w.sheets) {
    const xml = w.files.get(sh.file)?.toString("utf8");
    if (xml === undefined || w.ds.date1904) return null;
    const rows: (string | number | null)[][] = [];
    const [formulas, dates] = [new Map<string, string>(), new Set<string>()];
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const [attrs, inner] = [c[1]!, c[2] ?? ""];
      const ref = /\br="([A-Z]+)(\d+)"/.exec(attrs);
      if (!ref) return null;
      const [r, ci] = [Number(ref[2]) - 1, colIndex(ref[1]!)];
      if (r > 20_000 || ci > 200) return null;
      const t = /\bt="([^"]*)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val: string | number | null = null;
      const f = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner);
      if (f) formulas.set(`${ref[1]}${ref[2]}`, xmlText(f[2] ?? "").trim() || `共用 ${/\bsi="(\d+)"/.exec(f[1]!)?.[1] ?? ""}`);
      if (t === "s") val = w.shared[Number(v ?? -1)] ?? null;
      else if (t === "inlineStr") val = tTexts(inner);
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined && (t === undefined || t === "n")) {
        const d = cellDate(v, /\bs="(\d+)"/.exec(attrs)?.[1], w.ds);
        if (d) dates.add(`${ref[1]}${ref[2]}`);
        val = d ?? Number(excelNumberText(v));
      } else if (v !== undefined) val = xmlText(v);
      while (rows.length <= r) rows.push([]);
      const row = rows[r]!;
      while (row.length <= ci) row.push(null);
      row[ci] = val === "" ? null : val;
    }
    // 末尾只有底色、没有内容的行不算
    while (rows.length > 0 && rows.at(-1)!.every((x) => x === null)) rows.pop();
    out.push({ ...sh, xml, rows, formulas, dates, dateStyle: (s) => s !== undefined && /^date/.test(w.ds.xfKind[Number(s)] ?? "") });
  }
  return out;
}

/**
 * rowNumbers（第 78 批盲评 T2）：每行前写工作表自己的行号“[行12]”。材料文字原先不带行号、空行又不输出，
 * 模型数行数写出的“关联交易清单第 3—20 行”整体错一行（原表第 2—19 行），律师按行号回查找错行。只用于材料解析；
 * 核对成果文件（引文核对、独立复核）不加，免得行号混进比对文字。
 */
export function xlsxToText(xlsx: Buffer, o: { rowNumbers?: boolean } = {}): { text: string; sheets: number; truncated: boolean; dates_raw?: boolean } {
  const { files, shared, ds, sheets } = workbook(xlsx);
  const MAX_SHEETS = 50, MAX_ROWS = 20_000, MAX_COLS = 200, MAX_CHARS = 2_000_000;
  let truncated = sheets.length > MAX_SHEETS;
  let datesRaw = false;
  const out: string[] = [];
  let chars = 0;
  for (const sh of sheets.slice(0, MAX_SHEETS)) {
    if (chars >= MAX_CHARS) {
      truncated = true;
      break;
    }
    const xml = files.get(sh.file)?.toString("utf8");
    if (xml === undefined) continue;
    out.push(`【${sh.name}】`);
    const rowRe = /<row\b[^>]*\/>|<row\b[\s\S]*?<\/row>/g;
    let rows = 0;
    for (let m = rowRe.exec(xml); m; m = rowRe.exec(xml)) {
      const rowNo = Number(/^<row\b[^>]*?\br="(\d+)"/.exec(m[0])?.[1] ?? 0) || rows + 1;
      if (++rows > MAX_ROWS) {
        truncated = true;
        break;
      }
      const cells: string[] = [];
      for (const c of m[0].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1]!;
        const inner = c[2] ?? "";
        const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const ci = ref ? colIndex(ref) : cells.length;
        if (ci >= MAX_COLS) {
          truncated = true;
          continue;
        }
        const t = /t="([^"]*)"/.exec(attrs)?.[1];
        let v = "";
        if (t === "s") v = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? -1)] ?? "";
        else if (t === "inlineStr") v = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => unescapeXml(x[1]!)).join("");
        else {
          v = unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "");
          const si = /\bs="(\d+)"/.exec(attrs)?.[1];
          if (v && (t === undefined || t === "n") && si !== undefined && ds.xfKind[Number(si)]) {
            const d = cellDate(v, si, ds);
            if (d) v = d;
            else datesRaw = true;
          }
          // 数值按 Excel 的显示精度（15 位有效数字）转文字（第 78 批盲评 T2：长数字（如专利申请号）202312345678.4 存成 202312345678.39999，
          // 原样读出后尽调报告把它写成另一个申请号）
          else if (v && (t === undefined || t === "n")) v = excelNumberText(v);
        }
        while (cells.length < ci) cells.push("");
        cells[ci] = v.replace(/[\t\r\n]+/g, " ");
      }
      const body = cells.join("\t").replace(/\t+$/, "");
      if (!body) continue;
      const line = o.rowNumbers ? `[行${rowNo}]\t${body}` : body;
      out.push(line);
      chars += line.length + 1;
      if (chars >= MAX_CHARS) {
        truncated = true;
        break;
      }
    }
  }
  return { text: out.join("\n").slice(0, MAX_CHARS), sheets: Math.min(sheets.length, MAX_SHEETS), truncated, ...(datesRaw ? { dates_raw: true } : {}) };
}
