/**
 * 表格的对外版（V56，D-530）：去掉批注（含新式讨论串）、共享修订记录、内部自定义属性、作者与公司；数据、公式、版式一概不动。
 * 隐藏的工作表、行、列不替人删，交给调用方拦下来。
 * 批注按关系类型、内容类型认，不只看文件名：不同软件写出来的位置和大小写都不一样。
 */
import { unescapeXml } from "./textmap.ts";
import { readZipEntries, writeZip } from "./zip.ts";

export interface SheetSanitizeResult {
  xlsx: Buffer;
  comments: number;
  hidden: string[];
  /** 里面有内容的隐藏行、隐藏列 */
  hiddenCells: { sheet: string; rows: number; cols: number }[];
  sheets: string[];
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescapeXml(m[1] ?? m[2] ?? "") : null;
};
const tags = (xml: string, name: string): string[] => xml.match(new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])[^>]*>`, "g")) ?? [];
const isOn = (v: string | null): boolean => v === "1" || v === "true";
const INTERNAL_REL = /\/(?:comments|threadedComments?|persons?|revisionHeaders|revisionLog|usernames|custom-properties)$/i;
const INTERNAL_TYPE = /(?:\.|\+|-)(?:comments|threadedcomments|person|revisionHeaders|revisionLog|userNames|custom-properties)\+xml$/i;

/** 关系文件里的一条指向哪个部件（不带开头的斜杠）；指向包外的返回 null。 */
function relTarget(relsName: string, tag: string): string | null {
  if (/^external$/i.test(attr(tag, "TargetMode") ?? "")) return null;
  const to = attr(tag, "Target") ?? "";
  return decodeURIComponent(new URL(to, `x://x/${relsName.replace(/_rels\/[^/]+$/, "")}`).pathname.slice(1));
}
const relsOf = (part: string): string => part.replace(/([^/]+)$/, "_rels/$1.rels");

function sheetsOf(files: Map<string, Buffer>): { name: string; file: string; hidden: boolean }[] {
  const wb = files.get("xl/workbook.xml")?.toString("utf8");
  if (wb === undefined) throw new Error("XLSX 缺少 xl/workbook.xml");
  const rels = tags(files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "", "Relationship");
  const list = tags(wb, "sheet").map((t, i) => {
    const rel = rels.find((r) => attr(r, "Id") === attr(t, "(?:\\w+:)?id"));
    return { name: attr(t, "name") ?? `表${i + 1}`, file: (rel && relTarget("xl/_rels/workbook.xml.rels", rel)) || `xl/worksheets/sheet${i + 1}.xml`, hidden: /^(?:hidden|veryHidden)$/i.test(attr(t, "state") ?? "") };
  });
  if (list.length === 0) throw new Error("XLSX 里读不出工作表");
  return list;
}

const colNo = (ref: string): number => [...(/^[A-Z]+/.exec(ref)?.[0] ?? "")].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);

/** 隐藏的行与列里，有内容的各有几行几列（空的隐藏行列不算）。 */
function hiddenIn(xml: string): { rows: number; cols: number } {
  const offCols = tags(xml, "col").filter((t) => isOn(attr(t, "hidden")) || Number(attr(t, "width") ?? 1) === 0).map((t) => [Number(attr(t, "min")), Number(attr(t, "max"))] as const);
  const offRow = tags(xml, "sheetFormatPr").some((t) => isOn(attr(t, "zeroHeight")));
  const cols = new Set<number>();
  let rows = 0;
  for (const r of xml.matchAll(/<(?:\w+:)?row(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const filled = [...(r[2] ?? "").matchAll(/<((?:\w+:)?c)(?=[\s/>])((?:[^>/]|\/(?!>))*)>([\s\S]*?)<\/\1>/g)].filter((c) => /<(?:\w+:)?(?:v|is|f)[\s>]/.test(c[3]!));
    if (filled.length === 0) continue;
    const own = attr(` ${r[1]}`, "hidden");
    if (own === null ? offRow : isOn(own)) rows++;
    else if (Number(attr(` ${r[1]}`, "ht") ?? 1) === 0) rows++;
    for (const c of filled) {
      const n = colNo(attr(` ${c[2]}`, "r") ?? "");
      if (offCols.some(([a, b]) => n >= a && n <= b)) cols.add(n);
    }
  }
  return { rows, cols: cols.size };
}

export function sanitizeXlsx(xlsx: Buffer): SheetSanitizeResult {
  const files = readZipEntries(xlsx);
  const sheets = sheetsOf(files);
  const hiddenCells = sheets.flatMap((s) => {
    const h = s.hidden ? { rows: 0, cols: 0 } : hiddenIn(files.get(s.file)?.toString("utf8") ?? "");
    return h.rows + h.cols > 0 ? [{ sheet: s.name, ...h }] : [];
  });

  const real = new Map([...files.keys()].map((n) => [n.toLowerCase(), n]));
  const gone = new Set<string>();
  const drop = (n: string | null): void => {
    const hit = n === null ? undefined : real.get(n.toLowerCase());
    if (hit && hit !== "xl/workbook.xml") gone.add(hit);
  };
  for (const n of files.keys()) if (/^xl\/(?:comments|threadedComments|persons|revisions)[^/]*(?:\/|\.xml$)/i.test(n) || /^docProps\/custom\.xml$/i.test(n)) gone.add(n);
  const typesName = real.get("[content_types].xml") ?? "[Content_Types].xml";
  const types = files.get(typesName)?.toString("utf8") ?? "";
  for (const t of tags(types, "Override")) if (INTERNAL_TYPE.test(attr(t, "ContentType") ?? "")) drop((attr(t, "PartName") ?? "").replace(/^\//, ""));
  for (const [n, d] of files)
    if (n.endsWith(".rels")) for (const t of tags(d.toString("utf8"), "Relationship")) if (INTERNAL_REL.test(attr(t, "Type") ?? "")) drop(relTarget(n, t));
  // 批注框的外形画在 VML 里：只去工作表 legacyDrawing 指着的那份，页眉页脚的图片（legacyDrawingHF）留着
  for (const s of sheets) {
    const xml = files.get(s.file)?.toString("utf8") ?? "";
    const boxes = tags(xml, "legacyDrawing").map((t) => attr(t, "(?:\\w+:)?id"));
    if (boxes.length === 0) continue;
    const relName = relsOf(s.file);
    for (const t of tags(files.get(relName)?.toString("utf8") ?? "", "Relationship")) if (boxes.includes(attr(t, "Id"))) drop(relTarget(relName, t));
    files.set(s.file, Buffer.from(xml.replace(/<((?:\w+:)?legacyDrawing)(?=[\s/>])[^>]*?(?:\/>|>\s*<\/\1>)/g, ""), "utf8"));
  }
  let comments = 0;
  for (const n of gone) {
    const t = files.get(n)!.toString("utf8");
    if (/<(?:\w+:)?commentList[\s>]/.test(t)) comments += tags(t, "comment").length;
    files.delete(n);
    files.delete(relsOf(n));
  }
  const lost = new Set([...gone].map((n) => n.toLowerCase()));
  for (const [n, d] of files) {
    if (!n.endsWith(".rels")) continue;
    const t = d.toString("utf8");
    const next = t.replace(/<((?:\w+:)?Relationship)(?=[\s/>])[^>]*?(?:\/>|>\s*<\/\1>)/g, (r) => (lost.has((relTarget(n, r) ?? "").toLowerCase()) ? "" : r));
    if (next !== t) files.set(n, Buffer.from(next, "utf8"));
  }
  if (types) files.set(typesName, Buffer.from(types.replace(/<((?:\w+:)?Override)(?=[\s/>])[^>]*?(?:\/>|>\s*<\/\1>)/g, (r) => (lost.has((attr(r, "PartName") ?? "").replace(/^\//, "").toLowerCase()) ? "" : r)), "utf8"));
  blank(files, real.get("docprops/core.xml"), ["creator", "lastModifiedBy", "description", "keywords"]);
  blank(files, real.get("docprops/app.xml"), ["Company", "Manager"]);
  return { xlsx: writeZip([...files.entries()].map(([name, data]) => ({ name, data }))), comments, hidden: sheets.filter((s) => s.hidden).map((s) => s.name), hiddenCells, sheets: sheets.map((s) => s.name) };
}

/** 文件属性里的作者、公司等写成空的。 */
function blank(files: Map<string, Buffer>, part: string | undefined, names: readonly string[]): void {
  if (!part) return;
  const t = files.get(part)!.toString("utf8");
  files.set(part, Buffer.from(names.reduce((x, n) => x.replace(new RegExp(`(<(?:\\w+:)?${n}(?:\\s[^>]*)?>)[\\s\\S]*?(</(?:\\w+:)?${n}>)`, "g"), "$1$2"), t), "utf8"));
}

/**
 * 交出去之前再看一遍：不看文件名和关系，逐个部件看里面是什么——与上面去批注用的不是同一套办法，它漏的这里要能看出来。
 * 返回还剩的东西，给律师看的说法；空数组 = 没有。
 */
export function sheetResidue(xlsx: Buffer): string[] {
  const left = new Set<string>();
  for (const [n, d] of readZipEntries(xlsx)) {
    if (!/\.(?:xml|vml|rels)$/i.test(n)) continue;
    const t = d.toString("utf8");
    const root = /<(?:\w+:)?([A-Za-z]+)[\s/>]/.exec(t.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, ""))?.[1] ?? "";
    if (/^(?:comments|ThreadedComments|personList)$/i.test(root) || /ObjectType\s*=\s*["']Note["']/i.test(t)) left.add("批注");
    if (/^(?:revisions|headers|users)$/i.test(root)) left.add("修订记录");
    if (root === "workbook" && /<(?:\w+:)?sheet\s[^>]*\bstate\s*=\s*["'](?:very)?hidden["']/i.test(t)) left.add("隐藏的工作表");
    if (root === "worksheet" && Object.values(hiddenIn(t)).some((x) => x > 0)) left.add("隐藏的行或列");
  }
  return [...left];
}
