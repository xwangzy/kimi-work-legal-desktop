/**
 * 合同缺的条款、助手也没写进修订稿的：律师从工作台写进去的那几段，记在意见上（V57 架构第三十轮）。
 *
 * 记段落的固定编号，不记字：他之后在稿子里改几个字、或者追问在跑时改了主意，都还认得出“稿子里已经有一段”。
 * 只在真写进稿子的那一刻记；只有再次写进去才盖掉。
 */
import type { KernelDb } from "../db.ts";

/** 助手没写的那几条，律师从工作台写进了哪几段；his 是他先前自己在稿子里照抄补上的 */
interface Placed {
  blocks: string[];
  his?: true;
}
export const placedOf = (deps: { db: KernelDb }, matterId: string): Map<string, Placed> =>
  new Map(deps.db.all<{ id: string; p: string }>(`SELECT card_id AS id, placed_blocks AS p FROM risk_cards WHERE matter_id = ? AND placed_blocks IS NOT NULL`, [matterId]).map((r) => [r.id, JSON.parse(r.p) as Placed]));
export const place = (deps: { db: KernelDb }, cardId: string, p: Placed): void => void deps.db.run(`UPDATE risk_cards SET placed_blocks = ? WHERE card_id = ?`, [JSON.stringify(p), cardId]);
/** 存成新版时，新加的段落换了正式的编号：记着的跟着换。不换的话，存过一版就认不出了 */
export function movePlaced(deps: { db: KernelDb }, matterId: string, rekey: ReadonlyMap<string, string>): void {
  if (rekey.size === 0) return;
  for (const [id, p] of placedOf(deps, matterId)) if (p.blocks.some((b) => rekey.has(b))) place(deps, id, { ...p, blocks: p.blocks.map((b) => rekey.get(b) ?? b) });
}
