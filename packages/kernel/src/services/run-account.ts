/**
 * 这次看了什么、没看什么（V56，借鉴 Harvey 每次交付附的检查清单）：只报账本里有记录的事实，没有记录的不写。纯查询。
 * 读了哪几份材料与各自的读取限制、没读哪几份、查了几次法规、算了什么、外部数据库查了哪些、哪些没查成。
 */
import { SOURCE_LABELS } from "@zr-legal/research-contract";
import type { KernelDb } from "../db.ts";
import { materialIdsSeen } from "./material-reads.ts";
import { followUpChain } from "./run-answers.ts";

/** 当事人信息由系统替他存、自动带入，不算漏带 */
const PARTIES_PREFIX = "当事人信息（律师填写）";

export interface AccountFile {
  name: string;
  flags: string[];
}
export interface RunAccount {
  /** false = 这次任务没有逐份读取记录（旧任务，或在另一台电脑上做的） */
  tracked: boolean;
  read: AccountFile[];
  unread: string[];
  /** 发起时已在事项里、这次没带给助手的（V57 产品负责人评审：只带了合同，写成“读了全部 1 份材料”） */
  left_out: string[];
  law: { searches: number; articles: number; missing: number };
  calc: string[];
  external: { label: string; summary: string; ok: boolean; note: string | null }[];
  /** 追问才有：前几轮读过、这一轮没再读的材料，前几轮对照过几条法条原文 */
  before?: { read: AccountFile[]; articles: number; external: number };
}

const CALC: Readonly<Record<string, string>> = { "calc.interest": "利息", "calc.ledger": "往来账", "calc.deadline": "期限", "calc.labor": "劳动报酬与补偿", "calc.court_fee": "诉讼费", "calc.litigation_budget": "诉讼成本" };
const json = (s: string | null): Record<string, any> => {
  try {
    const v = JSON.parse(s ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

export function runAccount(db: KernelDb, runId: string, matterId: string): RunAccount {
  // 追问沿用上一轮读过的材料：“没读”按整条追问链算；做了什么只算这一轮，前几轮的另列
  // （V57 第四轮界面评审：只读两份、没查法条的追问，写成了“读了全部 3 份 · 对照 20 条法条原文”）
  const chain = followUpChain(db, runId);
  const marks = chain.map(() => "?").join(",");
  const loaded = db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id IN (${marks}) AND type = 'materials.loaded' ORDER BY event_id`, chain).map((r) => json(r.payload));
  const all = db.all<{ run_id: string; tool: string; status: string; result_summary: string | null }>(`SELECT run_id, tool, status, result_summary FROM tool_operations WHERE run_id IN (${marks})`, chain);
  const ops = all.filter((o) => o.run_id === runId);
  const readIds = materialIdsSeen(db, matterId, chain);
  const now = chain.length > 1 ? materialIdsSeen(db, matterId, [runId]) : readIds;
  const docs = db.all<{ document_version_id: string; filename: string; created_at: string; quality_flags: string | null }>(
    `SELECT d.document_version_id, d.filename, d.created_at, (SELECT pv.quality_flags FROM parse_versions pv WHERE pv.document_version_id = d.document_version_id ORDER BY pv.created_at DESC LIMIT 1) AS quality_flags
       FROM document_versions d WHERE d.matter_id = ? AND d.quarantined_at IS NULL AND NOT EXISTS (SELECT 1 FROM document_versions n WHERE n.supersedes = d.document_version_id) ORDER BY d.created_at`,
    [matterId],
  );
  const flagsOf = (s: string | null): string[] => {
    const v: unknown = json(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  };
  // 发起时能读的范围：勾了哪几份就是哪几份，一份不勾是当时的全部现行材料；之后才导入的不算“没读”
  const scope = new Set<string>();
  for (const l of loaded) for (const id of Array.isArray(l.on_demand?.ids) ? l.on_demand.ids : []) scope.add(String(id));
  for (const r of db.all<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id IN (${marks})`, chain)) for (const id of Array.isArray(json(r.s).document_version_ids) ? json(r.s).document_version_ids : []) scope.add(String(id));
  const limited = scope.size > 0 && chain.some((id) => { const x = json(db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [id])?.s ?? null).document_version_ids; return Array.isArray(x) && x.length > 0; });
  const started = db.get<{ at: string }>(`SELECT created_at AS at FROM runs WHERE run_id = ?`, [runId])?.at ?? "";
  const inScope = docs.filter((d) => scope.has(d.document_version_id) || readIds.has(d.document_version_id));
  const external = db
    .all<{ summary: string; status: string; sources: string | null; error_message: string | null }>(`SELECT summary, status, sources, error_message FROM research_jobs WHERE matter_id = ? AND run_id = ? ORDER BY created_at`, [matterId, runId])
    .map((j) => {
      const ids: unknown = json(j.sources);
      const label = (Array.isArray(ids) ? ids : []).map((x) => SOURCE_LABELS[x as keyof typeof SOURCE_LABELS] ?? null).filter((x): x is NonNullable<typeof x> => !!x);
      return { label: label.length > 0 ? label.join("、") : "外部数据库", summary: j.summary, ok: j.status === "done", note: j.status === "done" ? null : j.status === "queued" || j.status === "running" ? "还没有查完" : j.status === "cancelled" ? "已取消" : (j.error_message ?? null) };
    });
  const earlierExternal = all.filter((o) => o.run_id !== runId && o.tool === "prodb.query" && o.status === "succeeded").length + (db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM research_jobs WHERE matter_id = ? AND run_id IN (${marks}) AND run_id <> ? AND status = 'done'`, [matterId, ...chain, runId])?.n ?? 0);
  const prodb = ops.filter((o) => o.tool === "prodb.query");
  const okQ = prodb.filter((o) => o.status === "succeeded").length;
  if (prodb.length > 0) external.push({ label: "本所订阅的数据库", summary: `查了 ${prodb.length} 次`, ok: okQ > 0, note: okQ < prodb.length ? `其中 ${prodb.length - okQ} 次没查成` : null });
  const done = (tool: string, from = ops): Record<string, any>[] => from.filter((o) => o.tool === tool && o.status === "succeeded").map((o) => json(o.result_summary));
  const arts = done("law.get_article");
  const file = (d: (typeof docs)[number]): AccountFile => ({ name: d.filename, flags: flagsOf(d.quality_flags) });
  return {
    tracked: inScope.length > 0 && readIds.size > 0,
    read: inScope.filter((d) => now.has(d.document_version_id)).map(file),
    unread: inScope.filter((d) => !readIds.has(d.document_version_id)).map((d) => d.filename),
    left_out: limited ? docs.filter((d) => !inScope.includes(d) && d.created_at <= started && !d.filename.startsWith(PARTIES_PREFIX)).map((d) => d.filename) : [],
    law: { searches: done("law.search").length, articles: arts.filter((a) => a.found !== false).length, missing: arts.filter((a) => a.found === false).length },
    calc: [...new Set(ops.filter((o) => o.status === "succeeded").map((o) => CALC[o.tool]).filter((x): x is string => !!x))],
    external,
    ...(chain.length > 1
      ? { before: { read: inScope.filter((d) => readIds.has(d.document_version_id) && !now.has(d.document_version_id)).map(file), articles: done("law.get_article", all.filter((o) => o.run_id !== runId)).filter((a) => a.found !== false).length, external: earlierExternal } }
      : {}),
  };
}

/**
 * 替律师定了什么（V56 P2-12）：只列有记录依据的——事项里没填、这次按缺省口径办的几项（发起时写进给助手的事项口径，见 executor matterCtxOf）。
 * 助手在正文里自行取舍的（选了哪个依据、略过哪项主张）没有结构化记录：律师没定的争点按规则写成占位，不由助手定；其余取舍账本里认不出来，不硬列。纯函数。
 */
export function defaultsUsed(m: { key_dates: string | null; event_date: string | null; region: string | null; stage: string | null }, runDay: string): string[] {
  let kd: Record<string, unknown> = {};
  try {
    kd = JSON.parse(m.key_dates ?? "{}") ?? {};
  } catch {
    kd = {};
  }
  return [
    typeof kd.analysis_as_of === "string" && kd.analysis_as_of ? "" : `分析截止日没填：按发起那天（${runDay}）的现行法律核对`,
    m.event_date ? "" : "事件发生时间没填：引用按现行版本核对，没有按事发时的版本",
    m.region ? "" : "管辖地没填：没有按地域核对地方性规定",
    m.stage ? "" : "程序阶段没填：期限与程序事项按一般情形提示",
  ].filter(Boolean);
}
