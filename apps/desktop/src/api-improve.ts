/** 共性问题反馈（V57 D-723）：律所与本人都打开才发；发出去的只有技能、版本、环节、原因与次数。返回形状以内核 improve-api.ts 为准。 */
import { invoke } from "./api.ts";

export interface ImproveHit {
  s: string;
  r: string;
  n: number;
}
/** 发出去的原文 */
export interface ImproveWire {
  id: string;
  week: string;
  skill: string;
  ver: string;
  touch: number | null;
  hits: ImproveHit[];
}
export interface ImproveNoteWire {
  id: string;
  skill: string;
  ver: string;
  s: string;
  r: string;
  text: string;
}
export interface ImproveOutcome {
  key: string;
  skill: string;
  s: string;
  r: string;
  state: "reproduced" | "fixed" | "watching" | "closed" | "returned";
  fixed_ver: string | null;
  what: string | null;
  effect: "better" | "same" | "worse" | null;
  at: string;
  seen: boolean;
}
export interface ImproveDict {
  stages: Record<string, { label: string }>;
  reasons: Record<string, { label: string; means: string; stages: string[] }>;
  skills: Record<string, string>;
  limits: { noteMax: number; notesPerDay: number };
}
export type ImproveState =
  | { available: false }
  | { available: true; firm: { state: "off" | "on" | "personal"; since: string | null }; on_at: string | null; active: boolean; pending: number; sent: number; notes: number; outcomes: ImproveOutcome[]; dict: ImproveDict };
export interface ImproveItem {
  wire: ImproveWire;
  /** 只有本机知道是哪次任务；任务删了为 null */
  run_id: string | null;
  matter_id: string | null;
  created_at: string;
  sent_at: string | null;
  dropped: string | null;
  erased_at: string | null;
}
export interface ImproveNote {
  wire: ImproveNoteWire;
  run_id: string | null;
  sent_at: string;
  erased_at: string | null;
}
export interface NoteCheck {
  text: string;
  sha: string;
  replaced: number;
  problem: string | null;
}

export const improveApi = {
  state: () => invoke<ImproveState>("improve.state", {}),
  refresh: () => invoke<{ outcomes: ImproveOutcome[] }>("improve.refresh", {}),
  set: (on: boolean) => invoke<{ on_at: string | null }>("improve.set", { on }),
  items: () => invoke<{ tasks: ImproveItem[]; notes: ImproveNote[] }>("improve.items", {}),
  ofRun: (run_id: string) => invoke<{ active: boolean; tasks: ImproveWire[] }>("improve.of_run", { run_id }),
  checkNote: (run_id: string, text: string) => invoke<NoteCheck>("improve.check_note", { run_id, text }),
  sendNote: (run_id: string, issue: string, text: string, sha: string) => invoke<{ state: "new" | "same" }>("improve.send_note", { run_id, issue, text, sha }),
  erase: () => invoke<{ tasks: number; notes: number }>("improve.erase", {}),
  seen: () => invoke<{ ok: true }>("improve.seen", {}),
};
