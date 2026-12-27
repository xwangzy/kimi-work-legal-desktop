/**
 * 外部检索案例登记（V56，D-490）：平台库（华宇元典、天眼查）与本所订阅库（北大法宝、威科先行）真实取回的案号，
 * 落进本事项的 external_cases，案号溯源（case-provenance.ts）据此认出处。
 *
 * 不是“任何案号都算有出处”：
 * - 只认本事项、查到了（status = ok、没有报错）的记录；
 * - 平台库的结果由托管智能体整理，整理时可能写错或多写——案号须在本机收存的原始返回里也能找到；
 * - 检索词里带案号时，数据库把检索词回显一遍不算查到，须同时有审理法院等字段；
 * - 只有要旨，没有判决原文：能写案号与概括，不能加引号当原话（由交付前检查管）。
 *
 * 订阅库返回的确切格式以官方为准，这里按“JSON 或分条文字”两种读法取；取不出法院、日期的照样登记案号，字段留空（待真实联调验证）。
 */
import { createHash } from "node:crypto";
import type { ProdbQuery, ProdbResult } from "@zr-legal/research-contract/prodb";
import type { ResearchResultV1 } from "@zr-legal/research-contract";
import { errFields, slog } from "@zr-legal/safe-log";
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";
import { caseRefsIn } from "./case-provenance.ts";

export interface ExternalCaseHit {
  key: string;
  case_no: string;
  court: string | null;
  decided_on: string | null;
  gist: string | null;
}

const GIST_MAX = 300;
const COURT_RE = /[一-龥]{2,24}?(?:人民法院|军事法院|海事法院|知识产权法院|金融法院|互联网法院|仲裁委员会|仲裁院)/;
const DATE_RE = /((?:19|20)\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/;
const NOT_FOUND_RE = /未检索到|未查询到|未找到|没有(?:检索|查询|找)到|无(?:检索|查询)?结果|共\s*0\s*[条件]/;
const GIST_KEY_RE = /要旨|要点|摘要|观点|理由|gist|summary|abstract|holding/i;
const GIST_LINE_RE = /(?:裁判要旨|裁判要点|裁判观点|裁判摘要|裁判理由|要旨|摘要)\s*[:：]?\s*([^\n]{4,})/;

const cut = (s: string | null | undefined, n: number): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? [...t].slice(0, n).join("") : null;
};
function dateOf(s: string): string | null {
  // 案号里的年份（“（2023）虚02民终55号”）不是裁判日期：先去掉
  const m = DATE_RE.exec(s.replace(/[（(〔［\[]\s*\d{4}\s*[）)〕］\]]/g, " "));
  if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  const n = /(?:^|\D)((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:\D|$)/.exec(s);
  return n ? `${n[1]}-${n[2]}-${n[3]}` : null;
}

/** 一条结构化条目（键值对）→ 案例；值里整格就是案号的才算“这一条是这件案子”。 */
function fromFields(o: Record<string, unknown>): ExternalCaseHit[] {
  const cells = Object.entries(o).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "");
  const own = cells.flatMap(([, v]) => {
    const refs = caseRefsIn(v);
    return refs.length > 0 && v.replace(/\s/g, "").length <= refs.reduce((n, r) => n + r.raw.replace(/\s/g, "").length, 0) + 6 ? refs : [];
  });
  const rest = cells.filter(([, v]) => caseRefsIn(v).length === 0 || v.length > 60);
  const court = cells.map(([, v]) => v.trim()).find((v) => v.length <= 30 && COURT_RE.test(v)) ?? null;
  const gist = rest.find(([k]) => GIST_KEY_RE.test(k))?.[1] ?? null;
  const day = cells.map(([, v]) => (v.length <= 30 && caseRefsIn(v).length === 0 ? dateOf(v) : null)).find(Boolean) ?? null;
  return own.map((r) => ({ key: r.key, case_no: r.raw.trim(), court: cut(court, 40), decided_on: day, gist: cut(gist, GIST_MAX) }));
}

function walkJson(v: unknown, out: ExternalCaseHit[], depth = 0): void {
  if (depth > 12 || out.length > 200) return;
  if (Array.isArray(v)) for (const x of v) walkJson(x, out, depth + 1);
  else if (v && typeof v === "object") {
    out.push(...fromFields(v as Record<string, unknown>));
    for (const x of Object.values(v)) if (x && typeof x === "object") walkJson(x, out, depth + 1);
  }
}

/**
 * 从数据库返回的文字里取案例。echo 是发出去的检索词：里面出现过的案号，须有审理法院才算真查到。纯函数。
 */
export function extractCaseHits(text: string, echo = ""): ExternalCaseHit[] {
  const found: ExternalCaseHit[] = [];
  const t = text.trim();
  let structured = false;
  if (/^[\[{]/.test(t)) {
    try {
      walkJson(JSON.parse(t), found);
      structured = true;
    } catch {
      /* 不是完整的 JSON（例如被截断）：按文字取 */
    }
  }
  if (!structured) {
    const refs = caseRefsIn(t);
    refs.forEach((r, i) => {
      // 这一条的范围：往前到上一个空行（案名、法院常写在案号前），往后到下一个案号或空行
      const prevEnd = i > 0 ? refs[i - 1]!.offset + refs[i - 1]!.raw.length : 0;
      const from = Math.max(prevEnd, t.lastIndexOf("\n\n", r.offset) + 1, 0);
      const gap = t.indexOf("\n\n", r.offset);
      const to = Math.min(refs[i + 1]?.offset ?? t.length, gap < 0 ? t.length : gap);
      const block = t.slice(from, to);
      if (NOT_FOUND_RE.test(block)) return;
      const after = t.slice(r.offset + r.raw.length, to);
      found.push({ key: r.key, case_no: r.raw.trim(), court: cut(COURT_RE.exec(after)?.[0] ?? COURT_RE.exec(block)?.[0], 40), decided_on: dateOf(after), gist: cut(GIST_LINE_RE.exec(after)?.[1], GIST_MAX) });
    });
  }
  const echoed = new Set(caseRefsIn(echo).map((r) => r.key));
  const best = new Map<string, ExternalCaseHit>();
  for (const h of found) {
    if (echoed.has(h.key) && !h.court) continue;
    const had = best.get(h.key);
    best.set(h.key, had ? { ...had, court: had.court ?? h.court, decided_on: had.decided_on ?? h.decided_on, gist: had.gist ?? h.gist } : h);
  }
  return [...best.values()];
}

function save(db: KernelDb, at: { matterId: string; origin: "research" | "prodb"; refId: string; recordId: string; source: string; queriedAt: string; rawSha: string; runId: string | null }, hits: readonly ExternalCaseHit[]): void {
  for (const h of hits)
    db.run(
      `INSERT OR IGNORE INTO external_cases (matter_id, origin, ref_id, record_id, source, case_key, case_no, court, decided_on, gist, queried_at, raw_sha256, run_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [at.matterId, at.origin, at.refId, at.recordId, at.source, h.key, h.case_no, h.court, h.decided_on, h.gist, at.queriedAt, at.rawSha, at.runId, new Date().toISOString()],
    );
}

/** 订阅库：案例检索的结果先落库，再交给助手。只记没有报错的案例类操作。返回登记的件数。 */
export function recordProdbCases(db: KernelDb, task: { mid: string; rid?: string }, q: ProdbQuery, r: ProdbResult): number {
  if (r.is_error || (q.op !== "case_search" && q.op !== "case_keyword")) return 0;
  const hits = extractCaseHits(r.text, q.query ?? "");
  const rawSha = createHash("sha256").update(r.text).digest("hex");
  db.tx(() => save(db, { matterId: task.mid, origin: "prodb", refId: rawSha.slice(0, 32), recordId: "", source: q.source, queriedAt: r.queried_at, rawSha, runId: task.rid ?? null }, hits));
  return hits.length;
}

/** 原始返回里的案号（JSON 常把汉字写成 \uXXXX，先还原）。 */
function keysInRaw(buf: Buffer): Set<string> {
  const s = buf.toString("utf8").slice(0, 8_000_000).replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
  return new Set(caseRefsIn(s).map((r) => r.key));
}

/** 平台库：一次检索的结果登记。raw 取本机收存的原始文件；返回核对提示（整理结果里有、原始返回里没有的案号）。 */
export function recordResearchCases(
  db: KernelDb,
  job: { matterId: string; jobId: string; runId: string | null; caseQueries: readonly string[]; finishedAt: string },
  result: ResearchResultV1,
  raw: (name: string) => Buffer | null,
): string[] {
  const problems: string[] = [];
  const rawKeys = new Map<string, Set<string>>();
  const echo = job.caseQueries.join("\n");
  db.tx(() => {
    for (const r of result.records) {
      if (r.status !== "ok" || !r.raw_file || !r.raw_sha256) continue;
      const hits = extractCaseHits(JSON.stringify(r.items), echo);
      if (hits.length === 0) continue;
      if (!rawKeys.has(r.raw_file)) {
        const buf = raw(r.raw_file);
        rawKeys.set(r.raw_file, buf ? keysInRaw(buf) : new Set());
      }
      const inRaw = rawKeys.get(r.raw_file)!;
      const missing = hits.filter((h) => !inRaw.has(h.key));
      if (missing.length > 0) problems.push(`记录 ${r.id} 里的案号 ${missing.slice(0, 5).map((h) => h.case_no).join("、")} 在原始返回里对不上，不能引用`);
      save(db, { matterId: job.matterId, origin: "research", refId: job.jobId, recordId: r.id, source: r.source, queriedAt: r.retrieved_at || job.finishedAt, rawSha: r.raw_sha256, runId: job.runId }, hits.filter((h) => inRaw.has(h.key)));
    }
    db.run(`UPDATE research_jobs SET cases_indexed_at = ? WHERE job_id = ?`, [new Date().toISOString(), job.jobId]);
  });
  return problems;
}

/** 升级前已取回、还没登记过案号的检索任务补登记一次。单个出错不影响其余，下次启动再试。 */
export function backfillResearchCases(db: KernelDb, blobs: BlobStore): void {
  const rows = db.all<{ job_id: string; matter_id: string; run_id: string | null; request: string; result: string; files: string | null; finished_at: string | null }>(
    `SELECT job_id, matter_id, run_id, request, result, files, finished_at FROM research_jobs WHERE status = 'done' AND result IS NOT NULL AND cases_indexed_at IS NULL LIMIT 500`,
  );
  for (const r of rows) {
    try {
      const files = new Map((JSON.parse(r.files ?? "[]") as { name: string; storage_uri: string }[]).map((f) => [f.name, f.storage_uri]));
      recordResearchCases(
        db,
        { matterId: r.matter_id, jobId: r.job_id, runId: r.run_id, caseQueries: JSON.parse(r.request)?.case_queries ?? [], finishedAt: r.finished_at ?? "" },
        JSON.parse(r.result) as ResearchResultV1,
        (n) => (files.has(n) ? blobs.read(files.get(n)!) : null),
      );
    } catch (e) {
      slog.event("KERNEL_EXTERNAL_CASES_FAILED", { job: r.job_id, ...errFields(e) });
    }
  }
}
