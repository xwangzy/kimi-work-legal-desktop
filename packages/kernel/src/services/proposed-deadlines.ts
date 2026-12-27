/**
 * 已经算得出、还没登记的期限（V56 评审 P1-6）：新建事项与开始面板里填过的日期、文书里写明的开庭与举证期限，汇成“待登记的期限”，
 * 任务结论、首页、期限页都列同一份，律师点一下登记。送达日、起算日仍是律师自己填的；系统只套用登记送达那一套计算，不猜日期。
 */
import { validation } from "@zr-legal/domain";
import { cnToInt } from "../tools/tools/cn-numerals.ts";
import { afterReceipt, computeStanding } from "./deadline-board.ts";
import type { DateHint, RegisteredDates } from "./matter-hints.ts";
import { deriveDeadlines, type ServedGuess } from "./served-documents.ts";

export interface ProposedDeadline {
  /** 稳定编号：点过“不用”的、要登记的都按它认 */
  key: string;
  name: string;
  due: string;
  basis: string;
  /** 算法上要律师留意的：放假安排没公布、两种算法不一样等 */
  notes: string[];
  /** 给律师看的来处：“按你填的收到日期 2026-12-17 算出” */
  from: string;
  /** 同一次收到推出来的几项编号相同：改收到日期要一起改，不会登记成两次送达 */
  receipt?: string;
  /** 登记方式；after = 文书写的是“收到后 n 日”，跟着收到日期走 */
  as:
    | { kind: "service"; doc_type: string; served_on: string; document_version_id: string | null; case_no: string | null }
    | { kind: "stated"; document_version_id: string | null }
    | { kind: "after"; served_on: string; days: number; document_version_id: string }
    | { kind: "standing"; rule_kind: string; start: string };
}

export interface GuessedDoc extends ServedGuess {
  document_version_id: string;
  filename: string;
}

/** 收到的是什么文书：先看案卷里认得出的，再按我方地位；说不准的不猜。 */
export function servedTypeOf(hintName: string, matter: { stance: string | null; stage: string | null }, docs: readonly Pick<GuessedDoc, "doc_type">[]): string | null {
  const s = (matter.stance ?? "").replace(/[（(].*$/, "");
  const decision = /判决|裁定/.test(hintName);
  const family = decision ? ["judgment", "ruling_appealable", "labor_award", "arb_award"] : ["complaint", "labor_application", "appeal", "arb_notice"];
  const seen = [...new Set(docs.map((d) => d.doc_type).filter((t) => family.includes(t)))];
  if (seen.length === 1) return seen[0]!;
  const labor = s === "用人单位" || s === "劳动者";
  if (decision) return labor && matter.stage === "arbitration" ? "labor_award" : /原告|被告|上诉人/.test(s) && seen.length === 0 ? "judgment" : null;
  if (s === "用人单位" && (matter.stage === null || matter.stage === "arbitration" || matter.stage === "pre_filing")) return "labor_application";
  if (s === "被上诉人") return "appeal";
  if (s === "被告") return "complaint";
  return null;
}

const day = (t: string): string => `${Number(t.slice(5, 7))} 月 ${Number(t.slice(8, 10))} 日`;
/** “自收到通知书之日起三十日内提交证据”：天数。写法不规矩的返回 null，不硬算。 */
function relativeDays(text: string): number | null {
  const m = /(?:收到|送达|签收)[^。；]{0,24}(?:之日|次日|当日|后)起?[^。；0-9一二三四五六七八九十]{0,6}(\d{1,3}|[一二三四五六七八九十]{1,4})\s*日(?:内|前)?/.exec(text) ?? /举证期限(?:为|是|：|:)?[^。；]{0,10}?(\d{1,3}|[一二三四五六七八九十]{1,4})\s*日/.exec(text);
  if (!m || /工作日/.test(text)) return null;
  const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : cnToInt(m[1]!);
  return n && n > 0 && n <= 120 ? n : null;
}

const afterText = (filename: string, n: number, served: string): string => `《${filename}》写的是收到后 ${n} 日，按 ${served} 收到算出`;

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

/**
 * 对着原件改过日期之后重算（编号 → 改成哪天）：收到日期、起算日改了，届满日跟着重算；同一次收到推出来的几项一起改，
 * 连同文书里写“收到后 n 日”的。必须拿全部待登记项来算，再按勾选取用——只拿勾选的算，改在没勾选那一项上的日期会被漏掉。
 */
export function redateProposed(items: readonly ProposedDeadline[], edited: Readonly<Record<string, unknown>>, today: string): ProposedDeadline[] {
  const received = new Map<string, string>();
  for (const x of items) {
    const v = edited[x.key];
    if (v === undefined) continue;
    if (!isDay(v)) throw validation("日期写成 2026-12-18 这样");
    if (x.as.kind !== "stated" && v > today) throw validation("收到日期、起算日不能晚于今天");
    if (!x.receipt) continue;
    if (received.has(x.receipt) && received.get(x.receipt) !== v) throw validation("同一次送达只有一个收到日期：请核对后只改成一个");
    received.set(x.receipt, v);
  }
  return items.map((x): ProposedDeadline => {
    const v = (x.receipt ? received.get(x.receipt) : undefined) ?? (edited[x.key] as string | undefined);
    if (v === undefined) return x;
    if (x.as.kind === "stated") return { ...x, due: v };
    if (x.as.kind === "after") {
      const due = afterReceipt(v, x.as.days);
      if (!due) throw validation("按这个收到日期算不出届满日，请到“登记送达”里登记");
      return { ...x, due, from: x.from.replace(x.as.served_on, v), as: { ...x.as, served_on: v } };
    }
    if (x.as.kind === "service") {
      const d = deriveDeadlines({ doc_type: x.as.doc_type, served_on: v }).find((y) => x.key.endsWith(`|${y.rule_kind}`));
      if (!d?.due) throw validation("按这个收到日期算不出届满日，请到“登记送达”里登记");
      return { ...x, due: d.due, basis: d.basis, notes: d.notes, from: `按收到日期 ${v} 算出${d.calc ? `（${d.calc}）` : ""}`, as: { ...x.as, served_on: v } };
    }
    const c = computeStanding(x.as.rule_kind, v);
    if (!c.due) throw validation("按这个起算日算不出届满日，请到“算时效、保全、执行期限”里登记");
    return { ...x, due: c.due, basis: c.basis, notes: c.notes, from: `从 ${v} 起算`, as: { ...x.as, start: v } };
  });
}

/** 一件事项里待登记的期限；已登记过的、已经过去的不列。纯函数。 */
export function proposeDeadlines(i: {
  matter: { stance: string | null; stage: string | null };
  hints: readonly DateHint[];
  docs: readonly GuessedDoc[];
  registered: RegisteredDates & { services: readonly { doc_type: string; served_on: string }[] };
  today: string;
}): ProposedDeadline[] {
  const out = new Map<string, ProposedDeadline>();
  const has = (name: string, due: string): boolean => i.registered.deadlines.some((d) => d.due === due && d.name.includes(name.slice(0, 2)));
  const put = (p: ProposedDeadline): void => {
    // 同一天同一类只列一次：开始面板填的和文书里写的多半是同一件事
    const same = [...out.values()].some((x) => x.due === p.due && x.name.slice(0, 2) === p.name.slice(0, 2));
    if (p.due >= i.today && !has(p.name, p.due) && !same) out.set(p.key, p);
  };
  let served = i.registered.served.at(-1) ?? null;
  /** 收到日期来自哪一次填写；已经登记过送达的没有（那次的日期在登记里改） */
  let receipt: string | null = null;
  for (const h of i.hints) {
    if (h.kind === "stated") put({ key: h.key, name: h.name, due: h.date, basis: "", notes: [], from: `${h.run_title}里填的`, as: { kind: "stated", document_version_id: i.docs.find((d) => d.stated.some((s) => s.date === h.date))?.document_version_id ?? null } });
    if (h.kind === "standing" && h.rule_kind) {
      const c = computeStanding(h.rule_kind, h.date);
      if (c.due) put({ key: h.key, name: c.name, due: c.due, basis: c.basis, notes: c.notes, from: `从${day(h.date)}起算（${h.run_title}里填的）`, as: { kind: "standing", rule_kind: h.rule_kind, start: h.date } });
    }
    if (h.kind === "served") {
      if (!/判决|裁定/.test(h.name)) [served, receipt] = [h.date, h.key];
      const type = servedTypeOf(h.name, i.matter, i.docs);
      if (!type || i.registered.services.some((s) => s.doc_type === type)) continue;
      const doc = i.docs.find((d) => d.doc_type === type);
      for (const d of deriveDeadlines({ doc_type: type, served_on: h.date }))
        if (d.due) put({ key: `${h.key}|${d.rule_kind}`, receipt: h.key, name: d.name, due: d.due, basis: d.basis, notes: d.notes, from: `按你填的收到日期 ${h.date} 算出${d.calc ? `（${d.calc}）` : ""}`, as: { kind: "service", doc_type: type, served_on: h.date, document_version_id: doc?.document_version_id ?? null, case_no: doc?.case_no ?? null } });
    }
  }
  for (const d of i.docs)
    for (const s of d.stated) {
      if (s.date) put({ key: `doc|${d.document_version_id}|${s.name}|${s.date}`, name: s.name, due: s.date, basis: "", notes: [], from: `《${d.filename}》写明${s.time ? ` ${s.time} 开庭` : ""}`, as: { kind: "stated", document_version_id: d.document_version_id } });
      const n = s.date || !served ? null : relativeDays(s.text);
      if (!n || !served) continue;
      const due = afterReceipt(served, n);
      // 登记过的挂在那次送达上，收到日期更正后跟着重算：不再当成没登记
      if (i.registered.deadlines.some((x) => x.document_version_id === d.document_version_id && x.after_days === n)) continue;
      if (due) put({ key: `doc|${d.document_version_id}|${s.name}|${served}+${n}`, name: s.name, due, basis: "", notes: [], from: afterText(d.filename, n, served), ...(receipt ? { receipt } : {}), as: { kind: "after", served_on: served, days: n, document_version_id: d.document_version_id } });
    }
  return [...out.values()].sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
}
