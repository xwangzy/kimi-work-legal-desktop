/**
 * 起草按节交付（V55 04 §3.2、§4.2）：长文书由助手分几次交，每交一次律师就能在任务页看到已写好的几节，
 * 不对可以停下改方向；最后一次合成一份文书登记成果，交付前检查、主张对应都按整份做。
 *
 * 已交的几节记在步骤检查点里（每个文书名一行）：重新运行时随其他检查点一起清掉（attempt-supersede.ts），
 * 写完后删掉。没写完就停了的留着，律师可以存成一份草稿，也可以接着做让助手写完。
 */
import { DomainError } from "@zr-legal/domain";
import { createDocx } from "@zr-legal/docx-engine";
import type { KernelDb } from "../db.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { followUpChain } from "./run-answers.ts";

export interface PartSection {
  heading: string;
  level?: number;
  paragraphs: string[];
  table?: { columns: string[]; rows: string[][] };
}
export interface DraftParts {
  title: string;
  layout?: string;
  sections: PartSection[];
  /** 第一次、最近一次交的时刻 */
  first_at: string;
  at: string;
}

/** 文书名 → 文件名（不含扩展名）。 */
export const fileTitle = (t: unknown): string => String(t ?? "文书").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 60) || "文书";

const PREFIX = "draft_parts:";
/** 一份文书最多分这么多节；再多是助手在循环重交 */
const MAX_SECTIONS = 200;
const step = (title: string): string => PREFIX + title.trim().slice(0, 80);
/** 第几次交：first 从头开始（此前同名没写完的作废），next 接着写，last 写完。不写 = 一次交完。 */
export type PartNo = "first" | "next" | "last";

export function listParts(db: KernelDb, runId: string): DraftParts[] {
  return db
    .all<{ result_json: string | null }>(`SELECT result_json FROM step_checkpoints WHERE run_id = ? AND step_name LIKE ? ORDER BY created_at`, [runId, `${PREFIX}%`])
    .flatMap((r) => (r.result_json ? [JSON.parse(r.result_json) as DraftParts] : []));
}
export const unfinishedDraft = (db: KernelDb, runId: string): DraftParts | null => listParts(db, runId)[0] ?? null;

/** 接着做、停下改方向都是同一条会话上的新一轮：助手记得交过哪几节，所以沿追问链往回找。 */
function earlier(db: KernelDb, runId: string, title: string): DraftParts | null {
  for (const r of [runId, ...followUpChain(db, runId).filter((x) => x !== runId).reverse()]) {
    const hit = listParts(db, r).find((x) => step(x.title) === step(title));
    if (hit) return hit;
  }
  return null;
}
export function dropParts(db: KernelDb, runId: string, title: string): void {
  for (const r of new Set([runId, ...followUpChain(db, runId)])) db.run(`DELETE FROM step_checkpoints WHERE run_id = ? AND step_name = ?`, [r, step(title)]);
}

/** 这个名字的文书在本任务里已经合成过的最新一版。 */
function composed(db: KernelDb, runId: string, title: string): { artifact_version_id: string; filename: string; version: number } | undefined {
  return db.get(`SELECT artifact_version_id, filename, version FROM artifact_versions WHERE run_id = ? AND kind = 'agent_report' AND filename = ? AND ${LIVE_ARTIFACT} ORDER BY version DESC LIMIT 1`, [runId, `${fileTitle(title)}.docx`]);
}

/** 正在按独立复核意见改稿。 */
export const inReviewFix = (db: KernelDb, runId: string): boolean =>
  db.get<{ type: string }>(`SELECT type FROM run_events WHERE run_id = ? AND type IN ('redline.started', 'review.fix_started') ORDER BY event_id DESC LIMIT 1`, [runId])?.type === "review.fix_started";

/** 这次连同前面交过的，一共哪些节。 */
export function joinedSections(db: KernelDb, runId: string, title: string, part: PartNo, given: PartSection[]): PartSection[] {
  const had = part === "first" ? null : earlier(db, runId, title);
  // 改稿阶段从第一部分起把全文重交一遍：一单答辩状因此多写了两遍全文，每次带二十来万字的上下文（架构评审第二轮 G2）
  if (part === "first" && inReviewFix(db, runId)) {
    const done = composed(db, runId, title);
    if (done)
      throw new DomainError(
        "validation",
        `《${title}》已经有完整的第 ${done.version} 版（${done.artifact_version_id}），按复核意见修改不用重写全文，这次没有收。用 docx.edit_draft 在这一版上改：换掉几句写 anchor 与 proposed_text，删掉一段 proposed_text 写空串，补一段或一节写 insert_after=true（标题用 style），几处一次交。只有文中表格要增减行、列时才用 docx.render_report 整份重出，那时不分部分、一次交全。`,
        422,
        { reason: "resubmitted", artifact_version_id: done.artifact_version_id },
      );
  }
  if (part !== "first" && !had) {
    const done = composed(db, runId, title);
    if (done) throw new DomainError("validation", `《${title}》已经合成成一份完整的文书，不用再交：${done.filename} 第 ${done.version} 版（${done.artifact_version_id}）。要改的地方用 docx.edit_draft 在这一版上改；没有要改的就进入下一步。`, 422);
  }
  if (part !== "first" && !had) throw new DomainError("validation", `前面没有收到《${title}》的节：title 要与第一次完全一致；第一次交的 part 写 first`, 422);
  const all = [...(had?.sections ?? []), ...given];
  if (all.length > MAX_SECTIONS) throw new DomainError("validation", `一份文书最多 ${MAX_SECTIONS} 节：不要重复提交已经交过的节`, 422);
  return all;
}

export function savePart(db: KernelDb, runId: string, attemptId: string, p: { title: string; sections: PartSection[]; layout?: string }, part: PartNo, now = new Date().toISOString()): DraftParts {
  const first_at = (part === "first" ? null : earlier(db, runId, p.title)?.first_at) ?? now;
  const v: DraftParts = { title: p.title, ...(p.layout ? { layout: p.layout } : {}), sections: joinedSections(db, runId, p.title, part, p.sections), first_at, at: now };
  db.tx(() => {
    dropParts(db, runId, p.title);
    db.run(`INSERT INTO step_checkpoints (run_id, step_name, attempt_id, result_json, created_at) VALUES (?,?,?,?,?)`, [runId, step(p.title), attemptId, JSON.stringify(v), first_at]);
  });
  return v;
}

/** 没写完的几节排成一份 Word（律师点“存成草稿”）。 */
export const partsDocx = (p: DraftParts): Buffer => createDocx(p.title, p.sections, p.layout === "one_page" ? { compact: true } : {});
