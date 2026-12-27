/**
 * 表格里填的人名，连着列头按行整张去认（V57 第七轮隐私评审必改 1）。
 *
 * 两个字的人名要靠“经办人”这样的列头才认得出。原来保存时一格一格去认，列头丢了：“樊青”单独一格认不出来，
 * 后面几处又都只换“已经认得的名字”，真名就跟着改格子的结果、独立复核的请求发给了模型。材料导入时本来就是按行认的，这里照同一个写法。
 */
import { type DocProjection, openXlsx, projectDocx } from "@zr-legal/docx-engine";
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";

/** 一张表连列头按行写；行很多时只留开头几行（列头在里面）和指定的行。 */
const MAX_ROWS = 2_000;
const HEAD_ROWS = 20;
const cellText = (c: unknown): string => String(c ?? "").replace(/\s+/g, " ").replaceAll("|", "／").trim();
const tabbed = (rows: readonly (readonly unknown[])[]): string => {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return width < 2 ? rows.map((r) => cellText(r[0])).join("\n") : rows.map((r) => Array.from({ length: width }, (_, i) => cellText(r[i])).join("\t")).join("\n");
};

/** Excel 各张工作表。fresh：只要有这些新字的表；读不出来的返回空。 */
export function sheetTexts(xlsx: Buffer, fresh?: (cell: string) => boolean): string[] {
  try {
    return (openXlsx(xlsx) ?? []).flatMap((s) => {
      const hit = (r: readonly unknown[]): boolean => r.some((c) => typeof c === "string" && c.trim() !== "" && (!fresh || fresh(c)));
      if (!s.rows.some(hit) && !(fresh?.(s.name) ?? true)) return [];
      const rows = s.rows.length <= MAX_ROWS ? s.rows : s.rows.filter((r, i) => i < HEAD_ROWS || (fresh ? hit(r) : i < MAX_ROWS));
      return [`${s.name}\n${tabbed(rows)}`];
    });
  } catch {
    return [];
  }
}

/** Word 里的各张表格。wanted：只要含有这几段的表。 */
export function docTableTexts(p: DocProjection, wanted?: (blockIndex: number) => boolean): string[] {
  const tables = new Map<number, string[][]>();
  const picked = new Set<number>();
  p.blocks.forEach((b, i) => {
    if (!b.cell) return;
    if (!wanted || wanted(i)) picked.add(b.cell.table);
    const rows = tables.get(b.cell.table) ?? [];
    tables.set(b.cell.table, rows);
    const row = (rows[b.cell.row - 1] ??= []);
    row[b.cell.col - 1] = [row[b.cell.col - 1], b.text].filter(Boolean).join(" ");
  });
  return [...tables].filter(([t]) => picked.has(t)).map(([, rows]) => tabbed(Array.from(rows, (r) => Array.from(r ?? []))));
}

/** 一次最多补认几份：每个文件的最新一版先认，再认较早的几版。 */
const MAX_DOCS = 60;
/**
 * 律师改过、按原文存着的各份表格与文书里的表（较早的版本也算：比对“这一轮删了哪些话”时会把上一版的话送出去）：开工前连着列头再认一遍（V57 第七轮隐私评审必改 1 的遗留）。
 * 按列头认名是后来才有的，之前存下的版本当时没认出两个字的人名；这些版本送出去时只换已经认得的名字，不补认就一直漏。
 */
export function handEditedTables(deps: { db: KernelDb; blobs: BlobStore }, matterId: string): string[] {
  const rows = deps.db.all<{ filename: string; storage_uri: string }>(
    `SELECT filename, storage_uri FROM artifact_versions a WHERE matter_id = ? AND json_extract(manifest, '$.draft.form') = 'original' AND ${LIVE_ARTIFACT}
       AND (lower(filename) LIKE '%.xlsx' OR lower(filename) LIKE '%.docx')
     ORDER BY EXISTS (SELECT 1 FROM artifact_versions b WHERE b.matter_id = a.matter_id AND b.kind = a.kind AND b.filename = a.filename AND b.version > a.version AND b.status <> 'superseded'), created_at DESC LIMIT ${MAX_DOCS}`,
    [matterId],
  );
  return rows.flatMap((r) => {
    try {
      const bytes = deps.blobs.read(r.storage_uri);
      return /\.xlsx$/i.test(r.filename) ? sheetTexts(bytes) : docTableTexts(projectDocx(bytes));
    } catch {
      return [];
    }
  });
}
