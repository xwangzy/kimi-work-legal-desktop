/**
 * 任务发给 AI 的文字（V56，D-529）：换成代号之后、逐字留在本机账本，律师在“数据去向”里点开某一次请求就能看。
 * 同一任务每一次请求都会把前面的内容再带一遍，这里只存新出现的；不同步给同事，随事项删除。
 * 不挂事项的问答也留（V56 界面评审 S6）：matter_id 一栏写会话编号，只有本人看得到，删掉那个问答时一起删。
 */
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { doubtfulNames } from "@zr-legal/tokenizer";
import type { KernelDb } from "../db.ts";
import { sideTask } from "../services/short-tasks.ts";

export interface SentPart {
  seq: number;
  sha: string;
  role: string;
  text: string;
}

/** 不挂事项的问答：去向记录里的任务编号就是会话编号。 */
export const isQa = (runId: string): boolean => runId.startsWith("qac_");
/** 问答的代号各是谁：只列这次文字里出现的，给本人对照着看。 */
export function qaNames(db: KernelDb, conversationId: string, parts: readonly { text: string }[]): Record<string, string> {
  const all = parts.map((p) => p.text).join("\n");
  return Object.fromEntries(db.all<{ token: string; value: string }>(`SELECT token, value FROM qa_tokens WHERE conversation_id = ?`, [conversationId]).filter((t) => all.includes(t.token)).map((t) => [t.token, t.value]));
}

/** 认不出是谁的不存，抛错由调用方记日志：发出去过却查不到，不能悄悄放过。 */
export function keepSentTexts(db: KernelDb, p: { runId: string; requestId: string; parts: readonly SentPart[] }): void {
  const of = db.get<{ matter_id: string }>(`SELECT matter_id FROM runs WHERE run_id = ?`, [p.runId]) ?? sideTask(db, p.runId) ?? (isQa(p.runId) && db.get(`SELECT 1 AS x FROM qa_conversations WHERE conversation_id = ?`, [p.runId]) ? { matter_id: p.runId } : null);
  if (!of) throw new Error("sent_texts_unclaimed");
  const at = new Date().toISOString();
  db.tx(() => {
    for (const x of p.parts)
      db.run(`INSERT OR IGNORE INTO egress_texts (run_id, sha, matter_id, request_id, seq, role, chars, body, created_at) VALUES (?,?,?,?,?,?,?,?,?)`, [p.runId, String(x.sha), of.matter_id, p.requestId, Number(x.seq) || 0, String(x.role), [...String(x.text)].length, deflateRawSync(Buffer.from(String(x.text), "utf8")), at]);
  });
}

/**
 * 这次请求里像姓名、又没有换成代号的是哪几处（V56 第十轮界面评审：只写“另有 1 处”，不说是哪处）。
 * 逐条记录里的数是整个请求的，先看这次新发的，新发的里没有再看同一任务前面发过、一起重发的。
 */
export function suspectsOfRequest(db: KernelDb, runId: string, requestId: string): { value: string; context: string }[] {
  const at = db.get<{ created_at: string }>(`SELECT created_at FROM egress_records WHERE run_id = ? AND request_id = ?`, [runId, requestId])?.created_at ?? "";
  const pick = (rows: { body: Uint8Array }[]): { value: string; context: string }[] => {
    const out = new Map<string, string>();
    for (const r of rows) {
      const t = inflateRawSync(Buffer.from(r.body)).toString("utf8");
      for (const s of doubtfulNames(t)) if (!out.has(s.value)) out.set(s.value, t.slice(Math.max(0, s.index - 20), s.index + s.value.length + 20).replace(/\s+/g, " "));
      if (out.size >= 20) break;
    }
    return [...out].slice(0, 20).map(([value, context]) => ({ value, context }));
  };
  const now = pick(db.all(`SELECT body FROM egress_texts WHERE run_id = ? AND request_id = ? ORDER BY seq`, [runId, requestId]));
  return now.length > 0 ? now : pick(db.all(`SELECT body FROM egress_texts WHERE run_id = ? AND created_at <= ? ORDER BY created_at DESC, seq LIMIT 300`, [runId, at]));
}

/** 某一次请求新发出的文字，按请求里的先后；earlier = 同一任务在它之前已经发过、这次多半一起重发的段数。 */
export function sentTextsOfRequest(db: KernelDb, runId: string, requestId: string): { parts: { role: string; text: string; chars: number }[]; earlier: number } {
  const rows = db.all<{ role: string; chars: number; body: Uint8Array; created_at: string }>(`SELECT role, chars, body, created_at FROM egress_texts WHERE run_id = ? AND request_id = ? ORDER BY seq`, [runId, requestId]);
  const at = rows[0]?.created_at ?? db.get<{ created_at: string }>(`SELECT created_at FROM egress_records WHERE run_id = ? AND request_id = ?`, [runId, requestId])?.created_at ?? "";
  const earlier = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM egress_texts WHERE run_id = ? AND created_at < ?`, [runId, at])?.n ?? 0;
  return { parts: rows.map((r) => ({ role: r.role, chars: r.chars, text: inflateRawSync(Buffer.from(r.body)).toString("utf8") })), earlier };
}
