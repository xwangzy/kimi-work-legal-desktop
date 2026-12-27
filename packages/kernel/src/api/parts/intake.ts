/** 材料进来：解析、入库、密级标志、隔离与移除（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError, newId, sha256Hex } from "@zr-legal/domain";
import { nowIso } from "../../db.ts";
import type { Identity } from "../../identity.ts";
import { type ClassifiedFinding, detectClassifiedMarking } from "../../services/classified-marking.ts";
import { dropOrphanBlobs, quarantineRows } from "../../services/material-removal.ts";
import { isImage, isPdf, parseWithPipeline, type RichParseOutcome } from "../../services/parse-pipeline.ts";
import { docxHeaderFooterTexts, parseDocument } from "../../services/parser.ts";
import type { ApiContext } from "../handlers/context.ts";
import { audit } from "../model.ts";

export function intakeParts(cx: ApiContext) {
  const { db, blobs, keyctx, ocrModelPaths, deps } = cx;
  const { ioMutex, parseWorker } = deps;
  /** 统一解析入口：PDF/JPG/PNG 走隔离进程管线（持互斥锁，§4.5）；DOCX/TXT 维持 v0 粗解析。 */
  async function parseAny(buf: Buffer, filename: string, mime: string): Promise<{ text: string; pageCount: number | null; qualityFlags: string[]; parser: string; parserVersion: string; pages?: { pageNo: number; kind: string; quality: string; note?: string | undefined; charCount: number; meanScore?: number | undefined }[]; uncertain?: RichParseOutcome["uncertain"] }> {
    if (isPdf(filename, mime) || isImage(filename, mime)) {
      const r = await ioMutex.runExclusive(() => parseWithPipeline(buf, filename, mime, { ocrModelPaths, worker: parseWorker }));
      return r;
    }
    return parseDocument(filename, mime, buf);
  }

  async function insertDocumentWithParse(args: {
    matterId: string;
    tenantId: string;
    filename: string;
    bytes: Buffer;
    mime: string;
    storageMode: "mount" | "import";
    /** 导入副本的块存储在密级检测通过之后才写入（命中即不留任何副本；审计 S6）。 */
    storageUri: string | (() => string);
    sha256: string;
    uploadedBy: string;
    identity: Identity;
    /** 取代本事项的哪一份材料（D-224：当事人信息改了出新版本；调用方已校验）。 */
    supersedes?: string | null;
    /** 由旧格式转来的：原文件的名字、扩展名与摘要（V57 D-698）。 */
    origin?: { filename: string; ext: string; sha256: string };
  }): Promise<{ document_version_id: string; parse_version_id: string; quality_flags: string[]; chars: number; marking_notice: string | null }> {
    const read = await parseAny(args.bytes, args.filename, args.mime);
    const parsed = args.origin ? { ...read, qualityFlags: [...read.qualityFlags, `converted_from:${args.origin.ext}`] } : read;
    const notice = classifiedGate(args.matterId, args.filename, args.mime, args.bytes, parsed.text, args.sha256, args.identity);
    const storageUri = typeof args.storageUri === "function" ? args.storageUri() : args.storageUri;
    const docId = newId("documentVersion");
    const psvId = newId("parseVersion");
    db.tx(() => {
      db.run(
        `INSERT INTO document_versions (document_version_id, matter_id, tenant_id, filename, sha256, size_bytes, mime, storage_mode, storage_uri, uploaded_by, supersedes, origin_name, origin_sha256)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [docId, args.matterId, args.tenantId, args.filename, args.sha256, args.bytes.length, args.mime, args.storageMode, storageUri, args.uploadedBy, args.supersedes ?? null, args.origin?.filename ?? null, args.origin?.sha256 ?? null],
      );
      db.run(
        `INSERT INTO parse_versions (parse_version_id, document_version_id, parser, parser_version, page_count, quality_flags, text_uri)
         VALUES (?,?,?,?,?,?,?)`,
        [psvId, docId, parsed.parser, parsed.parserVersion, parsed.pageCount, JSON.stringify(parsed.qualityFlags), `db://parse_texts/${psvId}`],
      );
      db.run(`INSERT INTO parse_texts (parse_version_id, content) VALUES (?,?)`, [psvId, parsed.text]);
      insertParsePages(psvId, parsed.pages);
      insertOcrUncertain(psvId, parsed.uncertain);
    });
    if (parsed.text.length > 10) cx.readAhead(args.identity, args.matterId, docId);
    return { document_version_id: docId, parse_version_id: psvId, quality_flags: parsed.qualityFlags, chars: parsed.text.length, marking_notice: notice };
  }
  /**
   * 密级标志检测（第 02 篇 §8.1 L4；审计 S6）：国家秘密标志即拒绝（不入库、不留副本，审计只记命中类别与文件 hash）；
   * “内部★”“工作秘密”照常导入并返回提示。扫描件在 OCR 未就绪时没有文字可查，导入结果另行说明。
   */
  function classifiedGate(matterId: string, filename: string, mime: string, bytes: Buffer, text: string, sha256: string, identity: Identity): string | null {
    const findings: ClassifiedFinding[] = detectClassifiedMarking({ filename, text, headerFooter: docxHeaderFooterTexts(filename, mime, bytes) });
    const secret = findings.find((f) => f.kind === "state_secret");
    if (secret) {
      audit(db, identity, "materials.classified_refused", "matter", matterId, sha256Hex(JSON.stringify({ level: secret.level, where: secret.where, file_sha256: sha256 })), keyctx);
      throw new DomainError(
        "classified_material",
        `该文件带有国家秘密标志（${secret.level}★），按规定不能导入本产品或交给 AI 处理，请按涉密载体管理规定线下处理。文件未保存任何副本。`,
        422,
        { level: secret.level, where: secret.where },
      );
    }
    const internal = findings.find((f) => f.kind === "internal");
    return internal ? `文件带有“${internal.level}”标志：请确认这份材料可以使用 AI 辅助处理（不属于国家秘密，已照常导入）` : null;
  }

  /**
   * 隔离一份材料（复核 B3-A05）：删除解析文本、页面与证据锚点、据此产生的风险卡与事实行；导入副本块在没有其他登记引用时删除；
   * 本事项的 Agent 会话与工作区一并清理（里面可能有该材料的摘录）；有进行中的任务时这一步跳过，隔离本身照常生效（材料已不能再被读取）。
   * 库内那一段与副本块的删除在 services/material-removal.ts（第 76 批 U-8：同事电脑收到团队共享事项里的移除时同一处理）。
   */
  async function quarantineDocument(
    doc: { document_version_id: string; matter_id: string; sha256: string; storage_mode: string; storage_uri: string },
    reason: string,
    identity: Identity,
    /**
     * 第 66 批 K3（律师移除误放材料，reason = removed_by_lawyer）：只移除这一条登记（不连带同内容的其他登记）、
     * 不清本事项的 Agent 会话（那会让此前任务都不能再追问）、不动据此起草的审查要点（律师审定过的）；审计记 materials.removed。
     * 国家秘密标志的隔离照旧：同内容一并隔离、清会话与审查要点。
     * 第 76 批 U-8：shareWithTeam——团队共享事项里律师移除，同一事务记一行移除记录，随同步让同事电脑上的副本一并移除。
     */
    opts?: { onlyThis?: boolean; keepAgentData?: boolean; keepRules?: boolean; auditAction?: string; shareWithTeam?: boolean },
  ): Promise<{ affected_runs: number; affected_artifacts: number }> {
    const q = quarantineRows(db, doc, reason, {
      ...(opts?.onlyThis ? { onlyThis: true } : {}),
      ...(opts?.keepRules ? { keepRules: true } : {}),
      ...(opts?.shareWithTeam ? { record: { removedBy: identity.userId, removedAt: nowIso() } } : {}),
    });
    dropOrphanBlobs(db, blobs, q.storage);
    if (!opts?.keepAgentData) {
      try {
        await deps.purgeAgentData?.(doc.matter_id);
      } catch {
        // 有进行中的任务：会话里的摘录留到任务结束后由律师处理（隔离本身已生效：材料不能再被读取）
      }
    }
    audit(db, identity, opts?.auditAction ?? "materials.quarantined", "document", doc.document_version_id, sha256Hex(reason), keyctx);
    return { affected_runs: q.affected_runs, affected_artifacts: q.affected_artifacts };
  }

  function insertParsePages(psvId: string, pages?: { pageNo: number; kind: string; quality: string; note?: string | undefined; charCount: number; meanScore?: number | undefined }[]): void {
    for (const pg of pages ?? []) {
      db.run(`INSERT INTO parse_pages (parse_version_id, page_no, kind, quality, note, char_count, mean_score) VALUES (?,?,?,?,?,?,?)`, [
        psvId,
        pg.pageNo,
        pg.kind,
        pg.quality,
        pg.note ?? null,
        pg.charCount,
        pg.meanScore ?? null,
      ]);
    }
  }

  function insertOcrUncertain(psvId: string, spans?: RichParseOutcome["uncertain"]): void {
    for (const u of spans ?? []) {
      db.run(`INSERT INTO parse_ocr_uncertain (parse_version_id, page_no, char_start, char_end, text, context, min_p, key_field, issue) VALUES (?,?,?,?,?,?,?,?,?)`, [
        psvId, u.pageNo, u.start, u.end, u.text.slice(0, 200), u.context.slice(0, 200), u.minP, u.key ? 1 : 0, u.issue ?? null,
      ]);
    }
  }

  return { parseAny, insertDocumentWithParse, classifiedGate, quarantineDocument, insertParsePages, insertOcrUncertain };
}
