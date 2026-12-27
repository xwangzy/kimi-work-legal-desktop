/**
 * 表格里写明了算式的格子，生成时带上公式（V56，D-596）。
 *
 * 尽调的“价款测算”一张表，金额列全是文字，算式写在旁边的说明里：换一个基数，律师要把后面每一行手算一遍。
 * 助手不能写公式（写错了没人看得出来），所以由程序从它已经写出来的东西里认：
 * ① 同一行的说明里写着“145.36×5＝726.81”，而这一格就是 726.81 的，按那道算式写公式，算式里的数在上面几行有的，引用那一格；
 * ② “合计”一行等于上面各格相加的，写成求和；③ 整列都等于左边两列相加、相减、相乘的，写成两格运算。
 * 每一条都先验算：算出来与格子里的数对不上的，不写。只往上、往左引用，不会绕成圈。纯函数。
 */
type Cell = string | number | null;

const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
const decimals = (n: number): number => (String(n).split(".")[1] ?? "").length;
const near = (a: number, b: number, d: number): boolean => Math.abs(a - b) <= 0.5 * 10 ** -Math.min(d, 6) + 1e-9;

const plain = (s: string): string =>
  s
    .replace(/[０-９．，％]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[×✕✖＊]|(?<=\d)\s*[xX](?=\s*\d)/g, "*")
    .replace(/[÷／]/g, "/")
    .replace(/[－−–—]/g, "-")
    .replace(/＋/g, "+")
    .replace(/＝/g, "=")
    .replace(/（/g, "(")
    .replace(/）/g, ")");

type Tok = { n: number } | { op: string };
/** 单位去掉之后还像一道算式的才算；两个数挨在一起（“2号 11.20”）的不算。 */
function tokens(src: string): Tok[] | null {
  const s = src.replace(/元\/[\u4e00-\u9fff]+/g, " ").replace(/[\u4e00-\u9fffA-Za-z￥¥%‰]+/g, (u) => (u === "%" ? "%" : " "));
  const out: Tok[] = [];
  const re = /\s*(?:(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(%)?|([-+*/()]))/y;
  let at = 0;
  while (at < s.length) {
    if (!s.slice(at).trim()) break;
    re.lastIndex = at;
    const m = re.exec(s);
    if (!m) return null;
    at = re.lastIndex;
    if (m[1] !== undefined) {
      if (out.length > 0 && "n" in out.at(-1)!) return null;
      out.push({ n: Number(m[1].replace(/,/g, "")) });
      if (m[2]) out.push({ op: "/" }, { n: 100 });
    } else out.push({ op: m[3]! });
  }
  return out;
}
function evaluate(t: readonly Tok[]): number | null {
  let i = 0;
  const op = (): string | undefined => (i < t.length && "op" in t[i]! ? (t[i] as { op: string }).op : undefined);
  const atom = (): number => {
    const x = t[i];
    if (!x) return NaN;
    if ("n" in x) {
      i++;
      return x.n;
    }
    if (x.op !== "(") return NaN;
    i++;
    const v = sum();
    if (op() !== ")") return NaN;
    i++;
    return v;
  };
  const product = (): number => {
    let v = atom();
    for (let o = op(); o === "*" || o === "/"; o = op()) {
      i++;
      const r = atom();
      v = o === "*" ? v * r : v / r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    for (let o = op(); o === "+" || o === "-"; o = op()) {
      i++;
      const r = product();
      v = o === "+" ? v + r : v - r;
    }
    return v;
  };
  const v = sum();
  return i === t.length && Number.isFinite(v) ? v : null;
}

/** 说明里得数正好是 value 的那道算式。 */
function equationFor(text: string, value: number): Tok[] | null {
  const s = plain(text);
  for (const m of s.matchAll(/=\s*(?:约|人民币)?\s*(-?\d[\d,]*(?:\.\d+)?)/g)) {
    if (Number(m[1]!.replace(/,/g, "")) !== value) continue;
    // 从等号往前，到上一个等号、句读或汉字冒号为止
    const left = s.slice(0, m.index).split(/[=;；。：:、？?!！\n]|,(?!\d{3})|，/).at(-1)!;
    // “收入(395.64+38)”：前面的字去掉后括号配得上；配不上的从括号里取
    for (const cand of [left, left.slice(left.lastIndexOf("(") + 1)]) {
      const t = tokens(cand);
      if (!t || t.length < 3 || !t.some((x) => "op" in x && x.op !== "(" && x.op !== ")")) continue;
      const v = evaluate(t);
      if (v !== null && near(v, value, Math.max(2, decimals(value)))) return t;
    }
  }
  return null;
}

export function derivedFormulas(rows: readonly (readonly Cell[])[]): Record<string, string> {
  const out: Record<string, string> = {};
  const width = Math.max(0, ...rows.map((r) => r.length));
  const num = (r: number, c: number): number | null => (typeof rows[r]?.[c] === "number" ? (rows[r]![c] as number) : null);
  const ref = (r: number, c: number): string => `${colName(c)}${r + 1}`;
  const TOTAL = /^\s*(?:合\s*计|总\s*计|小\s*计)/;
  for (let c = 0; c < width; c++) {
    let from = 1;
    for (let r = 1; r < rows.length; r++) {
      if (!rows[r]!.some((x, i) => i < c && typeof x === "string" && TOTAL.test(x))) continue;
      const v = num(r, c);
      const above = Array.from({ length: r - from }, (_, k) => num(from + k, c)).filter((x): x is number => x !== null);
      if (v !== null && above.length >= 2 && near(above.reduce((a, b) => a + b, 0), v, 4)) out[ref(r, c)] = `SUM(${ref(from, c)}:${ref(r - 1, c)})`;
      from = r + 1;
    }
  }
  for (let c = 2; c < width; c++) {
    const pick = rows.map((_, r) => r).filter((r) => r > 0 && num(r, c) !== null && !out[ref(r, c)]);
    if (pick.length < 3) continue;
    search: for (let a = 0; a < c; a++)
      for (let b = 0; b < c; b++) {
        if (a === b) continue;
        for (const op of ["-", "+", "*"] as const) {
          if (op !== "-" && a > b) continue;
          const ok = pick.every((r) => {
            const x = num(r, a);
            const y = num(r, b);
            if (x === null || y === null) return false;
            return near(op === "-" ? x - y : op === "+" ? x + y : x * y, num(r, c)!, Math.max(2, decimals(num(r, c)!)));
          });
          // 有一列全是 0 或 1 时，加减乘看不出关系，不写
          const telling = pick.filter((r) => ![0, 1].includes(num(r, a)!) && ![0, 1].includes(num(r, b)!)).length >= 2;
          if (!ok || !telling) continue;
          for (const r of pick) out[ref(r, c)] = op === "*" ? `ROUND(${ref(r, a)}*${ref(r, b)},${Math.max(2, decimals(num(r, c)!))})` : `${ref(r, a)}${op}${ref(r, b)}`;
          break search;
        }
      }
  }
  for (let r = 1; r < rows.length; r++)
    for (let c = 0; c < width; c++) {
      const v = num(r, c);
      if (v === null || out[ref(r, c)]) continue;
      const texts = rows[r]!.filter((x): x is string => typeof x === "string" && /[=＝]/.test(x));
      const eq = texts.map((x) => equationFor(x, v)).find(Boolean);
      if (!eq) continue;
      // 算式里的数，在上面几行、或同一行左边恰好有一格与它相等的，引用那一格；有两格的说不清是哪一格，照写数字
      const refs = (n: number): string => {
        if (Math.abs(n) < 10 && Number.isInteger(n)) return String(n);
        const at: string[] = [];
        for (let y = 1; y <= r; y++) for (let x = 0; x < width; x++) if ((y < r || x < c) && num(y, x) === n) at.push(ref(y, x));
        return at.length === 1 ? at[0]! : String(n);
      };
      const body = eq.map((t) => ("n" in t ? refs(t.n) : t.op)).join("");
      const exact = Math.abs(evaluate(eq)! - v) < 1e-9;
      out[ref(r, c)] = exact ? body : `ROUND(${body},${decimals(v)})`;
    }
  return out;
}
