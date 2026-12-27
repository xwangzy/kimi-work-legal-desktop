/**
 * 篇幅（V55 恢复第 9 项）：一份文书有多少字、比上一版多或少多少、有没有超过律师定的篇幅。
 *
 * - 字数由内核数正文得出，数法同 Word 状态栏的“字数”：一个汉字或全角标点算一个字，连在一起的字母、数字算一个字；不含页眉页脚、批注和已标删除的文字。
 * - 目标只有两种：不超过多少字；别比上一版长。写进任务或这次修改，做完再核对，超出如实显示，不截断、不重做。
 */
import { DomainError } from "@zr-legal/domain";
import { projectDocx } from "@zr-legal/docx-engine";
import type { KernelDb } from "../db.ts";
import { authorsOf, originalBytes, originOfAuthor, parseManifest, type ArtRow, type PageDeps, draftOf, load, pendingChanges } from "./doc-page.ts";

export interface LengthTarget {
  /** 不超过多少字 */
  max?: number;
  /** 别比上一版长 */
  keep?: true;
}
export const LENGTH_MIN = 100;
export const LENGTH_MAX = 100_000;

const WIDE = /[⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿“”‘’—…·\u{20000}-\u{3ffff}]/gu;

/** 一段文字的字数（同 Word 的“字数”）。纯函数。 */
export function countText(s: string): number {
  const wide = s.replace(/　/g, " ").match(WIDE)?.length ?? 0;
  const rest = s.replace(WIDE, " ").split(/\s+/).filter(Boolean).length;
  return wide + rest;
}

/** 正文字数。 */
export function docxLength(bytes: Buffer): number {
  return projectDocx(bytes).blocks.reduce((n, b) => n + countText(b.text), 0);
}

interface Counted {
  chars: number;
  /** 正文里还没接受或拒绝的修改，按作者各有几处 */
  by: Record<string, number>;
}
const cache = new Map<string, Counted>();
/** 一个成果版本的正文字数（真名形态）；读不出来的返回 null，不编一个数。 */
export const versionLength = (deps: PageDeps, art: ArtRow): number | null => counted(deps, art)?.chars ?? null;

/** 同一版本只数一次。 */
function counted(deps: PageDeps, art: ArtRow): Counted | null {
  if (!/\.docx$/i.test(art.filename)) return null;
  const k = `${art.artifact_version_id}|${art.sha256}`;
  if (cache.has(k)) return cache.get(k)!;
  let n: Counted;
  try {
    const { blocks } = projectDocx(originalBytes(deps, art));
    const by: Record<string, number> = Object.create(null);
    for (const c of blocks.flatMap((b) => b.changes)) by[c.author] = (by[c.author] ?? 0) + 1;
    n = { chars: blocks.reduce((t, b) => t + countText(b.text), 0), by };
  } catch {
    return null;
  }
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  cache.set(k, n);
  return n;
}

/** 收到的目标篇幅。没给是 null；写错明确拒绝。 */
export function lengthTargetOf(v: unknown): LengthTarget | null {
  if (v === undefined || v === null) return null;
  const o = v as { max?: unknown; keep?: unknown };
  if (typeof v !== "object" || Array.isArray(v)) throw new DomainError("validation", "篇幅设置不对", 422);
  if (o.keep === true && (o.max === undefined || o.max === null)) return { keep: true };
  if (Number.isSafeInteger(o.max) && (o.max as number) >= LENGTH_MIN && (o.max as number) <= LENGTH_MAX && !o.keep) return { max: o.max as number };
  throw new DomainError("validation", `篇幅请填 ${LENGTH_MIN} 到 ${LENGTH_MAX} 之间的字数`, 422, { field: "length_target" });
}

const parseTarget = (v: unknown): LengthTarget | null => {
  try {
    return lengthTargetOf(typeof v === "string" ? JSON.parse(v) : v);
  } catch {
    return null;
  }
};

/** 给模型的一句要求。keep 的上限由内核数好写进去，不让模型自己估。 */
export function lengthLine(t: LengthTarget | null, before: number | null): string {
  const cap = t?.max ?? (t?.keep ? before : null);
  if (t?.keep && cap === null) return "【篇幅】律师要求：这次改完不要比上一版长。加内容的同时删掉可有可无的话；依据、事实和请求不能为了篇幅删掉。\n";
  if (cap === null || cap === undefined) return "";
  return `【篇幅】律师要求：每份文书正文不超过 ${cap} 字${t?.keep ? "（上一版的字数，别再变长）" : ""}。写得紧凑，不要为了篇幅删掉依据、事实和请求；确实写不下的，先保内容，在最后的答复里说明超在哪里。\n`;
}

export interface LengthCheck {
  target: LengthTarget;
  /** 这次的上限（别再变长的，就是上一版的字数）；没有上一版可比的为 null */
  limit: number | null;
  chars: number;
  over: number;
}

/** 按实际字数核对。纯函数。 */
export function checkLength(t: LengthTarget | null, chars: number | null, before: number | null): LengthCheck | null {
  if (!t || chars === null) return null;
  const limit = t.max ?? before;
  return { target: t, limit, chars, over: limit === null ? 0 : Math.max(0, chars - limit) };
}

const runTarget = (db: KernelDb, runId: string | null): LengthTarget | null => {
  if (!runId) return null;
  const r = db.get<{ input_snapshot: string | null }>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [runId]);
  try {
    return parseTarget(JSON.parse(r?.input_snapshot ?? "{}")?.length_target);
  } catch {
    return null;
  }
};

/** 这一版是照什么篇幅写的：在文书上改出来的看版本自己的登记，助手在任务里写的看任务。 */
export function targetOfVersion(db: KernelDb, art: Pick<ArtRow, "manifest" | "run_id">): LengthTarget | null {
  const m = parseManifest(art);
  return m.saved_by ? parseTarget(m.draft?.length_target) : runTarget(db, art.run_id);
}

export interface VersionLength {
  chars: number | null;
  /** 比它改自的那一版多（正）或少（负）多少字；没有上一版或数不出来为 null */
  delta: number | null;
  check: LengthCheck | null;
}

/** 一串版本的字数、差与核对。上一版 = 改自的那一版（baseline），没有记录的按先后。 */
export function versionLengths(deps: PageDeps, rows: readonly ArtRow[]): VersionLength[] {
  const at = new Map(rows.map((r, i) => [r.artifact_version_id, i]));
  const chars = rows.map((r) => versionLength(deps, r));
  return rows.map((r, i) => {
    const p = r.baseline_id && at.has(r.baseline_id) ? at.get(r.baseline_id)! : i - 1;
    const before = p >= 0 ? chars[p]! : null;
    const now = chars[i]!;
    return { chars: now, delta: now === null || before === null ? null : now - before, check: checkLength(targetOfVersion(deps.db, r), now, before) };
  });
}

/** 本人上次看到的那一版（versions 按先后，只看这一版之前的）：自己在界面上存的、打开过的都算；助手替他写出来、他还没打开的不算。 */
export function lastSeenOf<T extends { artifact_version_id: string; created_by: string; manifest: string | null; matter_id?: string }>(deps: PageDeps, matterId: string, before: readonly T[], userId: string): T | undefined {
  if (before.length === 0) return undefined;
  const opened = new Set(deps.db.all<{ v: string }>(`SELECT artifact_version_id AS v FROM artifact_seen WHERE matter_id = ? AND user_id = ?`, [matterId, userId]).map((x) => x.v));
  return before.findLast((x) => opened.has(x.artifact_version_id) || (x.created_by === userId && !!parseManifest({ manifest: x.manifest }).saved_by));
}

/**
 * 任务页、问答栏里的一份文书：字数、有没有超过定的篇幅，和这一轮开始之前的那一版比差多少。不是 Word 的不带。
 * 一件任务里助手会存好几版（写完、逐处改、复核后再改），只和上一版比说的是最后那一小步，所以跳过同一次任务里存的。
 * 也不拿本人上次打开的那一版当底：连追三轮、中间没打开过，“这一轮改了什么”会把前两轮的也算进来（V57 第十轮界面评审必改 1，改 D-616）。
 */
export function artifactLength(deps: PageDeps, artifactVersionId: string, userId?: string): { length?: VersionLength; since?: { artifact_version_id: string; version: number }; changes?: number } {
  const art = deps.db.get<ArtRow>(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [artifactVersionId]);
  const sheet = !!art && /\.xlsx$/i.test(art.filename);
  if (!art || art.status === "superseded" || (!sheet && !/\.docx$/i.test(art.filename))) return {};
  // 本人自己改的几处不用再点，不算“还没处理”（V57 产品负责人第四轮：律师改了两处存成新版，任务页写“2 处修改还没处理”）
  const authors = userId ? authorsOf(art, null) : {};
  // 手头有没存的改动的，按那一份算：他刚在工作台定完八条，这里不能还写“5 处修改还没处理”（产品负责人第五轮）
  const draft = !sheet && userId ? draftOf(deps, artifactVersionId, userId) : null;
  const open = sheet ? 0 : draft ? pendingChanges(load(deps, art, userId!), userId!).filter((x) => x.origin !== "self").length : Object.entries(counted(deps, art)?.by ?? {}).reduce((n, [who, k]) => n + (userId && originOfAuthor(who, authors, userId) === "self" ? 0 : k), 0);
  const changes = open > 0 ? { changes: open } : {};
  const rows = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = ? AND lineage IS ? AND status <> 'superseded' AND version <= ? ORDER BY version`, [art.matter_id, art.kind, art.audience, art.lineage, art.version]);
  const byHand = !!parseManifest(art).saved_by;
  const earlier = byHand ? [] : rows.filter((r) => r.artifact_version_id !== artifactVersionId && (r.run_id !== art.run_id || !!parseManifest(r).saved_by));
  const since = earlier.at(-1);
  // 表格没有篇幅这回事，只要上次看的是哪一版（改了哪几格拿它比）
  if (sheet) return since ? { since: { artifact_version_id: since.artifact_version_id, version: rows.indexOf(since) + 1 } } : {};
  if (since) {
    const [before, now] = [versionLength(deps, since), versionLength(deps, art)];
    const at = { artifact_version_id: since.artifact_version_id, version: rows.indexOf(since) + 1 };
    return now === null ? { since: at } : { ...changes, length: { chars: now, delta: before === null ? null : now - before, check: checkLength(targetOfVersion(deps.db, art), now, before) }, since: at };
  }
  const r = versionLengths(deps, rows).pop();
  return r && r.chars !== null ? { ...changes, length: r } : {};
}
