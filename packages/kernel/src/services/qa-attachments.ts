/**
 * 问答附件（V56，D-500）：律师在问答里附的文件，在本机读出文字，核对通过后先放在内存里，随下一个问题发出。
 *
 * D-225 的底线不变——没有客户授权的案件材料不经问答发出：
 *   · 与本所任何事项材料内容相同或大半相同的不收（摘要，加逐句比对：另存、转格式、节选也认得出）；
 *   · 文件名或正文里出现本人事项当事人的不收，并指到那个事项；
 *   · 图片不收（读不出字就核对不了）；读不出的页、文档里的图片不发出，界面照实说。
 * 只发文字，不发原文件；文字与问题走同一张令牌表。暂存 30 分钟，不落盘。
 */
import { listZipEntries, pptxText } from "@zr-legal/docx-engine";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { DomainError } from "@zr-legal/domain";
import { refuseClassified } from "./classified-marking.ts";
import { OFFICE_IMG, ooxmlSideText } from "./office-jobs.ts";
import { docxHeaderFooterTexts, parseDocument } from "./parser.ts";
import type { KernelDb } from "../db.ts";

export const QA_ATTACH_EXT = ["docx", "pdf", "xlsx", "pptx", "txt", "md", "csv"] as const;
export const QA_ATTACH_LIMITS = Object.freeze({ count: 5, bytes: 50 * 1024 * 1024, chars: 60_000, /** 一次发出、一个问答里附件合计 */ conversation: 120_000, /** 每人暂存 */ staged: 20 });
const TTL_MS = 30 * 60_000;

export interface QaStaged {
  stage_id: string;
  name: string;
  /** 会发出的字数。 */
  chars: number;
  /** 没读出字的页数与图片数：这些内容不会发出。 */
  unread_pages: number;
  images: number;
  /** 太长，只取了前面一段。 */
  cut: boolean;
}
export interface QaAttachmentText {
  name: string;
  chars: number;
  text: string;
}

export interface QaAttachmentDeps {
  db: KernelDb;
  /** 命中本人事项的当事人时给出拦截说明（与问题正文同一函数）。 */
  check: (text: string, tid: string, uid: string) => { reason: string; message: string; matters?: { matter_id: string; title: string }[] } | null;
  readPdf?: (bytes: Buffer, name: string) => Promise<{ text: string; unreadablePages: number }>;
  /** 拒收了带国家秘密标志的：记审计 */
  onClassified?: (tid: string, uid: string, level: string, where: string) => void;
  now?: () => number;
}

const refuse = (message: string, reason: string): DomainError => new DomainError("qa_attachment", message, 422, { reason });

export class QaAttachments {
  private readonly staged = new Map<string, QaStaged & { tid: string; uid: string; text: string; at: number }>();
  private readonly d: QaAttachmentDeps;
  constructor(d: QaAttachmentDeps) {
    this.d = d;
  }
  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  async stage(input: { path?: string; data?: Buffer; filename?: string }, tid: string, uid: string): Promise<QaStaged> {
    for (const [k, v] of this.staged) if (this.now() - v.at > TTL_MS) this.staged.delete(k);
    const name = String(input.filename ?? input.path ?? "").split(/[\\/]/).pop()!.slice(0, 200);
    const ext = name.toLowerCase().split(".").pop()!;
    if (!(QA_ATTACH_EXT as readonly string[]).includes(ext)) throw refuse(`“${name.slice(0, 40)}”没有附上：问答只读 Word、PDF、Excel、PPT 和文本文件里的文字`, "type");
    if (input.path !== undefined) {
      const st = statSync(input.path);
      if (!st.isFile()) throw refuse("选中的不是普通文件", "empty");
      if (st.size > QA_ATTACH_LIMITS.bytes) throw refuse(`“${name}”超过 ${QA_ATTACH_LIMITS.bytes / 1024 / 1024} MB，没有附上`, "too_large");
    }
    const bytes = input.data ?? readFileSync(input.path!);
    if (bytes.byteLength === 0) throw refuse(`“${name}”是空文件`, "empty");
    if (bytes.byteLength > QA_ATTACH_LIMITS.bytes) throw refuse(`“${name}”超过 ${QA_ATTACH_LIMITS.bytes / 1024 / 1024} MB，没有附上`, "too_large");
    this.refuseMaterial(name, createHash("sha256").update(bytes).digest("hex"), tid, uid);

    let text = "";
    /** 页眉页脚、批注这类不发、但同样要核对的文字 */
    let side = "";
    let pages = 0;
    let images = 0;
    try {
      if (ext === "pdf") {
        if (!this.d.readPdf) throw refuse("这台电脑现在读不了 PDF，没有附上", "unreadable");
        const r = await this.d.readPdf(bytes, name);
        text = r.text;
        pages = r.unreadablePages;
      } else if (ext === "docx" || ext === "xlsx" || ext === "pptx") {
        text = ext === "pptx" ? pptxText(bytes) : parseDocument(name, "", bytes).text;
        side = ooxmlSideText(bytes);
        images = listZipEntries(bytes).filter((e) => OFFICE_IMG.test(e.name)).length;
      } else text = parseDocument(name, "", bytes).text;
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw refuse(`“${name}”打不开（文件可能已损坏或加密），没有附上`, "unreadable");
    }
    text = text.trim();
    refuseClassified(`附件“${name}”`, { filename: name, text, headerFooter: [...docxHeaderFooterTexts(name, "", bytes), side] }, (level, where) => this.d.onClassified?.(tid, uid, level, where));
    if (!text) throw refuse(`“${name}”里没有认出文字，没有附上`, "no_text");
    for (const [what, t] of [[`附件“${name}”的文件名`, name.replace(/\.[^.]+$/, "")], [`附件“${name}”`, `${text}\n${side}`]] as const) {
      const hit = this.d.check(t, tid, uid);
      if (hit) throw new DomainError("qa_blocked", `${what}${hit.reason === "l3b_party" ? "涉及不使用云端模型的事项的当事人" : "涉及你的事项中的当事人"}：请到事项里处理。没有附上，也没有发出。`, 403, { matters: hit.matters ?? [] });
    }
    this.refuseSameText(name, text, tid, uid);
    const cut = text.length > QA_ATTACH_LIMITS.chars;
    if (cut) text = text.slice(0, QA_ATTACH_LIMITS.chars);
    const s: QaStaged = { stage_id: `qas_${randomBytes(12).toString("hex")}`, name, chars: text.length, unread_pages: pages, images, cut };
    const own = [...this.staged].filter(([, v]) => v.tid === tid && v.uid === uid).map(([k]) => k);
    for (const k of own.slice(0, Math.max(0, own.length - QA_ATTACH_LIMITS.staged + 1))) this.staged.delete(k);
    this.staged.set(s.stage_id, { ...s, tid, uid, text, at: this.now() });
    return s;
  }

  /** 本所事项里已有的材料：内容一样就不收。本人看得到的事项给出链接，看不到的只说是案件材料。 */
  private refuseMaterial(name: string, sha256: string, tid: string, uid: string): void {
    const rows = this.d.db.all<{ matter_id: string; title: string; mine: number }>(
      `SELECT DISTINCT m.matter_id, m.title, EXISTS (SELECT 1 FROM open_matter_members mm WHERE mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL) AS mine
         FROM document_versions dv JOIN matters m ON m.matter_id = dv.matter_id WHERE dv.tenant_id = ? AND dv.sha256 = ?`,
      [uid, tid, sha256],
    );
    if (rows.length > 0) this.refuseRows(name, rows, "是");
  }
  private refuseRows(name: string, rows: { matter_id: string; title: string; mine: number }[], how: string): never {
    const matters = rows.filter((r) => r.mine).slice(0, 10).map(({ matter_id, title }) => ({ matter_id, title }));
    throw new DomainError("qa_blocked", `“${name}”${how}${matters.length ? `“${matters[0]!.title}”` : "本所事项"}里的材料${how === "是" ? "" : "相同"}：请到事项里处理。没有附上，也没有发出。`, 403, { matters });
  }

  /** 逐句比：附件里够长的句子有一半以上出现在同一个事项的材料里，就当是案件材料。法条、通知这类公开文本和某件材料碰巧有几句相同的不算。 */
  private refuseSameText(name: string, text: string, tid: string, uid: string): void {
    const d = this.sameMaterial(text, tid, uid);
    if (d) this.refuseRows(name, [d], "的内容大半和");
  }
  /** 附过之后才入卷的材料里，有没有和这份文件大半相同的。看不到的事项只说是案件材料，不给名称。 */
  nowMaterial(name: string, text: string, since: string, tid: string, uid: string): { reason: "matter_party"; message: string; matters: { matter_id: string; title: string }[] } | null {
    const d = this.sameMaterial(text, tid, uid, since);
    return d ? { reason: "matter_party", message: `“${name}”现在是案件材料`, matters: d.mine ? [{ matter_id: d.matter_id, title: d.title }] : [] } : null;
  }
  private sameMaterial(text: string, tid: string, uid: string, since = ""): { matter_id: string; title: string; mine: number } | null {
    const mine = sentences(text);
    let total = 0;
    for (const n of mine.values()) total += n;
    if (total < 30) return null;
    const docs = this.d.db.all<{ v: string; matter_id: string; title: string; mine: number }>(
      `SELECT (SELECT pv.parse_version_id FROM parse_versions pv WHERE pv.document_version_id = dv.document_version_id ORDER BY pv.created_at DESC LIMIT 1) AS v, m.matter_id, m.title,
              EXISTS (SELECT 1 FROM open_matter_members mm WHERE mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL) AS mine
         FROM document_versions dv JOIN matters m ON m.matter_id = dv.matter_id WHERE dv.tenant_id = ? AND m.lifecycle <> 'purged'
          AND EXISTS (SELECT 1 FROM parse_versions pv WHERE pv.document_version_id = dv.document_version_id AND datetime(pv.created_at) >= datetime(?))`,
      [uid, tid, since || "1970-01-01"],
    );
    for (const d of docs) {
      const t = d.v ? this.d.db.get<{ c: string }>(`SELECT content AS c FROM parse_texts WHERE parse_version_id = ?`, [d.v])?.c : null;
      if (!t) continue;
      let same = 0;
      for (const s of sentences(t).keys()) same += mine.get(s) ?? 0;
      if (same * 2 >= total) return d;
    }
    return null;
  }

  /** 取出暂存的附件；发出时再按当时的事项核对一遍（暂存之后可能新建了事项）。 */
  take(ids: unknown, tid: string, uid: string): { list: QaAttachmentText[]; done: () => void } {
    const want = [...new Set((Array.isArray(ids) ? ids : []).map(String))];
    if (want.length > QA_ATTACH_LIMITS.count) throw refuse(`一次至多附 ${QA_ATTACH_LIMITS.count} 个文件`, "too_many");
    const list = want.map((id) => {
      const s = this.staged.get(id);
      if (!s || s.tid !== tid || s.uid !== uid || this.now() - s.at > TTL_MS) throw refuse("附件已过期（超过 30 分钟），请重新添加", "expired");
      this.refuseSameText(s.name, s.text, tid, uid);
      return { name: s.name, chars: s.chars, text: s.text };
    });
    if (list.reduce((n, f) => n + f.chars, 0) > QA_ATTACH_LIMITS.conversation) throw refuse(`这几个文件加起来超过 ${QA_ATTACH_LIMITS.conversation / 10_000} 万字：请少附几份，或新开一个问答分开问`, "too_large");
    return { list, done: () => want.forEach((id) => this.staged.delete(id)) };
  }
}

/** 够长的句子（去掉空白与标点）→ 字数。 */
function sentences(t: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of t.split(/[。；！？;!?\n]+/)) {
    const s = raw.replace(/[^\p{L}\p{N}]/gu, "");
    if (s.length >= 8) out.set(s, s.length);
  }
  return out;
}

/** 发给模型的正文：问题在前，附件逐份在后。 */
export function withAttachments(text: string, list: readonly QaAttachmentText[]): string {
  return list.length === 0 ? text : `${text}\n\n${list.map((a, i) => `【附件 ${i + 1}：${a.name}】\n${a.text}\n【附件 ${i + 1} 完】`).join("\n\n")}`;
}
