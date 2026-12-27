/**
 * xlsx.edit_cells 的另一条路：律师在编辑器里自己改过的表格（V57，与 docx.edit_draft 对律师改过的 Word 同一个道理）。
 *
 * 原来读不回来就叫助手“用 xlsx.render_table 重新生成”——整份重做，律师填的数、改的列宽、加的公式全没了；读得回来的，又会把代号写进
 * 存着真名的文件。现在只换点到的那几格：代号先换回真名，别的一个字节不动。Excel 没有修订痕迹，所以把每一格原来是什么一并返回，由答复写明。
 * 做不到的如实退回：删行（合并格、公式、打印范围会错位）、公式格、公式用到的格子（算出来的数要重算，这里不会算：架构第十七轮 N1，
 * 改了起算日、天数和违约金还是旧数）。行号要连着 row_key 一起认：律师插过行以后，旧行号指的是别人的行（N3）。
 */
import { DomainError } from "@zr-legal/domain";
import { colName, openXlsx, patchXlsx, type CellPatch, type OpenedSheet, type SheetCell } from "@zr-legal/docx-engine";
import { findTokens } from "@zr-legal/tokenizer";
import type { InvokeCtx } from "../registry.ts";

type Op = "edits" | "replace" | "append_rows" | "delete_rows";
export type Rejected = { op: Op; index: number; reason: string };
export interface OwnTableOps {
  edits: any[];
  replaces: any[];
  appends: any[];
  deletes: any[];
}
export interface OwnTableResult {
  /** 一格都没改成时为空 */
  bytes: Buffer | null;
  applied: number;
  rejected: Rejected[];
  changed: { where: string; before: string; after: string }[];
}
/** “2026年3月1日”“2026/3/1”→“2026-03-01”；不是日期、没有这一天的返回 null。 */
const isoDate = (v: string): string | null => {
  const m = /^\s*(\d{4})\s*(?:年|[-/.])\s*(\d{1,2})\s*(?:月|[-/.])\s*(\d{1,2})\s*日?\s*$/.exec(v);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
};
type Norm = (v: unknown) => { value: SheetCell; lost: boolean; odd?: boolean };

/** 表头在第几行：律师常在表上面加一行标题；头几行里第一行不止一格有字的算表头。 */
const headRow = (s: OpenedSheet): number => Math.max(0, s.rows.slice(0, 5).findIndex((r) => r.filter((c) => c !== null).length > 1));
const show = (v: SheetCell | undefined): string => (v === null || v === undefined ? "（空）" : String(v).slice(0, 120));
const ASK = "在答复里写明建议改哪一格、改成什么，请律师在表格里改";

export function editOwnTable(ctx: Pick<InvokeCtx, "tokens">, matterId: string, buf: Buffer, ops: OwnTableOps, o: { norm: Norm; systemSheet: string | null; maxRows: number; realNames: boolean }): OwnTableResult {
  const sheets = openXlsx(buf);
  if (!sheets) throw new DomainError("validation", `这份表格的结构读不准，不能逐格改，也不要整份重做（律师在里面改过的会丢）：${ASK}`, 422);
  const table = new Map((ctx.tokens?.restoreTable(matterId) ?? []).map((e) => [e.token, e.value] as const));
  const rejected: Rejected[] = [];
  const unknown = (t: string): string[] => findTokens(t).filter((x) => !table.has(x));
  // 文件里存的是真名的才换回来；代号形态的照旧存代号，导出时统一还原
  const real = (v: unknown): string => !o.realNames ? String(v ?? "") : findTokens(String(v ?? "")).reduce((t, tok) => (table.has(tok) ? t.split(tok).join(table.get(tok)!) : t), String(v ?? ""));
  const patches = new Map<string, CellPatch & { was: SheetCell; head: string }>();
  const names = sheets.map((x) => `“${x.name}”`).join("、");
  const sheetOf = (op: Op, index: number, name: unknown): OpenedSheet | null => {
    const n = real(name);
    const hit = sheets.find((x) => x.name === n) ?? sheets.find((x) => x.name.trim() === n.trim());
    if (!hit) rejected.push({ op, index, reason: `没有名为“${n}”的工作表；这份表格的工作表：${names}` });
    else if (hit.name === o.systemSheet) return rejected.push({ op, index, reason: `“${hit.name}”由系统按事实页生成，不逐格改：事实有误的用 facts.submit 带 fact_id 更正；律师自己改过这份表格，这张对照不会自动重排，在答复里提醒他` }), null;
    return hit ?? null;
  };
  /** 记下一格的改动；不能动的写明原因。返回是否记下。 */
  const put = (op: Op, index: number, sh: OpenedSheet, row: number, col: number, raw: SheetCell): boolean => {
    // 日期格里照日期存：存成文字以后，律师按日期排序、算天数都会出错
    const value = typeof raw === "string" && sh.isDate(row, col) ? (isoDate(raw) ?? raw) : raw;
    const ref = `${colName(col)}${row + 1}`;
    const key = `${sh.name}\u0001${ref}`;
    const was = patches.get(key)?.was ?? sh.rows[row]?.[col] ?? null;
    const no = (why: string): boolean => (rejected.push({ op, index, reason: `“${sh.name}”第 ${row - headRow(sh)} 行“${String(sh.rows[headRow(sh)]?.[col] ?? ref)}”${why}` }), false);
    if (sh.formulas.has(ref)) return no(`这一格是公式算出来的，写死一个数以后就不跟着变了，没有写入：${ASK}`);
    if (sh.covered.has(ref)) return no("并在上面或左边的合并格里，写了也看不见，没有写入：改合并格左上角那一格");
    if (value !== was && sh.feeds(row, col)) return no(`有公式要用到，改了它，算出来的数要一起重算，没有写入：${ASK}`);
    patches.set(key, { sheet: sh.name, row, col, value, was, head: `第 ${row - headRow(sh)} 行·${String(sh.rows[headRow(sh)]?.[col] ?? ref)}` });
    return true;
  };
  const clean = (op: Op, index: number, raw: unknown): { value: SheetCell } | null => {
    const bad = typeof raw === "string" ? unknown(raw) : [];
    if (bad.length > 0) return rejected.push({ op, index, reason: `含有本事项不存在的代号：${[...new Set(bad)].join("、")}；代号只能照抄材料或表格里出现过的` }), null;
    const v = o.norm(typeof raw === "string" ? real(raw) : raw);
    if (v.lost) return rejected.push({ op, index, reason: "新值是超长的数字（身份证号、账号一类），按数字传已失真，请改成文字（加引号）后重交" }), null;
    if (v.odd) return rejected.push({ op, index, reason: "新值不是一格的内容：只写文字或数字，清空写空字符串" }), null;
    return { value: v.value === "" ? null : v.value };
  };
  let applied = 0;
  const rowText = (sh: OpenedSheet, r: number): string => (sh.rows[r] ?? []).map((c) => String(c ?? "")).join("\u0001");
  /** 各行是什么，写给助手重新认行号用。 */
  const rowList = (sh: OpenedSheet, of?: readonly number[]): string => {
    const h = headRow(sh);
    const all = (of ?? sh.rows.map((_, k) => k)).filter((k) => k > h && (sh.rows[k] ?? []).some((c) => c !== null));
    return `${all.slice(0, 40).map((k) => `第 ${k - h} 行“${(sh.rows[k] ?? []).filter((c) => c !== null).slice(0, of ? 4 : 1).map((c) => String(c).slice(0, 20)).join("｜")}”`).join("、")}${all.length > 40 ? `……共 ${all.length} 行` : ""}`;
  };

  ops.edits.forEach((e, index) => {
    const sh = sheetOf("edits", index, e?.sheet);
    if (!sh) return;
    const h = headRow(sh);
    const r = Number(e?.row);
    const total = sh.rows.length - 1 - h;
    if (!Number.isInteger(r) || r < 1 || r > total) return void rejected.push({ op: "edits", index, reason: `行号 ${String(e?.row)} 超出范围：“${sh.name}”共 ${total} 行数据（行号从 1 起，不含表头）` });
    const head = (sh.rows[h] ?? []).map((c) => String(c ?? "").trim());
    const want = real(e?.column).trim();
    const ci = Math.max(head.indexOf(want), head.indexOf(`${want}（元）`));
    if (!want || ci < 0) return void rejected.push({ op: "edits", index, reason: `“${sh.name}”没有“${want}”这一列；该表的列：${head.filter(Boolean).map((h) => `“${h}”`).join("、")}` });
    if ((sh.rows[h + r] ?? []).every((c) => c === null)) return void rejected.push({ op: "edits", index, reason: `“${sh.name}”第 ${r} 行是空行，没有写入。现在各行：${rowList(sh)}` });
    const key = typeof e?.row_key === "string" ? real(e.row_key).trim() : "";
    if (!key) return void rejected.push({ op: "edits", index, reason: `律师自己改过这份表格，行号可能已经变了：每一格都要写 row_key（抄那一行里能认出它的几个字），没有写入。“${sh.name}”现在各行：${rowList(sh)}` });
    const same = sh.rows.flatMap((_, k) => (k > h && rowText(sh, k).includes(key) ? [k] : []));
    if (same.length > 1 && same.includes(h + r)) return void rejected.push({ op: "edits", index, reason: `“${sh.name}”里写着“${key}”的不止一行，认不准是哪一行，没有写入：row_key 换成只有那一行才有的几个字。${rowList(sh, same)}` });
    if (!rowText(sh, h + r).includes(key)) {
      const hits = same.map((k) => k - h).slice(0, 6);
      return void rejected.push({ op: "edits", index, reason: `“${sh.name}”第 ${r} 行里没有 row_key“${key}”，没有写入（防止写错行）：${hits.length > 0 ? `含它的是第 ${hits.join("、")} 行` : "这张表里没有含它的行"}，核对后重交` });
    }
    const v = clean("edits", index, e?.value);
    if (v && put("edits", index, sh, h + r, ci, v.value)) applied += 1;
  });

  ops.replaces.forEach((x, index) => {
    const find = real(x?.find);
    if ([...find].length < 2) return void rejected.push({ op: "replace", index, reason: "find 至少 2 个字（太短容易误改别处）" });
    const to = clean("replace", index, String(x?.with ?? ""));
    if (!to) return;
    const one = x?.sheet ? sheetOf("replace", index, x.sheet) : null;
    if (x?.sheet && !one) return;
    let count = 0;
    for (const sh of one ? [one] : sheets.filter((s) => s.name !== o.systemSheet))
      sh.rows.forEach((row, ri) => {
        if (ri <= headRow(sh)) return;
        row.forEach((c, ci) => {
          const now = patches.get(`${sh.name}\u0001${colName(ci)}${ri + 1}`)?.value ?? c;
          if (typeof now !== "string" || !now.includes(find)) return;
          if (put("replace", index, sh, ri, ci, now.split(find).join(String(to.value ?? "")) || null)) count += 1;
        });
      });
    if (count > 0) applied += 1;
    else if (!rejected.some((r) => r.op === "replace" && r.index === index)) rejected.push({ op: "replace", index, reason: `文字格子里没有找到“${find}”（表头不在替换范围内；逐字照抄格子里的文字）` });
  });

  ops.deletes.forEach((_, index) => rejected.push({ op: "delete_rows", index, reason: "律师自己改过这份表格，代他删行会让合并格、公式、打印范围错位，没有删：在答复里写明建议删哪几行、为什么，请律师在表格里删" }));

  const added = new Map<string, number>();
  ops.appends.forEach((a, index) => {
    const sh = sheetOf("append_rows", index, a?.sheet);
    if (!sh) return;
    const width = sh.rows[headRow(sh)]?.length ?? 0;
    const rows: unknown[] = Array.isArray(a?.rows) ? a.rows : [];
    if (rows.length === 0) return void rejected.push({ op: "append_rows", index, reason: "rows 里没有要追加的行" });
    if (sh.formulas.size > 0 || sh.fed) return void rejected.push({ op: "append_rows", index, reason: `${sh.formulas.size > 0 ? `“${sh.name}”里有公式` : `别的工作表有公式要用到“${sh.name}”`}，末尾加的行不会算进合计，没有加：在答复里写明要加哪几行，请律师在表格里插入` });
    rows.forEach((row, k) => {
      const cells = Array.isArray(row) ? row : [];
      const next = sh.rows.length + (added.get(sh.name) ?? 0);
      if (cells.length > width) return void rejected.push({ op: "append_rows", index, reason: `第 ${k + 1} 行有 ${cells.length} 格，多于“${sh.name}”的 ${width} 列：按表头的列依次给值` });
      if (next > o.maxRows) return void rejected.push({ op: "append_rows", index, reason: `“${sh.name}”已到 ${o.maxRows} 行上限` });
      const vals = cells.map((c) => clean("append_rows", index, c));
      if (vals.some((v) => !v) || vals.every((v) => v!.value === null)) return;
      // 有一格写不进，整行都不写：只有名目、没有金额的一行比不加更坏
      const had = new Set(patches.keys());
      if (!vals.every((v, ci) => v!.value === null || put("append_rows", index, sh, next, ci, v!.value))) {
        for (const k of [...patches.keys()]) if (!had.has(k)) patches.delete(k);
        return;
      }
      added.set(sh.name, (added.get(sh.name) ?? 0) + 1);
      applied += 1;
    });
  });

  // 改了等于没改的不算
  for (const [k, p] of [...patches]) if (p.value === p.was) patches.delete(k);
  if (patches.size === 0) return { bytes: null, applied: 0, rejected, changed: [] };
  let bytes: Buffer;
  try {
    bytes = patchXlsx(buf, [...patches.values()]);
    // 写完读一遍：点到的格子都换成了新的内容，别的格子没动
    const back = new Map(openXlsx(bytes)!.map((s) => [s.name, s]));
    for (const sh of sheets) {
      const now = back.get(sh.name)!;
      const n = Math.max(sh.rows.length, now.rows.length);
      for (let r = 0; r < n; r++)
        for (let c = 0; c < Math.max(sh.rows[r]?.length ?? 0, now.rows[r]?.length ?? 0); c++) {
          const p = patches.get(`${sh.name}\u0001${colName(c)}${r + 1}`);
          if ((now.rows[r]?.[c] ?? null) !== (p ? p.value : (sh.rows[r]?.[c] ?? null))) throw new Error(`${sh.name} ${colName(c)}${r + 1}`);
        }
    }
  } catch {
    throw new DomainError("validation", `这份表格的结构特别，改了怕动到别处，没有写入，也不要整份重做（律师在里面改过的会丢）：${ASK}`, 422);
  }
  return { bytes, applied, rejected, changed: [...patches.values()].map((p) => ({ where: `“${p.sheet}”${p.head}`, before: show(p.was), after: show(p.value) })) };
}
