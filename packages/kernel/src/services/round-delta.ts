/**
 * 这一轮追问到底改了哪几处：改前、改后两版逐处比出来（V57 第九轮界面评审必改 2）。
 *
 * 真实任务：律师说“把‘前述’二字去掉，别的都不动”。原来的比法只认“整句大半变了的”，这种小改一处也比不出来，程序就当成“不知道动了哪里”，
 * 把复核对整份文书的五条意见全部交回去改，又改了两段正文、两格表格；答复里照写“超出要求的改动：无”。
 *
 * 基准是同一份文件（lineage）在这一轮之前的最新一版，两边都还原成真名再比：律师自己改过的版本里是真名，助手写的是代号，直接比会整段都不一样。
 * Word 按段、按格比，表格按行对齐后逐格比。算不出来的那份列在 unread，调用方要按“不知道”处理，不能当成没改。
 */
import { changeHunks } from "@zr-legal/docx-engine";
import type { KernelDb } from "../db.ts";
import type { BlobStore } from "../blobs.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { sheetDiff, versionDiff, type ArtRow, type PageDeps } from "./doc-page.ts";

export interface Place {
  filename: string;
  kind: "changed" | "added" | "removed";
  /** 表格写格子的位置（“序号 4 的“核验状态””）；Word 写第几段 */
  at: string;
  /** 这一段（这一格、这一行）改前、改后的全文 */
  before: string;
  after: string;
  /** 公式没动，数跟着别处变了 */
  computed?: true;
  /** 改的是公式本身 */
  formula?: true;
}
export interface RoundDelta {
  /** 这一轮之前就有、这一轮又改过的 */
  places: Place[];
  /** 不是谁改的，是公式跟着别处重算出来的（架构第十八轮 N3） */
  computed: Place[];
  /** 这一轮新出的文件（之前没有） */
  fresh: string[];
  /** 改过但比不出来的 */
  unread: string[];
  /** 改过的文件名（含比不出来的） */
  files: string[];
}
export type DeltaDeps = { db: KernelDb; blobs: BlobStore; restore: PageDeps["restore"] };

/** 同一份文件的两版差在哪里；表格读不准时返回 null。 */
export function placesBetween(deps: DeltaDeps, from: ArtRow, to: ArtRow, filename = to.filename): Place[] | null {
  const page = deps as unknown as PageDeps;
  if (/\.xlsx$/i.test(to.filename)) {
    return sheetDiff(page, from, to)?.map((c) => ({ filename, kind: c.kind, at: c.at ?? "", before: c.before, after: c.after, ...(c.computed ? { computed: true as const } : {}), ...(c.formula ? { formula: true as const } : {}) })) ?? null;
  }
  return versionDiff(page, from, to).map((c) => ({ filename, kind: c.kind, at: c.no === null ? "" : `第 ${c.no} 段`, before: c.before, after: c.after }));
}

/** 能比的几种：Word 文书、修订稿、表格。 */
export const COMPARED = "kind IN ('agent_report','revision_draft','agent_table') AND (lower(filename) LIKE '%.docx' OR lower(filename) LIKE '%.xlsx')";
/**
 * 这一轮改了哪几处。before：只看这一时刻之前登记的版本（首轮交出、复核改稿之前）；after：以这一时刻之前的最新一版为基准（复核之后又改了什么）。
 */
export function roundDelta(deps: DeltaDeps, runId: string, matterId: string, o: { before?: string; after?: string } = {}): RoundDelta {
  const rows = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND ${COMPARED} AND ${LIVE_ARTIFACT} ORDER BY version, created_at`, [matterId]);
  const out: RoundDelta = { places: [], computed: [], fresh: [], unread: [], files: [] };
  const mine = rows.filter((r) => r.run_id === runId && !/"system_generated":true/.test(r.manifest ?? "") && (!o.before || r.created_at <= o.before));
  const groups = new Map<string, ArtRow[]>();
  for (const r of mine) {
    const k = [r.kind, r.audience, r.lineage ?? r.filename].join("\n");
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const list of groups.values()) {
    const to = list.at(-1)!;
    const first = list[0]!;
    const older = rows.filter((r) => r.kind === to.kind && r.audience === to.audience && (r.lineage ?? r.filename) === (to.lineage ?? to.filename) && r.run_id !== runId && r.version < first.version).at(-1);
    const from = o.after ? (list.filter((r) => r.created_at <= o.after!).at(-1) ?? older) : older;
    if (from?.artifact_version_id === to.artifact_version_id) continue;
    if (!from) {
      out.fresh.push(to.filename);
      continue;
    }
    let places: Place[] | null = null;
    try {
      places = placesBetween(deps, from, to);
    } catch {
      // 文件读不出来：按比不出来算
    }
    if (!places) out.unread.push(to.filename);
    else for (const p of places) (p.computed ? out.computed : out.places).push(p);
    if (!places || places.length > 0) out.files.push(to.filename);
  }
  return out;
}

/**
 * 这一轮开始之前，律师在文书页上（自己动手、或叫 AI 改）存过的版本，和任务最后交的那一版差在哪里。
 * 这些改动没有经过独立复核；比不出来的列在 unread。
 */
export function handDelta(deps: DeltaDeps, runId: string, matterId: string, root: string): RoundDelta {
  const at = deps.db.get<{ created_at: string }>(`SELECT created_at FROM runs WHERE run_id = ?`, [runId])?.created_at ?? "9999";
  const rows = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND ${COMPARED} AND ${LIVE_ARTIFACT} AND lineage LIKE ? AND created_at <= ? ORDER BY version, created_at`, [matterId, `run:${root}|%`, at]);
  const out: RoundDelta = { places: [], computed: [], fresh: [], unread: [], files: [] };
  const byHand = (r: ArtRow): boolean => /"saved_by":"/.test(r.manifest ?? "");
  const last = new Map<string, ArtRow[]>();
  for (const r of rows) last.set([r.kind, r.audience, r.lineage].join("\n"), [...(last.get([r.kind, r.audience, r.lineage].join("\n")) ?? []), r]);
  for (const list of last.values()) {
    const to = list.at(-1)!;
    const from = list.filter((r) => !byHand(r)).at(-1);
    if (!byHand(to) || !from) continue;
    let places: Place[] | null = null;
    try {
      places = placesBetween(deps, from, to);
    } catch {
      // 文件读不出来：按比不出来算
    }
    if (!places) out.unread.push(to.filename);
    else for (const p of places) (p.computed ? out.computed : out.places).push(p);
    out.files.push(to.filename);
  }
  return out;
}

/** 动过的地方原来写什么、现在写什么（连律师在文书页上自己改的一起算）。 */
export const editsOf = (...ds: readonly (RoundDelta | null)[]): { file: string; was: string; wrote: string }[] =>
  ds.flatMap((d) => (d ? [...d.places, ...d.computed] : [])).map((x) => ({ file: x.filename, was: x.before, wrote: x.after }));

const flat = (t: string): string => t.replace(/[^一-龥A-Za-z0-9]/g, "");
const sentences = (t: string): string[] => t.split(/(?<=[。；！？\n])/).map((x) => x.trim()).filter(Boolean);
/** 一处改动真正换掉的字：改前没有的是 now，改后没有的是 was。 */
export function piecesOf(p: Pick<Place, "before" | "after">): { was: string; now: string }[] {
  if (!p.before) return [{ was: "", now: p.after }];
  if (!p.after) return [{ was: p.before, now: "" }];
  return changeHunks(p.before, p.after).map((h) => ({ was: p.before.slice(h.a0, h.a1), now: h.added })).filter((h) => h.was || h.now);
}
/** 新写进去的话：整句大半是新的算整句；一句里只换了几个字的，只算换上去的那几个字，不把整句都当成这一轮写的。 */
export function newWords(p: Pick<Place, "before" | "after">): string[] {
  if (!p.after) return [];
  if (!p.before) return sentences(p.after);
  const had = flat(p.before);
  const words = piecesOf(p).map((h) => h.now).filter((w) => flat(w));
  return sentences(p.after).flatMap((s) => {
    const f = flat(s);
    if (!f || had.includes(f)) return [];
    const mine = words.filter((w) => s.includes(w.trim()) || w.includes(s));
    const fresh = mine.reduce((n, w) => n + Math.min(flat(w).length, f.length), 0);
    return fresh * 2 >= f.length ? [s] : mine;
  });
}

const cut = (t: string, n = 28): string => {
  const x = t.replace(/\s+/g, " ").trim();
  return [...x].length > n ? `${[...x].slice(0, n - 1).join("")}…` : x;
};
/** 给律师看的一处：“《律师函》第 5 段去掉“前述””。 */
export function placeText(p: Place): string {
  const name = `《${p.filename.replace(/\.(docx|xlsx)$/i, "")}》`;
  const at = p.at ? `${p.at}` : "";
  if (p.kind === "added") return `${name}${at}新加“${cut(p.after)}”`;
  if (p.kind === "removed") return `${name}删掉“${cut(p.before)}”`;
  const hs = piecesOf(p);
  // 改得碎的、本来就短的（一格、一行抬头）：写整段改成什么；只换一两个字的带上前后几个字，光写“七改成五”看不出是哪里
  const whole = hs.length > 2 || hs.some((h) => h.was.length > 40 || h.now.length > 40) || (p.before.length <= 30 && p.after.length <= 30 && hs.every((h) => h.was && h.now));
  const said = whole ? [{ was: p.before, now: p.after }] : changeHunks(p.before, p.after).map((h) => {
    const was = p.before.slice(h.a0, h.a1);
    if (!was || !h.added || Math.max(was.length, h.added.length) >= 4) return { was, now: h.added };
    const [left, right] = [/[^，。；：、“”（）]{0,5}$/.exec(p.before.slice(0, h.a0))![0], /^[^，。；：、“”（）]{0,3}/.exec(p.before.slice(h.a1))![0]];
    return { was: `${left}${was}${right}`, now: `${left}${h.added}${right}` };
  }).filter((h) => h.was || h.now);
  return `${name}${at}${said.map((h) => (!h.was ? `加上“${cut(h.now)}”` : !h.now ? `去掉“${cut(h.was)}”` : `由“${cut(h.was)}”改成“${cut(h.now)}”`)).join("、")}`;
}
/** 几处合起来说；放不下的写还有几处。 */
export function placesText(places: readonly Place[], max = 5): string {
  const shown = places.slice(0, max).map(placeText);
  return `${shown.join("；")}${places.length > max ? `；另有 ${places.length - max} 处` : ""}`;
}
