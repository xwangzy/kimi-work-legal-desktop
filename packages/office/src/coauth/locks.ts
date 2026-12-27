/**
 * 协同编辑的占用规则（谁正在改哪一段，别人不能同时改）。
 *
 * 编辑器发来的“占用块”按文种不同：文档是段落编号（字符串），表格是工作表上的区域或对象，演示是页或页上的对象。
 * 这里只判断“两个块冲不冲突”，不关心内容；块的形状以编辑器协议为准，字段缺失一律按冲突处理（宁可多等一下，不让两人同时改同一处）。
 */

export type EditorKind = "word" | "cell" | "slide" | "pdf";

/** 表格与演示的占用块；文档的占用块是字符串。 */
export interface ObjectBlock {
  guid: string;
  type: number;
  subType?: number | null;
  sheetId?: string;
  rangeOrObjectId?: CellRange | string;
  val?: string;
  slideId?: string;
  objId?: string;
}
export type LockBlock = string | ObjectBlock;

export interface CellRange {
  c1: number;
  c2: number;
  r1: number;
  r2: number;
}

export interface HeldLock {
  /** 毫秒时间戳：编辑器用它区分“同一处的新旧两次占用”。 */
  time: number;
  /** 占用者的连接编号（用户编号 + 序号）。 */
  user: string;
  block: LockBlock;
}

const CELL = { range: 1, object: 2, sheet: 3 } as const;
const CELL_SUB = { insertColumns: 2, insertRows: 4, changeProperties: 5 } as const;
const SLIDE = { object: 1, slide: 2, presentation: 3 } as const;

export const blockKey = (b: LockBlock): string => (typeof b === "string" ? b : b.guid);

/** 块的形状能不能认：认不出来的不进占用表。 */
export function isBlock(kind: EditorKind, b: unknown): b is LockBlock {
  if (kind === "word") return typeof b === "string" && b.length > 0 && b.length <= 200;
  if (typeof b !== "object" || b === null) return false;
  const o = b as Record<string, unknown>;
  return typeof o.guid === "string" && o.guid.length > 0 && o.guid.length <= 200 && typeof o.type === "number";
}

const isRange = (r: unknown): r is CellRange =>
  typeof r === "object" && r !== null && ["c1", "c2", "r1", "r2"].every((k) => typeof (r as Record<string, unknown>)[k] === "number");

function rangesMeet(a: unknown, b: unknown): boolean {
  if (!isRange(a) || !isRange(b)) return true;
  return a.c1 <= b.c2 && b.c1 <= a.c2 && a.r1 <= b.r2 && b.r1 <= a.r2;
}

function cellConflict(a: ObjectBlock, held: ObjectBlock): boolean {
  const aSub = a.subType ?? null;
  const hSub = held.subType ?? null;
  if (aSub !== null && hSub !== null) return true; // 两人都在增删行列或改表属性
  if (hSub === CELL_SUB.changeProperties && a.type !== CELL.sheet) return false;
  if (aSub === CELL_SUB.changeProperties && held.type !== CELL.sheet) return false;
  if (a.type === CELL.sheet || held.type === CELL.sheet) return true;
  if (a.type === CELL.range && held.type === CELL.range) {
    // 插入行列的占用只防“同时插入”，不挡别人改单元格
    if (hSub === CELL_SUB.insertRows || hSub === CELL_SUB.insertColumns) return false;
    return rangesMeet(a.rangeOrObjectId, held.rangeOrObjectId);
  }
  return a.type === CELL.object && held.type === CELL.object && a.rangeOrObjectId === held.rangeOrObjectId;
}

function slideConflict(a: ObjectBlock, held: ObjectBlock): boolean {
  if (a.type === SLIDE.presentation || held.type === SLIDE.presentation) return a.type === held.type && a.val === held.val;
  if (a.type === SLIDE.slide) return held.type === SLIDE.slide ? a.val === held.val : a.val === held.slideId;
  if (held.type === SLIDE.slide) return a.slideId === held.val;
  return a.objId === held.objId;
}

/** 能不能给：与任何别人手里的占用冲突就不给。 */
export function canHold(kind: EditorKind, want: readonly LockBlock[], held: ReadonlyMap<string, HeldLock>, user: string): boolean {
  if (want.length === 0) return false;
  for (const w of want) {
    const same = held.get(blockKey(w));
    if (same && same.user !== user) return false;
    if (typeof w === "string") continue;
    for (const h of held.values()) {
      if (h.user === user) {
        // 自己已经占着整张表：允许再占别的表，不重复登记同一张
        continue;
      }
      if (typeof h.block === "string") return false;
      if (kind === "cell") {
        // 别人占着任何一张整表时，不能再占整表（防止几个人各删一张，把表删光）
        if (w.type === CELL.sheet && h.block.type === CELL.sheet) return false;
        if (w.sheetId === h.block.sheetId && cellConflict(w, h.block)) return false;
      } else if (slideConflict(w, h.block)) return false;
    }
  }
  return true;
}

interface IndexShift {
  _recalcType: number;
  _position: number;
  m_bIsSaveIndex?: boolean;
}

/** 有人增删了行列之后，别人手里还占着的区域要跟着挪。shifts 为编辑器随保存带来的行列变化。 */
export function shiftHeldRanges(held: Map<string, HeldLock>, saver: string, info: unknown): void {
  const cols = readShifts(info, "indexCols");
  const rows = readShifts(info, "indexRows");
  if (!cols && !rows) return;
  for (const [key, h] of held) {
    if (h.user === saver || typeof h.block === "string") continue;
    const b = h.block;
    if (b.type !== CELL.range || b.subType === CELL_SUB.insertColumns || b.subType === CELL_SUB.insertRows) continue;
    if (!isRange(b.rangeOrObjectId) || b.sheetId === undefined) continue;
    const c = cols?.get(b.sheetId);
    const r = rows?.get(b.sheetId);
    if (!c && !r) continue;
    const g = b.rangeOrObjectId;
    const range: CellRange = { c1: moved(g.c1, c), c2: moved(g.c2, c), r1: moved(g.r1, r), r2: moved(g.r2, r) };
    held.set(key, { ...h, block: { ...b, rangeOrObjectId: range } });
  }
}

function moved(pos: number, shifts: readonly IndexShift[] | undefined): number {
  if (!shifts) return pos;
  let p = pos;
  for (let i = shifts.length - 1; i >= 0; i--) {
    const s = shifts[i]!;
    if (p >= s._position) p += s._recalcType === 1 ? 1 : -1;
  }
  return p;
}

function readShifts(info: unknown, key: "indexCols" | "indexRows"): Map<string, IndexShift[]> | null {
  if (typeof info !== "object" || info === null) return null;
  const by = (info as Record<string, unknown>)[key];
  if (typeof by !== "object" || by === null) return null;
  const out = new Map<string, IndexShift[]>();
  for (const [sheet, v] of Object.entries(by as Record<string, unknown>)) {
    const arr = (v as { _arrElements?: unknown } | null)?._arrElements;
    if (!Array.isArray(arr)) continue;
    const mine = arr.filter((e): e is IndexShift => typeof e?._recalcType === "number" && typeof e?._position === "number" && e.m_bIsSaveIndex !== true);
    if (mine.length > 0) out.set(sheet, mine);
  }
  return out.size > 0 ? out : null;
}
