/**
 * 知识条目的导入与导出（V57 D-744）：导出就是一个文件夹的普通 Markdown，属性写在文件头，双链是 [[标题]]，Obsidian 直接能打开；
 * 导入认同一套写法，也收 .txt 与 .docx。文件名就是标题。没带进来的一律说明为什么。
 */
import { readFileSync, statSync } from "node:fs";
import { DomainError } from "@zr-legal/domain";
import { projectDocx, writeZip } from "@zr-legal/docx-engine";
import { parseDocument, stringify } from "yaml";
import { detectClassifiedMarking } from "./classified-marking.ts";
import { cleanTitle, titleKey } from "./kb-links.ts";
import { allNotes, BODY_MAX, findByTitle, KIND_TEXT, KINDS, onlyFileDay, saveNote, withoutRefs, type KbDeps, type NoteInput, type NoteKind, type NoteRow, type NoteStatus } from "./kb-notes.ts";
import { walkFolder } from "./matter-folder.ts";
import { decodePlainText, docxHeaderFooterTexts } from "./parser.ts";

export const STATUS_TEXT: Readonly<Record<NoteStatus, string>> = { active: "在用", doubt: "待核对", old: "不再用" };
/** 只供自己查、不带进任务的，导出时写明；再导进来还是只供自己查 */
const LIMITED = "只供自己查";
export const IMPORT_MAX_FILES = 5000;
const FILE_MAX = 20 * 1024 * 1024;

import { localToday } from "./local-date.ts";
export interface ImportFile {
  path: string;
  bytes: () => Buffer;
  /** 文件最后改动的日子：没写核对日期的，按这一天去比法条改没改过，不当成今天核对过 */
  day?: string;
}
export interface ImportReport {
  added: number;
  /** 标题与正文都一样的，没有重复存 */
  same: number;
  /** 标题被占用、正文不同：加了序号存成另一条 */
  renamed: { path: string; title: string }[];
  skipped: { path: string; why: string }[];
  /** 没带进来的图片与附件数 */
  images: number;
}

const byText = <K extends string>(map: Readonly<Record<K, string>>, v: string): K | null => (Object.keys(map) as K[]).find((k) => k === v || map[k] === v) ?? null;
const words = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,，]/) : []).filter((x) => typeof x === "string" || typeof x === "number").map((x) => String(x).trim()).filter(Boolean);
const one = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : v instanceof Date ? v.toISOString().slice(0, 10) : "");

/** 一个 .md：文件头里的属性与正文。文件头写坏了的，整段当正文留着，不丢字。 */
export function readMarkdown(path: string, raw: string): { note: NoteInput & { title: string; body: string }; images: number; file_day?: string } {
  const text = raw.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const title = cleanTitle(path.split("/").pop()!.replace(/\.(md|markdown|txt|docx)$/i, ""));
  let meta: Record<string, unknown> = {};
  let body = text;
  const m = /^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (m) {
    try {
      const doc = parseDocument(m[1]!, { uniqueKeys: false });
      const v = doc.errors.length === 0 ? (doc.toJS({ maxAliasCount: 10 }) as unknown) : null;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        meta = v as Record<string, unknown>;
        body = text.slice(m[0].length);
      }
    } catch {
      // 不是属性：留在正文里
    }
  }
  const get = (...ks: string[]): unknown => ks.map((k) => meta[k]).find((v) => v !== undefined && v !== null);
  let images = 0;
  const blank = (name: string): string => {
    images += 1;
    return `（图片或附件“${name.split("/").pop()!.slice(0, 80)}”没有带进来）`;
  };
  body = body
    .replace(/!\[\[([^\]\n]+)\]\]/g, (all, t: string) => (/\.(md|markdown)$/i.test(t) || !/\.[a-z0-9]{2,5}(?:[|#]|$)/i.test(t) ? all.slice(1) : blank(t.split("|")[0]!)))
    .replace(/!\[([^\]\n]*)\]\(([^)\n]+)\)/g, (_all, alt: string, src: string) => blank(alt || src))
    // 带文件夹的链接、指向 .md 的普通链接：都按标题连
    .replace(/\[\[([^\]|#\n]*\/)([^\]\/|#\n]+)/g, "[[$2")
    .replace(/\[\[([^\]|#\n]+)\.md(?=[\]|#])/gi, "[[$1")
    .replace(/\[([^\]\n]+)\]\((?!\w+:)([^)\s#]+)\.md(?:#[^)]*)?\)/gi, (_all, label: string, target: string) => {
      const name = target.split("/").pop()!;
      let t = name;
      try {
        t = decodeURIComponent(name);
      } catch {
        // 不是转义过的名字：原样用
      }
      return t === label ? `[[${t}]]` : `[[${t}|${label}]]`;
    })
    .trim();
  const kind = byText<NoteKind>(KIND_TEXT, one(get("类别", "kind", "type")));
  const status = byText<NoteStatus>(STATUS_TEXT, one(get("状态", "status")));
  const day = one(get("核对日期", "checked_on"));
  // 导出时没人核过的写“文件日期”：再导回来还是没核过
  const fileDay = one(get("文件日期"));
  const area = one(get("领域", "适用领域", "area")) || words(get("tags", "标签")).map((t) => t.replace(/^#/, "")).slice(0, 3).join("、");
  return {
    images,
    ...(/^\d{4}-\d{2}-\d{2}$/.test(fileDay) ? { file_day: fileDay } : {}),
    note: { title, body, kind: kind ?? "other", area, basis: one(get("依据", "basis")), aliases: words(get("aliases", "alias", "别名")), ...(status ? { status } : {}), ...(day ? { checked_on: day } : {}), ...(one(get("能用在")) === LIMITED ? { reach: "matter" } : {}) },
  };
}

/** Word 正文 → Markdown：标题、段落、编号与表格。批注与修订按接受后的样子。 */
export function docxToMarkdown(bytes: Buffer): string {
  const out: string[] = [];
  let row: { t: number; r: number; cells: string[] } | null = null;
  let table = -1;
  const flush = (): void => {
    if (!row) return;
    out.push(`| ${row.cells.map((c) => (c ?? "").replace(/\|/g, "｜").trim()).join(" | ")} |`);
    if (row.t !== table) out.push(`|${" --- |".repeat(row.cells.length)}`);
    table = row.t;
    row = null;
  };
  for (const b of projectDocx(bytes).blocks) {
    if (b.cell) {
      if (row && (row.t !== b.cell.table || row.r !== b.cell.row)) flush();
      if (b.cell.table !== table && !row) out.push("");
      row ??= { t: b.cell.table, r: b.cell.row, cells: [] };
      row.cells[b.cell.col] = [row.cells[b.cell.col], b.text].filter(Boolean).join(" ");
      continue;
    }
    if (row) flush(), out.push("");
    const t = `${b.label ? `${b.label} ` : ""}${b.text}`.trim();
    if (!t) continue;
    const h = { title: "# ", h1: "## ", h2: "### ", h3: "#### ", p: "", cell: "" }[b.kind];
    out.push(`${h}${t}`, "");
  }
  flush();
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 逐份导入。每 20 份让一次主线程，几千份也不卡住别的操作。 */
export async function importNotes(d: KbDeps, userId: string, files: readonly ImportFile[], skipped: ImportReport["skipped"] = []): Promise<ImportReport> {
  const out: ImportReport = { added: 0, same: 0, renamed: [], skipped: [...skipped], images: 0 };
  for (const [i, f] of files.entries()) {
    if (i % 20 === 19) await new Promise((r) => setImmediate(r));
    const skip = (why: string): void => void out.skipped.push({ path: f.path, why });
    try {
      const bytes = f.bytes();
      if (bytes.length > FILE_MAX) {
        skip("文件超过 20 MB。整本资料请放进事项材料");
        continue;
      }
      const isDocx = /\.docx$/i.test(f.path);
      const raw = isDocx ? docxToMarkdown(bytes) : decodePlainText(bytes).text;
      if (!isDocx && raw.includes("\u0000")) {
        skip("不是文字文件");
        continue;
      }
      const secret = detectClassifiedMarking({ filename: f.path.split("/").pop()!, text: raw, headerFooter: isDocx ? docxHeaderFooterTexts(f.path, "", bytes) : [] }).find((x) => x.kind === "state_secret");
      if (secret) {
        skip("带有国家秘密标志，按规定不能导入");
        continue;
      }
      const { note, images, file_day } = isDocx ? { note: { ...readMarkdown(f.path, "").note, body: raw }, images: 0, file_day: undefined } : readMarkdown(f.path, raw);
      if (!note.title) {
        skip("文件名里没有能当标题的字");
        continue;
      }
      if (!note.body && !note.basis) {
        skip("里面没有文字");
        continue;
      }
      if (note.body.length > BODY_MAX) {
        skip(`有 ${(note.body.length / 10_000).toFixed(1)} 万字，超过一条知识的上限（${BODY_MAX / 10_000} 万字）。整本资料请放进事项材料`);
        continue;
      }
      const day = file_day ?? f.day;
      const dated = !note.checked_on && !!day && day <= d.today();
      let title = note.title;
      let dup = false;
      for (let k = 2; ; k++) {
        const had = findByTitle(d, userId, title);
        if (!had || titleKey(had.title) !== titleKey(title)) break;
        if (had.body === note.body) {
          dup = true;
          break;
        }
        title = `${note.title}（${k}）`;
      }
      if (dup) {
        out.same += 1;
        continue;
      }
      d.db.tx(() => saveNote(d, userId, { ...note, title, ...(dated ? { checked_on: day } : {}) }, { kind: "import", matter_id: null, ref: { path: f.path, ...(dated ? { file_day: day } : {}) } }));
      out.added += 1;
      out.images += images;
      if (title !== note.title) out.renamed.push({ path: f.path, title });
    } catch (e) {
      skip(e instanceof DomainError ? e.message : "打不开，文件可能坏了");
    }
  }
  return out;
}

/** 从律师选定的文件夹里取：不跟随链接、不看隐藏文件夹（Obsidian 自己的设置在 .obsidian 里）。 */
export function filesUnder(root: string, workspaceDir: string): { files: ImportFile[]; skipped: ImportReport["skipped"] } {
  const w = walkFolder(root, workspaceDir, IMPORT_MAX_FILES);
  const ok = w.candidates.filter((c) => /\.(md|markdown|txt|docx)$/i.test(c.rel));
  const rest = [...w.candidates.filter((c) => !ok.includes(c)).map((c) => c.rel), ...w.skipped.map((s) => s.rel_path)];
  const skipped = rest.slice(0, 200).map((path) => ({ path, why: "只收 .md、.txt 和 .docx" }));
  if (w.capped || !w.complete) skipped.push({ path: "", why: `一次最多导入 ${IMPORT_MAX_FILES} 份，后面的没有看。可以分文件夹再导` });
  return { files: ok.map((c) => ({ path: c.rel, day: localToday(statSync(c.abs).mtime), bytes: () => (statSync(c.abs).size > FILE_MAX ? Buffer.alloc(FILE_MAX + 1) : readFileSync(c.abs)) })), skipped };
}

/** 一条 → 一个 .md。出处只写是哪一类，不写事项名字。 */
export function toMarkdown(n: NoteRow): string {
  const from: Partial<Record<NoteRow["source_kind"], string>> = { artifact: "办案成果", answer: "AI 的答复", material: "案件材料", law: "法条", team: "团队知识库" };
  const meta: Record<string, unknown> = {
    类别: KIND_TEXT[n.kind],
    ...(n.area ? { 领域: n.area } : {}),
    ...(n.basis ? { 依据: n.basis } : {}),
    状态: STATUS_TEXT[n.status],
    [onlyFileDay(n) ? "文件日期" : "核对日期"]: n.checked_on,
    ...(n.aliases !== "[]" ? { aliases: JSON.parse(n.aliases) as string[] } : {}),
    ...(from[n.source_kind] ? { 来源: from[n.source_kind] } : {}),
    ...(n.reach !== "any" ? { 能用在: LIMITED } : {}),
  };
  return `---\n${stringify(meta, { lineWidth: 0 })}---\n\n${n.body}\n`;
}
/**
 * 整库导出成 zip，里面按类别分文件夹。limited：连同只用在某个客户、某个事项的（里面有案情），要律师自己勾。
 * 来源事项设了隔离、本人不在名单里的，allNotes 本来就不给，导不出去。
 */
export function exportNotes(d: KbDeps, userId: string, limited: boolean, removedFrom: (matterId: string) => boolean = () => false): { zip: Buffer; count: number; left: number; removed: number } {
  // 只用在某个客户、某个事项的条目里有案情：负责人已把本人移出那个事项的，能看，不能拿出去
  const own = allNotes(d, userId);
  const all = own.filter((n) => n.reach === "any" || !n.source_matter_id || !removedFrom(n.source_matter_id));
  // 没勾“连同有案情的”：正文里的链接也不带事项名
  const take = limited ? all : all.filter((n) => n.reach === "any").map(withoutRefs);
  if (take.length === 0) throw new DomainError("validation", all.length > 0 ? "这些知识都只用在各自的客户或事项里。要一起导出，请勾上那一项" : own.length > 0 ? "这些知识来自你已被移出的事项：可以在这里看，不能再导出" : "还没有可以导出的知识", 422, own.length > 0 && all.length === 0 ? { reason: "removed_from_matter" } : undefined);
  const zip = writeZip(take.map((n) => ({ name: `知识库/${KIND_TEXT[n.kind]}/${n.title}.md`, data: Buffer.from(toMarkdown(n), "utf8"), day: localToday(new Date(n.updated_at)) })));
  return { zip, count: take.length, left: all.length - take.length, removed: own.length - all.length };
}
export { KINDS };
