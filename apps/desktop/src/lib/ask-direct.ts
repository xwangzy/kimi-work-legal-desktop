/** 不套方法、照律师原话做的那一种发起：事项里的输入框和排队接上的那一件共用一套（V56 D-617、D-618）。 */
import type { AskContext, Draft, LengthTarget, MatterDraft, ViewingRef } from "../api-matter-ask.ts";
import { refersBack, targetLine } from "./matter-ask.ts";

export interface DirectAsk {
  words: string;
  /** 律师这次附上、点名的材料 */
  docs: readonly string[];
  /** 另开一件，不接着上一件 */
  fresh: boolean;
  /** 只要一个答复，不出文件 */
  answer: boolean;
  /** 要改的那一份 */
  target: Draft | MatterDraft | null;
  /** 同一句话里还点了名的几份 */
  also?: readonly (Draft | MatterDraft)[];
  viewing: ViewingRef | null;
  length: LengthTarget | null;
}
export interface DirectPlan {
  goal: string;
  documentIds: string[];
  followOf?: string;
  replyOf?: string;
  viewing: ViewingRef | null;
  /** 接着哪件事说（给律师看的那一行） */
  followTitle: string | null;
  /** 要改的那份接不上了：到文书页去改 */
  openDoc?: string;
}

/**
 * 照原话做，发起时带什么。纯函数。
 * 要改的那份是别的事写出来的：接着写它的那件事做（只有那件事的会话能改它），刚才那次问答一起带过去，“照这个改稿”的“这个”才有着落。
 */
export function directPlan(a: DirectAsk, ctx: Pick<AskContext, "follow" | "last_run"> | null, have: ReadonlySet<string>): DirectPlan {
  const t = a.target;
  const other = t && "follow" in t && t.follow?.run_id !== ctx?.follow?.run_id ? t : null;
  const goal = t ? `${a.words}\n${targetLine(t, a.also)}` : a.words;
  const at: ViewingRef | null = t?.artifact_version_id ? { kind: "artifact", id: t.artifact_version_id } : a.viewing;
  if (other && !other.follow) return { goal, documentIds: [...a.docs], viewing: at, followTitle: null, ...(other.artifact_version_id ? { openDoc: other.artifact_version_id } : {}) };
  const f = other?.follow ?? (a.fresh && !t ? null : (ctx?.follow ?? null));
  const documentIds = [...new Set([...(f ? f.document_version_ids.filter((x) => have.has(x)) : []), ...a.docs])];
  return {
    goal,
    documentIds,
    viewing: at,
    followTitle: f?.title ?? null,
    ...(f ? { followOf: f.run_id } : {}),
    // 接着的就是那一次问答，助手本来就看得到，不必再带
    ...(other && refersBack(a.words) && ctx?.last_run && ctx.last_run !== f?.run_id ? { replyOf: ctx.last_run } : {}),
  };
}
