/** 一句话入口的两个数：预计多久、约占多少额度；另有按“快一点”做时发给助手的话。认方法见 intent-route.ts。 */
import type { KernelDb } from "../db.ts";

/** 没有本机记录时的范围：V57 真实运行 114 单（含复核与修改，不含等人回答）中间一半在 18～50 分钟，取整。 */
const DEFAULT_RANGE = { low: 20, high: 50 } as const;
/** 和一般的差得多的几类（同一批真实运行）。 */
const KNOWN: Readonly<Record<string, { low: number; high: number }>> = {
  "contract-review": { low: 25, high: 75 },
  "due-diligence": { low: 20, high: 35 },
  "defense-draft": { low: 15, high: 30 },
  "demand-letter": { low: 10, high: 25 },
  "agency-statement": { low: 12, high: 25 },
  "client-advice": { low: 15, high: 35 },
  "case-visuals": { low: 5, high: 12 },
};
const WAITING = /^(?!.*(answered|resolved|decided|confirmed|expired|_auto)).*(question|approval|waiting|outline)/i;

/** 本人最近几次同类任务（首轮、做完的）；skill 为 null = 没套方法、照律师写的做的那些。 */
function ownRuns(db: KernelDb, userId: string, skill: string | null, pace: "fast" | null): string[] {
  return db
    .all<{ run_id: string }>(
      `SELECT run_id FROM runs WHERE created_by = ? AND scenario = 'a1.agent_task' AND status IN ('succeeded','partial')
          AND json_extract(input_snapshot,'$.skill') IS ? AND json_extract(input_snapshot,'$.followup_of') IS NULL AND COALESCE(json_extract(input_snapshot,'$.pace'),'') = ?
        ORDER BY created_at DESC LIMIT 10`,
      [userId, skill, pace ?? ""],
    )
    .map((r) => r.run_id);
}

/**
 * 这一类任务一次约占本期额度多少（V55 06 §4.1：超过 2% 才说）：本人最近几次同类任务的 token 中位数，按云端账本里“本人用了多少 token、占多少额度”折算。
 * 未命中缓存的输入里已经包含写进缓存的那部分，不再加一遍。
 * 不足 3 次、云端没有本人用量时不估，返回 null——不拿通用数字充数。
 */
export function expectedQuotaPct(db: KernelDb, userId: string, skill: string | null, pace: "fast" | null, own: { used_ratio: number; tokens: number } | null): number | null {
  if (!own || !(own.tokens > 0) || !(own.used_ratio > 0)) return null;
  const sums = ownRuns(db, userId, skill, pace)
    .map((r) => db.get<{ n: number }>(`SELECT COALESCE(SUM(tokens_uncached_input + tokens_cached_input + tokens_output), 0) AS n FROM usage_records WHERE run_id = ?`, [r])?.n ?? 0)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  if (sums.length < 3) return null;
  const pct = Math.round(sums[Math.floor(sums.length / 2)]! * (own.used_ratio / own.tokens) * 100);
  return pct > 2 ? pct : null;
}

/** 预计多久：本人在这台电脑上用同一方法做完过 3 次以上的，用那几次的中间范围（扣掉等律师回答的时间）；否则用通用范围。 */
export function expectedMinutes(db: KernelDb, userId: string, skill: string | null, pace: "fast" | null = null): { low: number; high: number; from: "own" | "general"; times: number } {
  const mins = ownRuns(db, userId, skill, pace)
    .map((r) => {
      const ev = db.all<{ type: string; created_at: string }>(`SELECT type, created_at FROM run_events WHERE run_id = ? ORDER BY event_id`, [r]);
      let ms = 0;
      for (let i = 1; i < ev.length; i++) if (!WAITING.test(ev[i - 1]!.type)) ms += Math.max(0, Date.parse(ev[i]!.created_at) - Date.parse(ev[i - 1]!.created_at));
      return ms / 60_000;
    })
    // 没套方法的多半是问一句，几秒也算数
    .filter((x) => x >= (skill ? 0.5 : 0.02))
    .sort((a, b) => a - b);
  if (mins.length < 3) return { ...((skill && KNOWN[skill]) || DEFAULT_RANGE), from: "general", times: mins.length };
  const at = (q: number): number => mins[Math.min(mins.length - 1, Math.floor(q * mins.length))]!;
  const low = Math.max(1, Math.round(at(0.25)));
  return { low, high: Math.max(low + 1, Math.ceil(at(0.75))), from: "own", times: mins.length };
}

/** “快一点”：推理强度由闸门压低，这里只说篇幅与取舍；核对、引用、检查一样不少。 */
export const PACE_FAST_LINE = "【做法】律师选了“快一点”：文书写紧凑，去掉可有可无的铺垫与重复论述，次要论点各用一两句交代；核对原文、核验引用、交付前检查一项不省。\n";
