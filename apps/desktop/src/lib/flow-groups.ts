/** 事项的“数据去向”按任务归组（V56 产品评审 S8）：先看每个任务发了几次，点开再看每一次。纯函数。 */
import type { EgressRecord } from "../api.ts";
import { runName } from "./labels.ts";

export interface FlowGroup {
  runId: string | null;
  name: string;
  /** 这一组最近一次发出的时间 */
  at: string;
  line: string;
  records: EgressRecord[];
}

export function groupByRun(records: readonly EgressRecord[], runs: readonly { run_id: string; title?: string | null; goal?: string | null; scenario?: string | null }[]): FlowGroup[] {
  const m = new Map<string | null, EgressRecord[]>();
  // 读材料、认技能这类后台小任务每次一个编号：收成一组，组里逐条写明是哪一次
  const key = (r: EgressRecord): string | null => (r.what ? null : (r.run_id ?? null));
  for (const r of records) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m]
    .map(([runId, xs]): FlowGroup => {
      const run = runs.find((r) => r.run_id === runId);
      const sent = xs.filter((r) => r.went_out ?? (r.outcome !== "blocked" && r.outcome !== "failed"));
      const held = xs.filter((r) => r.outcome === "blocked").length;
      const other = xs.find((r) => r.foreign)?.by_name;
      return {
        runId,
        name: run ? runName(run) : runId ? "已经不在列表里的任务" : "读材料、整理分析台等",
        at: xs.reduce((a, r) => (r.created_at > a ? r.created_at : a), ""),
        line: [other ? `${other}发起` : "", `发出 ${sent.length} 次`, held > 0 ? `${held} 次没有发出` : ""].filter(Boolean).join(" · "),
        records: xs,
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
