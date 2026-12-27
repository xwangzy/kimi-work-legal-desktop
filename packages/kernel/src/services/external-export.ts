/**
 * 对外版导出（V55 06 §5.6，04 §3.5）。门槛只有一道：这一版已由设备签名签发，而签发本身要求任何来源的修改都处理完。
 *
 * - 干净稿：接受后的正文（签发时已经没有修订）去掉批注、内部标记与内部属性，套文书版式。
 * - 带修订痕迹：当前稿与律师选定的基准各自清成干净稿，再做比较生成；改别人发来的合同，基准缺省是他发来的那份原稿——只和
 *   内部某一版比，对合同主要条款的改动标不全，对方会以为没改（V57 产品负责人第二轮）；一处不同都没有的不出这种稿；作者取设置里的修订署名，没设的用本所名称。
 * - 两种都写一条 export.external 记录，供下一次“与上次导出的对外版比较”。
 */
import { DomainError } from "@zr-legal/domain";
import { projectDocx, readZipEntries, redlineBetween, sanitizeDocx, sanitizeXlsx, sheetResidue, unescapeXml, type SheetSanitizeResult, xlsxToText } from "@zr-legal/docx-engine";
import { artOf, draftOf, lineageVersions, originalBytes, listRequests, listSuggestions, load, originOfAuthor, authorsOf, parseManifest, pendingChanges, type ArtRow, type ChangeOrigin } from "./doc-page.ts";
import { docNameOf } from "./doc-type.ts";
import { usedAi } from "./artifact-lineage.ts";
import { docTypeOf, exportChecks, externalFilename, LITIGATION_DOCS, type DocType, type ExportCheck } from "./delivery-checks.ts";
import { blanksIn, cellNames } from "./placeholders.ts";
import { listRecords, writeRecord } from "./work-records.ts";
import { docOf, placeholderCount, type SignoffDeps } from "./signoff.ts";

export interface ExportDeps extends SignoffDeps {
  /** 套本机文书版式（递交法院的不套函头）；非本产品生成的文书原样返回 */
  style: (filename: string, docx: Buffer) => Buffer;
  /** 隐式标识，以及标识日志上线、律所选择不带之前的那一行可见标识 */
  mark: (filename: string, docx: Buffer, artifactVersionId: string, visibleLabel: boolean) => Buffer;
  /** 标识日志（时刻、大小、摘要值，不含文件名与事项）；null = 现在记不了，对外版必须带看得见的标识。 */
  labelLog: ((f: { sha256: string; size: number }) => void) | null;
  redlineAuthor: () => string | null;
  today: () => string;
}

export interface Baseline {
  artifact_version_id: string;
  version: number;
  at: string;
  /** 上次导出的对外版；其余是内部版本，内部删掉的内容会以删除线出现在对方看到的修订里 */
  exported: boolean;
  /** 对方发来的那份原稿：文件名。这时 artifact_version_id 是材料的版本号，version 为 0 */
  source?: string;
  /** 对方改过发回来、导进来成了这一版：文件名 */
  returned?: string;
}

export interface ExportView {
  artifact_version_id: string;
  doc_type: DocType;
  litigation: boolean;
  version: number;
  filename: string;
  pending: Record<ChangeOrigin, number>;
  unsaved: boolean;
  open_requests: number;
  undecided: number;
  open_suggestions: number;
  signed: { by: string; at: string } | null;
  /** 现在不能导出对外版的原因；null = 可以 */
  blocked: string | null;
  checks: ExportCheck[];
  baselines: Baseline[];
  default_baseline: string | null;
  author: string | null;
  comments_removed: number;
  /** 做这份文件用没用过 AI；没用过的不带生成内容标识 */
  used_ai: boolean;
  /** 这份文书各版导出过的对外版，最近的在前 */
  /** 带修订痕迹发给对方的那一份叫什么（和干净稿不同名）；表格没有这一种 */
  filename_redline?: string;
  exports: { at: string; by: string; form: "clean" | "redline"; filename: string; version: number; parties_note: string | null }[];
}

const isLatest = (deps: SignoffDeps, art: ArtRow): boolean => {
  const vs = lineageVersions(deps, art);
  return vs[vs.length - 1]?.artifact_version_id === art.artifact_version_id;
};

function signedOf(deps: SignoffDeps, art: ArtRow): { by: string; at: string } | null {
  if (art.status !== "approved" && art.status !== "issued") return null;
  const a = deps.db.get<{ approver_id: string; created_at: string }>(`SELECT approver_id, created_at FROM approvals WHERE artifact_version_id = ? AND decision = 'approved' AND assurance_level = 'device_signature' AND artifact_sha256 = ? ORDER BY created_at DESC LIMIT 1`, [art.artifact_version_id, art.sha256]);
  return a ? { by: a.approver_id, at: a.created_at } : null;
}

/** 地位核对是拿事项里登记的地位和首部比，程序比这里认得的多：签发律师写一句理由可以放行，随导出记录留下。另两项不能放行。 */
const passable = (c: ExportCheck, note: string | null): boolean => c.key === "parties" && note !== null;

const isSheet = (art: ArtRow): boolean => /\.xlsx$/i.test(art.filename);

/** 表格里不该交给对方的：隐藏的表、行、列，名称看着是给律师自己看的表。没有返回 null。 */
function sheetFault(s: SheetSanitizeResult): string | null {
  if (s.hidden.length > 0) return `有隐藏的工作表“${s.hidden.slice(0, 3).join("”“")}”，对方点一下就能看到：删掉再签发`;
  const h = s.hiddenCells[0];
  if (h) return `工作表“${h.sheet}”里隐藏了 ${[h.rows > 0 ? `${h.rows} 行` : "", h.cols > 0 ? `${h.cols} 列` : ""].filter(Boolean).join("、")}，里面有内容，对方取消隐藏就能看到：显示出来或删掉再签发`;
  const inner = s.sheets.filter((n) => /内部|底稿|待核|起草说明|给律师/.test(n));
  return inner.length > 0 ? `“${inner.slice(0, 3).join("”“")}”看名称是给律师自己看的：删掉或改名再签发` : null;
}

/** 表格（证据目录、金额表……）的对外版（D-530）：同一道签发门槛；没有修订可言，只出干净稿。 */
function sheetView(deps: ExportDeps, art: ArtRow, userId: string): ExportView {
  const bytes = originalBytes(deps, art);
  const s = sanitizeXlsx(bytes);
  const text = xlsxToText(bytes).text;
  const filename = externalFilename(art.filename, deps.today());
  const checks: ExportCheck[] = [
    ...exportChecks({ docType: "other", text, filename: filename + (art.filename.includes("〔") ? art.filename : ""), ...deps.matterFacts(art.matter_id), blanks: blanksIn([{ key: null, no: null, text }]) }).filter((c) => c.key === "tokens" || c.key === "blanks"),
    { key: "sheets", label: sheetFault(s) ? "有隐藏或内部用的表" : "没有隐藏或内部用的表", state: sheetFault(s) ? "fail" : "ok", detail: sheetFault(s) },
  ];
  const versions = lineageVersions(deps, art);
  const ord = (id: string): number => versions.findIndex((v) => v.artifact_version_id === id) + 1;
  const signed = signedOf(deps, art);
  const bad = checks.find((c) => c.state === "fail");
  return {
    artifact_version_id: art.artifact_version_id, doc_type: "other", litigation: false, version: ord(art.artifact_version_id), filename,
    pending: { self: 0, member: 0, ai: 0, external: 0 }, unsaved: false, undecided: 0, open_suggestions: 0,
    open_requests: listRequests(deps, art).filter((r) => r.status === "open" || r.status === "pending_adoption").length,
    signed,
    blocked: !isLatest(deps, art) ? "这份表格已经有更新的版本，请从最新一版导出" : bad ? `${bad.label}：${bad.detail}` : !signed ? "还没有签发，签发后才能导出对外版" : null,
    checks, baselines: [], default_baseline: null, author: null, comments_removed: s.comments, used_ai: usedAi(deps.db, art.artifact_version_id),
    exports: listRecords(deps, art.matter_id, ["export.external"]).filter((r) => ord(r.subject_id) > 0).reverse().slice(0, 50).map((r) => ({ at: r.at, by: r.author, parties_note: null, form: "clean" as const, filename: String(r.body.filename ?? ""), version: ord(r.subject_id) })),
  };
}

/** 修订稿改的是哪份材料：读得出来的才给（Word 原件还在、没有停用）。 */
function sourceOf(deps: ExportDeps, art: ArtRow): { id: string; filename: string; at: string; uri: string } | null {
  const id = parseManifest(art).source_document_version_id;
  const d = typeof id === "string" ? deps.db.get<{ filename: string; storage_uri: string; created_at: string }>(`SELECT filename, storage_uri, created_at FROM document_versions WHERE document_version_id = ? AND matter_id = ? AND quarantined_at IS NULL`, [id, art.matter_id]) : undefined;
  return d && /\.docx$/i.test(d.filename) ? { id: id as string, filename: deps.restore ? deps.restore(art.matter_id, d.filename).text : d.filename, at: d.created_at, uri: d.storage_uri } : null;
}

export function exportView(deps: ExportDeps, art: ArtRow, userId: string, partiesNote: string | null = null): ExportView {
  if (isSheet(art)) return sheetView(deps, art, userId);
  if (!/\.docx$/i.test(art.filename)) throw new DomainError("unsupported_file", "对外版支持 Word 文书和 Excel 表格；这种文件请导出内部版", 422);
  const doc = docOf(deps, art);
  const docType = docTypeOf(docNameOf(deps.db, art, doc.projection.blocks.map((b) => b.text)));
  const authors = authorsOf(art, null);
  const pending: Record<ChangeOrigin, number> = { self: 0, member: 0, ai: 0, external: 0 };
  for (const c of pendingChanges({ art, draft: null, bytes: doc.bytes, projection: doc.projection, keys: doc.keys }, userId)) pending[originOfAuthor(c.change.author, authors, userId)]++;
  const total = pending.self + pending.member + pending.ai + pending.external;
  const filename = externalFilename(art.filename, deps.today());
  const text = doc.projection.blocks.map((b) => b.text).join("\n");
  const checks = exportChecks({ docType, text, filename: filename + (art.filename.includes("〔") ? art.filename : ""), ...deps.matterFacts(art.matter_id), blanks: blanksIn(doc.blocks, cellNames(doc.projection.blocks)) });
  const versions = lineageVersions(deps, art);
  const ord = (id: string): number => versions.findIndex((v) => v.artifact_version_id === id) + 1;
  const exported = new Map<string, string>();
  const exports: ExportView["exports"] = [];
  for (const r of listRecords(deps, art.matter_id, ["export.external"])) {
    if (ord(r.subject_id) <= 0) continue;
    exported.set(r.subject_id, r.at);
    exports.unshift({ at: r.at, by: r.author, parties_note: typeof r.body.parties_note === "string" ? r.body.parties_note : null, form: r.body.form === "redline" ? "redline" : "clean", filename: String(r.body.filename ?? ""), version: ord(r.subject_id) });
  }
  const at = ord(art.artifact_version_id);
  const baselines: Baseline[] = versions
    .slice(0, Math.max(0, at - 1))
    .map((v) => ({ artifact_version_id: v.artifact_version_id, version: ord(v.artifact_version_id), at: exported.get(v.artifact_version_id) ?? v.created_at, exported: exported.has(v.artifact_version_id), ...((im) => (im?.external ? { returned: im.filename } : {}))(parseManifest({ manifest: v.manifest }).draft?.imported) }))
    .reverse();
  const source = sourceOf(deps, art);
  if (source) baselines.unshift({ artifact_version_id: source.id, version: 0, at: source.at, exported: false, source: source.filename });
  const returned = baselines.find((b) => b.returned);
  const signed = signedOf(deps, art);
  const unsaved = draftOf(deps, art.artifact_version_id, userId) !== null;
  const bad = checks.find((c) => c.state === "fail" && !passable(c, partiesNote));
  const l = load(deps, art, userId);
  return {
    artifact_version_id: art.artifact_version_id,
    doc_type: docType,
    litigation: LITIGATION_DOCS.has(docType),
    version: at,
    filename,
    filename_redline: externalFilename(art.filename, deps.today(), "redline"),
    pending,
    unsaved,
    open_requests: listRequests(deps, art).filter((r) => r.status === "open" || r.status === "pending_adoption").length,
    undecided: placeholderCount(text),
    open_suggestions: listSuggestions(deps, art, l).length,
    signed,
    blocked: total > 0 ? `先处理完这 ${total} 处修改，才能导出对外版` : unsaved ? "这一版上还有没保存的改动，先保存或放弃" : !isLatest(deps, art) ? "这份文书已经有更新的版本，请从最新版导出" : !signed ? "对外版要先签发" : bad ? `${bad.label}：${bad.detail ?? "没有通过"}` : null,
    checks,
    baselines,
    // 对方改过、发回来过的，对着那一份标：再和最早的原稿比，对方自己改的也会标成我方改的（架构第二十七轮应当改 4）
    default_baseline: (returned ?? baselines.find((b) => b.source || b.exported))?.artifact_version_id ?? null,
    author: deps.redlineAuthor(),
    comments_removed: doc.projection.comments.length,
    used_ai: usedAi(deps.db, art.artifact_version_id),
    exports: exports.slice(0, 50),
  };
}

/** 生成将要交给对方的那个文件（预览与导出同一份字节）。 */
export function buildExternal(deps: ExportDeps, art: ArtRow, userId: string, o: { form: "clean" | "redline"; baseline?: string | null; visibleLabel?: boolean; partiesNote?: string | null }): { filename: string; bytes: Buffer; unmarked: string[]; stats: Record<string, number> | null; baseline: string | null } {
  const v = exportView(deps, art, userId, o.partiesNote ?? null);
  if (v.blocked) throw new DomainError("conflict", v.blocked, 409, { reason: "external_blocked" });
  const visible = o.visibleLabel !== false || !v.used_ai;
  if (!visible && !deps.labelLog) throw new DomainError("conflict", "现在连不上标识日志，对外版只能带末页那一行标识", 409, { reason: "label_log_unavailable" });
  if (isSheet(art)) {
    if (o.form === "redline") throw new DomainError("validation", "表格没有带修订痕迹的稿", 422);
    const bytes = deps.mark(v.filename, sanitizeXlsx(originalBytes(deps, art)).xlsx, art.artifact_version_id, visible);
    // 用另一套办法再看一遍，不拿去批注的那个函数查它自己
    const left = sheetResidue(bytes);
    if (left.length > 0) throw new DomainError("internal", `生成的对外版里还有${left.join("、")}，已停止导出`, 500);
    return { filename: v.filename, bytes, unmarked: [], stats: null, baseline: null };
  }
  const clean = (a: Pick<ArtRow, "filename">, src: Buffer): Buffer => deps.style(a.filename, sanitizeDocx(src).docx);
  let bytes = clean(art, docOf(deps, art).bytes);
  let stats: Record<string, number> | null = null;
  let unmarked: string[] = [];
  let baseline: string | null = null;
  if (o.form === "redline") {
    baseline = o.baseline ?? v.default_baseline;
    const from = v.baselines.find((b) => b.artifact_version_id === baseline);
    if (!baseline || !from) throw new DomainError("validation", "带修订痕迹的稿要选一个比较的基准版本", 422);
    const author = v.author;
    if (!author) throw new DomainError("validation", "先在“设置 → 文书样式”里填修订署名：对方在 Word 里会看到它", 422, { reason: "no_author" });
    const other = from.source ? clean(art, deps.blobs.read(sourceOf(deps, art)!.uri)) : ((a) => clean(a, docOf(deps, a).bytes))(artOf(deps, baseline)!);
    const r = redlineBetween(other, bytes, { author, date: new Date().toISOString() });
    if (r.stats.modified + r.stats.added + r.stats.deleted === 0) throw new DomainError("conflict", `这一稿和${from.source ? "对方发来的原稿" : `第 ${from.version} 版`}的文字一样，标不出修改${r.unmarked.length > 0 ? `（${r.unmarked.slice(0, 3).join("；")}）` : ""}：换一版比较，或者导出干净稿`, 409, { reason: "no_changes" });
    bytes = r.docx;
    stats = r.stats as unknown as Record<string, number>;
    unmarked = r.unmarked;
  }
  bytes = deps.mark(v.filename, bytes, art.artifact_version_id, visible);
  // 出门前再看一遍将要交出去的那份文件本身：没有批注、没有 AI 或内部署名的修订
  const p = projectDocx(bytes);
  const alien = p.blocks.flatMap((b) => b.changes).filter((c) => o.form === "clean" || c.author !== v.author);
  if (p.comments.length > 0 || alien.length > 0) throw new DomainError("internal", "生成的对外版里还有批注或内部修订，已停止导出", 500);
  return { filename: o.form === "redline" ? externalFilename(art.filename, deps.today(), "redline") : v.filename, bytes, unmarked, stats, baseline };
}

const PROP_LABEL: Readonly<Record<string, string>> = { "dc:title": "标题", "dc:subject": "主题", "dc:creator": "作者", "cp:lastModifiedBy": "上次修改者", "cp:keywords": "标记", "dc:description": "备注", "cp:category": "类别", "dcterms:created": "创建时间", "dcterms:modified": "修改时间", Company: "单位", Manager: "管理者", Application: "程序" };
/** 文档里存的是世界时；对方的 Word 按当地时间显示，这里也按当地时间写。 */
function timeText(raw: string): string {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
/** 标识是一段给机器读的内容，给律师看时说成一句话。 */
function aigcText(raw: string): string {
  try {
    const v = JSON.parse(raw) as { ContentProducer?: string; ProduceID?: string };
    return `由 AI 辅助生成${v.ContentProducer ? `，制作工具 ${v.ContentProducer}` : ""}${v.ProduceID ? `，编号 ${v.ProduceID}` : ""}`;
  } catch {
    return raw;
  }
}
/** 对方在 Word“文件 → 信息”里看得到的文档属性；空的不列。 */
export function propertiesOf(docx: Buffer): { name: string; value: string }[] {
  const files = readZipEntries(docx);
  const out: { name: string; value: string }[] = [];
  for (const part of ["docProps/core.xml", "docProps/app.xml"]) {
    const xml = files.get(part)?.toString("utf8") ?? "";
    for (const [tag, label] of Object.entries(PROP_LABEL)) {
      const v = new RegExp(`<${tag}\\b[^>]*>([^<]*)</${tag}>`).exec(xml)?.[1];
      if (v?.trim()) out.push({ name: label, value: tag.startsWith("dcterms:") ? timeText(v.trim()) : unescapeXml(v.trim()) });
    }
  }
  for (const m of (files.get("docProps/custom.xml")?.toString("utf8") ?? "").matchAll(/<property\b[^>]*\bname="([^"]*)"[^>]*>\s*<vt:\w+[^>]*>([^<]*)</g)) out.push(m[1] === "AIGC" ? { name: "生成内容标识", value: aigcText(unescapeXml(m[2]!)) } : { name: unescapeXml(m[1]!), value: unescapeXml(m[2]!) });
  return out;
}

export function recordExport(deps: ExportDeps, art: ArtRow, userId: string, r: { sha256: string; form: "clean" | "redline"; filename: string; baseline: string | null; visibleLabel: boolean; partiesNote?: string | null }): void {
  writeRecord(deps, { matterId: art.matter_id, kind: "export.external", subjectId: art.artifact_version_id, author: userId, body: { sha256: r.sha256, form: r.form, filename: r.filename, ...(r.visibleLabel ? {} : { visible_label: false }), ...(r.partiesNote ? { parties_note: r.partiesNote } : {}), ...(r.baseline ? { baseline: r.baseline } : {}) } });
}

/** 这一版有没有从导出页出过对外版（登记“已发出”用）。 */
export const hasExternalExport = (deps: SignoffDeps, art: ArtRow): boolean => listRecords(deps, art.matter_id, ["export.external"], art.artifact_version_id).length > 0;
