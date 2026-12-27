/**
 * 审查工作台与修订稿的用例共用：建一份合同、出几张意见卡、助手出一稿，之后照律师的动作往下走。
 * 人名、公司名、条文全部虚构。
 */
import { createStyledDocx } from "@zr-legal/docx-engine";
import { importBytes, liveTaskIdentity, type TestKernel } from "./helpers.ts";
import { mintTaskToken } from "../src/identity.ts";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const p = (t: string) => ({ kind: "p" as const, runs: [{ text: t }] });
export const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));
export type CardSeed = [ref: string, anchor: string, suggestion: string, extra?: Record<string, unknown>];
export interface PatchSeed {
  anchor: string;
  proposed_text: string;
  insert_after?: boolean;
}

export async function desk(tk: TestKernel, label: string, paras: readonly string[], cards: readonly CardSeed[], patches: readonly PatchSeed[]) {
  const { Agent, fetch } = await import("undici");
  const { matter } = await tk.inv("matters.create", { title: `技术服务合同 ${label}`, stance: "委托方", consent_status: "agreed", key_dates: { analysis_as_of: "2026-10-28" } });
  const mid = matter.matter_id as string;
  const D = (await importBytes(tk.inv, mid, "技术服务合同.docx", createStyledDocx([{ kind: "title", text: "技术服务合同" }, ...paras.map(p)], undefined, null, { mark: false }), DOCX)).document_version_id as string;
  const agent = new Agent({ connect: { socketPath: tk.kernel.pipePath } });
  const task = (name: string, followUp?: string) => {
    const live = liveTaskIdentity(tk, mid, name);
    if (followUp) tk.kernel.db.run(`UPDATE runs SET input_snapshot = json_set(COALESCE(input_snapshot,'{}'),'$.followup_of',?), created_at = ? WHERE run_id = ?`, [followUp, new Date().toISOString(), live.rid]);
    const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
    const call = async (tool: string, args: unknown): Promise<any> => {
      const r = (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }), dispatcher: agent }).then((x) => x.json())) as any;
      if (r.result?.isError !== false) throw new Error(JSON.stringify(r).slice(0, 600));
      return r.result.structuredContent;
    };
    return { rid: live.rid as string, call, end: () => void tk.kernel.db.run(`UPDATE runs SET status = 'succeeded', updated_at = ? WHERE run_id = ?`, [new Date().toISOString(), live.rid]) };
  };
  const run = task(label);
  if (cards.length > 0)
    await run.call("riskcards.submit", {
      document_version_id: D,
      cards: cards.map(([clause_ref, anchor_text, suggestion, extra]) => ({ clause_ref, anchor_text, suggestion, severity: "mid", category: "legal", nature: "should", issue: `${clause_ref}这一条要改`, ...extra })),
    });
  const list = (): Promise<any> => tk.inv("riskcards.list", { matter_id: mid, document_version_id: D });
  const ids = new Map<string, string>((await list()).cards.map((c: any) => [c.clause_ref, c.card_id]));
  const made = await run.call("docx.revise", { document_version_id: D, patches });
  if (made.status !== "applied") throw new Error(JSON.stringify(made).slice(0, 400));
  run.end();
  const t = {
    mid, D, run, task, list, ids,
    art: made.revision.artifact_version_id as string,
    decide: (ref: string, decision: string, extra = {}): Promise<any> => tk.inv("riskcards.decide", { matter_id: mid, card_id: ids.get(ref), decision, ...extra }),
    page: (): Promise<any> => tk.inv("drafts.open", { artifact_version_id: t.art }),
    text: async (): Promise<string[]> => ((await t.page()).blocks as any[]).map((b) => b.text as string),
    card: async (ref: string): Promise<any> => (await list()).cards.find((c: any) => c.clause_ref === ref),
    state: async (ref: string): Promise<[string, string | null]> => {
      const c = await t.card(ref);
      return [c.status, c.in_revision?.state ?? null];
    },
    write: async (starts: string, text: string): Promise<void> => {
      const pg = await t.page();
      await tk.inv("drafts.edit", { artifact_version_id: t.art, rev: pg.rev, ops: [{ op: "replace", block: pg.blocks.find((x: any) => x.text.startsWith(starts)).key, text }] });
    },
    save: async (): Promise<void> => {
      t.art = (await tk.inv("drafts.commit", { artifact_version_id: t.art })).artifact_version_id;
    },
    /** 追问：接着上一轮做；返回的 end 之后算做完 */
    follow: async (name: string) => {
      await tick();
      const r = task(name, run.rid);
      await tick();
      return r;
    },
  };
  return t;
}
