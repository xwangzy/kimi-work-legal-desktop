/** 专业数据库：律师自己查（不经任务、不经模型）。 */
import { invoke } from "./api.ts";
import { saveVia } from "./api-casework.ts";
import type { AskRecord } from "./lib/research-ask.ts";

export interface AskQuote {
  ok: boolean;
  message?: string;
  summary?: string;
  cost?: string;
  sources?: string[];
}
export type AskStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export interface AskJob {
  job_id: string;
  status: AskStatus;
  summary: string;
  title: string;
  request: Record<string, unknown>;
  created_at: string;
  finished_at: string | null;
  progress: { text: string } | null;
  error: { message: string } | null;
  run_id: string | null;
  fees: { calls: Record<string, number> } | null;
  problems: string[];
  records: AskRecord[];
  not_found: unknown[];
  errors: { item?: string; message?: string }[];
}
export interface RecentAsk {
  job_id: string;
  matter_id: string;
  matter_title: string;
  status: AskStatus;
  summary: string;
  title: string;
  created_at: string;
  by_me: boolean;
  found: number;
}
export const research = {
  /** 发出前的说明：发什么、查哪几个库、至多几次 */
  quote: (request: unknown) => invoke<AskQuote>("research.quote", { request }),
  ask: (matterId: string, request: unknown) => invoke<{ job_id: string; status: AskStatus; summary: string }>("research.ask", { matter_id: matterId, request }),
  get: (matterId: string, jobId: string) => invoke<AskJob>("research.get", { matter_id: matterId, job_id: jobId }),
  recent: () => invoke<{ configured: boolean; jobs: RecentAsk[] }>("research.recent"),
  cancel: (matterId: string, jobId: string) => invoke<{ status: string }>("research.cancel", { matter_id: matterId, job_id: jobId }),
  exportXlsx: (matterId: string, jobId: string, title: string) => saveVia<{ filename: string; saved?: boolean; data_base64?: string }>("research.export", { matter_id: matterId, job_id: jobId }, `${title.replace(/[\\/:*?"<>|\s]+/g, " ").trim().slice(0, 30) || "数据库"}-查询结果.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
};
