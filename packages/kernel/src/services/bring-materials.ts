/**
 * 任务进行中，把没勾的材料带进来（V57 产品负责人评审：跑到一半问律师“补勾那份再定？”，界面上却没有地方补）。
 * 材料范围一直以任务快照里的勾选为准，加进去就读得到；没有勾选（全部可读）的任务不用带。
 */
import type { KernelDb } from "../db.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import { DomainError } from "@zr-legal/domain";
import { strictWhy, summarizeSend } from "./send-preview.ts";

const LIMIT = 40;
const invalid = (msg: string, extra?: Record<string, unknown>): DomainError => new DomainError("validation", msg, 422, extra);

interface Snap {
  document_version_ids?: unknown;
  added_midway?: unknown;
}
const list = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : []);
const snapOf = (db: KernelDb, runId: string): Snap => {
  try {
    return (JSON.parse(db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [runId])?.s ?? "{}") as Snap | null) ?? {};
  } catch {
    return {};
  }
};
/** 任务开始以后才带进来的那几份。 */
export const broughtIn = (db: KernelDb, runId: string): string[] => list(snapOf(db, runId).added_midway);

export interface Bringing {
  names: string[];
  /** 话没送到助手手上时撤回，范围回到原来的 */
  undo: () => void;
}

/** 核对这几份能不能带、放进任务快照。敏感事项先核对姓名（与发起时同一道）。 */
export function bringMaterials(db: KernelDb, tokens: MatterTokenStore | null, run: { run_id: string; matter_id: string }, raw: unknown, namesSeen = false): Bringing {
  const snap = snapOf(db, run.run_id);
  const had = list(snap.document_version_ids);
  if (had.length === 0) throw invalid("这次任务没有限定材料，本事项的材料助手都能读，不用再带");
  const want = [...new Set(list(raw))].filter((x) => !had.includes(x));
  if (want.length === 0) throw invalid("请先选要带上的材料");
  if (want.length > LIMIT) throw invalid(`一次最多带 ${LIMIT} 份`);
  const names = want.map((x) => {
    const doc = db.get<{ filename: string; gone: string | null; parsed: number }>(
      `SELECT filename, quarantined_at AS gone, (SELECT COUNT(*) FROM parse_versions pv JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id WHERE pv.document_version_id = d.document_version_id) AS parsed FROM document_versions d WHERE document_version_id = ? AND matter_id = ?`,
      [x, run.matter_id],
    );
    if (!doc || doc.gone) throw new DomainError("not_found", "这份材料不在本事项里，或已经移除", 404);
    if (doc.parsed === 0) throw invalid(`《${doc.filename}》还没有读出文字，等它读完再带`);
    return doc.filename;
  });
  const why = strictWhy(db, run.matter_id);
  const strict = why !== null;
  if (tokens && (strict || !namesSeen)) {
    const left = summarizeSend(db, tokens, run.matter_id, want, "", strict, { fullScan: strict }).summary.suspects.unreviewed;
    // 普通事项也先列出来给律师看一眼，看过可以直接带（隐私第十二轮 S2）
    if (left > 0 && !strict) throw invalid(`这几份里有 ${left} 处像姓名的文字没有换成代号，先看一眼`, { block_kind: "suspects_ask", count: left });
    if (left > 0) throw invalid(`${why}：这几份里还有 ${left} 处像姓名的文字没有核对，核对完才能带上`, { block_kind: "suspects" });
  }
  const write = (s: Snap): void => void db.run(`UPDATE runs SET input_snapshot = ? WHERE run_id = ?`, [JSON.stringify(s), run.run_id]);
  write({ ...snap, document_version_ids: [...had, ...want], added_midway: [...list(snap.added_midway), ...want] });
  return {
    names,
    undo: () => {
      const now = snapOf(db, run.run_id);
      const out = (x: unknown): string[] => list(x).filter((y) => !want.includes(y));
      write({ ...now, document_version_ids: out(now.document_version_ids), added_midway: out(now.added_midway) });
    },
  };
}

/** 告诉助手的那句话：按律师的口气写，任务页上也这样显示。names 已换成代号。 */
export const broughtLine = (names: readonly string[]): string =>
  `把事项里的${names.map((n) => `《${n}》`).join("、")}也带进这次任务，现在读得到了。先从材料目录里找到它再读；它里面有答案的，不用再问我；前面写好的和它对不上的，照它改。`;
