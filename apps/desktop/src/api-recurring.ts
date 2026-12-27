/** 定时任务的接口（V56，内核 services/recurring.ts）。 */
import { invoke } from "./api.ts";

export interface Cadence {
  kind: "once" | "daily" | "workday" | "weekly" | "monthly";
  time: string;
  date?: string;
  dow?: number;
  dom?: number;
}
export interface RecurringItem {
  recurring_id: string;
  matter_id: string;
  matter_title: string;
  title: string;
  cadence: Cadence;
  cadence_text: string;
  materials: "current" | "same";
  status: "active" | "paused" | "ended";
  next_at: string | null;
  missed_at: string | null;
  last: { run_id: string; status: string; at: string } | null;
  last_error: string | null;
  times: number;
}

export const recurringApi = {
  list: (matterId?: string) => invoke<{ items: RecurringItem[] }>("recurring.list", matterId ? { matter_id: matterId } : {}),
  create: (p: { source_run_id: string; title?: string; cadence: Cadence; materials: "current" | "same" }) => invoke<{ item: RecurringItem }>("recurring.create", p),
  update: (p: { recurring_id: string; cadence?: Cadence; materials?: "current" | "same"; status?: "active" | "paused"; dismiss_missed?: boolean }) => invoke<{ item: RecurringItem }>("recurring.update", p),
  remove: (recurringId: string) => invoke<{ removed: boolean }>("recurring.remove", { recurring_id: recurringId }),
  runNow: (recurringId: string) => invoke<{ run_id: string; matter_id: string }>("recurring.run_now", { recurring_id: recurringId }),
};
