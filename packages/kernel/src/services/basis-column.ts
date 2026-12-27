/**
 * 《问题清单》“依据”一列（V57 D-706）：只有两种写法——结论靠它的条文，或“商业安排，法律没有要求”。
 *
 * 原先要求“凡有相关法律规定都写”，一行列四五条，看不出哪一条管用；再往前是一律写“通用建议”，看不出法律上缺省怎么办。
 * 这里只查写法：空着、写“通用建议”、有法名没条号、一格四条以上的报回，由助手逐条想“拿掉它结论还站不站得住”。
 */
interface Section {
  heading?: string;
  table?: { columns?: unknown[]; rows?: unknown[][] } | null;
}
export interface BasisIssue {
  kind: "citation";
  where: string;
  text: string;
  fix: string;
}
const COMMERCIAL = "商业安排，法律没有要求";
const TOO_MANY = 4;

export function basisColumnIssues(title: string, sections: readonly Section[]): BasisIssue[] {
  if (!/问题清单/.test(title)) return [];
  const bad: { empty: string[]; many: string[]; bare: string[] } = { empty: [], many: [], bare: [] };
  let first = "";
  for (const s of sections) {
    const cols = (s?.table?.columns ?? []).map((c) => String(c ?? "").trim());
    const at = cols.findIndex((c) => /^(?:法律)?依据(?:$|（|\()/.test(c));
    if (at < 0) continue;
    first ||= String(s.heading ?? "").trim() || "问题清单";
    (s.table!.rows ?? []).forEach((r, i) => {
      const t = String(r?.[at] ?? "").replace(/\s/g, "");
      const n = String(r?.[0] ?? "").trim() || String(i + 1);
      // 按本所或客户的规则判的，写规则编号即可
      if (t.includes("商业安排") || /要点\d|规则|R-\d|依据待核实/.test(t)) return;
      const laws = (t.match(/《[^《》]+》/g) ?? []).length;
      const articles = (t.match(/第[〇零一二三四五六七八九十百千\d]+条/g) ?? []).length;
      if (laws === 0 && articles === 0) bad.empty.push(n);
      else if (articles === 0) bad.bare.push(n);
      else if (articles >= TOO_MANY) bad.many.push(n);
    });
  }
  const out: BasisIssue[] = [];
  const say = (ns: string[], fix: string): void => {
    if (ns.length > 0) out.push({ kind: "citation", where: first, text: `“依据”一列：序号 ${ns.slice(0, 12).join("、")}${ns.length > 12 ? ` 等 ${ns.length} 项` : ""}`.slice(0, 80), fix });
  };
  say(bad.empty, `没有写依据：结论靠法条的，写《法名》第×条和它管什么（合同没约定时由它补位的缺省规则也算）；没有的写“${COMMERCIAL}”`);
  say(bad.bare, "只有法名没有条号：用法规库取到条文，写到条；取不到的写“依据待核实”");
  say(bad.many, `一格列了 ${TOO_MANY} 条以上：逐条问“拿掉它，结论还站得住吗”，站得住的删掉`);
  return out;
}
