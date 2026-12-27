/**
 * 登记的收到日期是唯一口径（V56 第五轮界面评审 P4）。
 *
 * 律师把收到起诉状的日期从 12-14 更正为 12-11，期限表跟着变了；随后追问写出的答辩状、任务摘要、争点页的说明仍是 12-14 和按它算的期限，
 * 没有一处提醒——照摘要排时间会晚一天，答辩期和管辖异议都可能过期。
 * ① 追问也把登记的日期和期限告诉助手；② 稿子里还是旧日期的，期限页和签发页指出来；③ 争点页的说明是按旧日期写的，标出来。
 */
import { createHash } from "node:crypto";
import type { KernelDb } from "../db.ts";
import { listDeadlines, listServices } from "./deadline-board.ts";
import { runsWithDates } from "./matter-hints.ts";
import { deriveDeadlines, procDues } from "./served-documents.ts";
import type { FlowDeps } from "./review-flow.ts";
import { listRecords } from "./work-records.ts";

/** 一次送达现在登记的日期，以及曾经用过、现在不对的日期。 */
export interface ServedFact {
  service_id: string;
  doc_label: string;
  /** 正文里提到这份文书时的叫法 */
  words: RegExp;
  served_on: string;
  /** 更正前登记过的、任务里填过的日期 */
  was: string[];
  /** 按旧日期算出的届满日 → 现在的 */
  due_was: { name: string; was: string; now: string | null }[];
}

const WORDS: Readonly<Record<string, RegExp>> = {
  complaint: /起诉状|应诉通知|诉状|本案(?:诉讼)?材料/,
  judgment: /判决/,
  ruling_appealable: /裁定/,
  ruling_preservation: /裁定/,
  appeal: /上诉状/,
  labor_application: /仲裁申请书|应诉通知|申请书副本/,
  labor_award: /裁决/,
  arb_notice: /仲裁通知|答辩通知/,
  arb_award: /裁决/,
  payment_order: /支付令/,
  enforcement_ruling: /裁定/,
  third_party_ruling: /裁定/,
};
const RECEIVED_ON: ReadonlySet<string> = new Set(["complaint", "labor_application", "arb_notice", "appeal"]);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);

export function servedFacts(deps: FlowDeps, matterId: string): ServedFact[] {
  const now = listServices(deps, matterId).filter((s) => s.doc_type !== "other");
  if (now.length === 0) return [];
  const sets = listRecords(deps, matterId, ["service.set"]);
  const typed = runsWithDates(deps.db as KernelDb, [matterId]);
  return now.map((s) => {
    const registered = sets.filter((r) => r.subject_id === s.service_id).map((r) => r.body.served_on);
    // 同一类文书登记过两次送达的（两位当事人各一次），任务里填的那个日期可能是另一次的，不算旧
    const others = new Set(now.filter((x) => x.doc_type === s.doc_type).map((x) => x.served_on));
    const filled = typed.map((r) => (RECEIVED_ON.has(s.doc_type) ? r.args.received_on : r.args.served_on));
    const was = [...new Set([...registered, ...filled].filter(isDate))].filter((d) => !others.has(d));
    const dues = (d: string): Map<string, string> => {
      const m = new Map<string, string>();
      try {
        for (const x of deriveDeadlines({ ...s, served_on: d })) if (x.due) m.set(x.name, x.due);
        for (const x of procDues({ doc_type: s.doc_type, served_on: d })) if (!m.has(x.name)) m.set(x.name, x.due);
      } catch {
        // 规则库里没有这一类：只比收到日期
      }
      return m;
    };
    const cur = dues(s.served_on);
    const right = new Set(cur.values());
    const due_was = was.flatMap((d) => [...dues(d)].filter(([, v]) => !right.has(v)).map(([name, v]) => ({ name, was: v, now: cur.get(name) ?? null })));
    return { service_id: s.service_id, doc_label: s.doc_label.split(/[（/]/)[0]!.trim(), words: WORDS[s.doc_type] ?? /文书/, served_on: s.served_on, was, due_was };
  });
}

/** 给助手的一段：登记的收到日期与没办完的期限。没有登记过送达的不写。 */
export function servedPromptBlock(deps: FlowDeps, matterId: string): string {
  const facts = servedFacts(deps, matterId);
  if (facts.length === 0) return "";
  const dues = listDeadlines(deps, matterId).filter((d) => d.status === "open" && d.due);
  const lines = facts.slice(0, 8).map((f) => {
    const of = dues.filter((d) => d.service_id === f.service_id).slice(0, 5).map((d) => `${d.name} ${d.due}`);
    return `- 收到${f.doc_label}：${f.served_on}${of.length > 0 ? `；届满日：${of.join("，")}` : ""}${f.was.length > 0 ? `（更正过：${f.was.join("、")} 是旧日期，按它写的日期、期限和剩余天数都要改）` : ""}`;
  });
  return `【律师登记的收到日期与期限】以这里为准；和前面几轮说的、材料里推算的不一致时照这里写，稿子、附表和答复用同一个日期：\n${lines.join("\n")}\n`;
}

export interface StaleDate {
  /** 稿子里的原句 */
  quote: string;
  /** 写着的旧日期，按原样 */
  written: string;
  /** 说明：是什么日期、现在是哪天 */
  title: string;
}
const DATE_RE = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日|(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(?<![\d年.\-/])(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
const iso = (y: string, m: string, d: string): string => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
const RECEIPT_RE = /收到|收悉|签收|送达|领取/;
const DUE_RE = /答辩|管辖|异议|举证|上诉|反诉|复议|届满|期限|顺延|剩余?\s*\d+\s*(?:天|日)/;
/** 说的是对方、法院什么时候收到，不是我方。 */
const THEIR_RECEIPT = /(?:原告|(?<!被)申请人|(?<!被)上诉人|对方|法院|仲裁委|仲裁庭|第三人)[^，。；答被]{0,22}(?:收到|签收|收悉)/;

const datesIn = (s: string): Set<string> => new Set([...s.matchAll(DATE_RE)].flatMap((m) => (m[1] ? [iso(m[1], m[2]!, m[3]!)] : m[4] ? [iso(m[4], m[5]!, m[6]!)] : [])));

/** 一句话里有没有按旧日期写的。纯函数。 */
export function staleIn(sentence: string, facts: readonly ServedFact[]): StaleDate | null {
  // 一句里新旧日期都写了的，是在说明更正，不算没改
  if (facts.some((f) => [f.served_on, ...f.due_was.flatMap((x) => (x.now ? [x.now] : []))].some((d) => datesIn(sentence).has(d)))) return null;
  for (const m of sentence.matchAll(DATE_RE)) {
    const md = m[7] ? `-${m[7].padStart(2, "0")}-${m[8]!.padStart(2, "0")}` : null;
    const full = m[1] ? iso(m[1], m[2]!, m[3]!) : m[4] ? iso(m[4], m[5]!, m[6]!) : null;
    const is = (d: string): boolean => (full ? d === full : d.endsWith(md!));
    for (const f of facts) {
      if (is(f.served_on)) continue;
      if (f.was.some(is) && RECEIPT_RE.test(sentence) && f.words.test(sentence) && !THEIR_RECEIPT.test(sentence))
        return { quote: sentence, written: m[0], title: `收到${f.doc_label}的日期写的是 ${m[0].replace(/\s/g, "")}，登记的是 ${f.served_on}` };
      const due = f.due_was.find((x) => is(x.was));
      if (due && DUE_RE.test(sentence)) return { quote: sentence, written: m[0], title: `${due.name}写的是 ${m[0].replace(/\s/g, "")}，那是按旧的收到日期算的${due.now ? `，现在是 ${due.now}` : ""}` };
    }
  }
  return null;
}

/** 从头再来时照旧快照带着的旧收到日期 → 现在登记的（V56 第六轮界面评审 Q3）。只列快照里真写着的。 */
export const movedDates = (facts: readonly ServedFact[], snapshot: string): { was: string; now: string }[] => facts.flatMap((f) => f.was.filter((d) => snapshot.includes(d)).map((d) => ({ was: d, now: f.served_on })));

const sentencesOf = (t: string): string[] => t.split(/(?<=[。；！？\n])/).map((x) => x.trim()).filter(Boolean);
export interface StaleHit extends StaleDate {
  /** 稳定编号：句子或登记的日期变了，编号就变 */
  id: string;
  at: number;
}
/** 稿子逐段里按旧日期写的句子。 */
export function staleDates(paragraphs: readonly string[], facts: readonly ServedFact[]): StaleHit[] {
  const live = facts.filter((f) => f.was.length > 0);
  if (live.length === 0) return [];
  const key = live.map((f) => `${f.service_id}:${f.served_on}`).join();
  return paragraphs.flatMap((p, at) =>
    /\d/.test(p)
      ? sentencesOf(p).flatMap((s) => {
          const hit = staleIn(s, live);
          return hit ? [{ ...hit, at, id: createHash("sha256").update(`${key}|${s}`).digest("hex").slice(0, 16) }] : [];
        })
      : [],
  );
}
