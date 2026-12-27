/** 任务页的分组与文字（V56）。纯函数。 */
import { fmtWhen, RUN_STATUS_LABELS, runName, TERMINAL_STATUSES } from "./labels.ts";
import type { Cadence, RecurringItem } from "../api-recurring.ts";

export interface TaskRun {
  run_id: string;
  matter_id: string;
  matter_title: string;
  scenario: string;
  status: string;
  updated_at: string;
  goal: string;
  title?: string | null;
  /** 追问算同一件事：最初那次任务的编号 */
  thread?: string;
  /** 同一张卡片在这个事项里做过几回时才有：这一回写的是什么（还没有成果的为空串） */
  about?: string;
  skill?: string | null;
  can_repeat?: boolean;
  /** 这件做完还排着几件（D-617） */
  next?: number;
}
export type TaskTone = "wait" | "run" | "ok" | "part" | "bad" | "off";

const BJ = 8 * 3_600_000;
const bjDay = (ms: number): string => new Date(ms + BJ).toISOString().slice(0, 10);
const WAITING = ["waiting_input", "waiting_approval", "budget_paused", "reconciling"];

export function taskTone(status: string): TaskTone {
  if (WAITING.includes(status)) return "wait";
  if (!TERMINAL_STATUSES.includes(status)) return "run";
  // 部分完成一律橙，失败才红：任务页、事项记录、执行页同一口径
  return status === "succeeded" ? "ok" : status === "partial" ? "part" : status === "failed" || status === "timed_out" ? "bad" : "off";
}
export const taskStatus = (s: string): string => (s === "reconciling" ? "等你核实" : (RUN_STATUS_LABELS[s] ?? s));

/** 一件事只占一行：追问和它接着的那次任务合在一起，留最近的一次（传入的已按新到旧排好；V57 第六轮界面评审）。 */
export function oneRowEach<T extends { run_id: string; thread?: string }>(runs: readonly T[]): T[] {
  const seen = new Set<string>();
  return runs.filter((r) => {
    const k = r.thread ?? r.run_id;
    return seen.has(k) ? false : !!seen.add(k);
  });
}
/** 任务名；同一张卡片做过几回的，先写这一回写的是什么（侧栏窄，后面的会被截掉），还没有成果的带时间。今年的年份不写。 */
export function taskName(r: Pick<TaskRun, "title" | "goal" | "scenario" | "about" | "updated_at">, max?: number): string {
  if (r.about === undefined) return runName(r, max);
  const year = `${new Date(r.updated_at).getFullYear()}年`;
  return r.about ? `${r.about.startsWith(year) && /^\d/.test(r.about.slice(year.length)) ? r.about.slice(year.length) : r.about} · ${runName(r, max)}` : `${runName(r, max)} · ${fmtWhen(r.updated_at)}`;
}

/** 进行中的在最前（等律师的先列），其余按做完的日子分：今天、7 天内、更早。 */
export function taskGroups(runs: readonly TaskRun[], now = Date.now()): { id: string; title: string; rows: TaskRun[] }[] {
  const live = runs.filter((r) => ["wait", "run"].includes(taskTone(r.status))).sort((a, b) => Number(taskTone(b.status) === "wait") - Number(taskTone(a.status) === "wait"));
  const done = runs.filter((r) => !live.includes(r));
  const today = bjDay(now);
  const week = bjDay(now - 6 * 86_400_000);
  const day = (r: TaskRun): string => bjDay(Date.parse(r.updated_at));
  return [
    { id: "live", title: "进行中", rows: live },
    { id: "today", title: "今天做的", rows: done.filter((r) => day(r) === today) },
    { id: "week", title: "7 天内", rows: done.filter((r) => day(r) < today && day(r) >= week) },
    { id: "older", title: "更早", rows: done.filter((r) => day(r) < week) },
  ].filter((g) => g.rows.length > 0);
}

export const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
export const CADENCES: readonly { value: Cadence["kind"]; label: string }[] = [
  { value: "workday", label: "每个工作日" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "once", label: "只做一次" },
];

/** “12-28 周一 09:00”；今天、明天直接说。 */
export function nextText(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  const d = new Date(at + BJ);
  const day = bjDay(at);
  const time = d.toISOString().slice(11, 16);
  if (day === bjDay(now)) return `今天 ${time}`;
  if (day === bjDay(now + 86_400_000)) return `明天 ${time}`;
  const year = day.slice(0, 4) === bjDay(now).slice(0, 4) ? "" : `${day.slice(0, 4)}-`;
  return `${year}${day.slice(5)} ${WEEKDAYS[(d.getUTCDay() + 6) % 7]} ${time}`;
}

/** 一条定时任务现在该说什么：要律师处理的排第一。 */
export function recurringNote(x: RecurringItem, now = Date.now()): { text: string; tone: "bad" | "" } {
  if (x.missed_at) return { text: x.last_error ? `${nextText(x.missed_at, now)} 没做成：${x.last_error}` : `${nextText(x.missed_at, now)} 那次电脑没开，没有做`, tone: "bad" };
  if (x.last_error) return { text: x.last_error, tone: x.status === "active" ? "" : "bad" };
  if (x.status === "paused") return { text: "已停", tone: "" };
  if (x.status === "ended") return { text: "已做完", tone: "" };
  return { text: x.next_at ? `下一次 ${nextText(x.next_at, now)}` : "", tone: "" };
}
