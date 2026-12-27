/**
 * 律师确认过的法律依据，成稿里还在不在（V55 真实复验 m25：律师确认的提纲把劳动法第二十五条列为“上传代码”一项的依据，答辩书一字未提，也没告诉律师）。
 *
 * 取本任务已确认的最新一份论点提纲：保留的论点、保留的依据，逐条看正文有没有引到那部法的那一条；没有的合成一条查漏提示交回——
 * 补上，或者说明为什么不用。只看主文书（Word）的正文，不看表格：依据只写进核对清单不算用上。纯函数部分便于单测。
 */
import { insiderDocIds } from "./insider-facts-check.ts";
import { followUpChain } from "./run-answers.ts";
import { outOfScope, pickedIds } from "./run-materials.ts";
import type { KernelDb } from "../db.ts";
import type { BlobStore } from "../blobs.ts";
import { latestAmountDocs } from "../executor/amount-reconcile.ts";
import { sureCitations } from "../tools/tools/citations.ts";
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { CHECKLIST, typedName } from "./doc-type.ts";

export interface ConfirmedBasis {
  claim: string;
  law: string;
  article: number;
  /** 条文原文（提交提纲时带回的） */
  text?: string | undefined;
}

/** 只讲谁举证、怎么举证的条文：是用来自查的，写进文书多半替对方点明我方的负担（V55 m25：查漏提示逼着把解释（一）第四十二、四十四条硬塞进答辩书）。 */
const BURDEN = /举证(?:证明)?责任|承担举证|提供证据(?:证明)?|负担证明/;

/** “如选择继续履行路径：……”“如律师选择追加以前年度年休假：……”：另一条路上的论点，没有走就不该引（V57 真实任务：四条没走的路的依据被当成“正文没有引到”）。 */
const OTHER_PATH = /^(?:如果?|若|假如|倘若)[^，。；：:]{0,14}(?:选择|选|追加|改走|改按|另行主张)/;

const lawKey = (n: string): string => n.replace(/[《》〈〉\s]/g, "").replace(/中华人民共和国/g, "").replace(/[（(]\d{4}年?修[正订][）)]$/, "").replace(/[（(]/g, "(").replace(/[）)]/g, ")");
const CN = "零一二三四五六七八九十百千";
const isCnArticle = (n: number): string => {
  const d = (x: number): string => CN[x]!;
  if (n >= 1000) return `${d(Math.floor(n / 1000))}千${n % 1000 === 0 ? "" : (n % 1000 < 100 ? "零" : "") + isCnArticle(n % 1000)}`;
  if (n >= 100) return `${d(Math.floor(n / 100))}百${n % 100 === 0 ? "" : n % 100 < 10 ? `零${d(n % 100)}` : `${d(Math.floor((n % 100) / 10))}十${n % 10 === 0 ? "" : d(n % 10)}`}`;
  if (n >= 10) return `${n < 20 ? "" : d(Math.floor(n / 10))}十${n % 10 === 0 ? "" : d(n % 10)}`;
  return d(n);
};

/** 正文里引到的（法、条）；没有认出法名的条号也算引到，避免把写了简称的报成漏掉。 */
export function checkOutlineBasis(docs: readonly AmountDoc[], confirmed: readonly ConfirmedBasis[]): CrossIssue[] {
  const main = docs.filter((d) => d.kind === "docx" && !CHECKLIST.test(typedName(d)) && !/说明|复核意见|摘要/.test(typedName(d)));
  if (main.length === 0 || confirmed.length === 0) return [];
  const text = main.flatMap((d) => (d.paragraphs ?? []).map((p) => p.text)).join("\n");
  const cites = sureCitations(text).map((c) => ({ law: lawKey(c.law), article: c.article }));
  if (cites.length === 0) return []; // 整份没有引法条（如只列事实的文书）：不是“漏了某一条”
  const seen = new Set<string>();
  const missing = confirmed.filter((b) => {
    if ((b.text && BURDEN.test(b.text)) || OTHER_PATH.test(b.claim)) return false;
    const k = `${lawKey(b.law)}#${b.article}`;
    if (seen.has(k)) return false;
    seen.add(k);
    const law = lawKey(b.law);
    if (cites.some((c) => c.article === b.article && (law.endsWith(c.law) || c.law.endsWith(law) || law.includes(c.law)))) return false;
    // 认不出法名的写法（自造的简称）：条号在正文里出现过、又没有归到别的法，按引到算
    return !(text.includes(`第${isCnArticle(b.article)}条`) && !cites.some((c) => c.article === b.article));
  });
  if (missing.length === 0) return [];
  const d = main[0]!;
  // 同一个论点的几条并在一起说
  const byClaim = new Map<string, string[]>();
  for (const m of missing) byClaim.set(m.claim, [...(byClaim.get(m.claim) ?? []), `《${m.law.replace(/^《|》$/g, "")}》第${isCnArticle(m.article)}条`]);
  const claims = [...byClaim].map(([claim, laws]) => `“${claim.slice(0, 24)}${claim.length > 24 ? "…" : ""}”用的${laws.join("、")}`);
  return [
    {
      key: `outline-basis|${d.filename}`,
      filename: d.filename,
      where: "全文",
      text: missing.map((m) => `${m.law}第${isCnArticle(m.article)}条`).join("；").slice(0, 120),
      problem: `律师确认论点时留下的这几条依据，正文没有引到（写法可以不同，不引也可能是对的）：${claims.slice(0, 10).join("；")}${claims.length > 10 ? `；另有 ${claims.length - 10} 个论点的` : ""}。`,
      fix: "逐条看：少了它论点就站不住的，补在那个论点的那一段（条文取原文核验过再写），并与前后文顺下来；只是用来自查、对我方不利、或正文已经用了更合适条文的，不补——不要为了“引到”另起一句。没用的在最终答复里一句话告诉律师。",
      must: false,
      judge: true,
    },
  ];
}

/** 确认过的论点所挂的约定事实，约定的后果（“视为严重违反……”）有没有写进正文（V55 真实任务 m25：合同写明“视为严重违反劳动纪律，公司可以解除”，答辩书只写“违反劳动合同第五条，解除具有依据”）。 */
export function checkAgreedEffect(docs: readonly AmountDoc[], facts: readonly { claim: string; statement: string }[]): CrossIssue[] {
  const main = docs.filter((d) => d.kind === "docx" && !CHECKLIST.test(typedName(d)) && !/说明|复核意见|摘要/.test(typedName(d)));
  if (main.length === 0) return [];
  const text = main.flatMap((d) => (d.paragraphs ?? []).map((p) => p.text)).join("").replace(/\s+/g, "");
  if (text.length < 400) return [];
  const missing = new Map<string, string>();
  for (const f of facts) {
    if (!/约定|载明|条款/.test(f.statement)) continue;
    for (const m of f.statement.matchAll(/(?<!不|不得)视为([^，。；、”"]{4,16})/g)) if (!text.includes(`视为${m[1]!.slice(0, 6)}`) && !text.includes(m[1]!)) missing.set(m[1]!, f.statement);
  }
  if (missing.size === 0) return [];
  const d = main[0]!;
  return [
    {
      key: `agreed-effect|${d.filename}`,
      filename: d.filename,
      where: "全文",
      text: [...missing.keys()].join("；").slice(0, 120),
      problem: `律师确认的论点用到了这几项约定，约定写明的后果正文没有写：${[...missing.values()].slice(0, 3).map((s) => `“${s.slice(0, 90)}”`).join("；")}。`,
      fix: "在用到这项约定的那一段，把约定的义务与后果按合同原文引出来（注明条号），再说事实符合哪一句；这项约定对我方不利、或者正文根本没用这项约定的，不补。",
      must: false,
      judge: true,
    },
  ];
}

/** 律师在论点提纲里保留下来的论点所依据的事实，加上事实时间线里律师确认过的。 */
export function confirmedStatements(db: KernelDb, runId: string, matterId: string): string[] {
  const row = db.get<{ items: string; decisions: string | null }>(`SELECT items, decisions FROM argument_outlines WHERE run_id = ? AND matter_id = ? AND status = 'confirmed' ORDER BY seq DESC LIMIT 1`, [runId, matterId]);
  const items = JSON.parse(row?.items ?? "[]") as { arg_id: string; basis?: { elements?: { facts?: { statement?: string }[] }[] }[]; facts?: { statement?: string }[] }[];
  const dropped = new Set((JSON.parse(row?.decisions ?? "[]") as { arg_id: string; keep?: boolean }[]).filter((d) => d.keep === false).map((d) => d.arg_id));
  const inOutline = items.filter((x) => !dropped.has(x.arg_id)).flatMap((x) => [...(x.facts ?? []), ...(x.basis ?? []).flatMap((b) => (b.elements ?? []).flatMap((e) => e.facts ?? []))].flatMap((f) => (f.statement ? [f.statement] : [])));
  const out = outOfScope(db, matterId, runId);
  const inTimeline = db.all<{ statement: string; doc: string | null }>(`SELECT statement, document_version_id AS doc FROM matter_facts WHERE matter_id = ? AND status = 'confirmed'`, [matterId]).filter((f) => !f.doc || !out.has(f.doc)).map((f) => f.statement);
  return [...new Set([...inOutline, ...inTimeline])];
}

/** 本事项里律师确认过的论点与事实（各次任务的论点提纲，加上事实时间线）：文书照着写，不算说漏嘴（D-656）。 */
export function confirmedWords(db: KernelDb, matterId: string, runId: string): string[] {
  // 据这次没勾选的材料写的，不带出去（第十四轮技术评审 M1）：别的任务的论点，只取材料都在这次范围里的
  const out = outOfScope(db, matterId, runId);
  const chain = new Set(followUpChain(db, runId));
  const inScope = (rid: string): boolean => {
    if (chain.has(rid) || out.size === 0) return true;
    const used = pickedIds(db, rid);
    return used !== null && ![...used].some((id) => out.has(id));
  };
  const outlines = db.all<{ run_id: string; items: string; decisions: string | null }>(`SELECT run_id, items, decisions FROM argument_outlines WHERE matter_id = ? AND status = 'confirmed' ORDER BY seq`, [matterId]).filter((row) => inScope(row.run_id)).flatMap((row) => {
    const decided = new Map((JSON.parse(row.decisions ?? "[]") as { arg_id: string; keep?: boolean; claim?: string | null }[]).map((d) => [d.arg_id, d]));
    return (JSON.parse(row.items) as { arg_id: string; claim?: string; basis?: { elements?: { facts?: { statement?: string }[] }[] }[]; facts?: { statement?: string }[] }[])
      .filter((x) => decided.get(x.arg_id)?.keep !== false)
      .flatMap((x) => [decided.get(x.arg_id)?.claim || x.claim, ...(x.facts ?? []).map((f) => f.statement), ...(x.basis ?? []).flatMap((b) => (b.elements ?? []).flatMap((e) => (e.facts ?? []).map((f) => f.statement)))]);
  });
  // 只写在内部说明里的事，确认的是“属实”，不是“可以写给对方看”（D-663）
  const inner = insiderDocIds(db, matterId);
  const facts = db.all<{ statement: string; doc: string | null }>(`SELECT statement, document_version_id AS doc FROM matter_facts WHERE matter_id = ? AND status = 'confirmed'`, [matterId]).filter((f) => !f.doc || (!inner.has(f.doc) && !out.has(f.doc))).map((f) => f.statement);
  return [...new Set([...outlines, ...facts].filter((x): x is string => !!x))];
}

export function runOutlineBasisIssues(deps: { db: KernelDb; blobs: BlobStore }, runId: string, matterId: string): CrossIssue[] {
  const row = deps.db.get<{ items: string; decisions: string | null }>(
    `SELECT items, decisions FROM argument_outlines WHERE run_id = ? AND matter_id = ? AND status = 'confirmed' ORDER BY seq DESC LIMIT 1`,
    [runId, matterId],
  );
  if (!row) return [];
  const items = JSON.parse(row.items) as { arg_id: string; claim: string; basis?: { law?: string; article?: number; article_text?: string | null; elements?: { facts?: { statement?: string }[] }[] }[]; facts?: { statement?: string }[] }[];
  const decisions = new Map((JSON.parse(row.decisions ?? "[]") as { arg_id: string; keep?: boolean; claim?: string | null; basis_keep?: number[] | null }[]).map((d) => [d.arg_id, d]));
  const confirmed = items.flatMap((x) => {
    const d = decisions.get(x.arg_id);
    if (d?.keep === false) return [];
    const keep = d?.basis_keep ? new Set(d.basis_keep) : null;
    return (x.basis ?? []).filter((b, i) => b.law && Number.isInteger(b.article) && (!keep || keep.has(i))).map((b) => ({ claim: d?.claim || x.claim, law: b.law!, article: b.article!, ...(b.article_text ? { text: b.article_text } : {}) }));
  });
  const agreed = items.flatMap((x) => {
    const d = decisions.get(x.arg_id);
    if (d?.keep === false) return [];
    return [...(x.facts ?? []), ...(x.basis ?? []).flatMap((b) => (b.elements ?? []).flatMap((e) => e.facts ?? []))].filter((f) => f.statement).map((f) => ({ claim: d?.claim || x.claim, statement: f.statement! }));
  });
  const docs = latestAmountDocs(deps, runId, matterId);
  return [...checkOutlineBasis(docs, confirmed), ...checkAgreedEffect(docs, agreed)];
}
