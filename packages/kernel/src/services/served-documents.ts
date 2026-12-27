/**
 * 送达文书：是什么文书、哪一天收到，能推出哪些期限（V55 04 §3.6“送达文书流程”）。
 * 识别按标题与固定写法判，只给初始选项——送达日、送达对象、送达方式由律师确认，文书载明截止日的以载明为准。
 */
import { calcDeadline, type CalcDeadlineParams, type ProceduralPeriodType } from "../tools/tools/deadline.ts";
import { arbDeadline, arbPack } from "./arbitration-rules.ts";

export interface ServedInput {
  doc_type: string;
  served_on: string;
  /** 当事人在境内没有住所 */
  foreign?: boolean;
  /** 商事仲裁：机构参数包与程序 */
  institution?: string | null;
  simple?: boolean;
}

/** 由送达推出的一项期限。due 为 null 时要人工确定（原因在 notes）。 */
export interface DerivedDeadline {
  rule_kind: string;
  name: string;
  due: string | null;
  basis: string;
  steps: string[];
  notes: string[];
  /** 有两种算法的，说清给的是哪一种、另一种是哪天 */
  calc?: string;
  proc_key: string | null;
  /** 缺省要第二人独立确认；strict 的在团队事项里不能放宽 */
  confirm: "strict" | "default" | "none";
}

interface DocType {
  key: string;
  label: string;
  periods: readonly { type: ProceduralPeriodType; confirm: DerivedDeadline["confirm"]; proc?: string; name?: string }[];
  /** 文字里认出它的写法（只看标题与开头） */
  match: RegExp;
}

export const SERVED_DOCS: readonly DocType[] = [
  { key: "complaint", label: "起诉状副本 / 应诉通知书（一审）", match: /应诉通知书|民事起诉状|起诉状副本/, periods: [{ type: "defense_first_instance", confirm: "default" }, { type: "defense_first_instance", confirm: "default", proc: "jurisdiction", name: "管辖异议（答辩期内提出）" }] },
  { key: "judgment", label: "一审判决书", match: /民事判决书/, periods: [{ type: "appeal_judgment", confirm: "strict" }] },
  { key: "ruling_appealable", label: "可上诉的裁定（不予受理、管辖异议、驳回起诉）", match: /(?=[\s\S]*民事裁定书)(?=[\s\S]*(?:不予受理|管辖权?异议|管辖权?[^。]{0,12}异议|驳回[^。]{0,20}起诉))/, periods: [{ type: "appeal_ruling", confirm: "strict" }] },
  { key: "ruling_preservation", label: "保全、先予执行裁定", match: /(?=[\s\S]*裁定书)(?=[\s\S]*(?:保全|先予执行))/, periods: [{ type: "preservation_reconsideration", confirm: "default" }] },
  { key: "appeal", label: "上诉状副本", match: /民事上诉状|上诉状副本/, periods: [{ type: "defense_appeal", confirm: "default" }] },
  { key: "labor_application", label: "劳动仲裁申请书副本 / 应诉通知", match: /(?=[\s\S]*劳动)(?=[\s\S]*仲裁(?:申请书|应诉通知|委员会[\s\S]{0,80}应诉))/, periods: [{ type: "labor_arbitration_defense", confirm: "default" }] },
  { key: "labor_award", label: "劳动仲裁裁决书", match: /(?=[\s\S]*劳动)(?=[\s\S]*(?:仲裁)?裁决书)/, periods: [{ type: "labor_award_suit", confirm: "strict", name: "不服劳动仲裁裁决起诉期（劳动者，或非终局裁决的用人单位）" }, { type: "labor_award_setaside_employer", confirm: "strict" }] },
  { key: "arb_notice", label: "商事仲裁的仲裁通知 / 答辩通知", match: /仲裁通知|答辩通知/, periods: [] },
  { key: "arb_award", label: "商事仲裁裁决书", match: /裁\s*决\s*书/, periods: [{ type: "arbitration_award_setaside", confirm: "strict" }] },
  { key: "payment_order", label: "支付令", match: /支付令/, periods: [{ type: "payment_order_objection", confirm: "default" }] },
  { key: "enforcement_ruling", label: "执行行为异议裁定", match: /(?=[\s\S]*执行裁定书)(?=[\s\S]*利害关系人)/, periods: [{ type: "enforcement_objection_review", confirm: "default" }] },
  { key: "third_party_ruling", label: "案外人异议裁定", match: /(?=[\s\S]*执行裁定书)(?=[\s\S]*案外人)/, periods: [{ type: "third_party_objection_suit", confirm: "default" }] },
  // V57 D-711：行政机关来文。询问通知书、责令改正这类由文书自己写期限的，按“其他文书”登记载明的日子
  { key: "penalty_notice", label: "行政处罚事先告知书 / 听证告知书", match: /处罚[^\n]{0,8}告知书|听证[^\n]{0,4}告知书/, periods: [{ type: "penalty_hearing_request", confirm: "strict" }] },
  { key: "penalty_decision", label: "行政处罚决定书", match: /处罚决定书/, periods: [{ type: "penalty_fine_payment", confirm: "default" }, { type: "admin_reconsideration", confirm: "strict" }, { type: "admin_suit", confirm: "strict" }] },
  { key: "reconsideration_decision", label: "行政复议决定书（含不予受理、驳回申请）", match: /行政复议决定书|不予受理行政复议|驳回行政复议/, periods: [{ type: "admin_suit_after_reconsideration", confirm: "strict" }] },
  { key: "other", label: "其他文书（按载明的期限登记）", match: /$^/, periods: [] },
];
export const servedDoc = (key: string): DocType | null => SERVED_DOCS.find((d) => d.key === key) ?? null;
/** 先登记、送达方式以后补：一键登记算出来的期限时用。 */
export const HOW_UNKNOWN = "方式待补";
export const SERVED_HOW: readonly string[] = ["直接送达", "留置送达", "电子送达", "邮寄送达", "公告送达", "委托或转交送达", "向代理人送达", HOW_UNKNOWN];

const UNCOVERED = "这家机构的规则没有收录：请按该机构现行规则人工确定答辩、反请求与选定仲裁员的期限";

/** 管辖异议在答辩期内提出（V56 产品评审 P2-2：原来只引答辩期那一款，管辖异议本身的依据要另引）。 */
const JURISDICTION_BASIS = "《中华人民共和国民事诉讼法》第一百三十条第一款";

/** 劳动仲裁的管辖异议、反申请要在答辩期内提（《劳动人事争议仲裁办案规则》第十条、第三十六条）：没有单列一行，跟着答辩期走。 */
const WITHIN_DEFENSE: Readonly<Record<string, string>> = { jurisdiction: "labor_arbitration_defense", counterclaim: "labor_arbitration_defense" };
/** 一件程序性事项对应哪一项期限：有单列的用单列的，没有的看它跟着谁走。 */
export function procDeadline<T extends { proc_key: string | null; rule_kind?: string | null }>(xs: readonly T[], key: string | null): T | undefined {
  return key === null ? undefined : (xs.find((x) => x.proc_key === key) ?? xs.find((x) => WITHIN_DEFENSE[key] !== undefined && x.rule_kind === WITHIN_DEFENSE[key]));
}
const PROC_KEYS: readonly string[] = ["jurisdiction", "counterclaim", "arbitrator"];
/** 收到这份文书之后，各程序性事项最晚哪天提。 */
export function procDues(i: ServedInput): { proc_key: string; name: string; due: string }[] {
  const all = deriveDeadlines(i);
  return PROC_KEYS.flatMap((k) => ((d) => (d?.due ? [{ proc_key: k, name: d.name, due: d.due }] : []))(procDeadline(all, k)));
}

export function deriveDeadlines(i: ServedInput): DerivedDeadline[] {
  const d = servedDoc(i.doc_type);
  if (!d) return [];
  if (i.doc_type === "arb_notice") {
    const pack = arbPack(i.institution);
    if (!pack) return [{ rule_kind: "arb:manual", name: "仲裁答辩、反请求与选定仲裁员期限", due: null, basis: "", steps: [], notes: [UNCOVERED], proc_key: null, confirm: "default" }];
    return (i.simple ? pack.simple : pack.ordinary).map((p) => {
      const c = arbDeadline(i.served_on, p.days);
      const shared = p.start_means.includes("最后一方") || p.start_means.startsWith("被申请人");
      return { rule_kind: `arb:${pack.id}:${i.simple ? "s" : "o"}:${p.key}`, name: p.label, due: c.due, basis: `${pack.name}${pack.rules}${p.basis}、${pack.period_basis}`, steps: c.steps, notes: [...c.warnings, ...(shared ? [`这一期限自${p.start_means}起算：各方收到日不同的，以规则写明的那一日为准`] : []), ...(p.key === "defense" ? [`管辖权异议：${pack.objection}`, ...pack.notes] : [])], proc_key: p.proc_key ?? null, confirm: p.key === "defense" || p.key === "arbitrator" || p.key === "sole" ? "default" : "none" };
    });
  }
  return d.periods.map((p) => {
    const cn = (t: string): string => `${Number(t.slice(5, 7))} 月 ${Number(t.slice(8, 10))} 日`;
    const params: CalcDeadlineParams = { type: p.type, start: i.served_on, ...(i.foreign ? { foreign_domicile: true } : {}) };
    const r = calcDeadline(params);
    return { rule_kind: p.proc ? `${p.type}:${p.proc}` : p.type, name: p.name ?? r.procedural!.label, due: r.deadline, basis: [...r.procedural!.basis.map((b) => `《${b.law}》${b.article}`), ...(p.proc === "jurisdiction" ? [JURISDICTION_BASIS] : [])].join("、"), steps: r.steps, notes: r.warnings, ...(r.alt_deadline?.deadline && r.alt_deadline.deadline !== r.deadline ? { calc: r.rule === "workday" ? `按工作日算（法定）；稳妥起见 ${cn(r.alt_deadline.deadline)}前交，那是按自然日算的` : `按自然日算，取早的；按工作日算是 ${cn(r.alt_deadline.deadline)}` } : {}), proc_key: p.proc ?? null, confirm: p.confirm };
  });
}

export interface ServedGuess {
  doc_type: string;
  case_no: string | null;
  /** 文书载明的期限：举证期限、开庭时间、答辩期限 */
  stated: { name: string; date: string | null; /** 开庭写明几点的 */ time?: string; text: string }[];
}

const cnDate = (t: string): string | null => {
  const m = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(t);
  return m ? `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}` : null;
};

/** “2027年1月14日上午9时30分”里的几点几分；没写返回 null。 */
const cnTime = (t: string): string | null => {
  const m = /日[^0-9]{0,6}?(上午|下午|晚上)?\s*(\d{1,2})\s*(?:[时点]\s*(?:(\d{1,2})\s*分|(半))?|[:：]\s*(\d{2}))/.exec(t);
  if (!m) return null;
  const h = Number(m[2]) + (m[1] && m[1] !== "上午" && Number(m[2]) < 12 ? 12 : 0);
  const min = Number(m[3] ?? m[5] ?? (m[4] ? 30 : 0));
  return h < 24 && min < 60 ? `${h}:${String(min).padStart(2, "0")}` : null;
};

const OWN_FILING: Readonly<Record<string, RegExp>> = { complaint: /(?:^|\n)\s*(?:原\s*告|起诉人)[^：:\n]{0,16}[：:]?\s*([^\n]{0,60})/, appeal: /(?:^|\n)\s*上诉人[^：:\n]{0,16}[：:]?\s*([^\n]{0,60})/, labor_application: /(?:^|\n)\s*申请人[^：:\n]{0,16}[：:]?\s*([^\n]{0,60})/ };
/** 首部写着我方是起诉、上诉、申请的那一方：这是我方自己交出去的文书，不是收到的。 */
export function isOwnFiling(docType: string, text: string, ours: readonly string[]): boolean {
  const who = OWN_FILING[docType]?.exec(text.slice(0, 2000))?.[1] ?? "";
  return ours.some((n) => n.length >= 2 && who.includes(n));
}

/** 认送达文书；认不出返回 null。 */
export function guessServed(filename: string, text: string): ServedGuess | null {
  const head = `${filename}\n${text.slice(0, 1200)}`.replace(/[ \t　]+/g, "");
  // 我方自己写的答辩状、代理词里也会出现“起诉状”三个字：标题不是送达文书的不认
  if (/^(?:[^\n]*\n)?[^\n]{0,12}(?:答辩状|代理词|质证意见|委托代理合同|律师函|陈述申辩|听证申请|复议申请书|行政起诉状)/.test(head)) return null;
  const order = ["reconsideration_decision", "penalty_notice", "penalty_decision", "payment_order", "labor_application", "labor_award", "enforcement_ruling", "third_party_ruling", "ruling_appealable", "ruling_preservation", "appeal", "judgment", "complaint", "arb_notice", "arb_award"];
  const hit = order.map((k) => servedDoc(k)!).find((d) => d.match.test(head));
  const stated: ServedGuess["stated"] = [];
  for (const s of text.split(/[。；\n]/).slice(0, 400)) {
    // “你方应当在收到本通知书后三十日内向本院提交证据”没写“举证期限”四个字，也是
    const name = /举证期限/.test(s) || /日内[^，,]{0,16}(?:提交|提供|举示)[^，,]{0,8}证据/.test(s) ? "举证期限" : /开庭|庭审/.test(s) && /定于|时间|于\s*\d{4}/.test(s) ? "开庭" : null;
    if (!name || stated.some((x) => x.name === name && x.date)) continue;
    const date = cnDate(s);
    if (date || (name === "举证期限" && /(?:\d|[一二三四五六七八九十])\s*日/.test(s))) stated.push({ name, date, ...((t) => (t ? { time: t } : {}))(name === "开庭" && date ? cnTime(s) : null), text: s.trim().slice(0, 120) });
  }
  if (!hit && stated.length === 0) return null;
  const no = /[（(]\s*\d{4}\s*[）)][^\s，。；]{2,24}?号/.exec(head);
  return { doc_type: hit?.key ?? "other", case_no: no ? no[0] : null, stated };
}
