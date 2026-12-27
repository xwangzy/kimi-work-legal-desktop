import type { RecordedView } from "../api-casework.ts";

/** “本次记下了这些”的一行：只写有的几样；都没有时不显示。 */
export function recordedHead(r: RecordedView): string {
  const parts = [
    r.instructions.length > 0 ? `你的要求 ${r.instructions.length} 条` : "",
    r.authorities.length > 0 ? `采用的依据 ${r.authorities.length} 条` : "",
    r.reasons.length > 0 ? `回应理由 ${r.reasons.length} 条` : "",
    r.facts > 0 ? `事实 ${r.facts} 条` : "",
  ].filter(Boolean);
  if (parts.length > 0) return `本次记下了：${parts.join("、")}`;
  return r.once.length > 0 ? `你有 ${r.once.length} 句话只用在了这次改稿` : "";
}

const DIGITS: Readonly<Record<string, number>> = { 〇: 0, 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** “五百零九”→509、“一千一百六十五”→1165；认不出返回 null。 */
export function articleNo(cn: string): number | null {
  if (/^\d+$/.test(cn)) return Number(cn);
  let n = 0;
  let d = 0;
  for (const c of cn) {
    if (c in DIGITS) d = DIGITS[c]!;
    else if (c === "千" || c === "百" || c === "十") {
      n += (d || 1) * (c === "千" ? 1000 : c === "百" ? 100 : 10);
      d = 0;
    } else return null;
  }
  return n + d || null;
}

export interface LawLine {
  law: string;
  /** 一条一个：条号用阿拉伯数字，“之一”与款项照写 */
  items: { id: string; no: string; quote: string | null }[];
}
/** 采用的依据按法并成一行：“《民法典》第 509、525 条”；认不出条号的（案例、整部规定）各自一行（V57 界面评审 22）。 */
export function lawLines(list: RecordedView["authorities"]): { laws: LawLine[]; rest: RecordedView["authorities"] } {
  const laws = new Map<string, LawLine>();
  const rest: RecordedView["authorities"] = [];
  for (const a of list) {
    const m = /^《?([^《》]+?)》?\s*第\s*([〇零一二两三四五六七八九十百千\d]+)\s*条(.*)$/.exec(a.name.trim());
    const n = m ? articleNo(m[2]!) : null;
    if (!m || n === null) {
      rest.push(a);
      continue;
    }
    const law = m[1]!.replace(/^中华人民共和国/, "");
    const line = laws.get(law) ?? { law, items: [] };
    line.items.push({ id: a.id, no: `${n}${m[3]!.trim()}`, quote: a.quote });
    laws.set(law, line);
  }
  for (const l of laws.values()) l.items.sort((a, b) => parseInt(a.no, 10) - parseInt(b.no, 10));
  return { laws: [...laws.values()], rest };
}
