/**
 * 早先读坏的材料：解析进程交回的文字按字节切开时断在汉字中间，存下来的文字里夹着“\uFFFD”（V57 v0.4.1 修正）。
 * 升级后各重读一次，生成新的解析版本；原件和旧版本都不动。原件本身就带这个字符的，重读后版本号已经是新的，不会反复读。
 */
import type { KernelDb } from "../db.ts";

/** 读法还是旧的、最新一份文字里有乱码的扫描件与 PDF。 */
export function garbledDocuments(db: KernelDb): string[] {
  return db.all<{ id: string }>(
    `SELECT dv.document_version_id AS id FROM document_versions dv
       JOIN parse_versions pv ON pv.parse_version_id = (SELECT x.parse_version_id FROM parse_versions x WHERE x.document_version_id = dv.document_version_id ORDER BY x.created_at DESC, x.rowid DESC LIMIT 1)
       JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id
      WHERE dv.quarantined_at IS NULL AND pv.parser IN ('pdf-text+ocr', 'image-ocr') AND pv.parser_version < 'v0.4.1' AND instr(pt.content, char(65533)) > 0
      ORDER BY dv.created_at LIMIT 200`,
    [],
  ).map((r) => r.id);
}
