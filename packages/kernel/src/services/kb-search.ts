/**
 * 知识条目与法条的全文检索（V57 D-741）：SQLite FTS5 按词打分（bm25），再按“问的词有多少出现在同一条里、是不是在标题里”排一遍。
 * 条目的索引在加密账本里，跟着条目一起改；法条的索引建在内存里，用到才建（随包法规库是只读的，不写它）。
 */
import Database from "better-sqlite3-multiple-ciphers";
import { grams, plain, refGram, type Ask } from "./kb-text.ts";

export interface IndexRow {
  title: string;
  /** 别名、所属领域、依据等短字段 */
  tags: string;
  /** 正文里引到的条文 */
  refs: string;
  body: string;
}
/** 只存词不存原文。detail 不能省成 column：不存原文时那样取不到词频，bm25 全是 0（实测） */
export const FTS_COLUMNS = "title, tags, refs, body, content='', tokenize=\"unicode61 remove_diacritics 0\"";
const WEIGHTS = "6.0, 3.0, 8.0, 1.0";
/** 几种信号各占多少：在 dev 一组上定的（见研究文档 07 的量化一节） */
export const W = { bm: 1, also: 0.5, cover: 1.2, near: 0.6, phrase: 1, cited: 1.5 };

interface Sql {
  all<T>(sql: string, params: unknown[]): T[];
}
export interface Hit {
  rowid: number;
  score: number;
  /** 问的话对上了多少（0～1）：按原词的少见程度折算，换个说法对上的也算 */
  cover: number;
}

export const indexValues = (r: IndexRow): [string, string, string, string] => [grams(r.title).join(" "), grams(r.tags).join(" "), r.refs, grams(r.body).join(" ")];

/**
 * 找出最相关的若干行。textOf 取一行的原文（标题与正文），只对进了前 pool 名的行取。
 * only 在排名之前筛：不能看的行不参加排名，也不占名额。
 */
export function ftsSearch(sql: Sql, table: string, vocab: string, total: number, ask: Ask, textOf: (rowids: number[]) => Map<number, IndexRow>, opts: { limit: number; pool?: number; only?: { where: string; params: readonly unknown[] } }): Hit[] {
  const pool = opts.pool ?? 60;
  const q = (xs: readonly string[]): string => xs.map((x) => `"${x.replace(/"/g, "")}"`).join(" OR ");
  const run = (xs: readonly string[]): Map<number, number> =>
    xs.length === 0 ? new Map() : new Map(sql.all<{ rowid: number; s: number }>(`SELECT rowid, bm25(${table}, ${WEIGHTS}) AS s FROM ${table} WHERE ${table} MATCH ?${opts.only ? ` AND ${opts.only.where}` : ""} ORDER BY s LIMIT 300`, [q(xs), ...(opts.only?.params ?? [])]).map((r) => [r.rowid, -r.s]));
  const refs = ask.refs.map(refGram);
  const own = run([...refs, ...ask.grams]);
  const also = run(ask.also);
  const top = Math.max(1e-9, ...own.values());
  const topAlso = Math.max(1e-9, ...also.values());
  const first = [...new Set([...own.keys(), ...also.keys()])]
    .map((rowid) => ({ rowid, bm: (own.get(rowid) ?? 0) / top, al: (also.get(rowid) ?? 0) / topAlso }))
    .sort((a, b) => b.bm + 0.5 * b.al - (a.bm + 0.5 * a.al))
    .slice(0, pool);
  if (first.length === 0) return [];
  // 少见的词更要紧：按它在多少条里出现过折算
  const seen = [...refs, ...ask.grams, ...ask.also];
  const df = new Map(sql.all<{ term: string; doc: number }>(`SELECT term, doc FROM ${vocab} WHERE term IN (${seen.map(() => "?").join(",")})`, seen).map((r) => [r.term, r.doc]));
  const idf = (g: string): number => Math.log(1 + total / (1 + (df.get(g) ?? 0)));
  const rows = textOf(first.map((f) => f.rowid));
  const share = (gs: readonly string[], head: ReadonlySet<string>, body: ReadonlySet<string>): number => {
    const all = gs.reduce((a, g) => a + idf(g), 0);
    return all === 0 ? 0 : gs.reduce((a, g) => a + (head.has(g) ? 1 : body.has(g) ? 0.7 : 0) * idf(g), 0) / all;
  };
  return first
    .flatMap((f) => {
      const r = rows.get(f.rowid);
      if (!r) return [];
      const head = new Set([...grams(r.title), ...grams(r.tags)]);
      const body = new Set([...grams(r.body), ...r.refs.split(" ")]);
      const cover = share([...ask.grams, ...refs], head, body);
      const flat = plain(`${r.title} ${r.tags}`).replace(/\s+/g, "");
      const flatBody = plain(r.body).replace(/\s+/g, "");
      // 问“开除”，条目里写的是“解除劳动合同”：一种说法对上就算这件事对上了
      const near = ask.same.length === 0 ? 0 : ask.same.reduce((a, g) => a + (g.some((w) => flat.includes(w)) ? 1 : g.some((w) => flatBody.includes(w)) ? 0.6 : 0), 0) / ask.same.length;
      // 整个词原样出现：标题里的比正文里的重
      const whole = ask.words.filter((w) => w.length >= 2).map((w) => (flat.includes(plain(w)) ? 1 : flatBody.includes(plain(w)) ? 0.5 : 0));
      const phrase = whole.length === 0 ? 0 : whole.reduce<number>((a, b) => a + b, 0) / whole.length;
      const cited = refs.length > 0 && refs.some((x) => r.refs.split(" ").includes(x)) ? 1 : 0;
      return [{ rowid: f.rowid, score: W.bm * f.bm + W.also * f.al + W.cover * cover + W.near * near + W.phrase * phrase + W.cited * cited, cover: cited || Math.max(cover, near, phrase) }];
    })
    .sort((a, b) => b.score - a.score || a.rowid - b.rowid)
    .slice(0, opts.limit);
}

/** 只在内存里的索引：法条用，用例和评测也用它。 */
export class MemoryIndex {
  private readonly db = new Database(":memory:");
  private readonly rows = new Map<number, IndexRow>();
  constructor(rows: Iterable<IndexRow>) {
    this.db.exec(`CREATE VIRTUAL TABLE f USING fts5(${FTS_COLUMNS}); CREATE VIRTUAL TABLE v USING fts5vocab(f, 'row');`);
    const put = this.db.prepare(`INSERT INTO f(rowid, title, tags, refs, body) VALUES (?,?,?,?,?)`);
    this.db.transaction(() => {
      let i = 0;
      for (const r of rows) {
        this.rows.set(++i, r);
        put.run(i, ...indexValues(r));
      }
    })();
  }
  close(): void {
    this.db.close();
  }
  /** 命中的是第几行（从 0 起）与得分。 */
  search(ask: Ask, limit: number): { at: number; score: number; cover: number }[] {
    const sql: Sql = { all: <T>(s: string, p: unknown[]): T[] => this.db.prepare(s).all(...(p as string[])) as T[] };
    return ftsSearch(sql, "f", "v", this.rows.size, ask, (ids) => new Map(ids.map((i) => [i, this.rows.get(i)!])), { limit }).map((h) => ({ at: h.rowid - 1, score: h.score, cover: h.cover }));
  }
}
