/**
 * 争点证据矩阵的交付前核对（V57 D-704）。只看写出来的格子，不判断证据够不够：
 * 1. “薄弱”“无”的理由只有“未确认”——事实有没有确认是律师在界面上点没点，不是有没有证据；
 * 2. “已有”却没写哪份证据，“无”却写着证据；
 * 3. 写了反证，没写我方怎么补强；
 * 4. 要件没有编号，或两个要件同一个编号——补证清单、证据分析和证据关系图都靠它对上。
 */
interface Section {
  heading?: string;
  table?: { columns?: unknown[]; rows?: unknown[][] } | null;
}
export interface MatrixIssue {
  kind: "matrix";
  where: string;
  text: string;
  fix: string;
}

const EMPTY = /^(?:|无|没有|暂无|未见|材料里没看到|材料中未见|[-—/／]+)$/;
/** 去掉“未确认”一类的话以后什么都不剩，就是拿确认状态当缺口 */
const UNCONFIRMED = /【?(?:(?:本|该|相关|上述)?(?:条|项)?事实)?(?:均|都)?(?:尚|还)?(?:未|待|没有?)(?:经|由)?(?:律师)?(?:逐条)?确认(?:的?事实)?】?|基于|初步判断|因为?|所以|故|为|属|[\s，。；、,;（）()]/g;

export function matrixIssues(sections: readonly Section[]): MatrixIssue[] {
  const out: MatrixIssue[] = [];
  sections.forEach((s, n) => {
    const cols = (s?.table?.columns ?? []).map((c) => String(c ?? ""));
    const col = (re: RegExp, not?: RegExp): number => cols.findIndex((c) => re.test(c) && !not?.test(c));
    const level = col(/覆盖评估/);
    const element = col(/要件/, /编号/);
    if (level < 0 || element < 0) return;
    const no = col(/^编号|要件编号/);
    const why = [col(/理由/), col(/缺口/)].filter((i, k, a) => i >= 0 && a.indexOf(i) === k);
    const evidence = col(/证据/, /反证|对方/);
    const counter = col(/反证/);
    const answer = col(/补强/);
    const seen = new Set<string>();
    (s.table!.rows ?? []).forEach((r, i) => {
      const at = (j: number): string => (j < 0 ? "" : String(r?.[j] ?? "").trim());
      const where = `${String(s.heading ?? "").trim() || `第 ${n + 1} 张表`}第 ${i + 1} 行`;
      const text = (at(element) || at(0)).slice(0, 60);
      const push = (fix: string): void => void out.push({ kind: "matrix", where, text, fix });
      const lv = /薄弱/.test(at(level)) ? "weak" : /^无|没有/.test(at(level)) ? "none" : /已有/.test(at(level)) ? "have" : null;
      const reason = why.map(at).join("");
      if ((lv === "weak" || lv === "none") && /确认/.test(reason) && reason.replace(UNCONFIRMED, "") === "")
        push("理由只有“未确认”：事实确认没确认不影响有没有证据。按材料评——有书证、对账单、回函能证明的写“已有”，真缺的写清缺哪份材料；确认状态只写在“事实状态”一列");
      if (evidence >= 0 && lv === "have" && EMPTY.test(at(evidence))) push("评的是“已有”，证据一格却是空的：写明哪份材料、第几页，写不出就改评“无”");
      if (evidence >= 0 && lv === "none" && !EMPTY.test(at(evidence))) push("评的是“无”，证据一格却写着材料：这份材料能证明一部分的评“薄弱”，与这条无关的删掉");
      if (counter >= 0 && answer >= 0 && !EMPTY.test(at(counter)) && EMPTY.test(at(answer))) push("写了反证，没写我方怎么答：写出拿哪份材料补强；现在答不了的写“现在答不了”，并在补证清单里列动作");
      if (no >= 0) {
        if (!at(no)) push("这条要件没有编号：按“请求 1-2”“抗辩 1-1”编，补证清单引同一个编号");
        else if (seen.has(at(no)) && at(element) !== "" && !sameElement(s.table!.rows!, no, element, at(no), at(element))) push(`编号“${at(no)}”用在了两个不同的要件上：各编各的号`);
        seen.add(at(no));
      }
    });
  });
  return out;
}
/** 同一要件拆成几行（两种说法各占一行）的，编号可以相同。 */
const sameElement = (rows: unknown[][], no: number, element: number, id: string, text: string): boolean => rows.filter((r) => String(r?.[no] ?? "").trim() === id).every((r) => String(r?.[element] ?? "").trim() === text);
