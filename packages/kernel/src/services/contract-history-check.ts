/**
 * 合同沿革的核对（V57 D-712）。拿《现行条款对照表》自己的三张表互相对，再回到材料原文对：
 *
 * - `history-quote`：现行写法、改后写法在材料里找不到逐字原文；
 * - `history-latest`：现行条款取的不是生效日最晚的那份；
 * - `history-conflict`：同一条在同一天生效的两份里写法不同，或已经列进“冲突与待定”，现行条款却选了一个；
 * - `history-count`：改过几次和沿革表的行数对不上；
 * - `history-missing`：沿革表改过的条款，现行条款里没有；
 * - `history-doc`：材料里有补充协议、变更协议，文件清单没列。
 *
 * 只比日期、条号和文字，不判断哪一份应当优先。
 */
import { cellOf, rowsOfSheet, type AmountDoc, type AmountRow } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { typedName } from "./doc-type.ts";
import { foundIn, plainText as plain, sameFile } from "./loose-text.ts";
import { cnToInt } from "../tools/tools/cn-numerals.ts";

/** “第8.2条”“第八条第二款”都归成 8.2；认不出条号的用原文字。 */
export function clauseKey(text: string): string {
  const t = text.replace(/\s/g, "").replace(/[０-９．]/g, (c) => (c === "．" ? "." : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
  const num = (s: string): string | null => (/^\d/.test(s) ? s : ((n) => (n === null ? null : String(n)))(cnToInt(s)));
  const m = /第?([\d.]+|[零〇一二两三四五六七八九十百]+)条?(?:第([\d]+|[一二三四五六七八九十]+)款)?/.exec(t);
  const a = m && num(m[1]!.replace(/\.$/, ""));
  if (!a) return plain(t);
  const p = m[2] ? num(m[2]) : null;
  // 补充协议新增的条款带着文件名：条号一样也不是同一条
  const from = /补充协议|变更协议|备忘录|确认函|附件/.exec(t)?.[0] ? plain(t.replace(m[0], "")) : "";
  return `${from}${a}${p ? `.${p}` : ""}`;
}
const isoOf = (t: string): string | null => {
  const m = /(\d{4})\s*[-年./]\s*(\d{1,2})\s*[-月./]\s*(\d{1,2})/.exec(t);
  return m ? `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}` : null;
};
const OPEN = /冲突|待定|存疑|请律师/;

export function checkContractHistory(docs: readonly AmountDoc[], materials: readonly { filename: string; content: string }[]): CrossIssue[] {
  const d = docs.find((x) => x.kind === "xlsx" && /现行条款/.test(typedName(x)));
  if (!d) return [];
  const sheet = (name: RegExp): AmountRow[] => rowsOfSheet(d, name);
  const out: CrossIssue[] = [];
  const push = (rule: string, id: string, r: AmountRow | null, text: string, problem: string, fix: string, judge = false): void => void out.push({ key: `${rule}|${id}`, filename: d.filename, where: r?.where ?? "文件清单", text: text.slice(0, 160), problem, fix, must: true, ...(judge ? { judge: true } : {}) });

  const changes = sheet(/^沿革/).map((r) => ({ r, key: clauseKey(cellOf(r, /^条款/)), clause: cellOf(r, /^条款/), file: cellOf(r, /^文件/), on: isoOf(cellOf(r, /生效日/)), how: cellOf(r, /改法/), to: cellOf(r, /改成怎么写|改后|现为/) })).filter((x) => x.clause);
  const now = sheet(/^现行条款/).map((r) => ({ r, key: clauseKey(cellOf(r, /^条款/)), clause: cellOf(r, /^条款/), text: cellOf(r, /现在怎么写|现行原文/), from: cellOf(r, /出自/), on: isoOf(cellOf(r, /生效日/)), times: /\d+/.exec(cellOf(r, /改过几次/))?.[0], state: cellOf(r, /状态/) })).filter((x) => x.clause);
  if (changes.length === 0 || now.length === 0) return [];
  const open = new Set(sheet(/^冲突/).map((r) => clauseKey(cellOf(r, /^条款/))));

  const corpus = plain(materials.map((m) => m.content).join("\n"));
  if (corpus) {
    const missing = [...changes.map((c) => ({ r: c.r, clause: c.clause, t: c.to })), ...now.map((c) => ({ r: c.r, clause: c.clause, t: c.text }))]
      .filter((x) => !OPEN.test(x.t) && !/^(?:删除|已删除|无|不适用|—|-)?$/.test(x.t))
      .filter((x) => !foundIn(corpus, x.t));
    for (const x of missing.slice(0, 5)) push("history-quote", `${clauseKey(x.clause)}|${plain(x.t).slice(0, 12)}`, x.r, x.t, `${x.clause}这一格写的不是原文：材料里找不到这句话。`, "回到那份文件，逐字照抄；要说明的写进备注。");
  }
  for (const key of new Set(changes.map((c) => c.key))) {
    const list = changes.filter((c) => c.key === key);
    const cur = now.find((n) => n.key === key);
    const name = list[0]!.clause;
    if (!cur) {
      push("history-missing", key, list[0]!.r, name, `${name}改过，现行条款里没有写现在怎么约定。`, "补上这一条：现在怎么写、出自哪份、状态。");
      continue;
    }
    const undecided = OPEN.test(cur.state) || OPEN.test(cur.text);
    const whole = list.filter((c) => !/例外|仅对|只对/.test(c.how));
    const last = whole.map((c) => c.on).filter((x): x is string => !!x).sort().at(-1);
    const same = whole.filter((c) => c.on === last);
    const clash = same.length > 1 && new Set(same.map((c) => plain(c.to))).size > 1;
    if (!undecided && (clash || open.has(key))) push("history-conflict", key, cur.r, cur.text || name, clash ? `${name}在同一天生效的两份文件里写法不同（${same.map((c) => c.file).join("、")}），现行条款却选了一个。` : `${name}已经列进“冲突与待定”，现行条款却选了一个。`, "状态写“冲突，请律师定”，两种说法和各自的后果并列；文件自己写明以哪份为准的，引那句原文并从冲突里拿掉。");
    else if (!undecided && last && cur.on && cur.on < last) push("history-latest", key, cur.r, cur.text, `${name}现在写的是 ${cur.on} 生效的，沿革里还有 ${last} 生效的一次改动（${same[0]!.file}）。`, "取生效日最晚的那份；晚的那份不算数的，写明为什么。");
    if (cur.times && Number(cur.times) !== list.length) push("history-count", key, cur.r, `${name}：改过 ${cur.times} 次`, `${name}写改过 ${cur.times} 次，沿革里是 ${list.length} 次。`, "两张表对齐，漏的补上。");
  }
  const listed = sheet(/^文件清单/).map((r) => cellOf(r, /^文件/)).filter(Boolean);
  const lost = materials.map((m) => m.filename.replace(/\.[a-z0-9]{2,5}$/i, "")).filter((f) => /补充协议|变更协议|修订协议|补充合同|变更函|确认函|备忘录/.test(f) && listed.length > 0 && !listed.some((l) => sameFile(l, f)));
  if (lost.length > 0) push("history-doc", `${lost.length}|${plain(lost[0]!).slice(0, 16)}`, null, lost.join("、"), `材料里有这几份变更文件，文件清单没列：${lost.map((f) => `《${f}》`).join("")}。`, "补进文件清单；和本合同无关的，也写一行说明为什么不算。");
  return out;
}
