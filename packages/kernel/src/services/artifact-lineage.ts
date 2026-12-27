/**
 * 成果的“同一份文件”（v9.4 第 25 批走查发现）：版本原来按（事项、种类、受众）编号与比较——同一事项里两次 Agent 任务各出一份 Word，
 * 种类都是 agent_report，后一份就成了前一份的“新版本”：前一份不能签发（“已有更新版本”），已签发的验签变成无效，交付包也把它算作被取代。
 * 改为按 lineage 判断“有没有更新版本”：
 * - 内核场景的成果（审合同、整理案卷……）：同一场景、同一组输入材料、同名（去掉末尾日期）的是同一份——重审同一份合同是新版，审另一份合同不是；
 * - Agent 用工具出的文件：同一条追问链（追问沿 followup_of 回到最初那次任务）里同名的是同一份；另起任务重写同名文书不算新版（复核 Q7-03：
 *   “律师函”“审查意见书”这类通用名在一个事项里会出现多份不同的文件）；
 * - 任务的最终回复草稿（都叫“草稿-日期.md”）：按追问链；
 * - 审查工作台导出的意见表、修订建议：按所审的那份合同；表格审阅导出的表与文书：按那张审阅表；
 * - 没有 lineage 的（告知书、周报等每个事项一份的种类）照旧按种类。
 * 版本号仍按种类递增（库里的唯一约束不变）；界面显示的“第 n 版”是这份文件里的第几版。
 */
import { TERMINAL_RUN_STATUSES } from "@zr-legal/domain";
import type { KernelDb } from "../db.ts";

/** 文件名末尾的日期（fileDay 写的“-2026-10-23”）与“部分完成”不算文件身份：追问隔天再出、先部分后完整，仍是同一份。只去末尾的（复核 Q7-03：“2026-10-01会议纪要”与“2026-10-15会议纪要”是两份）。 */
export function docNameKey(filename: string): string {
  return filename.replace(/-\d{4}-\d{2}-\d{2}(-部分完成)?(?=(\.[A-Za-z0-9]{1,8})?$)/, "").trim();
}

/** 追问链的第一次任务（沿 input_snapshot.followup_of 回溯；防环，至多 100 步）。 */
export function chainRoot(db: KernelDb, runId: string): string {
  return chainRuns(db, runId).at(-1)!;
}
/** 追问不改任务的名字：一件事从头到尾叫最初那句话（V57 界面评审第二轮第 24 条）。 */
export function threadTitle(db: KernelDb, runId: string): string {
  let s: { title?: unknown; goal?: unknown } = {};
  try {
    s = JSON.parse(db.get<{ input_snapshot: string | null }>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [chainRoot(db, runId)])?.input_snapshot ?? "{}");
  } catch {
    // 快照读不出来：按没有名字算，界面照旧用这一轮的话
  }
  const t = [...String((typeof s.title === "string" && s.title) || s.goal || "").replace(/\s+/g, " ").trim()];
  return t.length > 40 ? `${t.slice(0, 39).join("")}…` : t.join("");
}
/** 同一张卡片在一个事项里做过几回时，靠成果写的对象分清是哪一件（“依据与发送前核对-2026年10月花材款.xlsx”→“2026年10月花材款”）；还没有成果的为空串。文件名里有代号、又没法还原的跳过，不把代号给律师看。 */
export function threadAbout(db: KernelDb, runId: string, restore?: (s: string) => string): string {
  const root = chainRoot(db, runId);
  const files = db.all<{ filename: string }>(`SELECT filename FROM artifact_versions WHERE matter_id = (SELECT matter_id FROM runs WHERE run_id = ?) AND run_id = ? AND kind IN ('agent_report','agent_table') ORDER BY CASE kind WHEN 'agent_report' THEN 0 ELSE 1 END, created_at DESC`, [root, root]);
  for (const f of files) {
    if (!restore && f.filename.includes("〔自然人·")) continue;
    const t = /^[^-]+-(.*[一-鿿].*)$/.exec(docNameKey(f.filename).replace(/\.[A-Za-z0-9]{1,8}$/, "").replace(/-截至[\d-]+$/, ""))?.[1]?.trim();
    if (t) return restore ? restore(t) : t;
  }
  return "";
}
/** 任务名带上对象：“律师函 / 催告函 · 2026年10月花材款”。 */
export function threadName(db: KernelDb, runId: string): string {
  return [threadTitle(db, runId), threadAbout(db, runId)].filter(Boolean).join(" · ");
}
export interface RunNaming {
  /** 追问算同一件事：最初那次任务的编号 */
  thread: string;
  /** 同一张卡片在这个事项里做过几回时才有：这一回写的是什么；还没有成果、第一次还在做的为空串（界面写时间） */
  about?: string;
}
/**
 * 一个事项里各次任务怎么分得开：侧栏、全部任务、等我处理、成果、记录都用这一份。
 * 原先只有侧栏和任务页带对象，成果页、等我处理里三封“律师函”长得一样（V57 第七轮界面评审该改 2）。
 */
export function runNaming(db: KernelDb, matterId: string, restore?: (s: string) => string): (runId: string) => RunNaming {
  const rows = db.all<{ run_id: string; status: string; title: string | null; prev: string | null }>(
    `SELECT run_id, status, json_extract(CASE WHEN json_valid(input_snapshot) THEN input_snapshot ELSE '{}' END, '$.title') AS title,
            json_extract(CASE WHEN json_valid(input_snapshot) THEN input_snapshot ELSE '{}' END, '$.followup_of') AS prev
       FROM runs WHERE matter_id = ?`,
    [matterId],
  );
  const root = new Map<string, string>();
  const title = new Map<string, string>();
  const live = new Set<string>();
  const same = new Map<string, Set<string>>();
  // 沿“接着哪一次”往上找到头，不靠先后顺序：同事电脑的钟不准时，追问会排在它接着的那次前面
  const prev = new Map(rows.map((r) => [r.run_id, r.prev]));
  const top = (id: string): string => {
    const seen = new Set<string>();
    for (let p = prev.get(id); typeof p === "string" && prev.has(p) && !seen.has(id); p = prev.get(id)) {
      seen.add(id);
      id = p;
    }
    return id;
  };
  for (const r of rows) title.set(r.run_id, typeof r.title === "string" ? r.title : "");
  for (const r of rows) {
    const t = top(r.run_id);
    root.set(r.run_id, t);
    // 最初那次做到一半先出的往往是附表，名字里的对象未必是这一封的；追问在跑不影响：对象只看最初那次写的
    if (t === r.run_id && !RUN_ENDED.has(r.status)) live.add(t);
    const k = title.get(t);
    if (k) same.set(k, (same.get(k) ?? new Set()).add(t));
  }
  const about = new Map<string, string>();
  return (runId) => {
    const thread = root.get(runId) ?? runId;
    if ((same.get(title.get(thread) ?? "")?.size ?? 0) < 2) return { thread };
    if (!about.has(thread)) about.set(thread, live.has(thread) ? "" : threadAbout(db, thread, restore));
    return { thread, about: about.get(thread)! };
  };
}
/** 一次列出好几个事项的（首页、侧栏）：每个事项只读一遍。 */
export function runNamer(db: KernelDb, restore: ((matterId: string, text: string) => { text: string }) | null | undefined): (matterId: string, runId: string) => RunNaming {
  const by = new Map<string, (runId: string) => RunNaming>();
  return (mid, runId) => {
    let f = by.get(mid);
    if (!f) by.set(mid, (f = runNaming(db, mid, restore ? (s) => restore(mid, s).text : undefined)));
    return f(runId);
  };
}
const RUN_ENDED: ReadonlySet<string> = new Set(TERMINAL_RUN_STATUSES);
/** 这条追问链上，从这一轮往回到第一轮的各次任务。 */
export function chainRuns(db: KernelDb, runId: string): string[] {
  const out = [runId];
  while (out.length < 100) {
    const raw = db.get<{ input_snapshot: string | null }>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [out.at(-1)!])?.input_snapshot;
    let prev: unknown = null;
    try {
      prev = JSON.parse(raw ?? "{}")?.followup_of;
    } catch {
      prev = null;
    }
    if (typeof prev !== "string" || !prev || out.includes(prev)) break;
    out.push(prev);
  }
  return out;
}

/**
 * 修改工具能不能动这份成果（V18 第 43 批续五，偏离 D-185）：本任务生成的，或同一条追问链上此前各轮生成的。
 * 原先只认本任务：追问是另一个任务，助手想在上一轮的文书、表格上改几处被拒绝，只能整份重出（真实追问两次都是先改单元格被拒、再整表重出）。
 * 追问只能由同一人在同一事项里对自己的任务发起（runs.start 校验），所以同链即同人同事项。纯查询。
 */
export function sameFollowUpChain(db: KernelDb, artifactRunId: string | null, runId: string): boolean {
  if (!artifactRunId) return false;
  return artifactRunId === runId || chainRoot(db, artifactRunId) === chainRoot(db, runId);
}

/**
 * 这份文件（同一 lineage）目前的最新版编号。此前各轮的文件只许在最新版上改：助手凭会话记忆拿着旧编号改，会把其后各版的改动悄悄丢掉。
 * 重新运行时被取代的那几版不算。没有 lineage 的（早期数据）不判，返回 null。纯查询。
 */
export function latestOfLineage(db: KernelDb, matterId: string, kind: string, lineage: string | null): string | null {
  if (!lineage) return null;
  return db.get<{ artifact_version_id: string }>(`SELECT artifact_version_id FROM artifact_versions WHERE matter_id = ? AND kind = ? AND lineage = ? AND status <> 'superseded' ORDER BY version DESC LIMIT 1`, [matterId, kind, lineage])?.artifact_version_id ?? null;
}

/** 最终回复草稿的种类：按追问链区分（文件名都一样）。 */
export const REPLY_DRAFT_KINDS: ReadonlySet<string> = new Set(["a1_agent_draft", "a1_agent_draft_partial"]);

/**
 * 任务产出的 lineage。byInputs：内核场景的成果按“场景 + 输入材料 + 文件名”（重审同一份合同是新版）；Agent 工具出的文件按追问链 + 文件名。
 */
export function runLineage(db: KernelDb, runId: string, kind: string, filename: string, opts: { byInputs?: boolean } = {}): string {
  if (REPLY_DRAFT_KINDS.has(kind)) return `run:${chainRoot(db, runId)}`;
  if (opts.byInputs) {
    const r = db.get<{ scenario: string; input_snapshot: string | null }>(`SELECT scenario, input_snapshot FROM runs WHERE run_id = ?`, [runId]);
    let ids: string[] = [];
    try {
      const v = JSON.parse(r?.input_snapshot ?? "{}")?.document_version_ids;
      ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      ids = [];
    }
    if (r && ids.length > 0) return `in:${r.scenario}|${[...new Set(ids)].sort().join(",")}|${docNameKey(filename)}`;
  }
  return `run:${chainRoot(db, runId)}|${docNameKey(filename)}`;
}
export const docLineage = (documentVersionId: string | null | undefined): string | null => (documentVersionId ? `doc:${documentVersionId}` : null);
export const tableLineage = (tableId: string): string => `table:${tableId}`;

type ArtKey = { matter_id: string; kind: string; audience: string; lineage?: string | null };

/** 这份文件的最新版本号（同一 lineage；没有 lineage 的按种类）。 */
export function latestVersionOf(db: KernelDb, a: ArtKey): number {
  return db.get<{ v: number }>(
    `SELECT COALESCE(MAX(version), 0) AS v FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = ? AND lineage IS ?`,
    [a.matter_id, a.kind, a.audience, a.lineage ?? null],
  )!.v;
}

/**
 * 助手出的新一版，上一版是哪一版（V56 第八轮界面评审 S1、D-616）。原先一律不写：版本之间没有父子关系，“比较版本”按段落键对，
 * 两边的键各起各的，只改一段也列成“删 43 段、加 43 段”；段落上的“已看过”、主张的对应也接不下去。
 *
 * 缺省接在同一份文件现在最新的一版后面。from 是助手实际改自的那一版：它做的时候律师自己又存了一版的（最新那版是在界面上存的，又不是 from 的来源），
 * 接在 from 后面——两边各改出一版，界面会提示比较并合并，律师的修改不会悄悄丢掉。纯读库。
 */
export function parentVersionOf(db: KernelDb, a: ArtKey, from: string | null = null): string | null {
  if (!a.lineage) return null;
  type R = { artifact_version_id: string; baseline_id: string | null; manifest: string | null };
  const rows = db.all<R>(`SELECT artifact_version_id, baseline_id, manifest FROM artifact_versions WHERE matter_id = ? AND kind = ? AND audience = ? AND lineage = ? AND status <> 'superseded' ORDER BY version`, [a.matter_id, a.kind, a.audience, a.lineage]);
  const last = rows.at(-1);
  if (!last) return null;
  if (!from || from === last.artifact_version_id || !rows.some((r) => r.artifact_version_id === from)) return last.artifact_version_id;
  const savedByHand = (r: R): boolean => {
    try {
      return !!JSON.parse(r.manifest ?? "{}")?.saved_by;
    } catch {
      return false;
    }
  };
  return savedByHand(last) ? from : last.artifact_version_id;
}

/** 同一份文件最新的一版（编号、状态、谁存的）；没有归到同一份文件的旧行（lineage 为空）认不准，返回 null。 */
export function latestVersionRow(db: KernelDb, id: string): { artifact_version_id: string; version: number; status: string; created_by: string } | null {
  return (
    db.get<{ artifact_version_id: string; version: number; status: string; created_by: string }>(
      `SELECT b.artifact_version_id, b.version, b.status, b.created_by FROM artifact_versions a
         JOIN artifact_versions b ON b.matter_id = a.matter_id AND b.kind = a.kind AND b.audience = a.audience AND b.lineage = a.lineage
        WHERE a.artifact_version_id = ? ORDER BY b.version DESC LIMIT 1`,
      [id],
    ) ?? null
  );
}

/**
 * 给界面的版本信息：version 换成这份文件里的第几版、kind_version 留原编号、is_latest 是不是这份文件的最新版。
 * 一次查出同一事项里的全部版本按 lineage 分组，不逐行查库。
 */
export function withFileVersions<T extends { artifact_version_id: string; matter_id?: string; kind: string; audience?: string | null; version: number; lineage?: string | null }>(
  db: KernelDb,
  matterId: string,
  rows: readonly T[],
): (T & { kind_version: number; is_latest: boolean })[] {
  const all = db.all<{ artifact_version_id: string; kind: string; audience: string; version: number; lineage: string | null }>(
    `SELECT artifact_version_id, kind, audience, version, lineage FROM artifact_versions WHERE matter_id = ? ORDER BY version`,
    [matterId],
  );
  const groups = new Map<string, number[]>();
  const keyOf = (r: { kind: string; audience?: string | null; lineage?: string | null }) => `${r.kind}\u0000${r.audience ?? "internal"}\u0000${r.lineage ?? ""}`;
  for (const r of all) {
    const k = keyOf(r);
    const g = groups.get(k) ?? [];
    g.push(r.version);
    groups.set(k, g);
  }
  const lin = new Map(all.map((r) => [r.artifact_version_id, r.lineage]));
  return rows.map((r) => {
    const g = groups.get(keyOf({ ...r, lineage: r.lineage !== undefined ? r.lineage : (lin.get(r.artifact_version_id) ?? null) })) ?? [r.version];
    const ordinal = g.indexOf(r.version) + 1 || g.length;
    return { ...r, kind_version: r.version, version: ordinal, is_latest: r.version === g[g.length - 1] };
  });
}

/** 不调用 AI 的本机流程：回稿比对、整理案卷、对外脱敏件。 */
export const LOCAL_SCENARIOS: ReadonlySet<string> = new Set(["s1b.draft_compare", "s2.case_file", "s6.redaction"]);

/**
 * 做这份文件用没用过 AI：同一份文件的每一版都数——第一版出自本机流程、其后也没有 AI 改过的，才算没用过。
 * 说不准的（导入的、早期没有来源的）一律当用过：标多了是多一行字，漏标是不合规。
 */
export function usedAi(db: KernelDb, artifactVersionId: string): boolean {
  const rows = db.all<{ scenario: string | null; manifest: string | null }>(
    `SELECT r.scenario, v.manifest FROM artifact_versions a
      JOIN artifact_versions v ON v.matter_id = a.matter_id AND v.kind = a.kind AND ((a.lineage IS NOT NULL AND v.lineage = a.lineage) OR v.artifact_version_id = a.artifact_version_id)
      LEFT JOIN runs r ON r.run_id = v.run_id WHERE a.artifact_version_id = ?`,
    [artifactVersionId],
  );
  // 改出来的版本沿用第一版的来源任务；让 AI 按意见改过、从 Word 导回过的，看保存方式
  return rows.length === 0 || rows.some((r) => !r.scenario || !LOCAL_SCENARIOS.has(r.scenario) || /"saved_by":"(?:draft\.ai_edit|word\.import)"/.test(r.manifest ?? ""));
}
