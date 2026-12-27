/**
 * 分析台的接口（V55 06 §6，04 §3.4）：案件类型与后台读材料、证据与质证、要件与证明、事实的状态、下一步、风险评估。
 * 只做参数与返回形状；规则都在后台，界面照返回的画。
 */
import type { AiBlock } from "./lib/ai-block.ts";
import { invoke } from "./api.ts";
import type { IssueType } from "./api-casework.ts";

export type CrossKey = "authenticity" | "legality" | "relevance" | "purpose";
export type CrossChoice = "accept" | "dispute" | "unset";
export type Cross = Record<CrossKey, { choice: CrossChoice; note: string | null }>;
export type Party = "ours" | "theirs" | "court" | "unset";
export interface EvidenceRow {
  document_version_id: string;
  filename: string;
  party: Party;
  listed: boolean;
  purpose: string | null;
  original: "original" | "copy" | "unknown";
  nature: "first" | "derived" | "unknown";
  link: "direct" | "indirect" | "unknown";
  form: string | null;
  cross: Cross;
  ai: boolean;
  /** 谁提交的还没定时的建议（旧内核没有） */
  guess?: { role: "ours" | "theirs" | "reference" | "internal"; why: string };
  digest: { doc_type: string; gist: string; points: { text: string; quote: string | null; located: boolean; on: string | null }[]; unclear: string[]; partial: boolean; at: string } | null;
}
export type ElementState = "in_hand" | "contested" | "weak" | "none" | "exempt";
export type Burden = "us" | "them" | "unset";
/** 证据细到哪一句；页码由后台按引文算（V57 D-704） */
export interface ElementCite {
  document_version_id: string;
  against: boolean;
  quote: string | null;
  at: string | null;
}
export interface ElementRow {
  element_id: string;
  issue_id: string;
  order: number;
  text: string;
  burden: Burden;
  burden_note: string | null;
  basis: string | null;
  usual: string | null;
  evidence: string[];
  /** 反证、证据的哪一句、靠哪几条事实、怎么答（旧内核没有） */
  counter?: string[];
  cites?: ElementCite[];
  facts?: string[];
  rebut?: string | null;
  state: ElementState;
  gap: string | null;
  ai: boolean;
  from_list: boolean;
}
export type FactStance = "admitted" | "denied" | "silent" | "theirs" | "pending" | "exempt";
export interface FactAttr {
  stance: FactStance;
  why: string | null;
  ours: "accept" | "dispute" | null;
  client: boolean;
  issues: string[];
  ai: boolean;
}
export interface NextStep {
  key: string;
  text: string;
  issue_id: string | null;
  element_id: string | null;
  how: string | null;
}
export type RiskLevel = "favorable" | "uncertain" | "unfavorable";
export interface RiskRow {
  issue_id: string;
  level: RiskLevel;
  why: string;
  factors: string[];
  confirmed: boolean;
  client_text: string | null;
  by: string;
  by_name: string | null;
  at: string;
  ai: boolean;
}
export interface DeskIssue {
  issue_id: string;
  type: IssueType;
  order: number;
  text: string;
  choice: string;
}
export interface AnalysisView {
  /** 每份材料里已经列出几条事实（旧内核没有） */
  facts_from?: Record<string, number>;
  case: {
    case_type: string | null;
    case_type_label: string | null;
    guess: string | null;
    /** 建议从哪来：名称 / 材料开头的案由与标题（旧内核没有） */
    guess_from?: "name" | "material";
    /** 争议事项按名称或材料案由先用上的，不是律师选的 */
    auto?: boolean;
    read_ahead: boolean;
    read_ahead_by: "matter" | "default";
    has_pack: boolean;
    pack_reviewed_by: string | null;
    sensitive: boolean;
    firm_default: boolean;
  };
  case_types: Record<string, string>;
  evidence: EvidenceRow[];
  /** 标了“内部，不提交”的份数（旧内核没有） */
  internal?: number;
  unread: string[];
  no_text: string[];
  reading: string[];
  failed: Record<string, string>;
  /** failed 里因为姓名没核对的 */
  unsure?: string[];
  arranging: boolean;
  issues: DeskIssue[];
  focus: Record<string, string[]>;
  focus_guess: Record<string, string>;
  elements: ElementRow[];
  element_labels: Record<ElementState, string>;
  facts: Record<string, FactAttr>;
  fact_labels: Record<FactStance, string>;
  steps: NextStep[];
  cross_gaps: { filename: string; missing: string[] }[];
  risks: RiskRow[];
  risk_labels: Record<RiskLevel, string>;
  ai_block: AiBlock | null;
}
/** 证明链：请求或抗辩 → 要件 → 事实 → 证据与反证，每一级带编号与出处 */
export interface ProofSource {
  no: string;
  document_version_id: string;
  filename: string;
  party: Party;
  page: number | null;
  at: string | null;
  quote: string | null;
}
export interface ProofFact {
  no: string;
  fact_id: string;
  statement: string;
  on: string | null;
  confirmed: boolean;
  stance: string | null;
  source: ProofSource | null;
}
export interface ProofElement {
  no: string;
  element_id: string;
  text: string;
  burden: Burden;
  basis: string | null;
  state: ElementState;
  state_label: string;
  gap: string | null;
  rebut: string | null;
  facts: ProofFact[];
  evidence: ProofSource[];
  counter: ProofSource[];
}
export interface ProofMap {
  claims: { no: string; issue_id: string; type: "ours" | "opponent"; text: string; source: ProofSource | null; elements: ProofElement[] }[];
  gaps: number;
  unanswered: number;
  facts: { total: number; confirmed: number };
  loose: ProofFact[];
}
type V = Promise<AnalysisView>;
const at = <T>(m: string) => (matterId: string, p: Record<string, unknown> = {}): Promise<T> => invoke<T>(m, { matter_id: matterId, ...p });

// ── 图示：内核排好的场景（方块、连线、文字，单位磅），界面照画，存出来的演示稿也是同一份 ──
export type ChartKind = "timeline" | "proof";
export type Tone = "plain" | "ours" | "theirs" | "quiet" | "warn" | "bad" | "none";
export interface SceneText {
  text: string;
  lines: string[];
  size: number;
  bold?: boolean;
  tone?: Tone;
}
export interface SceneBox {
  kind: "box";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: Tone;
  dashed?: boolean;
  align?: "left" | "center";
  blocks: SceneText[];
  ref?: { fact_id?: string; document_version_id?: string; element_id?: string };
}
export type SceneItem =
  | SceneBox
  | { kind: "line"; points: { x: number; y: number }[]; tone: Tone; dashed?: boolean; arrow?: boolean; width?: number }
  | { kind: "dot"; x: number; y: number; r: number; tone: Tone };
export interface Scene {
  w: number;
  h: number;
  title: string;
  items: SceneItem[];
}
export interface ChartView {
  kind: ChartKind;
  title: string;
  scenes: Scene[];
  left_out: { undated: number; over: number };
}

export const analysis = {
  view: at<AnalysisView>("analysis.view"),
  proofMap: at<ProofMap>("analysis.proof_map"),
  setCase: (id: string, p: { case_type?: string | null; read_ahead?: boolean }): V => at<AnalysisView>("analysis.case")(id, p),
  read: (id: string, docs?: readonly string[]): V => at<AnalysisView>("analysis.read")(id, docs ? { document_version_ids: docs } : {}),
  stop: at<AnalysisView>("analysis.stop"),
  evidence: (id: string, p: Partial<Pick<EvidenceRow, "party" | "listed" | "purpose" | "original" | "nature" | "link" | "form" | "cross">> & { document_version_id: string }): V => at<AnalysisView>("analysis.evidence")(id, p),
  element: (id: string, p: Partial<Omit<ElementRow, "ai" | "order">>): V => at<AnalysisView>("analysis.element")(id, p),
  removeElement: (id: string, elementId: string): V => at<AnalysisView>("analysis.element_remove")(id, { element_id: elementId }),
  seed: (id: string, employerIsUs?: boolean): Promise<AnalysisView & { seeded: { added: number; unmatched: string[] } }> => at<AnalysisView & { seeded: { added: number; unmatched: string[] } }>("analysis.seed")(id, employerIsUs === undefined ? {} : { employer_is_us: employerIsUs }),
  arrange: at<AnalysisView & { arranged: { elements: number; added: number; facts: number } }>("analysis.arrange"),
  fact: (id: string, p: Partial<Omit<FactAttr, "ai">> & { fact_id: string }): V => at<AnalysisView>("analysis.fact")(id, p),
  addFact: (id: string, p: { statement: string; occurred_on?: string; document_version_id?: string; quote?: string }) => at<AnalysisView & { added: { fact_id: string; duplicate: boolean; located: boolean | null } }>("analysis.fact_add")(id, p),
  focus: (id: string, issueId: string, focus: readonly string[]): V => at<AnalysisView>("analysis.focus")(id, { issue_id: issueId, focus }),
  chart: (id: string, kind: ChartKind): Promise<ChartView> => at<ChartView>("analysis.chart")(id, { kind }),
  chartSave: (id: string, kind: ChartKind) => at<{ artifact_version_id: string; filename: string }>("analysis.chart_save")(id, { kind }),
  crossSheet: at<{ artifact_version_id: string; filename: string }>("analysis.cross_sheet"),
  assess: at<AnalysisView & { assessed: { written: number; dropped: number } }>("analysis.assess"),
  risk: (id: string, p: { issue_id: string; level?: RiskLevel; why?: string; factors?: string[]; client_text?: string | null; confirmed?: boolean }): V => at<AnalysisView>("analysis.risk")(id, p),
};
