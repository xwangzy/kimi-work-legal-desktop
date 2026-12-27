/**
 * 律师在修订稿里改了数，同一次任务交的意见书、问题清单、对照表里这一条还是旧写法（V57 产品负责人第二轮：
 * 免费修改“两轮”改成“三轮”以后，另外几份仍写“两轮”，签发和导出都不提示）。
 *
 * 只比数量、期限、比例、金额：这几样改了就是改了，认得准；换个说法的不报。只提示，不拦签发，也不替律师去改那几份。
 */
import { readCreatedXlsx } from "@zr-legal/docx-engine";
import { sectionsOfDocx } from "../tools/tools/edit-draft.ts";
import { blocksOfSections, blocksOfSheets, textsOf, type AmountPara } from "./amount-check.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { scopeQuantitiesOf } from "./delivery-checks.ts";
import { artOf, lineageVersions, type ArtRow, type PageDeps } from "./doc-page.ts";

export interface StaleCopy {
  artifact_version_id: string;
  run_id: string;
  filename: string;
  where: string;
  /** Word 文书：在哪一段，“去看”直接翻到 */
  block?: string;
  text: string;
  /** 稿子里原来写的、现在写的 */
  was: string;
  now: string;
}
export interface ClauseChange {
  /** 改的是第几条（“3.2”“七”）；没有条号的为 null */
  clause: string | null;
  before: string;
  after: string;
}

/** “两轮”按“2次”认：修改几轮、付款几期都是次数。 */
const quantities = (t: string): Map<string, string> => new Map(scopeQuantitiesOf(t.replace(/轮(?![船胎候岗椅流])/g, "次")).map((q) => [q.norm, q.raw.trim()]));
const FALLBACK = /(?:底线|退[到至让]|让步|可让|让到)[^，,。；;]{0,16}/g;
const unit = (norm: string): string => norm.replace(/[\d.,-]+/g, "");
/** 归一以后的数在原文里是怎么写的：“2次”原文写“两轮”。 */
function asWritten(text: string, norm: string, raw: string): string {
  for (const m of text.matchAll(/(?:[百千万]分之)?[\d零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟][\d,，.零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]*(?:分之[\d.零一二两三四五六七八九十]+)?/g))
    for (let n = 0; n <= 4; n++) {
      const s = text.slice(m.index, m.index + m[0].length + n);
      if (quantities(s).has(norm)) return s.trim();
    }
  return raw;
}
/** 开头的条号；款号写成“3.2”“第3.2条”“第七条”。 */
export const clauseAt = (t: string): string | null => /^\s*(?:第\s*)?(\d{1,2}(?:\.\d{1,2}){1,2}|[一二三四五六七八九十]{1,3}(?=\s*条))/.exec(t)?.[1] ?? null;
const saysClause = (text: string, clause: string): boolean => new RegExp(`(?<![\\d.一二三四五六七八九十])${clause.replace(/\./g, "\\.")}(?![\\d一二三四五六七八九十]|\\.\\d)`).test(text);
const grams = (t: string): Set<string> => ((c) => new Set(c.slice(1).map((x, i) => c[i]! + x)))([...t.replace(/[\d\s，。；：、“”（）()《》%.一二两三四五六七八九十百千万零甲乙双方]/g, "")]);

/** 说的是哪一方逾期、违约：两边写的不是同一方，就不是同一条。 */
const SIDE = /([甲乙丙丁]方|(?:发|承)包人|(?:买|卖|出租|承租|委托|受托|出借|借款)[方人])[^，。；;]{0,10}?(?:迟延|逾期|未按|违约|延期|拖欠)/g;
const sides = (t: string): Set<string> => new Set([...t.matchAll(SIDE)].map((m) => m[1]!));

/** 别的文件里这一条还写着旧的数。纯函数。 */
export function staleIn(changes: readonly ClauseChange[], parts: readonly AmountPara[]): { where: string; text: string; was: string; now: string }[] {
  const out: { where: string; text: string; was: string; now: string }[] = [];
  const said = new Set<string>();
  for (const c of changes) {
    const [b, a] = [quantities(c.before), quantities(c.after)];
    const gone = [...b.keys()].filter((k) => !a.has(k));
    const fresh = [...a.keys()].filter((k) => !b.has(k));
    // 只删了数、没有换成别的数的，说不上“旧写法”
    if (gone.length === 0 || fresh.length === 0) continue;
    const topic = grams(c.before);
    const who = sides(c.before);
    for (const p of parts) {
      const q = quantities(p.text);
      const was = gone.filter((k) => q.has(k));
      if (was.length === 0) continue;
      // 新数也写着的，算已经改过；只写在“底线三轮”里的不算：那是退让口径，首选仍是旧的
      const fallback = quantities((p.text.match(FALLBACK) ?? []).join("；"));
      if (fresh.some((k) => q.has(k) && !fallback.has(k))) continue;
      const other = who.size > 0 ? sides(p.text) : new Set<string>();
      if (other.size > 0 && [...other].every((x) => !who.has(x))) continue;
      // 换成了什么：先找同一种单位的
      const alike = fresh.filter((k) => was.some((w) => unit(w) === unit(k)));
      const now = alike.length > 0 ? alike : fresh;
      const near = [...grams(p.text)].filter((g) => topic.has(g)).length;
      // 写着同一条号的，字面沾一点边就算；没写条号的，说的得是同一件事
      if (!(c.clause !== null && saysClause(p.text, c.clause) ? near >= 3 : near >= 8 && near >= topic.size * 0.4)) continue;
      const key = `${p.where}|${was.join()}`;
      if (said.has(key)) continue;
      said.add(key);
      out.push({ where: p.where, text: [...p.text].slice(0, 160).join(""), was: was.map((k) => asWritten(c.before, k, b.get(k)!)).join("、"), now: now.map((k) => asWritten(c.after, k, a.get(k)!)).join("、") });
    }
  }
  return out;
}

/** 这一稿由律师改过的几条：和助手最后交的那一版比。 */
function changesOf(deps: PageDeps, art: ArtRow, textOf: (a: ArtRow) => { key: string; text: string }[]): ClauseChange[] {
  const versions = lineageVersions(deps, art);
  const at = versions.findIndex((v) => v.artifact_version_id === art.artifact_version_id);
  const byHand = (m: string | null): boolean => /"saved_by"\s*:/.test(m ?? "");
  if (at < 0 || !byHand(versions[at]!.manifest)) return [];
  const base = versions.slice(0, at).reverse().find((v) => !byHand(v.manifest));
  const row = base ? artOf(deps, base.artifact_version_id) : null;
  if (!row || !/\.docx$/i.test(row.filename)) return [];
  const was = new Map(textOf(row).map((b) => [b.key, b.text]));
  return textOf(art).flatMap((b) => {
    const old = was.get(b.key);
    return old === undefined || old === b.text ? [] : [{ clause: clauseAt(b.text) ?? clauseAt(old), before: old, after: b.text }];
  });
}

/** 同一次任务交的另外几份里，还写着旧数的地方。最多 12 处。 */
export function staleCopies(deps: PageDeps, art: ArtRow, textOf: (a: ArtRow) => { key: string; text: string }[]): StaleCopy[] {
  if (!art.run_id) return [];
  const changes = changesOf(deps, art, textOf);
  if (changes.length === 0) return [];
  const rows = deps.db.all<{ id: string; filename: string; kind: string; storage_uri: string }>(
    `SELECT artifact_version_id AS id, filename, kind, storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('agent_report','agent_table') AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [art.run_id, art.matter_id],
  );
  const out: StaleCopy[] = [];
  for (const r of new Map(rows.map((x) => [x.filename, x])).values()) {
    if (r.filename === art.filename) continue;
    try {
      const bytes = deps.blobs.read(r.storage_uri);
      const blocks = /\.docx$/i.test(r.filename) ? blocksOfSections(sectionsOfDocx(bytes).sections) : ((s) => (s ? blocksOfSheets(s) : null))(readCreatedXlsx(bytes));
      if (!blocks) continue;
      const found = staleIn(changes, textsOf({ filename: r.filename, kind: "docx", ...blocks }));
      const row = found.length > 0 && /\.docx$/i.test(r.filename) ? artOf(deps, r.id) : null;
      const paras = row ? textOf(row) : [];
      const flat = (t: string): string => t.replace(/\s+/g, "");
      out.push(...found.map((x) => {
        const head = flat(x.text);
        const at = paras.find((b) => flat(b.text).includes(head))?.key;
        return { artifact_version_id: r.id, run_id: art.run_id!, filename: r.filename, ...x, ...(at ? { block: at } : {}) };
      }));
    } catch {
      // 读不出的不提示：这里只是提醒，不能挡住签发页
    }
  }
  return out.slice(0, 12);
}
