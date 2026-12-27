/** 知识库页里看一条法条的地址（V57）。单放一处：全局搜索用它，不必带上关系图的排布库。 */
export const lawHref = (law: string, article: number): string => `/kb/law/${encodeURIComponent(law)}/${article}`;
/**
 * 地方窄的时候写法条：缩短的是法名，条号一定留着——“《中华人民共和国民法典》第七百…”认不出是哪一条。
 * 最高法院的司法解释去掉“最高人民法院关于审理……适用法律若干问题的”这些每部都有的字。
 */
export function lawShort(law: string, article: string | number, max = 10): string {
  const n = [...law.replace(/^最高人民法院(?:、最高人民检察院)?关于(?:审理|适用)?/, "").replace(/中华人民共和国/g, "").replace(/适用法律(?:若干)?问题的|若干问题的/, "").replace(/[〈〉《》]/g, "")];
  return `《${n.length > max ? `${n.slice(0, max - 1).join("")}…` : n.join("")}》第${article}条`;
}
/** 已经写成“《…》第…条”的一行字。 */
/** 找到的法条按所属的法归在一起，次序照最先出现的那一条：窄栏里每条都重复一遍长法名，一屏只看得到四五条。 */
export function byLaw<T extends { name: string }>(rows: readonly T[]): { law: string; rows: (T & { no: string })[] }[] {
  const out = new Map<string, (T & { no: string })[]>();
  for (const r of rows) {
    const m = /^《(.+)》(第[^条]+条.*)$/.exec(r.name);
    const law = m?.[1] ?? r.name;
    out.set(law, [...(out.get(law) ?? []), { ...r, no: m?.[2] ?? r.name }]);
  }
  return [...out].map(([law, rows]) => ({ law, rows }));
}

export const shortLawLabel = (s: string, max = 14): string => ((m) => (m ? lawShort(m[1]!, m[2]!, max) : s))(/^《(.+)》第([^条]+)条$/.exec(s));
