/**
 * 证明链（V57 D-704）：请求或抗辩 → 构成要件 → 事实 → 证据与反证，每一级有编号和出处。要件页、争点证据矩阵、证据关系图用同一份。
 *
 * 缺口只看有没有材料：律师点没点确认是产品自己的流程，不等于有没有证据。原先矩阵只收确认过的事实，
 * 点了两条，其余几十条全掉出去，满屏“缺证据”——点得越认真越错。确认状态另写一列，不参与缺口。
 */
import { factAttrs, FACT_STANCE_LABEL, ELEMENT_LABEL, listElements, listEvidence, type AnalysisDeps, type ElementRow, type EvidenceRow } from "./analysis.ts";
import { listIssues } from "./matter-record.ts";
import { factNos, quotePages } from "./review-cards.ts";

export interface ProofSource {
  /** “材料 3”：本事项材料的先后，不是证据目录的编号 */
  no: string;
  document_version_id: string;
  filename: string;
  party: EvidenceRow["party"];
  /** 按引文算出来的页码；Word 没有版面页码，为空 */
  page: number | null;
  /** 律师写的位置 */
  at: string | null;
  quote: string | null;
}
export interface ProofFact {
  /** “事实 12”：与事实页同一个序号 */
  no: string;
  fact_id: string;
  statement: string;
  on: string | null;
  confirmed: boolean;
  stance: string | null;
  source: ProofSource | null;
}
export interface ProofElement {
  /** “我方 1-2”：第几项的第几个要件 */
  no: string;
  element_id: string;
  text: string;
  burden: ElementRow["burden"];
  basis: string | null;
  state: ElementRow["state"];
  state_label: string;
  gap: string | null;
  rebut: string | null;
  facts: ProofFact[];
  evidence: ProofSource[];
  counter: ProofSource[];
}
export interface ProofClaim {
  no: string;
  issue_id: string;
  type: "ours" | "opponent";
  text: string;
  source: ProofSource | null;
  /** 按现有材料基本不成立的理由（助手画图时写的） */
  doubt?: string | null;
  /** 换个写法就能站住的：请求该改写成什么 */
  rewrite?: string | null;
  elements: ProofElement[];
}
export interface ProofMap {
  claims: ProofClaim[];
  /** 我方要证明、没有证据或偏弱的要件数 */
  gaps: number;
  /** 有反证、还没写怎么答的要件数 */
  unanswered: number;
  facts: { total: number; confirmed: number };
  /** 还没有挂到任何要件的事实 */
  loose: ProofFact[];
}

/** 我方要证明而证据不够的：只看要件的证据状态，不看事实确认没确认。 */
export const isGap = (e: Pick<ElementRow, "burden" | "state">): boolean => e.burden !== "them" && (e.state === "none" || e.state === "weak");

export function proofMap(d: AnalysisDeps, matterId: string): ProofMap {
  const restore = (t: string): string => (d.tokens ? d.tokens.restore(matterId, t).text : t);
  const evidence = listEvidence(d, matterId);
  // 标了“内部，不提交”的材料不当证据，但事实可以出自它：编号按全部材料排
  const docs = d.db.all<{ id: string; filename: string }>(`SELECT document_version_id AS id, filename FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL ORDER BY created_at, rowid LIMIT 500`, [matterId]);
  const at = new Map(docs.map((x, i) => [x.id, { no: `材料 ${i + 1}`, filename: x.filename }]));
  const party = new Map(evidence.map((e) => [e.document_version_id, e.party]));
  const rows = d.db.all<{ fact_id: string; statement: string; occurred_on: string | null; status: string; document_version_id: string | null; quote: string | null; anchor_start: number | null; anchor_status: string }>(
    `SELECT fact_id, statement, occurred_on, status, document_version_id, quote, anchor_start, anchor_status FROM matter_facts WHERE matter_id = ? AND status != 'rejected' ORDER BY rowid LIMIT 2000`,
    [matterId],
  );
  const nos = factNos(d.db, matterId, rows.map((f) => f.fact_id));
  const attrs = factAttrs(d, matterId);
  const elements = listElements(d, matterId);
  const issues = listIssues(d, matterId).filter((i) => i.type === "ours" || i.type === "opponent");
  // 页码按送给模型的那份视图数（材料里的名字已换成代号），引文也先换过去再定位
  const tok = (t: string): string => (d.tokens ? d.tokens.tokenizeAll(matterId, [t])[0]!.text : t);
  const pages = quotePages({ db: d.db, blobs: d.blobs, ...(d.tokens ? { tokens: d.tokens } : {}) }, matterId, [
    ...elements.flatMap((e) => e.cites.map((c, i) => ({ key: `${e.element_id}:${i}`, document_version_id: c.document_version_id, quote: c.quote && tok(c.quote) }))),
    ...rows.map((f) => ({ key: f.fact_id, document_version_id: f.document_version_id, start: f.anchor_status === "located" ? f.anchor_start : null })),
    ...issues.map((i) => ({ key: i.issue_id, document_version_id: i.document_version_id, quote: i.quote && tok(i.quote) })),
  ]);
  const source = (id: string | null, page: number | undefined, quote: string | null, where: string | null = null): ProofSource | null => {
    const doc = id ? at.get(id) : undefined;
    return doc ? { ...doc, document_version_id: id!, party: party.get(id!) ?? "unset", page: page ?? null, at: where, quote } : null;
  };
  const facts = new Map(rows.map((f): [string, ProofFact] => [f.fact_id, {
    no: `事实 ${nos.get(f.fact_id)}`, fact_id: f.fact_id, statement: restore(f.statement), on: f.occurred_on, confirmed: f.status === "confirmed",
    stance: attrs.has(f.fact_id) ? FACT_STANCE_LABEL[attrs.get(f.fact_id)!.stance] : null,
    source: source(f.document_version_id, pages.get(f.fact_id), f.quote && restore(f.quote)),
  }]));
  const hung = (e: ElementRow, against: boolean): ProofSource[] =>
    (against ? e.counter : e.evidence).flatMap((id) => {
      const cs = e.cites.map((c, i) => ({ c, page: pages.get(`${e.element_id}:${i}`) })).filter((x) => x.c.document_version_id === id && x.c.against === against);
      const out = cs.length > 0 ? cs.map((x) => source(id, x.page, x.c.quote, x.c.at)) : [source(id, undefined, null)];
      return out.filter((x) => x !== null);
    });
  const claims = issues.map((i): ProofClaim => {
    const no = `${i.type === "ours" ? "我方" : "对方"} ${i.order}`;
    return {
      no, issue_id: i.issue_id, type: i.type as "ours" | "opponent", text: i.text,
      source: source(i.document_version_id, pages.get(i.issue_id), i.quote),
      elements: elements.filter((e) => e.issue_id === i.issue_id).map((e, n): ProofElement => ({
        no: `${no}-${n + 1}`, element_id: e.element_id, text: e.text, burden: e.burden, basis: e.basis, state: e.state, state_label: ELEMENT_LABEL[e.state], gap: e.gap, rebut: e.rebut,
        facts: e.facts.flatMap((id) => facts.get(id) ?? []), evidence: hung(e, false), counter: hung(e, true),
      })),
    };
  });
  const used = new Set(elements.flatMap((e) => e.facts));
  return {
    claims,
    gaps: elements.filter(isGap).length,
    unanswered: elements.filter((e) => e.burden !== "them" && e.state !== "exempt" && e.counter.length > 0 && !e.rebut).length,
    facts: { total: rows.length, confirmed: rows.filter((f) => f.status === "confirmed").length },
    loose: rows.filter((f) => !used.has(f.fact_id)).flatMap((f) => facts.get(f.fact_id) ?? []),
  };
}
