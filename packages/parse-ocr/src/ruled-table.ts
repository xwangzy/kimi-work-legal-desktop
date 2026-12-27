/**
 * 画线表格还原（V57）：从位图里找横线、竖线，拼出每一格的范围，再把文字框放回格子。
 *
 * 为什么要这一步：只按文字的高低排行，一格里折成两行的公司名会被拆开、夹在别的列中间；银行流水里空着的“借方”
 * “贷方”一栏没有字，排出来就少一列，分不清钱是进是出；检测框还会跨过竖线把两格粘成一段。
 * 这几样都不是认字认错，换多大的模型也没用，要看线。
 *
 * 只认横竖线都有的表。只有横线的（三线表、稿纸）、没画线的，照原来按位置排（layout.ts）。
 */
import type { TextBox } from "./text-detect.ts";

/** 一条线：可能略有弯斜，记成几小段，按位置取。 */
export interface Rule {
  /** 沿线方向的起止。 */
  from: number;
  to: number;
  pieces: { from: number; to: number; at: number }[];
}
export interface Cell {
  row: number;
  col: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface RuledTable {
  rows: number;
  cols: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 合并的格只列一次，行列取左上角那一格。 */
  cells: Cell[];
  verticals: Rule[];
}

/** 线在某个位置上的坐标（横线：给 x 得 y；竖线：给 y 得 x）。 */
export function ruleAt(r: Rule, p: number): number {
  let best = r.pieces[0]!, gap = Infinity;
  for (const s of r.pieces) {
    const d = p < s.from ? s.from - p : p > s.to ? p - s.to : 0;
    if (d < gap) [best, gap] = [s, d];
  }
  return best.at;
}

/**
 * 找线：一个点比两侧隔几个像素的地方都暗，就是细线上的点；沿线连起来够长才算。笔画也细，但没有这么长。
 * along：沿线方向的长度；across：垂直方向；sp、sq：沿线、垂直各走一步在数组里跨多少。
 */
function findRules(gray: Uint8Array, along: number, across: number, sp: number, sq: number, minLen: number): Rule[] {
  const D = 5, CONTRAST = 26, GAP = 3;
  const runs: { from: number; to: number; at: number }[] = [];
  const far = D * sq;
  for (let q = D; q < across - D; q++) {
    let from = -1, last = -1;
    for (let p = 0, i = q * sq; p < along; p++, i += sp) {
      const edge = Math.min(gray[i - far]!, gray[i + far]!) - CONTRAST;
      if (gray[i]! < edge || gray[i - sq]! < edge || gray[i + sq]! < edge) {
        if (from < 0) from = p;
        last = p;
      } else if (from >= 0 && p - last > GAP) {
        if (last - from >= minLen) runs.push({ from, to: last, at: q });
        from = -1;
      }
    }
    if (from >= 0 && last - from >= minLen) runs.push({ from, to: last, at: q });
  }
  // 同一条线在相邻几排里都会找到：重叠的并成一段，首尾相接、只差一点点高低的接成一条
  const rules: Rule[] = [];
  for (const r of runs) {
    const home = rules.find((x) => x.pieces.some((s) => Math.abs(s.at - r.at) <= 3 && r.from <= s.to + 12 && r.to >= s.from - 12));
    if (!home) {
      rules.push({ from: r.from, to: r.to, pieces: [r] });
      continue;
    }
    const same = home.pieces.find((s) => Math.abs(s.at - r.at) <= 3 && r.from < s.to && r.to > s.from && r.from >= s.from - 20 && r.to <= s.to + 20);
    if (!same) home.pieces.push(r);
    home.from = Math.min(home.from, r.from);
    home.to = Math.max(home.to, r.to);
  }
  return rules;
}

/** 一条线实际画出来的占几成：上下几行字的竖笔恰好对齐也能连成“线”，但中间是断的。 */
function solid(r: Rule): number {
  let at = r.from, on = 0;
  for (const p of [...r.pieces].sort((a, b) => a.from - b.from)) {
    if (p.to > at) on += p.to - Math.max(p.from, at);
    at = Math.max(at, p.to);
  }
  return on / Math.max(1, r.to - r.from);
}

/** 竖线两侧紧挨着的窄条里是不是都有墨（字的竖笔两旁还有别的笔画；真的格线两旁留着空）。 */
function inkBeside(gray: Uint8Array, w: number, v: Rule, unit: number): boolean {
  const from = Math.round(v.from + 4 * unit), to = Math.round(v.to - 4 * unit);
  const side = (dir: 1 | -1): number => {
    let on = 0;
    for (let y = from; y <= to; y++) {
      const x = Math.round(ruleAt(v, y)), base = gray[y * w + Math.min(w - 1, Math.max(0, x + dir * Math.round(16 * unit)))]!;
      let dark = 255;
      for (let d = Math.round(4 * unit); d <= 9 * unit; d++) dark = Math.min(dark, gray[y * w + Math.min(w - 1, Math.max(0, x + dir * d))]!);
      if (dark < 150 || dark < base - 60) on++;
    }
    return on / Math.max(1, to - from + 1);
  };
  return Math.max(side(1), side(-1)) > 0.25;
}

/** 位置相近的线算同一条（同一行的左右两段、双线框）。返回每条线归第几条，按位置从小到大。 */
function lanes(rs: Rule[], near: number): { groups: Rule[][] } {
  const mid = (r: Rule): number => ruleAt(r, (r.from + r.to) / 2);
  const groups: Rule[][] = [];
  for (const r of [...rs].sort((a, b) => mid(a) - mid(b))) {
    const g = groups.at(-1);
    // 与上一段比，不与平均比：整条线略斜时，一行一行地挪，首尾能差出十几个像素
    if (g && mid(r) - mid(g.at(-1)!) <= near) g.push(r);
    else groups.push([r]);
  }
  return { groups };
}

/** gray：每像素一个字节，0 黑 255 白（已摆正）。 */
export function findTables(gray: Uint8Array, w: number, h: number): RuledTable[] {
  const unit = Math.max(w, h) / 1700;
  const hs = findRules(gray, w, h, 1, w, 70 * unit);
  if (hs.length < 2) return [];
  const T = 9 * unit;
  const vs = findRules(gray, h, w, w, 1, 16 * unit).filter((v) => {
    // 竖线两头都要搭在横线上：把字的竖笔、花边排除掉
    // 只有一行高的短竖线要真正触到上下两条横线，两侧还不能贴着墨：行矮的表里，“净、前、馨”的竖笔差几个像素就顶满一行，
    // 一张股东表被切成十五列，姓名拆成单字（V57 真实工商底档）
    const short = v.to - v.from < 60 * unit, near = short ? 3 * unit : T;
    const hit = (y: number): boolean => hs.some((r) => { const x = ruleAt(v, y); return x >= r.from - T && x <= r.to + T && Math.abs(ruleAt(r, x) - y) <= near; });
    const crossed = (r: Rule): number => hs.filter((k) => { const y = (k.from + k.to) / 2, x = ruleAt(r, ruleAt(k, y)), at = ruleAt(k, x); return x >= k.from - T && x <= k.to + T && at > r.from && at < r.to; }).length;
    // 接着上一页或转到下一页的表没有顶边（底边）：够长的竖线一头搭上、或穿过两条横线就算
    // 一直通到纸边的是扫描仪留下的竖条纹，不是格线
    const streak = v.from < 8 * unit || v.to > h - 8 * unit;
    const ends = v.to - v.from > 90 * unit && !streak ? hit(v.from) || hit(v.to) || crossed(v) >= 2 : hit(v.from) && hit(v.to);
    return ends && solid(v) >= 0.85 && !(short && inkBeside(gray, w, v, unit));
  });
  if (vs.length < 2) return [];
  // 互相搭着的线是一张表
  const all = [...hs.map((r) => ({ r, h: true })), ...vs.map((r) => ({ r, h: false }))];
  const root = all.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  hs.forEach((a, i) => vs.forEach((b, j) => {
    const y = ruleAt(a, ruleAt(b, (b.from + b.to) / 2)), x = ruleAt(b, y);
    if (x >= a.from - T && x <= a.to + T && y >= b.from - T && y <= b.to + T) root[find(i)] = find(hs.length + j);
  }));
  const tables: RuledTable[] = [];
  for (const id of new Set(all.map((_, i) => find(i)))) {
    const mine = all.filter((_, i) => find(i) === id);
    const H = lanes(mine.filter((x) => x.h).map((x) => x.r), T).groups, V = lanes(mine.filter((x) => !x.h).map((x) => x.r), T).groups;
    // 左右不封口的表（账册、开口表）：横线伸出最外一条竖线的那一截也是一列，补一条看不见的边
    const left = Math.min(...H.flat().map((r) => r.from)), right = Math.max(...H.flat().map((r) => r.to));
    const edge = (x: number): Rule[] => [{ from: 0, to: h, pieces: [{ from: 0, to: h, at: x }] }];
    const long = (x: (r: Rule) => boolean): boolean => H.filter((g) => g.some(x)).length * 2 >= H.length;
    if (V.length > 0 && long((r) => r.from < ruleAt(V[0]![0]!, r.from) - 40 * unit)) V.unshift(edge(left));
    if (V.length > 0 && long((r) => r.to > ruleAt(V.at(-1)![0]!, r.to) + 40 * unit)) V.push(edge(right));
    // 跨页的表在页边断开：左右两头的竖线一齐伸到横线外面同一个高度，就在那里补一条看不见的边
    const open = (y: number, end: (r: Rule) => number, out: (e: number) => boolean): number | null => {
      const es = V.flatMap((g, c) => g.filter((r) => r.to - r.from < h).map((r) => ({ c, e: end(r) }))).filter((k) => out(k.e)); // 上面补的边不算
      for (const k of es) {
        const at = new Set(es.filter((x) => Math.abs(x.e - k.e) <= T).map((x) => x.c));
        if (at.size >= 2 && at.size * 2 >= V.length && ruleAt(V[Math.max(...at)]![0]!, y) - ruleAt(V[Math.min(...at)]![0]!, y) >= 0.6 * (right - left)) return k.e;
      }
      return null;
    };
    const flat = (y: number): Rule[] => [{ from: 0, to: w, pieces: [{ from: 0, to: w, at: y }] }];
    const first = ruleAt(H[0]![0]!, left), last = ruleAt(H.at(-1)![0]!, left);
    const above = open(first, (r) => r.from, (e) => e < first - 14 * unit), below = open(last, (r) => r.to, (e) => e > last + 14 * unit);
    if (H.length < 2 && (above !== null || below !== null)) continue; // 只有一条横线，不当表
    if (above !== null) H.unshift(flat(above));
    if (below !== null) H.push(flat(below));
    // 上下两条边要基本封住整个宽度，且够宽：正文里几个字的横笔连成的“线”过不了这一关
    const cover = (g: Rule[]): number => g.reduce((n, r) => n + (r.to - r.from), 0);
    if (right - left < 250 * unit || cover(H[0]!) < 0.6 * (right - left) || cover(H.at(-1)!) < 0.6 * (right - left)) continue;
    const rows = H.length - 1, cols = V.length - 1;
    if (rows < 1 || cols < 1 || rows * cols < 2) continue;
    const y = (r: number, x: number): number => { const g = H[r]!; return ruleAt(g.find((s) => x >= s.from - T && x <= s.to + T) ?? g[0]!, x); };
    const x = (c: number, yy: number): number => { const g = V[c]!; return ruleAt(g.find((s) => yy >= s.from - T && yy <= s.to + T) ?? g[0]!, yy); };
    const midY = (r: number): number => (y(r, x(0, 0)) + y(r + 1, x(0, 0))) / 2, midX = (c: number): number => (x(c, midY(0)) + x(c + 1, midY(0))) / 2;
    const slot = (r: number, c: number): number => r * cols + c;
    const up = Array.from({ length: rows * cols }, (_, i) => i);
    const top = (i: number): number => (up[i] === i ? i : (up[i] = top(up[i]!)));
    const join = (a: number, b: number): void => { const [p, q] = [top(a), top(b)]; if (p !== q) up[Math.max(p, q)] = Math.min(p, q); };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (c + 1 < cols && !V[c + 1]!.some((s) => midY(r) >= s.from - T && midY(r) <= s.to + T)) join(slot(r, c), slot(r, c + 1));
      if (r + 1 < rows && !H[r + 1]!.some((s) => midX(c) >= s.from - T && midX(c) <= s.to + T)) join(slot(r, c), slot(r + 1, c));
    }
    const by = new Map<number, Cell>();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const k = top(slot(r, c)), cx = midX(c), cy = midY(r);
      const b = { x0: x(c, cy), x1: x(c + 1, cy), y0: y(r, cx), y1: y(r + 1, cx) };
      const cell = by.get(k);
      if (!cell) by.set(k, { row: r, col: c, ...b });
      else by.set(k, { row: Math.min(cell.row, r), col: Math.min(cell.col, c), x0: Math.min(cell.x0, b.x0), y0: Math.min(cell.y0, b.y0), x1: Math.max(cell.x1, b.x1), y1: Math.max(cell.y1, b.y1) });
    }
    const cells = [...by.values()];
    // 整页一个大框（证书的花边、页面边框）不是表：一格就占了大半张、又占了大半页
    const area = (c: Pick<Cell, "x0" | "x1" | "y0" | "y1">): number => (c.x1 - c.x0) * (c.y1 - c.y0);
    if (cells.length < 2 || cells.some((c) => area(c) > 0.3 * w * h && area(c) > 0.6 * area({ x0: x(0, midY(0)), x1: x(cols, midY(0)), y0: y(0, midX(0)), y1: y(rows, midX(0)) }))) continue;
    tables.push({ rows, cols, cells, x0: Math.min(...cells.map((c) => c.x0)), y0: Math.min(...cells.map((c) => c.y0)), x1: Math.max(...cells.map((c) => c.x1)), y1: Math.max(...cells.map((c) => c.y1)), verticals: V.flat() });
  }
  return tables.sort((a, b) => a.y0 - b.y0);
}

/** 检测框跨过竖线的，从线那里切开；切剩一小条边的不要。 */
export function splitAtRules(b: TextBox, tables: readonly RuledTable[]): TextBox[] {
  const cy = b.y + b.height / 2;
  const cuts = tables
    .filter((t) => cy > t.y0 && cy < t.y1 && b.x < t.x1 && b.x + b.width > t.x0)
    .flatMap((t) => t.verticals.filter((v) => cy >= v.from && cy <= v.to).map((v) => ruleAt(v, cy)))
    .filter((x) => x > b.x + 1 && x < b.x + b.width - 1)
    .sort((p, q) => p - q);
  if (cuts.length === 0) return [b];
  const edges = [b.x, ...cuts, b.x + b.width];
  return edges
    .slice(1)
    .map((x1, i) => ({ x: edges[i]! + (i > 0 ? 2 : 0), y: b.y, width: x1 - edges[i]! - (i > 0 ? 2 : 0) - (i < cuts.length ? 2 : 0), height: b.height }))
    .filter((p) => p.width >= b.height * 0.35);
}

/** 框的中心落在哪一格。 */
export function cellOf(b: TextBox, t: RuledTable): Cell | null {
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  return t.cells.find((c) => cx >= c.x0 && cx < c.x1 && cy >= c.y0 && cy < c.y1) ?? null;
}
