/**
 * 引号里的条文是不是原文（V55 第 31 轮真实复验：答辩书把解释（一）第四十七条写成“但起诉前已经补正有关程序的除外”，
 * 原文是“但起诉前用人单位已经补正有关程序的除外”）。引用核验只核条号在不在、有没有效，引号里少几个字没有人管，对方一翻就知道。
 *
 * 只报“像是在引这一条、但有出入”的：引号里的字七成以上出自该条、却不是连续原文。任何一个版本里有原样文字的都不报；
 * 库里没有这部法、这一条的不报。纯函数（读法规库）。
 */
import type { Lawdb } from "@zr-legal/lawdb";
import { citationsIn, suffixNo } from "../tools/tools/citations.ts";
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";

const bare = (t: string): string => t.replace(/[\s，。；：、“”‘’"'（）()《》〈〉　.,;:]/g, "");
const bigrams = (t: string): string[] => Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
/** 引号里只有法名和条号（“仲裁法第十六、十七条……”）：是在指哪一条，不是抄条文。 */
const JUST_CITED = /^[\u4e00-\u9fa5]{0,30}(?:法|典|解释|规定|条例|办法|意见|纪要)[一二三四五六]?第?[〇零一二三四五六七八九十百千\d][〇零一二三四五六七八九十百千\d第条款项之和及与至到、]*$/;
const OTHER_DOC = /《[^》]*(?:合同|手册|协议|通知|制度|章程|报告|状|书)[^》法]*》|(?:合同|手册|协议|通知书?|章程|制度)(?:第|约定|载明|写明|写有|规定|中)/;
/** 原文里最像的一段（按标点切开的相邻几段），给改的人照抄。 */
function nearest(article: string, quote: string): string {
  const want = new Set(bigrams(bare(quote)));
  const parts = article.split(/(?<=[，。；：\n])/).map((x) => x.trim()).filter(Boolean);
  let best = { s: -1, t: article.slice(0, 120) };
  for (let i = 0; i < parts.length; i += 1)
    for (let n = 1; n <= 4 && i + n <= parts.length; n += 1) {
      const t = parts.slice(i, i + n).join("");
      const g = bigrams(bare(t));
      const hit = g.filter((x) => want.has(x)).length;
      const s = (2 * hit) / (g.length + want.size || 1);
      if (s > best.s) best = { s, t };
    }
  return best.t.slice(0, 160);
}

export function checkStatuteQuotes(lawdb: Lawdb, docs: readonly AmountDoc[]): CrossIssue[] {
  const out: CrossIssue[] = [];
  const texts = new Map<string, string[]>();
  const articleOf = (law: string, no: number, suffix: number): string[] => {
    const k = `${law}|${no}|${suffix}`;
    let v = texts.get(k);
    if (!v) texts.set(k, (v = lawdb.findLawVersions(law).map((x) => lawdb.getArticle(x.lsv_id, no, suffix)).filter((x): x is string => !!x)));
    return v;
  };
  for (const d of docs) {
    if (d.kind !== "docx") continue;
    for (const p of d.paragraphs ?? []) {
      if (!p.text.includes("“")) continue;
      const cites = citationsIn(lawdb, p.text).filter((c) => c.article !== null);
      if (cites.length === 0) continue;
      for (const q of p.text.matchAll(/“([^“”]{8,400})”/g)) {
        const at = q.index ?? 0;
        // 条文里又提到别的条（“未按照劳动合同法第四十三条规定事先通知工会……”）：前面提过的几条都比，像哪条算哪条
        const before = cites.filter((c) => c.offset < at).slice(-6);
        const prev = before.at(-1);
        if (!prev) continue;
        // 引用和引号之间又提到合同、手册的，引号里多半是那份文件的话
        if (OTHER_DOC.test(p.text.slice(prev.offset + prev.raw.length, at))) continue;
        const pool = before.flatMap((c) => articleOf(c.law, c.article!, suffixNo(c.suffix)).map((a) => ({ c, a })));
        const arts = pool.map((x) => x.a);
        if (arts.length === 0) continue;
        const wrong = q[1]!.split(/…+|\.{3,}/).map(bare).filter((x) => x.length >= 8 && !JUST_CITED.test(x)).find((x) => !arts.some((a) => bare(a).includes(x)));
        if (!wrong) continue;
        const g = bigrams(wrong);
        const like = pool.map(({ c, a }) => ({ a, c, r: g.filter((x) => bare(a).includes(x)).length / g.length })).sort((x, y) => y.r - x.r)[0]!;
        if (like.r < 0.7) continue;
        out.push({
          key: `statute-misquote|${d.filename}`,
          filename: d.filename,
          where: p.where,
          text: q[0].slice(0, 100),
          problem: `引号里写的不是${like.c.raw.slice(0, 60)}的原文（少字、多字或改了字）。原文是：“${nearest(like.a, q[1]!)}”`,
          fix: "照原文改；只想用自己的话概括的，去掉引号。",
          must: true,
          regress: true,
        });
      }
    }
  }
  return byDoc(out);
}

/**
 * 标了“原文待核”“库里没有”的规定，本机法规库里其实有（V56，D-628：意见书把时间效力规定写成“原文待核”，全文就在库里）。
 * 只认写明了法名的；引了条号的，要库里真有那一条的正文。
 */
const PENDING = /(?:原文|文本|条文|全文|内容|出处)[^。；，,）)]{0,6}(?:待核|待查|未核|未查)|(?:法规库|库(?:里|内|中))[^。；]{0,10}(?:没有|未收录|未收|未检出|查不到|无原文)/;
export function checkPendingLaws(lawdb: Lawdb, docs: readonly AmountDoc[]): CrossIssue[] {
  const found = new Map<string, { filename: string; where: string; text: string; law: string }>();
  for (const d of docs) {
    const cells = [...(d.paragraphs ?? []), ...(d.rows ?? []).flatMap((r) => r.cells.map((c) => ({ where: r.where, text: String(c ?? "") })))];
    for (const c of cells)
      for (const s of c.text.split(/(?<=[。；\n])/)) {
        const at = PENDING.exec(s);
        if (!at) continue;
        // 就近的那一部：“甲法第十条、乙办法（原文待核）”只说乙办法
        const near = [...citationsIn(lawdb, s.slice(0, at.index)), ...[...s.slice(0, at.index).matchAll(/《([^《》]{4,60}(?:〈[^〉]+〉)?[^《》]{0,30})》/g)].map((m) => ({ law: m[1]!, article: null as number | null, offset: m.index ?? 0 }))].sort((a, b) => b.offset - a.offset)[0];
        if (!near || at.index - near.offset > 90) continue;
        const v = lawdb.findLawVersions(near.law).at(-1);
        if (!v || !lawdb.getArticle(v.lsv_id, near.article ?? 1)) continue;
        if (!found.has(v.law_name)) found.set(v.law_name, { filename: d.filename, where: c.where, text: s.trim().slice(0, 120), law: v.law_name });
      }
  }
  if (found.size === 0) return [];
  const list = [...found.values()];
  return [
    {
      key: `statute-pending|${list.map((x) => x.law).join(",").slice(0, 120)}`,
      filename: list[0]!.filename,
      where: list[0]!.where,
      text: list[0]!.text,
      problem: `写着“原文待核”或“库里没有”，而本机法规库里有：${list.slice(0, 5).map((x) => `《${x.law}》（《${x.filename}》${x.where}）`).join("；")}。`,
      fix: "用 law.get_article 取出原文，核对以后把结论写实，去掉“待核”；清单和答复里同一处一起改。",
      must: true,
      judge: true,
    },
  ];
}

/** 同一份文书里几处引文不对合成一条（V56 真实意见书：三处引号少字各占一个名额，“三分之二的分母怎么算”这条真问题反而放不下）。 */
function byDoc(issues: readonly CrossIssue[]): CrossIssue[] {
  const groups = new Map<string, CrossIssue[]>();
  for (const i of issues) groups.set(i.key, [...(groups.get(i.key) ?? []), i]);
  return [...groups.values()].map((g) =>
    g.length === 1 ? g[0]! : { ...g[0]!, where: g.map((x) => x.where).join("、").slice(0, 200), problem: `引号里的条文有 ${g.length} 处不是原文（少字、多字或改了字）：${g.slice(0, 8).map((x, n) => `（${n + 1}）${x.where}${x.text}——${x.problem.replace(/^引号里写的不是/, "不是").replace("的原文（少字、多字或改了字）。原文是：", "的原文，原文是：")}`).join("；")}` },
  );
}
