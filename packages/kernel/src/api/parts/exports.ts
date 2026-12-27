/** 导出：套版、内部稿标识、还原真值，以及导出前的几道拦截（V56 从 createApi 里搬出，行为不变）。 */
import { PDF_NOTES_KIND } from "../../services/pdf-notes.ts";
import { createStyledDocx, markdownToBlocks, markInternal, resolveComments } from "@zr-legal/docx-engine";
import { DomainError, sha256Hex } from "@zr-legal/domain";
import type { Identity } from "../../identity.ts";
import { usedAi } from "../../services/artifact-lineage.ts";
import { houseStyleFor, styledForExport as styledWord } from "../../services/doc-style.ts";
import { restoreArtifactBytes } from "../../services/export-restore.ts";
import { resolvedCommentKeys } from "../../services/word-import.ts";
import type { ApiContext } from "../handlers/context.ts";
import { audit } from "../model.ts";

export function exportsParts(cx: ApiContext) {
  const { db, blobs, config, keyctx, tokens, deps } = cx;
  /** 退出模式（第 02 篇 §10、§9.13）下不可用的动作：模型、同步、新任务与签发（复核 S6-A04、S6-B10）。 */
  /** 被律所停用的电脑不再把事项导出成明文（复核 R15A-04：与备份、恢复包同一口径；许可到期等其他退出原因不拦导出）。 */
  /**
   * 成果的可外传形态（下载、导出 PDF、导出对外版共用）：核对登记 hash → 还原代号 → 套文书版式。不加内部稿标识（由调用方加）。
   * bytes 可给：对外版由修订比较另行生成的字节（仍是令牌形态），照同一规则还原与套版式。
   */
  const styledForExport = (tenantId: string, filename: string, docx: Buffer): { bytes: Buffer; digest: string | null } => styledWord(db, tenantId, config.activation?.firm_name ?? null, filename, docx);

  /** V55 G0③：下载与另存的一律是内部稿——看得见的一行标识加文件属性里的隐式记录；对外版只从签发后的导出流程出。 */
  function internalCopy(art: any, id: Identity, f: { filename: string; bytes: Buffer }): { filename: string; bytes: Buffer } {
    // 材料上的批注稿不是产品出的稿子：文件名已写明“（批注稿）”，不再加标识
    if (art.kind === PDF_NOTES_KIND) return f;
    // 处理过的意见：Word 里对应的批注标“已解决”，不删除（06 §5.3）
    const src = /\.docx$/i.test(f.filename) ? resolveComments(f.bytes, resolvedCommentKeys(cx.pageDeps(id), art)) : f.bytes;
    const ai = usedAi(db, art.artifact_version_id);
    const m = markInternal(f.filename, src, { produceId: produceIdOf(art.artifact_version_id), baseline: art.artifact_version_id, ai });
    // 加不了标识的格式（PDF、图片、CSV）写在文件名上
    return { bytes: m.bytes, filename: m.visible ? f.filename : f.filename.replace(/(\.[A-Za-z0-9]{1,8})?$/, (ext) => `（${ai ? "AI 辅助·" : ""}内部稿）${ext}`) };
  }
  function exportFileOf(art: any, id: Identity, o: { restore: boolean; asDocx: boolean; bytes?: Buffer; filename?: string }): { filename: string; bytes: Buffer; stored: Buffer; restored: number; unresolved: number } {
    const stored = blobs.read(String(art.storage_uri));
    if (sha256Hex(stored) !== art.sha256) throw new DomainError("hash_mismatch", "成果文件 hash 与登记不符（完整性校验失败）", 500);
    const buf = o.bytes ?? stored;
    let filename = o.filename ?? String(art.filename);
    const r = tokens && o.restore ? restoreArtifactBytes(filename, buf, (t) => tokens.restore(art.matter_id, t)) : null;
    if (r?.changed || (r && r.unresolved.length > 0)) {
      audit(db, id, "artifact.exported", "artifact", art.artifact_version_id, sha256Hex(JSON.stringify({ restored: r.restored, unresolved: r.unresolved.length })), keyctx);
    }
    let out = r?.changed ? r.bytes : buf;
    // 文件名也是令牌形态（助手拟的标题带当事人名，第 35 批 R3：“关于〔自然人·…〕劳动合同解除……意见书.docx”）：导出时同样还原，去掉文件名不允许的字符
    if (tokens && o.restore && filename.includes("〔")) {
      const named = tokens.restore(art.matter_id, filename);
      if (named.restored > 0) filename = named.text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim() || filename;
    }
    // 文书版式（B-4）：导出时套本机的函头、字体与律所模板——本产品生成的 Word 重新套版式；Markdown / 文本成果可“下载 Word”。预览不套
    if (o.restore) {
      const { style, template, digest } = houseStyleFor(db, id.tenantId, config.activation?.firm_name ?? null);
      let styled = false;
      const s = styledForExport(id.tenantId, filename, out);
      if (s.digest) {
        out = s.bytes;
        styled = true;
      } else if (o.asDocx && /\.(md|markdown|txt)$/i.test(filename)) {
        out = createStyledDocx(markdownToBlocks(out.toString("utf8")), style, template);
        filename = filename.replace(/\.(md|markdown|txt)$/i, ".docx");
        styled = true;
      }
      if (styled) audit(db, id, "artifact.styled", "artifact", art.artifact_version_id, digest, keyctx);
    }
    return { filename, bytes: out, stored, restored: r?.restored ?? 0, unresolved: r?.unresolved.length ?? 0 };
  }

  /** 文件属性里的产出编号：成果编号的摘要，不含事项信息。 */
  const produceIdOf = (artifactVersionId: string): string => sha256Hex(`kwl-produce|${artifactVersionId}`).slice(0, 32);

  function assertNotRevokedForExport(what: string): void {
    const exit = deps.governance?.exitMode();
    if (exit?.code === "device_revoked") throw new DomainError("exit_mode", `这台电脑已被律所停用：${what}不可用。电脑上已有的内容请按律所制度处理`, 403);
  }

  /** 从一个事项里拿出文件（下载、导出、另存）：电脑没停用，人也没被负责人移出。被移出的已有内容还能看，不能再拿出去（V57 隐私复评 B1）。 */
  function assertMayTakeOut(matterId: string, what: string): void {
    assertNotRevokedForExport(what);
    if (cx.removedFromMatter(matterId)) throw new DomainError("forbidden", `负责人已把你移出这个事项：已有内容只能查看，不能再${what}`, 403, { reason: "removed_from_matter" });
  }

  function assertNotExitMode(what: string): void {
    const exit = deps.governance?.exitMode();
    if (exit) throw new DomainError("exit_mode", `${exit.message}（${what}不可用）`, 403);
  }

  return { styledForExport, internalCopy, exportFileOf, produceIdOf, assertNotRevokedForExport, assertMayTakeOut, assertNotExitMode };
}
