/**
 * 合同审查的分级只有一套：必须改／尽量争／可以让（V57 D-705）。
 *
 * 原先四套混着用：重大·一般·提示，必须修改·建议修改·可谈判，必争·可换·可让，再加不改不宜签的名单。
 * 同一条意见在四处各有各的说法，律师和客户看不出到底能不能让。
 */
export type Grade = "must" | "should" | "yield";
export const GRADE_LABEL: Readonly<Record<Grade, string>> = { must: "必须改", should: "尽量争", yield: "可以让" };
/** 读得出级别的说法；旧说法照认（“建议修改”原先三组都放得进去，不猜）。 */
export function gradeOf(t: string): Grade | null {
  if (/必须(?:修)?改|必争|不改不(?:宜|能)签/.test(t)) return "must";
  if (/尽量争|力争/.test(t)) return "should";
  return /可以让|可让|可换|可谈判/.test(t) ? "yield" : null;
}

const DOC = /审查意见|问题清单|修订说明|谈判要点/;
/** 只认当级别用的写法：｜重大｜、（一般）、整格“提示”、“必争项”，正文里说“重大损失”的不算。 */
const OLD = /[｜|（(]\s*(?:重大|一般|提示|必须修改|建议修改|可谈判)\s*(?=[｜|）)]|$)|(?:必争|可换|力争|可让)(?=项|条款|清单|为|：|:|、|\/|／|）|\)|$)|严重度/;
const CELL = /^(?:重大|一般|提示|必须修改|建议修改|可谈判|必争|可换|力争|可让)$/;

export interface GradeIssue {
  kind: "term";
  where: string;
  text: string;
  fix: string;
}
export function gradeWordIssues(title: string, paras: readonly { where: string; text: string; cells?: string[] | undefined; columns?: string[] | undefined }[]): GradeIssue[] {
  if (!DOC.test(title)) return [];
  const hits: { where: string; word: string }[] = [];
  const seenColumns = new Set<string>();
  for (const p of paras) {
    const m = p.cells ? p.cells.map((c) => c.trim()).find((c) => CELL.test(c)) : OLD.exec(p.text)?.[0];
    if (m) hits.push({ where: p.where, word: m.replace(/^[｜|（(\s]+/, "").trim() });
    const head = p.columns?.join("｜") ?? "";
    if (/严重度|严重程度/.test(head) && !seenColumns.has(head)) {
      seenColumns.add(head);
      hits.push({ where: p.where.replace(/第\s*\d+\s*行$/, "表头"), word: "严重度" });
    }
  }
  if (hits.length === 0) return [];
  const words = [...new Set(hits.map((h) => h.word))];
  return [{ kind: "term", where: hits[0]!.where, text: words.join("、").slice(0, 60), fix: `分级只用“必须改／尽量争／可以让”一套（共 ${hits.length} 处）：意见书、清单、分级表写同样的三个词，重大·一般·提示，必争·可换·可让都不写` }];
}
