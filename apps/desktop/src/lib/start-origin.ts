/**
 * 开始面板从哪一页打开的：面板都开在首页上，关掉时应回到原来那一页（技能页、事项页的某个标签、任务页），而不是把人留在首页。
 * 只记最近一次、取一次就清；不落盘。
 */
let origin: string | null = null;

/** 去开始面板之前记下当前地址；本来就在首页的不记（首页打开、首页关掉）。 */
export function noteStartOrigin(path: string, hash: string): void {
  if (!path.startsWith("/start/")) return;
  origin = /^#\/(methods|learned|matter|run|review|deliverables|library)(\/|$)/.test(hash) ? hash.slice(1) : null;
}
export function takeStartOrigin(): string | null {
  const o = origin;
  origin = null;
  return o;
}

/** 从技能页点开一个技能、又关掉：回到原来的分类、搜索词和滚动位置，不从头找起。只有“关掉回来”才用，从侧栏点进来的照常从头看。 */
export interface ListPlace {
  tab: string;
  query: string;
  top: number;
}
let place: ListPlace | null = null;
let returning = false;
export function keepListPlace(p: ListPlace): void {
  place = p;
  returning = false;
}
export function markReturn(path: string): void {
  returning = place !== null && path.startsWith("/methods");
}
export function takeListPlace(): ListPlace | null {
  const p = returning ? place : null;
  place = null;
  returning = false;
  return p;
}
