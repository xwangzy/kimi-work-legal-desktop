/**
 * 两版表格之间改了哪几格（V57 第九轮界面评审必改 2、该改 1）。
 *
 * 助手改完表格只登记一个新版本，律师看不出动了哪几格；“这一轮改了什么”原先也只比 Word。
 * 列先按表头对、行按内容对（中间加一行、插一列，后面的不算改动），再逐格比。
 * 公式改了的要列；公式没动、算出来的数变了的单独标 computed：那不是谁改的，但金额变了律师要知道（架构第十八轮 N3：
 * 计薪天数 21.75 改成 20.83，合计从 3,827.59 变成 3,996.64，页面只说改了一格）。
 */
import { alignItems, textSimilarity } from "./align.ts";
import { colName } from "./xlsx.ts";
import { openXlsx, type OpenedSheet, type SheetCell } from "./xlsx-patch.ts";

export interface SheetChange {
  kind: "changed" | "added" | "removed";
  sheet: string;
  /** 格子的编号（“E5”）；整行加的、删的是那一行第一格 */
  ref: string;
  /** 律师认得的位置：“序号 4 的“核验状态””“新加的一行（……）” */
  at: string;
  before: string;
  after: string;
  /** 整行加的、删的：这一行的各格 */
  cells?: string[];
  /** 公式没动，数跟着别处变了 */
  computed?: true;
  /** 改的是公式本身，或者公式被换成了写死的数 */
  formula?: true;
}

const str = (v: SheetCell | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
const headRow = (s: OpenedSheet): number => Math.max(0, s.rows.slice(0, 5).findIndex((r) => r.filter((c) => c !== null).length > 1));
const short = (t: string, n = 18): string => ([...t].length > n ? `${[...t].slice(0, n).join("")}…` : t);
/** 第一列只是给行编个号：中间加了、删了一行，后面的号跟着变。写年份、天数的不是（架构第十八轮 S7）。 */
const NUMBERING = /^(?:序号|编号|项次|行号|号|#|No\.?)$/i;
const ORDER = /^(?:第?[\d一二三四五六七八九十]{1,3}[期批次笔项条号轮]|(?:证据|附件|材料)[\d一二三四五六七八九十]{1,3}|[\d一二三四五六七八九十]{1,3}[、.．]?)$/;
/** 第一列是不是只管排次序：表头这么写的，或者从头到尾都是“第一期、第二期……”“证据1、证据2……”。光是几个数字、表头又不叫序号的不算（天数、数量）。 */
function numberedBy(s: OpenedSheet): boolean {
  if (NUMBERING.test(str(s.rows[headRow(s)]?.[0]).replace(/\s/g, ""))) return true;
  const col = s.rows.slice(headRow(s) + 1).map((r) => str(r[0])).filter((t) => t && !/^(?:合计|总计|小计|共计)/.test(t));
  return col.length >= 2 && col.every((t) => ORDER.test(t) && !/^\d+[、.．]?$/.test(t)) && new Set(col).size === col.length;
}

function rowName(s: OpenedSheet, r: number): string {
  const cells = s.rows[r] ?? [];
  const head = str(s.rows[headRow(s)]?.[0]);
  const first = str(cells[0]);
  if (first && NUMBERING.test(head.replace(/\s/g, ""))) return `序号 ${first} `;
  const name = first || str(cells.find((c) => str(c)));
  return name ? `“${short(name)}”一行` : `第 ${r + 1} 行`;
}
/** 只看怎么算的，不看算的是哪几格：上面加了一行，“SUM(B2:B9)”变成“SUM(B2:B10)”不算改了公式。 */
/** 函数名大小写、空格不同不算改了；另存以后写成“和上面那格共用”的，看不出写的是什么，按没改算（数变了照样会列）。 */
const plain = (f: string): string => f.replace(/\s+/g, "").toUpperCase();
const sharedOnly = (f: string): boolean => /^共用/.test(f);
const shapeOf = (f: string): string => plain(f).replace(/\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?/g, "格");

/** 这一列现在是原来的第几列。表头两边各只出现一次的按表头对，其余按位置；对不上的是新加的列（null）。 */
function columnsOf(was: OpenedSheet, now: OpenedSheet): (number | null)[] {
  const [a, b] = [was.rows[headRow(was)] ?? [], now.rows[headRow(now)] ?? []].map((r) => r.map(str)) as [string[], string[]];
  const wide = (s: OpenedSheet): number => s.rows.reduce((n, r) => Math.max(n, r.length), 0);
  const [wa, wb] = [wide(was), wide(now)];
  const only = (r: string[], t: string): boolean => t !== "" && r.indexOf(t) === r.lastIndexOf(t) && r.includes(t);
  const same = Array.from({ length: wb }, (_, c): number | null => (only(b, b[c] ?? "") && only(a, b[c]!) ? a.indexOf(b[c]!) : null));
  // 表头都在原位、或者一个也对不上：照位置比
  if (same.every((x, c) => x === null || x === c)) return Array.from({ length: wb }, (_, c) => (c < wa ? c : wa === wb ? c : null));
  // 有挪了位置的：没对上的几列，前后两个对上的列之间空着几列就按次序补几列
  const used = new Set(same.filter((x): x is number => x !== null));
  for (let c = 0; c < wb; c++) {
    if (same[c] !== null) continue;
    const next = c === 0 ? 0 : (same[c - 1] ?? -2) + 1;
    if (next >= 0 && next < wa && !used.has(next) && !only(b, b[c] ?? "")) used.add((same[c] = next));
  }
  return same;
}

/** 一张张对上：先认名字，剩下的看内容像不像（改了工作表的名字，不算整张删了又加）。 */
function pairSheets(a: readonly OpenedSheet[], b: readonly OpenedSheet[]): Map<OpenedSheet, OpenedSheet> {
  const out = new Map<OpenedSheet, OpenedSheet>();
  for (const now of b) {
    const was = a.find((s) => s.name === now.name);
    if (was) out.set(now, was);
  }
  const free = a.filter((s) => ![...out.values()].includes(s));
  const text = (s: OpenedSheet): string => s.rows.slice(0, 200).map((r) => r.map(str).join(" ")).join("\n").slice(0, 8000);
  for (const now of b) {
    if (out.has(now)) continue;
    const near = free.map((s) => ({ s, n: textSimilarity(text(s), text(now)) })).sort((x, y) => y.n - x.n)[0];
    if (!near || (near.n < 0.5 && !(a.length === 1 && b.length === 1))) continue;
    out.set(now, near.s);
    free.splice(free.indexOf(near.s), 1);
  }
  return out;
}

/** 读不准的（带密码、行没有编号）返回 null，由调用方如实说比不了。 */
export function xlsxDiff(before: Buffer, after: Buffer): SheetChange[] | null {
  const [a, b] = [openXlsx(before), openXlsx(after)];
  if (!a || !b) return null;
  const out: SheetChange[] = [];
  const later: SheetChange[] = [];
  const whole = (s: OpenedSheet, r: number, kind: "added" | "removed"): void => {
    const cells = (s.rows[r] ?? []).map(str).filter(Boolean);
    if (cells.length === 0) return;
    const text = cells.join("｜");
    out.push({ kind, sheet: s.name, ref: `A${r + 1}`, at: rowName(s, r), before: kind === "removed" ? text : "", after: kind === "added" ? text : "", cells });
  };
  const pairs = pairSheets(a, b);
  for (const now of b) {
    const was = pairs.get(now);
    if (!was) {
      now.rows.forEach((_r, i) => whole(now, i, "added"));
      continue;
    }
    if (was.name !== now.name) out.push({ kind: "changed", sheet: now.name, ref: "A1", at: "工作表的名字", before: was.name, after: now.name });
    const cols = columnsOf(was, now);
    const [hw, hn] = [headRow(was), headRow(now)];
    const gone = (was.rows[hw] ?? []).map((_c, c) => c).filter((c) => !cols.includes(c) && was.rows.some((r) => str(r[c])));
    // 整列加的、删的说一次，不把这一列的每一格都列出来
    cols.forEach((from, c) => {
      const head = str(now.rows[hn]?.[c]) || `第 ${c + 1} 列`;
      if (from === null && now.rows.some((r) => str(r[c]))) out.push({ kind: "changed", sheet: now.name, ref: `${colName(c)}${hn + 1}`, at: "表头", before: "", after: `新加一列“${short(head)}”` });
    });
    for (const c of gone) out.push({ kind: "changed", sheet: now.name, ref: `A${hn + 1}`, at: "表头", before: `原来有一列“${short(str(was.rows[hw]?.[c]) || `第 ${c + 1} 列`)}”`, after: "" });
    // 行头两边都只出现一次的，内容改得再多也是同一行
    const once = (s: OpenedSheet): Set<string> => {
      const n = new Map<string, number>();
      for (const r of s.rows) if (str(r[0])) n.set(str(r[0]), (n.get(str(r[0])) ?? 0) + 1);
      return new Set([...n].filter(([, k]) => k === 1).map(([t]) => t));
    };
    const [ka, kb] = [once(was), once(now)];
    const keyed = cols[0] === 0;
    const numbered = keyed && numberedBy(was) && numberedBy(now);
    const items = (s: OpenedSheet, pick: (r: readonly SheetCell[]) => string[]) => s.rows.map((r) => ({ text: pick(r).join(" "), slot: keyed && !numbered && ka.has(str(r[0])) && kb.has(str(r[0])) ? str(r[0]) : null }));
    const shared = cols.flatMap((from, c) => (from === null ? [] : [[from, c] as const]));
    // 第一列只是编号的，不拿它认行：删掉第三份证据，后面的号都往前挪一个，照号认会把第八份认成删的、第七份认成加的（架构第十九轮 S5）
    const body = numbered && shared.length > 1 ? shared.filter(([x]) => x !== 0) : shared;
    const at = alignItems(items(was, (r) => body.map(([x]) => str(r[x]))), items(now, (r) => body.map(([, y]) => str(r[y]))));
    // 内容改得认不出、编号还是原来那个的：夹在前后两行中间的仍算同一行
    if (numbered)
      at.forEach((x, i) => {
        if (x !== null) return;
        const [lo, hi] = [at.slice(0, i).findLast((v) => v !== null) ?? -1, at.slice(i + 1).find((v) => v !== null) ?? was.rows.length];
        const j = was.rows.findIndex((r, k) => k > lo && k < hi && !at.includes(k) && str(r[0]) !== "" && str(r[0]) === str(now.rows[i]![0]));
        if (j >= 0) at[i] = j;
      });
    const kept = new Set(at.filter((x): x is number => x !== null));
    const still = at.every((x, i) => x === i) && was.rows.length === now.rows.length && cols.every((x, c) => x === c);
    now.rows.forEach((r, i) => {
      const j = at[i];
      if (j === null || j === undefined) return whole(now, i, "added");
      const old = was.rows[j]!;
      for (const [x0, c] of shared) {
        const [x, y] = [str(old[x0]), str(r[c])];
        const [f, g] = [was.formulas.get(`${colName(x0)}${j + 1}`), now.formulas.get(`${colName(c)}${i + 1}`)];
        const refit = f !== undefined && g !== undefined && !(sharedOnly(f) || sharedOnly(g)) && (still ? plain(f) !== plain(g) : shapeOf(f) !== shapeOf(g));
        // 公式被换成写死的数（数一样也要说）：以后别处改了，这一格不会跟着变
        const fixed = f !== undefined && g === undefined && y !== "";
        if (x === y && !refit && !fixed) continue;
        // 中间加了、删了一行，后面的序号跟着变
        if (c === 0 && i !== j && numbered && ORDER.test(x) && ORDER.test(y)) continue;
        const head = str(now.rows[hn]?.[c]);
        const place = { sheet: now.name, ref: `${colName(c)}${i + 1}`, at: i <= hn ? `第 ${i + 1} 行` : `${rowName(now, i)}${head ? `的“${short(head, 12)}”` : ""}` };
        if (refit) out.push({ kind: "changed", ...place, before: `${x}（公式 ${f}）`, after: `${y}（公式 ${g}）`, formula: true });
        else if (fixed) out.push({ kind: "changed", ...place, before: `${x}（公式 ${f}）`, after: `${y}（写死的数，不再是公式，别处改了它不会跟着变）`, formula: true });
        else if (f !== undefined && g !== undefined) later.push({ kind: "changed", ...place, before: x, after: y, computed: true });
        else out.push({ kind: "changed", ...place, before: x, after: y });
      }
    });
    was.rows.forEach((_r, j) => void (kept.has(j) || whole(was, j, "removed")));
  }
  const matched = new Set(pairs.values());
  for (const s of a) if (!matched.has(s)) s.rows.forEach((_r, i) => whole(s, i, "removed"));
  // 人改的在前，跟着算出来的在后
  return [...out, ...later];
}
