/**
 * 没勾材料的任务，复核与推演对照哪些材料（V56 第十一轮界面评审 V1）。
 *
 * 开始面板一份都不勾 = 本事项的现行材料都可读，助手按需读取（D-183）。但起草前的推演、前提反查、独立复核和几道专门核对不会自己去读，
 * 原来只拿到勾选的那几份——没勾就是空的：内部话漏没漏、有没有说反、改稿新写的事实真不真，一道都没核，也没有告诉律师。
 */
import type { KernelDb } from "../db.ts";
import { materialIdsSeen, onDemandMaterialsOf } from "../services/material-reads.ts";

/** 一次最多对照多少份：再多，每份只剩开头一两千字，核不出东西。 */
export const REFERENCE_MAX = 40;

/** 按现行材料选：标了用途的（内部说明、对方文书……）和助手读过的在前，其余新加的在前；内容完全相同的只取一份。left 是放不下的。 */
export function referenceDocs(db: KernelDb, matterId: string, runIds: readonly string[], max = REFERENCE_MAX): { ids: string[]; left: string[] } {
  const all = onDemandMaterialsOf(db, matterId).ids;
  if (all.length === 0) return { ids: [], left: [] };
  const sha = new Map(db.all<{ id: string; sha: string }>(`SELECT document_version_id AS id, sha256 AS sha FROM document_versions WHERE matter_id = ?`, [matterId]).map((r) => [r.id, r.sha]));
  const had = new Set<string>();
  const once = all.filter((id) => {
    const s = sha.get(id) ?? id;
    return had.has(s) ? false : had.add(s);
  });
  const roled = new Set(db.all<{ id: string }>(`SELECT document_version_id AS id FROM document_roles WHERE matter_id = ?`, [matterId]).map((r) => r.id));
  const seen = materialIdsSeen(db, matterId, runIds);
  const rank = (id: string): number => (roled.has(id) ? 0 : seen.has(id) ? 1 : 2);
  const at = new Map(once.map((id, i) => [id, i]));
  const picked = new Set([...once].sort((a, b) => rank(a) - rank(b) || at.get(b)! - at.get(a)!).slice(0, max));
  return { ids: once.filter((id) => picked.has(id)), left: once.filter((id) => !picked.has(id)) };
}

/** 正文没放进来的几份，只把名称交给核对的一方：免得证据目录里列了它们，被当成“案卷里没有”。 */
export const leftNote = (names: readonly string[]): { filename: string; text: string }[] =>
  names.length === 0 ? [] : [{ filename: "没有放进来的材料（只列名称）", text: `下面 ${names.length} 份在案卷里，正文这次没有放进来，不能据此说案卷里没有这份材料：\n${names.map((n) => `- ${n}`).join("\n")}` }];

/** 任务页“还差什么”里的一句；都放进来了就没有。 */
export const leftLine = (names: readonly string[], used: number): string | null =>
  names.length === 0
    ? null
    : used === 0
    ? `独立复核没有读到本事项的材料（${names.length} 份），只看了文书本身：内部说明里的话有没有写出去、说法与材料一不一致，请自己对一遍。`
    : `独立复核对照了 ${used} 份材料，另有 ${names.length} 份没有对照：${names.slice(0, 3).map((n) => `《${n}》`).join("")}${names.length > 3 ? "等" : ""}。要一并核对的，请勾选后再发起一次。`;
