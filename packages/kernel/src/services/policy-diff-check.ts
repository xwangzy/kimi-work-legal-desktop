/**
 * 新规比对的核对（V57 D-714）。《新规要求对照表》说自己逐条比过，就按新规的条数数一遍：
 *
 * - `newrule-article`：新规有这一条，两张表里都没有（既没比，也没写为什么没比）；
 * - `newrule-rule-text`：“新规原文”不是那一条里的话；
 * - `newrule-basis`：结论写“有”“部分”“相反”，制度原文空着，或在材料里找不到；
 * - `newrule-fix`：结论写“没有”“部分”“相反”，没写怎么补；
 * - `newrule-contrary`：“差什么”写着与新规相反，结论却标“部分”；
 * - `newrule-restday`：“哪天前”落在周末或法定休息日。
 *
 * 条文从内置法规库取；库里没有的，按材料里那份新规的“第×条”数。两处都没有时只查后两项。
 */
import type { Lawdb } from "@zr-legal/lawdb";
import { cellOf, rowsOfSheet, type AmountDoc, type AmountRow } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { typedName } from "./doc-type.ts";
import { foundIn, plainText as plain } from "./loose-text.ts";
import { cnToInt } from "../tools/tools/cn-numerals.ts";
import { dayStatus, isRestDay } from "../tools/tools/cn-holidays.ts";

const HEAD = /(?:^|\n)\s*第\s*([零〇一二两三四五六七八九十百\d]+)\s*条(?:\s|　|(?=[^第，。、的]))/g;
const articleNos = (t: string): number[] => [...t.matchAll(/第?\s*([零〇一二两三四五六七八九十百\d]+)\s*条?(?=[第、，,;；\s]|$|之|款)/g)].map((m) => cnToInt(m[1]!)).filter((n): n is number => n !== null && n > 0);

/** 新规各条的原文：条号 → 文字。 */
export function ruleArticles(name: string, lawdb: Lawdb | null | undefined, materials: readonly { filename: string; content: string }[]): Map<number, string> {
  const out = new Map<number, string>();
  const v = lawdb?.findLawVersions(name.replace(/[《》]/g, "")).at(-1);
  if (lawdb && v && !lawdb.isWholeText(v.lsv_id)) {
    for (let n = 1; n <= v.total_articles; n++) {
      const text = lawdb.getArticle(v.lsv_id, n);
      if (text) out.set(n, text);
    }
    if (out.size > 0) return out;
  }
  const key = plain(name);
  const m = key.length >= 4 ? materials.find((x) => plain(x.filename).includes(key) || plain(x.content.slice(0, 200)).includes(key)) : undefined;
  if (!m) return out;
  const heads = [...m.content.matchAll(HEAD)];
  heads.forEach((h, i) => {
    const n = cnToInt(h[1]!);
    // 目录、正文里提到别的条不算：条号只往上走
    if (n !== null && n === out.size + 1) out.set(n, m.content.slice(h.index, heads[i + 1]?.index ?? m.content.length));
  });
  return out;
}

export function checkPolicyDiff(docs: readonly AmountDoc[], materials: readonly { filename: string; content: string }[], lawdb?: Lawdb | null): CrossIssue[] {
  const d = docs.find((x) => x.kind === "xlsx" && /新规要求对照/.test(typedName(x)));
  if (!d) return [];
  const sheet = (name: RegExp): AmountRow[] => rowsOfSheet(d, name);
  const rows = sheet(/^要求对照/).filter((r) => cellOf(r, /^条号/));
  if (rows.length === 0) return [];
  const skipped = sheet(/^没比/);
  const out: CrossIssue[] = [];
  const push = (rule: string, id: string, r: AmountRow | null, text: string, problem: string, fix: string): void => void out.push({ key: `${rule}|${id}`, filename: d.filename, where: r?.where ?? "没比的条款", text: text.slice(0, 160), problem, fix, must: true });
  const few = <T>(xs: T[]): T[] => xs.slice(0, 5);

  const rules = [...new Set(rows.map((r) => cellOf(r, /^新规$|^新规名称|^新规全称/)).filter(Boolean))];
  const bad: { r: AmountRow; no: string; t: string }[] = [];
  for (const name of rules) {
    const mine = rows.filter((r) => cellOf(r, /^新规$|^新规名称|^新规全称/) === name);
    const arts = ruleArticles(name, lawdb, materials);
    if (arts.size === 0) continue;
    const seen = new Set([...mine, ...skipped.filter((r) => rules.length === 1 || plain(cellOf(r, /^新规/)) === plain(name))].flatMap((r) => rangeNos(cellOf(r, /^条号/))));
    const lost = [...arts.keys()].filter((n) => !seen.has(n));
    if (lost.length > 0) push("newrule-article", `${plain(name).slice(0, 12)}|${lost.join(",")}`.slice(0, 80), null, name, `${name.startsWith("《") ? name : `《${name}》`}共 ${arts.size} 条，两张表里没有第 ${lost.slice(0, 12).join("、")} 条${lost.length > 12 ? `等 ${lost.length} 条` : ""}：没比，也没写为什么没比。`, "取这几条的原文，要公司做事的补进“要求对照”，不要求做事的写进“没比的条款”并说明理由。");
    for (const r of mine) {
      const q = cellOf(r, /^新规原文/);
      const nos = articleNos(cellOf(r, /^条号/));
      const text = nos.map((n) => arts.get(n) ?? "").join("\n");
      if (q && text && !foundIn(plain(text), q)) bad.push({ r, no: cellOf(r, /^条号/), t: q });
    }
  }
  for (const b of few(bad)) push("newrule-rule-text", `${plain(b.no)}|${plain(b.t).slice(0, 10)}`, b.r, b.t, `${b.no}的“新规原文”不是那一条里的话。`, "用 law.get_article 重取这一条，逐字照抄；概括的话写进“要求是什么”。");

  const corpus = plain(materials.map((m) => m.content).join("\n"));
  const basis: { r: AmountRow; no: string; t: string }[] = [];
  const fix: { r: AmountRow; no: string }[] = [];
  const contrary: { r: AmountRow; no: string }[] = [];
  const rest: { r: AmountRow; no: string; day: string; why: string }[] = [];
  for (const r of rows) {
    const verdict = cellOf(r, /^结论/);
    const q = cellOf(r, /^制度原文|^制度里怎么写/);
    const no = cellOf(r, /^条号/);
    const blank = /^(?:无|—|-|不适用|未见)?$/.test(q);
    if (/^(?:有|部分|相反)/.test(verdict) && (blank || (corpus !== "" && !foundIn(corpus, q)))) basis.push({ r, no, t: blank ? verdict : q });
    if (/^(?:没有|部分|相反)/.test(verdict) && /^(?:无|—|-|待定)?$/.test(cellOf(r, /怎么补/))) fix.push({ r, no });
    // 相反的规定不是“做了一半”（V57 律师评审：两项与新规抵触的标成“部分”，汇总里就看不见了）
    if (/^(?:有|部分)/.test(verdict) && /(?:与|和|同)新规(?:定|的要求|要求)?(?:相反|相抵触|抵触|冲突)/.test(cellOf(r, /^差什么/))) contrary.push({ r, no });
    const m = /(\d{4})\s*[-年./]\s*(\d{1,2})\s*[-月./]\s*(\d{1,2})/.exec(cellOf(r, /^哪天前/));
    const day = m ? `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}` : "";
    if (day && !Number.isNaN(Date.parse(day)) && isRestDay(day)) rest.push({ r, no, day, why: dayStatus(day).kind === "holiday" ? "法定节假日" : "周末" });
  }
  for (const b of few(basis)) push("newrule-basis", `${plain(b.no)}|${plain(b.t).slice(0, 10)}`, b.r, b.t, `${b.no}结论写“${cellOf(b.r, /^结论/)}”，制度原文却没有写，或者在材料里找不到。`, "回到制度逐字摘出这句话和位置；找不到的改成“没有”。");
  if (fix.length > 0) push("newrule-fix", fix.map((x) => plain(x.no)).join(",").slice(0, 60), fix[0]!.r, fix.map((x) => x.no).join("、"), `${fix.slice(0, 6).map((x) => x.no).join("、")}写了没有或只有一部分，没写怎么补。`, "写改哪份制度哪一条、放进去的条文、谁来办、哪天前。");
  if (contrary.length > 0) push("newrule-contrary", contrary.map((x) => plain(x.no)).join(",").slice(0, 60), contrary[0]!.r, contrary.map((x) => x.no).join("、"), `${contrary.slice(0, 6).map((x) => x.no).join("、")}的“差什么”写着与新规相反，结论却不是“相反”。制度要求的正好与新规抵触，不是做了一部分，照现在的写法汇总数里看不出来。`, "结论改成“相反”，排在最前；《新规差距说明》的汇总数单列“相反几项”。");
  if (rest.length > 0) push("newrule-restday", rest.map((x) => x.day).join(",").slice(0, 60), rest[0]!.r, [...new Set(rest.map((x) => x.day))].join("、"), `${[...new Set(rest.map((x) => `${x.day}（${x.why}）`))].slice(0, 6).join("、")}不是工作日，写成“哪天前”办完做不到。`, "改到它前面的工作日；工期不够的，分成“先人工顶上”和“系统上线”两个日期。");
  return out;
}

/** “第一条至第三条”“第一、二、十四条”都展开。 */
function rangeNos(t: string): number[] {
  const m = /第?\s*([零〇一二两三四五六七八九十百\d]+)\s*条?\s*(?:至|到|—|-|～|~)\s*第?\s*([零〇一二两三四五六七八九十百\d]+)\s*条/.exec(t);
  const [a, b] = m ? [cnToInt(m[1]!), cnToInt(m[2]!)] : [null, null];
  const range = a !== null && b !== null && b >= a && b - a < 300 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [];
  return [...range, ...articleNos(t)];
}
