/**
 * 按律师的问法找法条（V57 D-741）：同一套取词与打分，用在随包法规库某一天有效的条文上。索引在内存里，某一天第一次用到时建（约 0.1 秒），只留最近用过的几天。
 */
import type { Lawdb } from "@zr-legal/lawdb";
import { readCnNumber } from "./rewrite-check.ts";
import { MemoryIndex } from "./kb-search.ts";
import { refGram, type Ask } from "./kb-text.ts";

interface Art {
  lsv_id: string;
  law_name: string;
  article_no: number;
  suffix: number;
  crimes: string;
  effective: string;
  effectiveness: string;
  text: string;
}
export interface LawHit {
  law_name: string;
  lsv_id: string;
  article: number;
  /** “第二百一十九条之一”的 1；没有就是 0 */
  suffix: number;
  effective: string;
  effectiveness: string;
  text: string;
}
const built = new WeakMap<Lawdb, Map<string, { arts: Art[]; index: MemoryIndex }>>();
const DAYS = 3;

/** 给人看的列表：最像的一条都没对上几个字，就是没有——不拿不相干的法条凑数（V57 界面评审第二轮第 22 条）。
 * 只查一个词时要对上五分之一；一整句话字多，对上的比例天然低，放宽。 */
const SURE = { word: 0.2, sentence: 0.1 };
/** 引到已经废止的旧法条号的：写它时的那部法不用了，排在现行条文后面。 */
const OLD_LAW = /《(?:中华人民共和国)?(?:合同法|物权法|担保法|侵权责任法|婚姻法|继承法|收养法|民法总则|民法通则)》/;
const CODE = "中华人民共和国民法典";
const CODE_REF = /民法典》?第([一二三四五六七八九十百千零〇]+)条/g;
/**
 * 同样像的几条里，先给现行法律本身，再给解释它的（V57 产品负责人评审：查“违约金过高”，第一条是引旧《合同法》的会议纪要，五条里没有民法典第五百八十五条）。
 * 解释、批复里写着“民法典第几条”的，那一条就是它解释的对象，跟着往前。
 */
function ranked(arts: readonly Art[], found: readonly { at: number; score: number; cover: number }[]): { at: number; score: number; cover: number }[] {
  const by = new Map(found.map((h) => [h.at, { ...h, score: h.score * (OLD_LAW.test(arts[h.at]!.text) ? OLD_K : arts[h.at]!.law_name.startsWith("中华人民共和国") ? LAW_K : 1) }]));
  const code = new Map<number, number>();
  arts.forEach((a, i) => a.law_name === CODE && a.suffix === 0 && code.set(a.article_no, i));
  for (const h of found.slice(0, 10)) {
    for (const m of arts[h.at]!.text.matchAll(CODE_REF)) {
      const at = code.get(readCnNumber(m[1]!) ?? 0);
      if (at === undefined || at === h.at) continue;
      const was = by.get(at);
      by.set(at, { at, score: (was?.score ?? 0) + h.score * REF_K, cover: Math.max(was?.cover ?? 0, h.cover * REF_K) });
    }
  }
  return [...by.values()].sort((a, b) => b.score - a.score || a.at - b.at);
}
/** 三个数只照 dev 那组问法挑（v57-kb-recall）；另两组没看过，头五条命中也都升了：0.80→0.90、0.69→0.77。 */
const LAW_K = 1.2;
const OLD_K = 0.6;
const REF_K = 0.3;
export function searchLawArticles(lawdb: Lawdb, ask: Ask, limit: number, day: string, opts: { sure?: boolean } = {}): LawHit[] {
  const days = built.get(lawdb) ?? new Map<string, { arts: Art[]; index: MemoryIndex }>();
  built.set(lawdb, days);
  let b = days.get(day);
  if (!b) {
    const arts = lawdb.articlesInForce(day);
    b = { arts, index: new MemoryIndex(arts.map((a) => ({ title: "", tags: a.crimes ? `${a.law_name} ${a.crimes}` : a.law_name, refs: refGram({ law: a.law_name, article: a.article_no, suffix: a.suffix }), body: a.text }))) };
  }
  days.delete(day);
  days.set(day, b);
  if (days.size > DAYS) {
    const oldest = days.keys().next().value!;
    days.get(oldest)!.index.close();
    days.delete(oldest);
  }
  const found = ranked(b.arts, b.index.search(ask, Math.max(30, limit * 3))).slice(0, limit);
  const hits = opts.sure && !found.some((h) => h.cover >= (ask.grams.length <= 6 ? SURE.word : SURE.sentence)) ? [] : found.map((h) => b!.arts[h.at]!);
  return hits.flatMap((a) => {
    const src = lawdb.sourceOfVersion(a.lsv_id);
    if (src) lawdb.assertAction(src, "search");
    return [{ law_name: a.law_name, lsv_id: a.lsv_id, article: a.article_no, suffix: a.suffix, effective: a.effective, effectiveness: a.effectiveness, text: a.text }];
  });
}
