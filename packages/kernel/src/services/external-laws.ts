/**
 * 外部法条登记（V57，D-692）：本机法规库没有收录的法源，专业数据库（华宇元典）按法名、条号取回后登记在本事项，
 * 成果的引用核对据此给出条文原文、时效性与施行日期；没查到的也记下来——那往往说明条号或名称写错了。
 *
 * 只认本事项的记录；条文须在本机收存的原始返回里对得上（与案例登记 external-cases.ts 同一口径）。
 */
import { SOURCE_LABELS, type ResearchResultV1, type ResearchSource } from "@zr-legal/research-contract";
import type { KernelDb } from "../db.ts";
import { LAW_ALIASES, lawNameCandidates } from "../tools/tools/law-names.ts";

export interface ExternalLaw {
  law_name: string;
  article: string;
  found: boolean;
  body: string | null;
  effect: string | null;
  effective: string | null;
  source: string;
  as_of: string | null;
  queried_at: string;
}
export type ExternalLawLookup = (law: string, article: string, asOf: string) => ExternalLaw | null;

/** 比对用的法名：去书名号、空白、“中华人民共和国”与末尾的版本括注；“（一）”这类序号保留。 */
export function lawKey(name: string): string {
  return name
    .replace(/[\s《》〈〉<>“”"]/g, "")
    .replace(/\(/g, "（")
    .replace(/\)/g, "）")
    .replace(/^中华人民共和国/, "")
    .replace(/（[^（）]*(?:\d{4}|年|修订|修正|公布|施行)[^（）]*）$/, "");
}

/**
 * 司法解释的简称与全称归成同一个写法：“企业破产法解释（二）”“《企业破产法》司法解释二”与
 * “最高人民法院关于适用《中华人民共和国企业破产法》若干问题的规定（二）”都是“企业破产法||二”。不是这类名称的返回 null；
 * 没写序号的不与带序号的相认（同一部法往往有好几部解释）。
 */
export function interpretationKey(name: string): string | null {
  const k = lawKey(name);
  const m = /^(?:最高人民法院|最高人民检察院|、|和)*(关于适用)?(?:中华人民共和国)?([一-龥]{1,20}?法典?)(.*?)(?:若干问题)?的?(司法解释|解释|规定)(?:（([一二三四五六七八九十]{1,3})）|([一二三四五六七八九十]{1,3}))?$/.exec(k);
  if (!m || (!m[1] && m[4] === "规定")) return null;
  const mother = (LAW_ALIASES[m[2]!] ?? m[2]!).replace(/^中华人民共和国/, "");
  return `${mother}|${m[3]!.replace(/若干问题|部分|的/g, "")}|${m[5] ?? m[6] ?? ""}`;
}

const flat = (s: string): string => s.replace(/<[^>]+>/g, "").replace(/[\s\u3000"“”]/g, "");
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** 登记一次检索里的法条；返回核对提示（条文在原始返回里对不上的）。 */
export function recordResearchLaws(db: KernelDb, job: { matterId: string; jobId: string; finishedAt: string }, result: ResearchResultV1, raw: (name: string) => Buffer | null): string[] {
  const problems: string[] = [];
  const save = (r: ResearchResultV1["records"][number], x: { name: string; article: string; found: boolean; body?: string | null; effect?: string | null; effective?: string | null; level?: string | null }): void => {
    db.run(
      `INSERT OR IGNORE INTO external_laws (matter_id, ref_id, record_id, source, law_key, law_name, article, found, body, effect, effective, level, as_of, queried_at, raw_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [job.matterId, job.jobId, r.id, r.source, lawKey(x.name), x.name, x.article, x.found ? 1 : 0, x.body ?? null, x.effect ?? null, x.effective ?? null, x.level ?? null, str(r.params["适用时点"]), r.retrieved_at || job.finishedAt, r.raw_sha256 ?? null],
    );
  };
  db.tx(() => {
    for (const r of result.records) {
      if (r.kind !== "law") continue;
      const asked = { law: str(r.params["法规"]), article: str(r.params["条号"]) };
      if (r.status === "empty" && asked.law && asked.article) save(r, { name: asked.law, article: asked.article, found: false });
      if (r.status !== "ok" || !r.raw_file || !r.raw_sha256) continue;
      const src = flat(raw(r.raw_file)?.toString("utf8") ?? "");
      for (const it of r.items) {
        const name = str(it["法规名称"]);
        const article = str(it["条号"]);
        const body = str(it["条文"]);
        if (!name || !article || !body || !/^第.+条/.test(article)) continue;
        if (!src.includes(flat(body).slice(0, 80))) {
          problems.push(`记录 ${r.id} 里《${name}》${article}的条文在原始返回里对不上，不能引用`);
          continue;
        }
        save(r, { name, article, found: true, body, effect: str(it["时效性"]), effective: str(it["施行日期"]), level: str(it["效力级别"]) });
      }
    }
  });
  return problems;
}

/** 本事项登记过的法条 → 按法名、条号、适用时点取一条：先取时点上已施行的最新一版；只有“没查到”的记录时返回那一条。 */
export function externalLawLookup(db: KernelDb, matterId: string): ExternalLawLookup {
  type Row = Omit<ExternalLaw, "found"> & { found: number; law_key: string };
  const rows = db.all<Row>(`SELECT law_key, law_name, article, found, body, effect, effective, source, as_of, queried_at FROM external_laws WHERE matter_id = ? ORDER BY queried_at DESC`, [matterId]);
  const byArticle = new Map<string, Row[]>();
  for (const r of rows) byArticle.set(r.article, [...(byArticle.get(r.article) ?? []), r]);
  return (law, article, asOf) => {
    const here = byArticle.get(article);
    if (!here) return null;
    const keys = new Set([law, ...lawNameCandidates(law)].map(lawKey));
    const short = interpretationKey(law);
    const mine = here.filter((r) => keys.has(r.law_key) || (short !== null && interpretationKey(r.law_name) === short));
    const found = mine.filter((r) => r.found === 1);
    const live = found.filter((r) => !r.effective || r.effective <= asOf).sort((a, b) => (b.effective ?? "").localeCompare(a.effective ?? ""));
    const pick = live[0] ?? found[0] ?? mine[0];
    return pick ? { ...pick, found: pick.found === 1 } : null;
  };
}

/** 查询日（北京日期）与库名，写进给律师看的话。 */
export function externalLawSource(x: Pick<ExternalLaw, "source" | "queried_at">): string {
  const t = Date.parse(x.queried_at);
  const day = Number.isFinite(t) ? new Date(t + 8 * 3600_000).toISOString().slice(0, 10) : x.queried_at.slice(0, 10);
  return `${SOURCE_LABELS[x.source as ResearchSource] ?? x.source}，${day} 查询`;
}
