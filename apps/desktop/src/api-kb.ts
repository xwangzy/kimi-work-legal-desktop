/** 本地知识库的接口（V57 D-742～D-747）。返回形状以内核 kb-api.ts 为准。 */
import { browserDownload, chooseSaveTarget, invoke, pickMaterialFolder } from "./api.ts";

export type NoteKind = "rule" | "case" | "practice" | "clause" | "other";
export type NoteStatus = "active" | "doubt" | "old";
export type Reach = "any" | "client" | "matter";

export interface NoteHead {
  id: string;
  side: "own" | "team";
  title: string;
  kind: NoteKind;
  area: string;
  status: NoteStatus;
  checked_on: string;
  updated_at: string;
  snippet: string;
  /** 要重新核对：标了待核对，或引的法条变了 */
  check: boolean;
  /** 只能用在同一客户或来源事项 */
  limited?: boolean;
  library?: string;
}
export interface LawHit {
  law: string;
  article: number;
  name: string;
  effective: string;
  snippet: string;
}
export interface NoteList {
  items: NoteHead[];
  total: number;
  laws: LawHit[];
  check: number;
  libraries: string[];
}
export type LawState = "ok" | "changed" | "newer" | "repealed" | "future" | "missing" | "unknown";
export interface LawRef {
  raw: string;
  target: string;
  law_name: string;
  article: number;
  state: LawState;
  note: string;
  lsv_id: string | null;
  effective: string | null;
  text: string | null;
  before?: { effective: string; text: string };
  /** 正文里同一条的别的写法 */
  also?: string[];
}
export interface NoteSourceView {
  kind: "own" | "import" | "artifact" | "answer" | "material" | "law" | "team";
  filename?: string;
  artifact_version_id?: string;
  document_version_id?: string;
  run_id?: string;
  law?: string;
  article?: number;
  library?: string;
  path?: string;
  file_day?: string;
  matter_id: string | null;
  matter_title: string | null;
  /** 来源事项的客户 */
  client: string | null;
  /** 来源事项删了，或本人不在里面了 */
  gone: boolean;
}
export interface NoteView {
  note: { id: string; side: "own" | "team"; title: string; aliases: string[]; kind: NoteKind; area: string; body: string; basis: string; status: NoteStatus; checked_on: string; reach?: Reach; rev?: number; updated_at: string };
  source?: NoteSourceView;
  library?: { matter_id: string; name: string; scope: "team" | "firm"; by: string; at: string; /** 本人交上去的：自己手上那份 */ mine: string | null };
  links: {
    notes: { label: string; note_id: string | null; title: string | null }[];
    matters: { matter_id: string; title: string | null }[];
    artifacts: { artifact_version_id: string; matter_id: string | null; filename: string | null }[];
    cases: { label: string; key: string }[];
  };
  laws: LawRef[];
  backlinks: { note_id: string; title: string; text: string }[];
  mentions: { note_id: string; title: string; text: string }[];
  uses: { run_id: string; matter_id: string; at: string; matter_title: string }[];
  submitted?: { matter_id: string; name: string; status: "pending" | "approved" | "rejected" | "expired" | "retired"; changed: boolean } | null;
}
/** 从哪里存来的：交给内核核对权限后记下。 */
export type SourceArg = { artifact_version_id: string } | { document_version_id: string } | { run_id: string } | { library_entry: string } | { law: string; article: number } | { matter_id: string; answer?: true } | { answer: true };
export interface NoteFields {
  title: string;
  aliases: string[];
  kind: NoteKind;
  area: string;
  body: string;
  basis: string;
  status: NoteStatus;
  reach: Reach;
}
/** 存之前的草稿：成果带正文，其余由界面放进要存的字。 */
export interface NoteDraft {
  title: string;
  body: string;
  basis: string;
  kind: NoteKind;
  status: NoteStatus;
  from: NoteSourceView;
}
export type SaveNote = Partial<NoteFields> & { note_id?: string; rev?: number; checked_on?: string; source?: SourceArg };

export interface GraphNode {
  id: string;
  kind: "note" | "law" | "case" | "matter" | "artifact";
  label: string;
  hop: number;
  law?: string;
  article?: number;
  matter_id?: string;
  trouble?: true;
  shared?: true;
}
export interface Graph {
  center: string;
  nodes: GraphNode[];
  edges: { from: string; to: string }[];
  /** 太多没画出来的 */
  left: number;
}
export interface LinkOption {
  kind: GraphNode["kind"];
  label: string;
  insert: string;
  detail: string;
}
export interface ImportReport {
  added: number;
  same: number;
  renamed: { path: string; title: string }[];
  skipped: { path: string; why: string }[];
  images: number;
}
/** 开工前列出来的一条。 */
export interface RunNote {
  id: string;
  title: string;
  kind: NoteKind;
  excerpt: string;
  why: string;
  /** 标题没对上、内容像 */
  maybe?: true;
  from: "own" | { library: string };
  may: { state: "ok" } | { state: "ask"; source_title: string | null; members: string[] } | { state: "no"; why: string };
  trouble: string[];
  checked_on: string;
  /** checked_on 是导入时的文件日期，还没核对过 */
  file_day?: boolean;
  unchecked?: boolean;
}
/** 带进这次任务的条目；ok = 本人看过名字、仍决定带的 */
export interface KnowledgeChoice {
  use: string[];
  ok: string[];
}
/** 任务快照里带了哪几条 */
export interface RunKnowledge {
  items: { id: string; title: string; kind: NoteKind; text: string; of?: number; checked_on: string; trouble: string[]; library?: string }[];
}

export const kbApi = {
  list: (q: { q?: string; kind?: NoteKind; status?: "old" | "all"; check?: boolean; side?: "own" | "team"; limit?: number; offset?: number; laws?: boolean } = {}) => invoke<NoteList>("kb.list", q),
  get: (id: string) => invoke<NoteView>("kb.get", { id }),
  save: (n: SaveNote) => invoke<NoteView & { relinked: number }>("kb.save", { ...n }),
  mark: (id: string, status: NoteStatus) => invoke<NoteView>("kb.mark", { id, status }),
  remove: (id: string) => invoke<{ deleted: true; linked: number }>("kb.delete", { id }),
  connect: (from: string, to: string) => invoke<NoteView>("kb.connect", { from, to }),
  graph: (at: { id: string } | { matter_id: string }, hops: 1 | 2) => invoke<Graph>("kb.graph", { ...at, hops }),
  linkOptions: (q: string, except?: string) => invoke<{ options: LinkOption[] }>("kb.link_options", { q, ...(except ? { except } : {}) }),
  draft: (source: SourceArg) => invoke<NoteDraft>("kb.draft", { source }),
  submit: (id: string, matterId: string, note: string) => invoke<NoteView>("kb.submit", { id, matter_id: matterId, note }),
  forRun: (matterId: string, about: { goal?: string; skill?: string; q?: string }) => invoke<{ any?: boolean; items: RunNote[] }>("kb.for_run", { matter_id: matterId, ...about }),
  ofMatter: (matterId: string) => invoke<{ items: { id: string; title: string; reach: Reach; kind: NoteKind }[] }>("kb.of_matter", { matter_id: matterId }),
};

const readBase64 = (f: File): Promise<string> =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => no(r.error ?? new Error("读不出这个文件"));
    r.readAsDataURL(f);
  });
/** 选一个文件夹导进来。桌面客户端由主进程弹系统对话框，页面只拿句柄；浏览器里打开时用文件夹输入框逐个读。返回 null = 没选。 */
export async function importFolder(fallback: HTMLInputElement | null): Promise<ImportReport | null | undefined> {
  const f = await pickMaterialFolder();
  if (f === null) return null;
  if (f === undefined) return fallback?.click(), undefined;
  return invoke<ImportReport>("kb.import", { folder_handle: f.handle });
}
export async function importPicked(list: FileList): Promise<ImportReport> {
  const files = [...list].filter((f) => /\.(md|markdown|docx)$/i.test(f.name) && !/(^|\/)\./.test(f.webkitRelativePath || f.name)).slice(0, 500);
  return invoke<ImportReport>("kb.import", { files: await Promise.all(files.map(async (f) => ({ path: f.webkitRelativePath || f.name, data_base64: await readBase64(f), day: new Date(f.lastModified - new Date(f.lastModified).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }))) });
}
/** 导出成普通 .md 文件夹（压缩包）。返回 null = 没选位置。 */
export async function exportNotes(limited: boolean): Promise<{ filename: string; count: number; left: number; removed?: number } | null> {
  const target = await chooseSaveTarget("知识库.zip", "case");
  if (target === null) return null;
  const r = await invoke<{ filename: string; count: number; left: number; removed?: number; data_base64?: string }>("kb.export", { limited, ...(target ? { save_handle: target.handle } : {}) });
  if (!target && r.data_base64) browserDownload(r.data_base64, r.filename, "application/zip");
  return r;
}
