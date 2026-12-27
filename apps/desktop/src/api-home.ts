/** 首页与一句话入口的接口（V55 B2b、04 §3.2）。 */
import { invoke } from "./api.ts";
import type { Expect } from "./lib/quick-start.ts";

export interface InboxDraft {
  artifact_version_id: string;
  matter_id: string;
  matter_title: string;
  filename: string;
  /** 同一张卡片做过几回时，这一份写的是哪一件 */
  about?: string;
  kind: string;
  version: number;
  created_at: string;
  ai: number;
  others: number;
  requests: { by: string | null; name: string | null; by_name: string | null; n: number; reviewer?: boolean; must?: number }[];
  fresh: boolean;
  opened: boolean;
  saved_by: string;
  /** 本人保存的为 null */
  saved_by_name: string | null;
}
export interface InboxDecide {
  /** failed：本人发起、近 7 天没做成也没重来过的任务（V56 P2-7） */
  /** next：上一件做完了，排着的这件等他看一眼 */
  /** sends：有几条发送不确定有没有发出，要核实 */
  kind: "sign" | "returned" | "issues" | "procedural" | "library" | "isolation" | "failed" | "sends" | "next";
  matter_id: string;
  run_id?: string;
  scenario?: string;
  goal?: string | null;
  title?: string | null;
  status?: string;
  matter_title: string;
  artifact_version_id?: string;
  filename?: string;
  issue_id?: string;
  at?: string;
  from?: string | null;
  text?: string | null;
  open?: number;
  /** 知识库里等我批准的是要点还是方法 */
  type?: "point" | "method" | "note";
  entry_id?: string;
  need?: "decide" | "hearing_date";
  due: string | null;
  overdue?: boolean;
}
export interface InboxDate {
  /** date：任务里填过、还没登记成期限的日期 */
  kind: "check" | "mismatch" | "deadline" | "todo" | "date";
  /** date：届满日已经算出来，登记一下就行 */
  proposed?: boolean;
  /** 日子从哪来：“《传票》写明 9:30 开庭” */
  from_text?: string;
  key?: string;
  date?: string;
  matter_id: string;
  matter_title: string;
  service_id?: string;
  deadline_id?: string;
  todo_id?: string;
  text?: string;
  diff?: string;
  from?: string;
  due: string | null;
  overdue?: boolean;
  confirm_state?: string;
  mine?: boolean;
}
export interface HomeInbox {
  today: string;
  drafts: InboxDraft[];
  /** 看过还没签发的对外文书；旧内核没有 */
  unsigned?: { artifact_version_id: string; matter_id: string; matter_title: string; filename: string; about?: string; version: number; created_at: string; due: string | null; due_name: string | null }[];
  decide: InboxDecide[];
  dates: InboxDate[];
}

export const homeInbox = (): Promise<HomeInbox> => invoke<HomeInbox>("home.inbox", {});
export const invokeExpect = (skill: string | null, fast: boolean): Promise<Expect> => invoke<Expect>("runs.expect", { ...(skill ? { skill } : {}), ...(fast ? { pace: "fast" } : {}) });
/** 统一匹配（V56，内核 intent.route）：一句话 → 去处、数据源与备选。类型与 kernel services/intent-route.ts 一致。 */
export type RouteChannel = "matter" | "office" | "qa" | "lookup";
export interface RouteSource {
  id: string;
  label: string;
  /** always 这个做法离不开它；其余是用得上才查 */
  when?: string;
  state: "ready" | "confirm" | "needs_name" | "needs_matter" | "not_enabled" | "blocked" | "person" | "unknown";
  reason: string;
  providers: string[];
}
export interface RouteTarget {
  id: string;
  title: string;
  channel: RouteChannel;
  scenario: string | null;
  skill: string | null;
  office_mode: string | null;
  learned_id: string | null;
  deliverables: string[];
}
export interface RouteResult {
  lead: RouteTarget;
  params: Record<string, string | string[]>;
  then: RouteTarget | null;
  sources: RouteSource[];
  available: boolean;
  unavailable_reason: string | null;
  alternatives: RouteTarget[];
  reason: string;
  by: "rule" | "model" | "local" | "none";
  fallback: "offline" | "slow" | "failed" | "no_matter" | null;
  /** 原话里提到的当事人在这几个事项里，不在当前事项里 */
  elsewhere?: { matter_id: string; title: string; /** 那个客户要求不用云端 AI */ no_cloud?: boolean; /** 公司名也会换成代号 */ alias?: boolean }[];
}
export interface LawArticle {
  found: boolean;
  reason?: "law_not_in_lawdb" | "no_applicable_version" | "article_not_exist" | "text_not_collected";
  /** 这一条已由修正案删去 */
  deleted?: boolean;
  law_name?: string;
  effective?: string;
  superseded?: string | null;
  article_no?: number;
  text?: string;
  /** 这一条后面另有的“之一”“之二” */
  sub_articles?: { article: string; text: string }[];
  reliability?: string;
  whole_text?: boolean;
  /** 已废止：哪天、被什么废止、现在看哪里 */
  repealed?: { on: string; by: string; successor?: string };
  /** 库里名称相近的 */
  near?: string[];
}
/** 法条原文：本机法规库直接取，不用 AI。 */
export const lawArticle = (law: string, article: string): Promise<LawArticle> => invoke<LawArticle>("lawdb.article", { law, article });
export const routeIntent = (matterId: string | null, text: string, line: string | null): Promise<RouteResult> => invoke<RouteResult>("intent.route", { ...(matterId ? { matter_id: matterId } : {}), text, ...(line ? { line } : {}) });
