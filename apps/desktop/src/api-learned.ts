/** “学到的东西”、办案要点、我的方法与知识库的接口（V55 B3、C3、R-29、R-31）。返回形状以内核 learned-api.ts、library.ts 为准。 */
import { invoke } from "./api.ts";
import { methodName } from "./lib/labels.ts";
import type { LearnedChoice, Scope } from "./lib/learned-page.ts";

export type LearnedStatus = "candidate" | "active" | "paused" | "retired";
export type BasisType = "law" | "court" | "client" | "judgment";
export interface MethodStep {
  text: string;
  from: string;
  /** 预览时：这一步里带了当事人等案情，提示改掉 */
  problem?: string | null;
}
export interface MethodBody {
  title: string;
  purpose: string;
  base_skill: string | null;
  steps: MethodStep[];
  checks: string[];
  version?: number;
  /** 从别处带进来的：永久标记，只能自己用 */
  foreign?: { name: string; source: string; license: string | null } | null;
}
export interface EffectSide {
  drafts: number;
  /** 写法：这种改法本人动手改了几处 */
  fixes: number | null;
  /** 平均改了几成字 */
  ratio: number | null;
}
export interface Effect {
  used: number;
  handled: number;
  held: number;
  again: number;
  bad: number;
  before: EffectSide | null;
  after: EffectSide | null;
}
export interface Stopped {
  item_id: string;
  text: string;
  why: string;
}
interface ItemBase {
  item_id: string;
  status: LearnedStatus;
  scope: Scope;
  source_matter_id: string | null;
  source_title: { title: string; lifecycle: string } | null;
  source_state: "none" | "ok" | "gone" | "left";
  /** 文字里认出的来源事项当事人：改掉之前不会用到别的事项 */
  source_names: string[];
  uses: number;
  reverts: number;
  pause_reason: string | null;
  library_matter_id: string | null;
  library_item_id: string | null;
  /** 带上之后管不管用（V57 D-720） */
  effect?: Effect;
  /** 以前留下几版，可以回去 */
  versions?: number;
  created_at: string;
  updated_at: string;
}
export interface StyleItem extends ItemBase {
  kind: "style";
  tier: "format" | "wording";
  body: { text: string; from?: string; to?: string };
}
export interface PointItem extends ItemBase {
  kind: "point";
  tier: null;
  body: { text: string; basis: string | null; basis_type: BasisType };
}
export interface MethodItem extends ItemBase {
  kind: "method";
  tier: null;
  body: MethodBody & { version: number };
  base_title?: string | null;
  /** 底版在存下之后升级过 */
  base_moved?: { from: string; to: string } | null;
}
export type LearnedItem = StyleItem | PointItem | MethodItem;

export interface UsedIn {
  matter_id: string;
  matter_title: string;
  run_id: string;
  at: string;
  artifacts: { artifact_version_id: string; filename: string; status: string }[];
}
export interface Origin {
  matter_id: string;
  matter_title: string;
  artifact_version_id: string | null;
  filename: string | null;
  n: number;
  at: string;
  edits: { before: string; after: string }[];
}
export interface PickedItem {
  item_id: string;
  kind: "style" | "point";
  text: string;
  basis?: string | null;
  basis_type?: BasisType;
  from_library?: string;
}
export interface ForRun {
  use: PickedItem[];
  ask: { item_id: string; kind: "style" | "point"; text: string; source_title: string | null; members: string[]; reason: "members" | "source_gone" }[];
  /** why：来源事项的内容不能带出去；没有 why 的是写着来源案件的当事人 */
  blocked: { item_id: string; text: string; why?: string }[];
  instructions: { id: string; text: string }[];
  /** 同一个案子的别的任务里定的：这次不带，勾了才带 */
  elsewhere?: { id: string; text: string; from: string }[];
  /** 律师连起来的原文；docs 两头都在这次范围里才带 */
  links?: { id: string; text: string; docs: string[] }[];
}
export interface UsedView {
  styles: number;
  points: number;
  mine: boolean;
  by?: string;
  by_name?: string | null;
  hidden?: number;
  /** 本人：每条与影响的段落；能签发的人：只有文字 */
  items: { item_id?: string; kind: "style" | "point"; text: string; blocks?: string[]; source_title?: { title: string } | null; library?: string; library_name?: string; status?: LearnedStatus; outcome?: "held" | "again" | "reverted" | "wrong" | null }[];
  /** own：本人的方法；false = 知识库里的。 */
  method?: { item_id: string; title: string; own: boolean } | null;
}

export interface SharedMethod {
  item_id: string;
  body: MethodBody;
  scope: Scope;
  library: { matter_id: string; name: string; scope: "team" | "firm" };
  version: string;
  must: boolean;
  base_title: string | null;
  base_moved?: { from: string; to: string } | null;
}
/** 读了一个方法包（还没保存）。 */
export interface ImportedMethod extends Omit<MethodDraft, "foreign"> {
  foreign: { name: string; license: string | null };
  notes: string[];
}
/** 用过几次之后每次都要补的话（V56 D-522）：本机按规则挑，带案情的不列。 */
export interface SkillAsk {
  text: string;
  tasks: number;
  at: string;
  matter_title: string;
  /** 话里带着“对方、三天”这类字，可能是那件案子的事：列出来，默认不勾（D-674） */
  unsure?: boolean;
}
export interface SkillHint {
  /** 本人技能的编号，或 skill:<内置技能编号> */
  target: string;
  kind: "mine" | "builtin";
  title: string;
  runs: number;
  corrected: number;
  asks: SkillAsk[];
  specific: number;
}
export interface MethodDraft extends MethodBody {
  from_run_id: string | null;
  source_matter_id: string | null;
  scope: Scope;
  steps: MethodStep[];
  problem: string | null;
  /** 以哪个内置技能为底（中文名）；没有的为 null */
  base_title?: string | null;
}

export interface LibraryVersion {
  submission: string;
  /** 知识条目（V57 D-745）只有 title、body、kind、area、basis、checked_on */
  content: { text?: string; basis?: string | null; basis_type?: BasisType; body?: string; kind?: string; area?: string; checked_on?: string } & Partial<MethodBody>;
  scope: Scope;
  note: string | null;
  /** 来源事项编号；null = 提交人说不来自任何在办案件 */
  source?: string | null;
  by: string;
  at: string;
  status: "pending" | "approved" | "rejected" | "expired" | "stopped";
  decided_by: string | null;
  decided_at: string | null;
  decided_note: string | null;
}
export interface LibraryEntry {
  entry_id: string;
  type: "point" | "method" | "note";
  current: LibraryVersion | null;
  must: boolean;
  retired: boolean;
  /** 正在用的那一版因为来源事项停用了 */
  paused: { version: LibraryVersion; must: boolean } | null;
  /** 几位同事带上过、管不管用；flag = 该请批准人看一眼的原因（V57 D-722） */
  effect?: { people: number; used: number; held: number; again: number; wrong: number; flag: string | null } | null;
  versions: LibraryVersion[];
}
export interface LibraryView {
  matter_id: string;
  name: string;
  scope: "team" | "firm";
  my_role: string | null;
  can_approve: boolean;
  can_must: boolean;
  entries: LibraryEntry[];
  members: { user_id: string; name: string; role: string; can_approve: boolean }[];
  me: string;
  names: Record<string, string>;
}
export type LibraryLite = Omit<LibraryView, "entries" | "members" | "me" | "names">;

export const learnedApi = {
  list: () => invoke<{ items: LearnedItem[]; stopped?: Stopped[]; libraries: LibraryLite[] }>("learned.list", {}),
  /** 自动停掉的几条看过了 */
  told: () => invoke<{ ok: true }>("learned.told", {}),
  versions: (item_id: string) => invoke<{ versions: { version: number; body: { text?: string } & Partial<MethodBody>; scope: Scope; replaced_at: string }[] }>("learned.versions", { item_id }),
  restore: (item_id: string, version: number) => invoke<{ item: LearnedItem }>("learned.restore", { item_id, version }),
  /** 这一条这次用得不对 / 撤回这句话 */
  mark: (item_id: string, run_id: string, wrong: boolean) => invoke<{ ok: true; paused: Stopped | null }>("learned.mark", { item_id, run_id, wrong }),
  setStatus: (item_id: string, status: "active" | "paused" | "retired") => invoke<{ item: LearnedItem; used_in: UsedIn[] }>("learned.set_status", { item_id, status }),
  pauseStyles: (paused: boolean) => invoke<{ changed: number }>("learned.pause_styles", { paused }),
  keepStyle: (item_id: string, onlyHere: boolean) => invoke<{ kept: "matter" | "always"; item?: LearnedItem }>("learned.keep_style", { item_id, ...(onlyHere ? { only_here: true } : {}) }),
  setStyleScope: (item_id: string, scope: Scope) => invoke<{ kept: "always" }>("learned.keep_style", { item_id, scope }),
  savePoint: (p: { item_id?: string; text: string; basis: string; basis_type: BasisType; scope: Scope; source_matter_id?: string | null; no_source?: boolean }) => invoke<{ item: PointItem }>("learned.save_point", p),
  draftPoint: (matter_id: string, text: string) => invoke<{ text: string; rewritten: boolean; scope: Scope; problem: string | null }>("learned.draft_point", { matter_id, text }),
  draftMethod: (run_id: string) => invoke<MethodDraft>("learned.draft_method", { run_id }),
  /** 按一句话改：只返回改后的样子，不保存 */
  reviseMethod: (m: { title: string; purpose: string; steps: { text: string; from: string }[]; checks: string[] }, ask: string, from: { item_id?: string; source_matter_id?: string } = {}) => invoke<{ title: string; purpose: string; steps: { text: string; from: string; problem: string | null }[]; checks: string[]; problem: string | null }>("learned.revise_method", { ...m, ask, ...from }),
  hints: async () => ({ hints: (await invoke<{ hints: SkillHint[] }>("learned.skill_hints", {})).hints.map((h) => ({ ...h, title: methodName(h.title) })) }),
  skipHint: (target: string) => invoke<{ ok: true }>("learned.skip_hint", { target }),
  importMethod: (filename: string, data_b64: string) => invoke<ImportedMethod>("learned.import_method", { filename, data_b64 }),
  saveMethod: (p: Omit<MethodBody, "foreign"> & { item_id?: string; scope: Scope; from_run_id?: string | null; source_matter_id?: string | null; foreign?: { name: string; source: string; license: string | null; rights: boolean } }) => invoke<{ item: MethodItem }>("learned.save_method", { ...p }),
  methods: async () => {
    const r = await invoke<{ mine: MethodItem[]; shared: SharedMethod[]; import_allowed?: boolean }>("learned.methods", {});
    // 内置技能的名称带着内部档位词，进界面前统一去掉
    const clean = <T extends { base_title?: string | null }>(x: T): T => (x.base_title ? { ...x, base_title: methodName(x.base_title) } : x);
    // 旧内核没有这一项 = 允许
    return { mine: r.mine.map(clean), shared: r.shared.map(clean), import_allowed: r.import_allowed !== false };
  },
  forRun: (matter_id: string, p: { skill?: string; output?: string; goal?: string }) => invoke<ForRun>("learned.for_run", { matter_id, ...p }),
  usedIn: (item_id: string) => invoke<{ used_in: UsedIn[] }>("learned.used_in", { item_id }),
  origin: (item_id: string) => invoke<{ origins: Origin[] }>("learned.origin", { item_id }),
  fromMatter: (matter_id: string) => invoke<{ items: LearnedItem[] }>("learned.from_matter", { matter_id }),
  ofRun: (run_id: string) => invoke<UsedView>("learned.of_run", { run_id }),
  ofArtifact: (artifact_version_id: string) => invoke<UsedView>("learned.of_artifact", { artifact_version_id }),
};

export const libraryApi = {
  list: () => invoke<{ libraries: LibraryView[] }>("library.list", {}),
  create: (name: string, scope: "team" | "firm") => invoke<LibraryView>("library.create", { name, scope }),
  submit: (matter_id: string, item_id: string, note: string) => invoke<{ entry_id: string }>("library.submit", { matter_id, item_id, ...(note ? { note } : {}) }),
  decide: (matter_id: string, p: { entry_id: string; submission?: string; action: "approve" | "reject" | "retire"; must?: boolean; note?: string }) => invoke<LibraryView>("library.decide", { matter_id, ...p }),
  copy: (entry_id: string) => invoke<{ item: MethodItem }>("library.copy", { entry_id }),
};

export type { LearnedChoice };
