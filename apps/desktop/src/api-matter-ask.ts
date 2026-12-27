/** 事项里随时说一句话、记录（V55 恢复第 3 项）、目标篇幅（第 9 项）：matter.*。 */
import { invoke } from "./api.ts";
import type { AiBlock } from "./lib/ai-block.ts";

export interface ViewingRef {
  kind: "artifact" | "document" | "issue" | "issues" | "service" | "deadlines";
  id?: string | null;
}
export interface LengthTarget {
  max?: number;
  keep?: true;
}
export interface VersionLength {
  chars: number | null;
  delta: number | null;
  check: { target: LengthTarget; limit: number | null; chars: number; over: number } | null;
}
export interface TurnFile {
  artifact_version_id: string;
  title: string;
  filename: string;
  kind: string;
  version: number;
  latest: boolean;
}
export interface Turn {
  kind: "run" | "edit";
  id: string;
  at: string;
  ask: string;
  /** 开始时打的那段话（存成了案情说明） */
  said?: string;
  /** 卡片的说明模板：照它把他打的字和系统拼的分开 */
  card?: string;
  title: string | null;
  status: string;
  by: string | null;
  mine: boolean;
  foreign: boolean;
  scenario: string | null;
  reply: string | null;
  files: TurnFile[];
  artifact_version_id: string | null;
}
export interface Draft {
  title: string;
  version: number;
  artifact_version_id?: string;
  /** 这一份出过的各版 */
  versions?: readonly string[];
  table?: boolean;
}
/** 本事项写出来的 Word、表格与修订稿：follow 是写出它的那件事（接不上的为 null），main 是主文书（清单、对照表之类的附件为 false）。 */
export interface MatterDraft extends Draft {
  follow: { run_id: string; document_version_ids: string[]; title: string } | null;
  main: boolean;
  /** 写出它的那件事里的各次任务（旧内核没有） */
  runs?: string[];
}
/** 上一件还在做时写下、排着的下一句话（D-617）。 */
export interface AskedNext {
  queue_id: string;
  matter_id: string;
  words: string;
  body: { document_ids?: string[]; fresh?: boolean; length?: LengthTarget | null; viewing?: ViewingRef | null; answer?: boolean; draft?: string | null; chosen?: string | null };
  mode: "go" | "card";
  state: "waiting" | "starting" | "ready";
  note: string | null;
  created_at: string;
}
export interface Thread {
  id: string;
  title: string;
  last_at: string;
  /** 同一张卡片做过几回时，这一回是哪一笔 */
  about?: string;
  turns: Turn[];
  follow: { run_id: string; document_version_ids: string[]; /** 这件事写出来、能接着改的 Word */ drafts?: Draft[] } | null;
}
export interface AskContext {
  viewing: { kind: string; id: string | null; label: string } | null;
  follow: { run_id: string; document_version_ids: string[]; title: string; drafts?: Draft[] } | null;
  drafts?: MatterDraft[];
  /** 上一次有答复的那件：接着另一件事改稿时，把这次问答带过去 */
  last_run?: string | null;
  queued?: AskedNext[];
  live: { run_id: string; status: string } | null;
  ai_block: AiBlock | null;
}

export const matterAsk = {
  timeline: (matterId: string, limit: number) => invoke<{ threads: Thread[]; more: boolean }>("matter.timeline", { matter_id: matterId, limit }),
  thread: (matterId: string, runId: string) => invoke<{ thread: Thread | null }>("matter.thread", { matter_id: matterId, run_id: runId }),
  context: (matterId: string, viewing: ViewingRef | null) => invoke<AskContext>("matter.ask_context", { matter_id: matterId, ...(viewing ? { viewing } : {}) }),
  queueAdd: (matterId: string, words: string, mode: AskedNext["mode"], body: AskedNext["body"]) => invoke<{ queue_id: string; queued: AskedNext[] }>("matter.queue_add", { matter_id: matterId, words, mode, body }),
  queueDrop: (queueId: string) => invoke<{ queued: AskedNext[] }>("matter.queue_drop", { queue_id: queueId }),
  queueDone: (queueId: string, r: { run_id?: string; note?: string }) => invoke<{ ok: true }>("matter.queue_done", { queue_id: queueId, ...r }),
  queueTake: () => invoke<{ next: AskedNext[] }>("matter.queue_take", {}),
};
