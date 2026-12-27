/**
 * 争点与回应方式（V55 B2a；04 §3.4，06 §4.2、§4.2b）。
 *
 * - AI 列、律师定：助手用 issues.submit 列出对方的主张与依据；每一项怎么回应由律师决定，写成本人签名的记录。
 * - AI 只可以对“否认”“不知情”给建议。认为应当承认的、主张的是我方自己的行为的（不建议“不知情”）、我方书证能证实该事实的（不建议“否认”），
 *   一律不给建议，标“需要你定”——由内核按提交的标记去掉，不靠提示词。
 * - 没定的项不写实质内容：起草工具收到标着〖回应 N〗的段落，第 N 项还没定就换成占位，不管助手写了什么。
 * - 项号一经列出不变：稿中占位、签发页、对照视图都按它指。
 */
import { DomainError, newId } from "@zr-legal/domain";
import { activeInstructions, listIssues, oursForModel, oursProblems, withoutUnseen, type IssueView } from "./matter-record.ts";
import { ownRecords, type OwnRecord } from "./own-record-check.ts";
import type { FlowDeps } from "./review-flow.ts";
import { ledgerAnswers } from "./run-answers.ts";
import { ISSUE_CHOICES, latestBySubject, listRecords, writeRecord, type IssueType } from "./work-records.ts";

export type Track = "litigation" | "arbitration" | "labor";
export const TRACKS: readonly Track[] = ["litigation", "arbitration", "labor"];

export interface ProcDef {
  key: string;
  title: string;
  /** 提出的最后时点 */
  last: string;
  /** 从哪里来：calc 期限工具算得出；doc 文书载明、律师录入；hearing 挂在开庭日上 */
  due: "calc" | "doc" | "hearing" | "none";
  consequence: string;
  /** 签发答辩状、仲裁答辩书时不能停在待定 */
  must: boolean;
  /** 可以选“这份文书里不提，开庭前再定” */
  later: boolean;
}

export const PROCEDURAL: Readonly<Record<Track, readonly ProcDef[]>> = {
  litigation: [
    { key: "jurisdiction", title: "管辖异议", last: "提交答辩状期间", due: "calc", consequence: "答辩期内不提并应诉答辩的，视为受诉法院有管辖权（专属管辖、级别管辖除外）", must: true, later: false },
    { key: "arb_agreement", title: "仲裁协议异议", last: "首次开庭前", due: "hearing", consequence: "首次开庭前不提，视为放弃仲裁协议，法院继续审理", must: true, later: true },
    { key: "limitation", title: "诉讼时效抗辩", last: "一审法庭辩论终结前", due: "hearing", consequence: "一审不提，二审原则上不再支持；法院不会主动释明", must: true, later: true },
    { key: "counterclaim", title: "反诉", last: "一审法庭辩论终结前", due: "hearing", consequence: "之后只能另行起诉", must: true, later: true },
    { key: "add_party", title: "追加当事人", last: "一审法庭辩论终结前", due: "hearing", consequence: "遗漏必要共同诉讼人的，判决可能被发回重审", must: false, later: true },
    { key: "appraisal", title: "鉴定申请", last: "举证期限届满前", due: "doc", consequence: "逾期不申请、不预交费用或拒不提供材料，致使待证事实无法查明的，承担举证不能的后果", must: false, later: false },
    { key: "investigate", title: "调查取证申请", last: "举证期限届满前", due: "doc", consequence: "逾期法院可以不准许", must: false, later: false },
    { key: "witness", title: "证人出庭申请", last: "举证期限届满前", due: "doc", consequence: "没有经申请或通知的证人不得出庭作证（双方同意并经法院准许的除外）", must: false, later: false },
    { key: "preservation", title: "保全", last: "随时", due: "none", consequence: "财产可能在判决前转移", must: false, later: true },
  ],
  arbitration: [
    { key: "arb_validity", title: "仲裁协议效力异议", last: "仲裁庭首次开庭前", due: "hearing", consequence: "首次开庭前不提，之后不能再以仲裁协议无效为由申请撤销或不予执行", must: true, later: false },
    { key: "arbitrator", title: "选定仲裁员", last: "仲裁规则规定的期限内", due: "doc", consequence: "逾期由仲裁机构主任指定", must: true, later: false },
    { key: "limitation", title: "仲裁时效抗辩", last: "仲裁庭辩论终结前", due: "hearing", consequence: "仲裁庭一般不主动适用时效", must: true, later: true },
    { key: "counterclaim", title: "反请求", last: "仲裁规则规定的期限内", due: "doc", consequence: "逾期是否受理由仲裁庭决定", must: true, later: true },
    { key: "appraisal", title: "鉴定申请", last: "仲裁庭指定的举证期限内", due: "doc", consequence: "逾期仲裁庭可以不接受", must: false, later: false },
    { key: "witness", title: "证人出庭申请", last: "仲裁庭指定的期限内", due: "doc", consequence: "逾期仲裁庭可以不准许", must: false, later: false },
    { key: "preservation", title: "保全", last: "随时", due: "none", consequence: "财产可能在裁决前转移", must: false, later: true },
  ],
  // 劳动仲裁不以仲裁协议为前提，仲裁庭由仲裁委员会组成，没有“仲裁协议效力”“选定仲裁员”；管辖异议、反申请都在答辩期内（办案规则第十条、第三十六条）
  labor: [
    { key: "jurisdiction", title: "管辖异议", last: "答辩期满前（书面）", due: "calc", consequence: "逾期提出的，不影响仲裁程序进行", must: true, later: false },
    { key: "limitation", title: "仲裁时效抗辩", last: "仲裁庭辩论终结前", due: "hearing", consequence: "仲裁委员会一般不主动适用时效；仲裁阶段不提，到诉讼阶段再提可能不被支持", must: true, later: true },
    { key: "counterclaim", title: "反申请", last: "答辩期间", due: "calc", consequence: "答辩期满后提出的，应当另行申请仲裁", must: true, later: false },
    { key: "add_party", title: "追加当事人、第三人", last: "开庭审理前", due: "none", consequence: "劳务派遣单位、用工单位或者有利害关系的第三人没有参加的，裁决难以约束他们", must: false, later: true },
    { key: "appraisal", title: "鉴定申请", last: "仲裁委员会指定的举证期限内", due: "doc", consequence: "逾期不申请，致使待证事实无法查明的，承担举证不能的后果", must: false, later: false },
    { key: "investigate", title: "调取证据申请", last: "举证期限届满前", due: "doc", consequence: "自己取不到的证据（考勤、社保、工资发放记录等）逾期申请可能不被准许", must: false, later: false },
    { key: "witness", title: "证人出庭申请", last: "仲裁委员会指定的期限内", due: "doc", consequence: "逾期仲裁庭可以不准许", must: false, later: false },
  ],
};
/** 不提的理由：对着这一件事给（V56 第七轮界面评审 R9：管辖异议下面摆着“时效未届满”）；后两条哪一件都用得上。 */
const WAIVE_COMMON: readonly string[] = ["策略上不提", "已与客户确认"];
const WAIVE_BY_KEY: Readonly<Record<string, readonly string[]>> = {
  jurisdiction: ["管辖没有问题", "移送对客户没有好处"],
  arb_agreement: ["没有仲裁协议", "愿意由法院审理"],
  arb_validity: ["仲裁协议有效", "愿意由仲裁庭审理"],
  arbitrator: ["由仲裁机构指定"],
  limitation: ["时效未届满", "对方有时效中断的材料"],
  counterclaim: ["没有可以反过来主张的", "另行处理"],
  add_party: ["没有需要追加的人"],
  appraisal: ["没有需要鉴定的问题", "现有证据够用"],
  investigate: ["现有证据够用"],
  witness: ["没有合适的证人", "现有证据够用"],
  preservation: ["暂无转移财产的迹象", "保全费用与担保不划算"],
};
export const waiveReasons = (key: string | null): readonly string[] => [...(WAIVE_BY_KEY[key ?? ""] ?? []), ...WAIVE_COMMON];
export const procDef = (track: string | null, key: string | null): ProcDef | null => PROCEDURAL[track === "arbitration" || track === "labor" ? track : "litigation"].find((p) => p.key === key) ?? null;

const PROC_WORD: Readonly<Record<string, string>> = { jurisdiction: "管辖(?:权)?(?:的)?(?:异议)?", arb_agreement: "仲裁协议(?:的)?异议", arb_validity: "仲裁协议(?:的)?效力(?:异议)?", limitation: "(?:诉讼|仲裁)?时效(?:抗辩)?", counterclaim: "(?:反诉|反请求|反申请)", appraisal: "鉴定", investigate: "调(?:查|取)(?:取证|证据)", witness: "证人出庭", preservation: "(?:财产)?保全", add_party: "追加(?:当事人|被告|第三人)" };
/**
 * 律师在交代里已经说过提不提的程序事项（V56 第五轮界面评审 P18：追问里写了“管辖异议不提，不反诉”，争点页还说“还没定提不提”）。
 * 只认说得明白的，替他列出来，点一下才算定；不自动定。纯函数。
 */
export function saidOnProc(texts: readonly string[], key: string | null): { choice: "waive" | "raise"; quote: string } | null {
  const w = key ? PROC_WORD[key] : undefined;
  if (!w) return null;
  const no = "(?:不|不需要|没必要|没有必要|不用|不要|不必|不再|不打算|不准备|暂不|就不|先不)";
  const waive = new RegExp(`${no}(?:提起?|提出|申请|主张|做)?(?:了)?${w}|${w}[^，。；！？\\n]{0,6}${no}(?:提|用|要|申请|主张|做|打算)|(?:放弃|算了)[^，。；]{0,4}${w}|${w}(?:就)?(?:放弃|算了)`);
  const raise = new RegExp(`(?<![不没未别无]|不需|没必|有必)(?:要|需要|准备|决定|一并|同时)(?:提起?|提出|申请)?${w}|(?:提起|提出|(?<![不没未别])提|^申请)${w}|${w}：(?:提|申请)|${w}[^，。；！？\\n]{0,4}(?:要提|得提|一定要)`);
  for (const t of texts)
    for (const s of t.split(/(?<=[。；！？\n])/)) {
      if (/[？?]\s*$|是否|要不要|能不能|提不提|可不可以|有没有必要/.test(s)) continue;
      // 说的是已经做过的事、什么时候再定、嫌贵，不是在说提不提（“提过了，被驳回”“提交答辩状前再说”“申请费太高，先不做”，D-592）
      if (/提(?:起|出|交)?过(?:了)?|已经?(?:提|被)|被驳回|再(?:说|定|看|议)|先(?:看|问|等)|看情况|没想好/.test(s)) continue;
      const said = waive.test(s) ? ("waive" as const) : raise.test(s) ? ("raise" as const) : null;
      if (!said) continue;
      const re = said === "waive" ? waive : raise;
      // 引他那半句就够，不整段搬过来
      const part = s.split(/[，,：:]/).find((x) => re.test(x)) ?? s;
      return { choice: said, quote: part.trim().replace(/[。；！]+$/, "").slice(0, 60) };
    }
  return null;
}
/** 一条作答写成一句能单独读懂的话：只答“不提”“提”的，把问的是哪一件补在前面。纯函数。 */
export function answerAsWords(line: string): string[] {
  const m = /^问：([\s\S]*?)　答：([\s\S]*)$/.exec(line);
  if (!m) return [];
  const said = m[2]!.trim();
  const asked = Object.values(PROC_WORD).flatMap((w) => new RegExp(w).exec(m[1]!)?.[0] ?? []);
  return [asked.length === 1 && /^(?:不|先不|暂不|就不|不用|不需要|不要|不必)?(?:提(?!交|过)|申请(?!费|书|表)|主张)/.test(said) && !new RegExp(asked[0]!).test(said) ? `${asked[0]}：${said}` : said];
}
/** 律师对这件事说过的话：本案指示在前，然后是各次追问里写的（新的在前）；套技能时系统拼的任务说明不算。 */
export function lawyerWordsOf(deps: FlowDeps, matterId: string): string[] {
  const goals = deps.db
    .all<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE matter_id = ? ORDER BY created_at DESC LIMIT 40`, [matterId])
    .flatMap((r) => {
      try {
        const x = JSON.parse(r.s ?? "{}") as { goal?: unknown; followup_of?: unknown; review_apply?: unknown; resume?: unknown; skill?: unknown };
        return typeof x.goal === "string" && !x.review_apply && !x.resume && (x.followup_of || !x.skill) ? [x.goal] : [];
      } catch {
        return [];
      }
    });
  // 提问卡里答的也是他说的（V56 第六轮界面评审 Q14：选了“提管辖异议并另出申请书”，争点页还说没定）
  const answers = ledgerAnswers(deps.db, deps.db.all<{ run_id: string }>(`SELECT run_id FROM runs WHERE matter_id = ? ORDER BY created_at DESC LIMIT 40`, [matterId]).map((r) => r.run_id))
    .reverse()
    .flatMap(answerAsWords)
    .filter((t) => !/〔[^〕]*〕/.test(t));
  return [...activeInstructions(deps, matterId).map((i) => i.text).reverse(), ...answers, ...goals];
}

export interface SubmitInput {
  doc_kind?: unknown;
  opponent?: unknown;
  ours?: unknown;
  procedural_hints?: unknown;
}

const s = (v: unknown, n: number): string => (typeof v === "string" ? [...v.trim()].slice(0, n).join("") : "");
const norm = (t: string): string => t.replace(/[\s，。、；：,.;:“”"'（）()]/g, "");

export interface IssueSubmitDeps extends FlowDeps {
  /** 助手写的代号还原成真名再存（记录随事项同步，各台电脑代号表可能差几个名字） */
  restore: (matterId: string, text: string) => string;
  /** 材料最新解析文字（核对引文用）；不是本事项的返回 null */
  materialText: (matterId: string, documentVersionId: string) => string | null;
}

/**
 * 按文书名称判程序。名称里有“仲裁”不等于在仲裁：不服仲裁裁决起诉的答辩状、申请撤销裁决、申请确认仲裁协议效力，都在法院。
 * 劳动仲裁单独一类：名称只写“仲裁答辩书”时，看对方主张里有没有劳动争议才有的事项。
 */
export function trackOf(docKind: string, claims = ""): Track {
  if (!/仲裁/.test(docKind) || /民事|行政|诉讼|起诉|上诉|法院|不服|撤销|确认仲裁协议|[一二]审|再审|仲裁前置/.test(docKind)) return "litigation";
  return /劳动|人事争议|工伤/.test(docKind) || /劳动(?:合同|关系|报酬|争议|者)|用人单位|用工单位|加班费|双倍工资|二倍工资|竞业限制|工伤/.test(claims) ? "labor" : "arbitration";
}

/** 只有被诉、被申请一方才提得出来的事项：我方是原告、申请人时列出来只会让律师白写“不提”的理由。 */
const RESPONDENT_ONLY: ReadonlySet<string> = new Set(["jurisdiction", "arb_agreement", "arb_validity", "limitation", "counterclaim"]);
/** 我方是不是发起程序的一方。写反诉、反请求的答辩时我方就是被诉一方；二审地位看不出一审谁告谁，照列全。 */
export function claimantSide(stance: string, docKind = ""): boolean {
  if (/反诉|反请求|反申请|被反诉/.test(stance + docKind) || /上诉|再审/.test(stance)) return false;
  if (/被告|被申请人|被申诉人/.test(stance)) return false;
  // 立场栏写的是“转让方、出借人”，写的是起诉状：是我方起诉（第十一轮界面评审 V6：起诉一方还逐项问要不要提管辖异议）
  return /原告|(?<!被)申请人|(?<!被)申诉人/.test(stance) || (/起诉状|诉状|仲裁申请书|pleading|arbitration-app/.test(docKind) && !/答辩|defense/.test(docKind));
}

/** 开完庭还来得及提的：辩论终结前都能提的几项，和随时能提的保全。其余的期限在开庭前就过了。 */
const AFTER_OPENING: ReadonlySet<string> = new Set(["limitation", "counterclaim", "add_party", "preservation"]);
/**
 * 材料里的庭审笔录说明庭开到了哪一步（V56 K 组评分：案子已经休庭等代理词，争点页还列着管辖、反诉、鉴定等 12 项让律师逐项选“不提”）。
 * none 没开庭；opened 开过庭；closed 辩论也结束了。劳动仲裁的笔录说明不了后来的诉讼。纯函数。
 */
export function hearingReached(docs: readonly { filename: string; text: string }[], track: Track): "none" | "opened" | "closed" {
  let r: "none" | "opened" | "closed" = "none";
  for (const d of docs) {
    const both = `${d.filename.replace(/\s+/g, "")}\n${d.text.slice(0, 260).replace(/\s+/g, "")}`;
    if (!/(?:庭审|开庭|审理)笔录/.test(both) || /类案|案例|参考|范本|模板|样本/.test(d.filename)) continue;
    if (track === "litigation" && /仲裁(?:委员会|庭|院|中心)|劳人仲|仲裁(?:庭审|开庭)笔录/.test(both)) continue;
    if (/辩论终结|辩论(?:阶段)?结束|最后陈述|(?:提交|递交)[^。；\n]{0,12}(?:书面)?代理(?:意见|词)/.test(d.text)) return "closed";
    r = "opened";
  }
  return r;
}
/** 本事项的材料正文（最近 60 份），只在本机看有没有争议解决条款 */
const matterTexts = (deps: IssueSubmitDeps, matterId: string): string[] =>
  deps.db.all<{ id: string }>(`SELECT document_version_id AS id FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL ORDER BY created_at DESC LIMIT 60`, [matterId]).map((d) => deps.materialText(matterId, d.id) ?? "");
/** 本事项的材料里庭开到了哪一步：只读名称像笔录的那几份。 */
function reachedOf(deps: IssueSubmitDeps, matterId: string, track: Track): "none" | "opened" | "closed" {
  const docs = deps.db.all<{ id: string; filename: string }>(`SELECT document_version_id AS id, filename FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL AND filename LIKE '%笔录%' ORDER BY created_at DESC LIMIT 10`, [matterId]);
  return hearingReached(docs.map((d) => ({ filename: d.filename, text: deps.materialText(matterId, d.id) ?? "" })), track);
}

/**
 * 合同已经约定由法院管辖、材料里没有一处仲裁条款：诉讼里不用再问要不要提仲裁协议异议（V56 第六轮界面评审：让律师为没有的条款写“不提”的理由）。
 * 没看到争议解决条款、或者哪一份提到仲裁协议的，照常列。纯函数。
 */
export function courtOnly(texts: readonly string[]): boolean {
  const flat = texts.map((t) => t.replace(/\s+/g, ""));
  if (flat.some((t) => /(?:提交|申请|提请|向|由)[^。；]{0,40}仲裁(?:委员会|院|中心|机构)?|仲裁(?:协议|条款|裁决|解决)|[一-龥]仲(?:委|院|规则)|仲裁规则/.test(t))) return false;
  return flat.some((t) => /(?:争议|纠纷|协商不成)[^。；]{0,60}(?:向|由|提交)[^。；]{0,30}人民法院[^。；]{0,12}(?:起诉|诉讼|管辖|解决|裁判)/.test(t));
}

/** 按程序把程序性事项列全（已有的不重复列）。claimant：我方发起的程序，不列只有对方才提得出的；reached：庭开到哪一步，来不及提的不列。 */
export function seedProcedural(deps: FlowDeps, matterId: string, userId: string, track: Track, claimant = false, reached: "none" | "opened" | "closed" = "none", noArbitration = false): number {
  const have = new Set(listIssues(deps, matterId).filter((i) => i.type === "procedural").map((i) => `${i.track}|${i.proc_key}`));
  let n = 0;
  PROCEDURAL[track].forEach((p, i) => {
    if (have.has(`${track}|${p.key}`) || (claimant && RESPONDENT_ONLY.has(p.key)) || (noArbitration && p.key === "arb_agreement")) return;
    if (reached === "closed" ? p.key !== "preservation" : reached === "opened" && !AFTER_OPENING.has(p.key)) return;
    writeRecord(deps, { matterId, kind: "issue.set", subjectId: newId("workItem"), author: userId, body: { type: "procedural", order: i + 1, text: p.title, proc_key: p.key, track, last_point: p.last, ai: true } });
    n++;
  });
  return n;
}

/**
 * 这句主张里有没有我方（或双方）：有的就是我方自己亲历的事，知不知情当事人心里清楚，不能建议答“不知情”。
 * 不靠模型自报——真实模型跑分里 130 项有 5 项没标 own_act（对方发给我方的函、到我方看房、双方认识多久）。宁可多交律师定。
 */
export function involvesUs(claim: string, stance: string, client: string | null, track: Track = "litigation"): boolean {
  if (/双方|原、?被告|各方|彼此|共同/.test(claim)) return true;
  if (client && client.length >= 2 && claim.includes(client)) return true;
  // 劳动争议里我方是用人单位：劳动者的主管、同事、入离职、签署、考勤与工资，单位自己都知道
  if (track === "labor" && /主管|领导|同事|同部门|考核|入职|在职|岗位|签署|签订|加班|考勤|出勤|上班|请假|旷工|工资|奖金|社会?保/.test(claim) && !/^(?:原告|申请人|上诉人)|劳动者/.test(stance)) return true;
  const defending = /被告|被申请人|被上诉人|被申诉人|答辩/.test(stance);
  return defending ? /被告(?!人)|被申请人|被上诉人|答辩人/.test(claim) : /原告|申请|上诉|申诉/.test(stance) ? /原告|(?<!被)申请人|(?<!被)上诉人/.test(claim) : false;
}

/** 对方主张里的这件事，我方自己的材料有没有同一天的记录：issue_id → 哪份、哪句。有记录的答“不知情”站不住。 */
export function ownRecordsOfIssues(deps: FlowDeps, matterId: string, issues: readonly IssueView[]): Map<string, OwnRecord> {
  const opp = issues.filter((i) => i.type === "opponent");
  const theirs = new Set(opp.flatMap((i) => (i.document_version_id ? [i.document_version_id] : [])));
  return ownRecords(deps.db, matterId, opp.map((i) => ({ id: i.issue_id, text: i.text })), theirs);
}

/**
 * 助手列出对方主张（issues.submit）。同一句主张不重复列；已有项号不变、新的接在后面。律师改过的文字与已作的决定不动。
 * 返回每项的项号与状态，助手据此在起草时标〖回应 N〗。
 */
export function submitIssues(deps: IssueSubmitDeps, at: { matterId: string; userId: string; /** 这次不能给 AI 看的材料：交回的清单里不带据它列的内容 */ hide?: ReadonlySet<string> }, input: SubmitInput): { opponent: { no: number; text: string; status: string }[]; notes: string[]; note: string } {
  const list = Array.isArray(input.opponent) ? (input.opponent as Record<string, unknown>[]) : [];
  if (list.length === 0) throw new DomainError("validation", "opponent 不能为空：把对方的诉讼请求与事实主张逐项列出", 422);
  if (list.length > 60) throw new DomainError("validation", "一次至多列 60 项；同一事实的几句话合成一项", 422);
  const track = trackOf(s(input.doc_kind, 60), list.map((x) => s(x.claim, 400)).join("\n"));
  const notes: string[] = [];
  const us = deps.db.get<{ stance: string | null; client_name: string | null }>(`SELECT stance, client_name FROM matters WHERE matter_id = ?`, [at.matterId]);
  const cur = listIssues(deps, at.matterId).filter((i) => i.type === "opponent");
  const seen = new Map(cur.map((i) => [norm(i.text), i]));
  let next = cur.reduce((m, i) => Math.max(m, i.order), 0);
  const real = (t: string): string => deps.restore(at.matterId, t);
  /** 依据只认本事项的材料；摘句在原文里对不上的留空 */
  const evidenceOf = (v: unknown): { document_version_id: string | null; quote: string | null; note: string | null }[] =>
    (Array.isArray(v) ? (v as Record<string, unknown>[]) : []).slice(0, 12).flatMap((e) => {
      const id = s(e.document_version_id, 80) || null;
      const t = id ? deps.materialText(at.matterId, id) : null;
      if (id && t === null) return [];
      const q = real(s(e.quote, 600)) || null;
      return [{ document_version_id: id, quote: q && t !== null && !norm(t).includes(norm(q)) ? null : q, note: real(s(e.note, 600)) || null }];
    });
  const told = ownRecords(
    deps.db,
    at.matterId,
    list.flatMap((x, k) => (x.advice === "unknown" ? [{ id: String(k), text: real(s(x.claim, 2000)) }] : [])),
    new Set(list.flatMap((x) => (s(x.document_version_id, 80) ? [s(x.document_version_id, 80)] : []))),
  );
  list.forEach((x, k) => {
    const text = real(s(x.claim, 2000));
    if (!text) throw new DomainError("validation", `第 ${k + 1} 项缺少 claim`, 422);
    if (seen.has(norm(text))) return;
    const doc = s(x.document_version_id, 80) || null;
    const body = doc ? deps.materialText(at.matterId, doc) : null;
    if (doc && body === null) throw new DomainError("validation", `第 ${k + 1} 项的 document_version_id 不是本事项的材料`, 422);
    let quote: string | null = real(s(x.quote, 1000)) || null;
    if (quote && body !== null && !norm(body).includes(norm(quote))) {
      notes.push(`第 ${k + 1} 项的 quote 在对方文书里找不到原句，没有保存`);
      quote = null;
    }
    const evidence = evidenceOf(x.evidence);
    // 建议的两条排除规则：由标记决定去留，助手写了也不显示
    let advice: "deny" | "unknown" | null = x.advice === "deny" ? "deny" : x.advice === "unknown" ? "unknown" : null;
    if (advice === "unknown" && (x.own_act === true || involvesUs(text, us?.stance ?? "", us?.client_name ?? null, track) || told.has(String(k)))) advice = null;
    if (advice === "deny" && x.proved_by_our_documents === true) advice = null;
    if (x.advice !== undefined && x.advice !== null && advice === null) notes.push(`第 ${k + 1} 项不给建议，标“需要律师定”`);
    const order = ++next;
    writeRecord(deps, { matterId: at.matterId, kind: "issue.set", subjectId: newId("workItem"), author: at.userId, body: { type: "opponent", order, text, quote, document_version_id: doc, reason: real(s(x.reason, 1000)) || null, advice, evidence, track, ai: true } });
    seen.set(norm(text), { order } as IssueView);
  });
  const mine = listIssues(deps, at.matterId).filter((i) => i.type === "ours");
  const had = new Set(mine.map((i) => norm(i.text)));
  let nth = mine.reduce((m, i) => Math.max(m, i.order), 0);
  (Array.isArray(input.ours) ? (input.ours as Record<string, unknown>[]) : []).slice(0, 30).forEach((x, k) => {
    const text = real(s(x.point, 1000));
    if (!text || had.has(norm(text))) return;
    // 认对方主张的话、和律师对对方某一项的决定对不上的，不列成我方的点（P1-5 根因：在律师定之前就写成了“我方主张”）
    const probe = oursProblems([...listIssues(deps, at.matterId).filter((i) => i.type === "opponent"), { issue_id: "probe", type: "ours", text, ai: true, choice: "undecided" } as IssueView]).get("probe");
    if (probe) {
      notes.push(`我方第 ${k + 1} 点没有列进去：${probe.text}`);
      return;
    }
    had.add(norm(text));
    const asked = Array.isArray(x.evidence) ? x.evidence.length : 0;
    const evidence = evidenceOf(x.evidence);
    if (evidence.length < asked || evidence.some((e) => e.document_version_id && !e.quote)) notes.push(`我方第 ${k + 1} 点有依据对不上材料原句，标给律师核对`);
    writeRecord(deps, { matterId: at.matterId, kind: "issue.set", subjectId: newId("workItem"), author: at.userId, body: { type: "ours", order: ++nth, text, reason: real(s(x.reason, 1000)) || null, evidence, ai: true } });
  });
  const reached = reachedOf(deps, at.matterId, track);
  seedProcedural(deps, at.matterId, at.userId, track, claimantSide(us?.stance ?? "", s(input.doc_kind, 60)), reached, track === "litigation" && courtOnly(matterTexts(deps, at.matterId)));
  if (reached !== "none") notes.push(reached === "closed" ? "材料里有庭审笔录，辩论已经结束：管辖、时效、反诉、鉴定这些来不及提的程序事项没有列，不用问律师" : "材料里有庭审笔录，已经开过庭：管辖、鉴定、证人这些期限已过的程序事项没有列");
  const hints = Array.isArray(input.procedural_hints) ? (input.procedural_hints as Record<string, unknown>[]) : [];
  if (hints.length > 0) {
    const procs = listIssues(deps, at.matterId).filter((i) => i.type === "procedural" && i.track === track);
    for (const h of hints.slice(0, 12)) {
      const i = procs.find((p) => p.proc_key === h.key);
      const reason = real(s(h.note, 1000));
      if (i && reason && i.reason !== reason) writeRecord(deps, { matterId: at.matterId, kind: "issue.set", subjectId: i.issue_id, author: at.userId, body: { type: "procedural", order: i.order, text: i.text, proc_key: i.proc_key, track: i.track, last_point: i.last_point, reason, ai: true } });
    }
  }
  return {
    ...forAgent(deps, at.matterId, at.hide),
    notes,
    note: "已列进争点页，等律师逐项决定。起草时，回应对方第 N 项的段落开头写〖回应N〗（一段回应几项写〖回应3、5〗），系统会去掉标记并记下对应；律师还没定的项，这一段会自动换成占位，不要替律师写承认或否认。\n律师写的理由里有具体事实（几件、哪天、谁说过什么）的，先在材料里找到这句记载再写进正文；材料没有、或写的不一样的，正文按材料写，并在最终答复里告诉律师哪里对不上。\n要不要否认，不要放进提问里问“是否均按提纲口径否认”：在提问里答了不算，律师还得回争点页再定一遍。需要律师先定的，提问只问一句“先到争点页定好再继续，还是先写、没定的留空”，并写明是第几项到第几项（争点页上可以多选几项一起定为否认）。我方论点由律师在论点提纲上确认，不用再请律师到争点页逐个定。",
  };
}

const STATUS: Readonly<Record<string, string>> = { admit: "承认", deny: "否认", partial: "部分承认", unknown: "不知情，由对方举证", undecided: "律师未定" };

/**
 * 我方论点在争点页没有单独定的：以律师确认过的论点提纲为准。原来一律写“不要写进文书”，
 * 律师刚确认完提纲，助手又回头问同样的几个论点要不要定（第 23 轮真实任务），不定就不写——同一件事问两遍。
 */
const OURS_OPEN = "争点页上没有单独定：律师确认过的论点提纲里有的照写，没有的不写进文书；不要为此再问律师";

/** 给助手读的清单（issues.get）。 */
export function forAgent(deps: FlowDeps, matterId: string, hide: ReadonlySet<string> = new Set()): { opponent: { no: number; text: string; edited?: boolean; status: string; scope?: string; reason?: string }[]; procedural: { key: string; title: string; status: string; reason?: string }[]; our_points: { text: string; status: string; reason?: string }[]; court_focus: string[] } {
  const all = withoutUnseen(listIssues(deps, matterId), hide);
  return {
    opponent: all.filter((i) => i.type === "opponent").map((i) => ({ no: i.order, text: i.text, ...(i.ai ? {} : { edited: true }), status: STATUS[i.choice] ?? i.choice, ...(i.scope ? { scope: i.scope } : {}), ...(i.decision_reason ? { reason: i.decision_reason } : {}) })),
    procedural: all.filter((i) => i.type === "procedural").map((i) => ({ key: i.proc_key ?? "", title: i.text, status: { raise: "提出", waive: "不提", later: "这份文书里不提，开庭前再定", undecided: "律师未定" }[i.choice] ?? i.choice, ...(i.decision_reason ? { reason: i.decision_reason } : {}) })),
    our_points: oursForModel(all).map((i) => ({ text: i.text, status: { lead: "主打", backup: "备用", drop: "不打，不要写进文书" }[i.choice] ?? OURS_OPEN, ...(i.decision_reason ? { reason: i.decision_reason } : {}) })),
    court_focus: all.filter((i) => i.type === "court").map((i) => i.text),
  };
}

export function decideIssue(deps: FlowDeps, matterId: string, userId: string, d: { issue_id: string; choice: string; scope?: string | null; reason?: string | null; told_by?: string | null }): IssueView {
  const i = listIssues(deps, matterId).find((x) => x.issue_id === d.issue_id);
  if (!i) throw new DomainError("not_found", "找不到这一项", 404);
  if (!ISSUE_CHOICES[i.type].includes(d.choice)) throw new DomainError("validation", "这一项没有这个选项", 422);
  // 超长不悄悄截掉，态度没变又没带说明的不抹掉原来写的
  for (const t of [d.reason, d.scope]) if (typeof t === "string" && [...t.trim()].length > 1000) throw new DomainError("validation", "写得太长，一项最多 1000 字；通用的要求写到“本案指示”里", 422);
  if (i.type === "ours" && (d.choice === "lead" || d.choice === "backup")) {
    const bad = oursProblems(listIssues(deps, matterId)).get(i.issue_id);
    if (bad) throw new DomainError("validation", `这一条不能设为主打或备用：${bad.text}`, 422);
  }
  const scope = s(d.scope, 1000) || null;
  const given = d.reason == null && (d.scope == null || d.choice === "partial") && i.choice === d.choice ? i.decision_reason : s(d.reason, 1000) || null;
  // “承认到哪里”只属于部分承认；选别的态度时律师写的话一样要留下，并进说明（第 38 轮新案：否认、承认的说明整段丢了，也没提示）
  const reason = (d.choice !== "partial" && scope ? s([scope, given].filter(Boolean).join("；"), 1000) : given) || null;
  if (d.choice === "drop" && !reason) throw new DomainError("validation", "选“不打”请写一句理由", 422);
  if (d.choice === "waive" && !reason) throw new DomainError("validation", "选“不提”请选或写一个理由：过了时点就不能再提", 422);
  if (d.choice === "partial" && !scope) throw new DomainError("validation", "部分承认要写明承认到哪里", 422);
  if (d.choice === "later" && i.type === "procedural" && !procDef(i.track, i.proc_key)?.later) throw new DomainError("validation", "这一项的最后时点在答辩期内，不能留到开庭前再定", 422);
  writeRecord(deps, { matterId, kind: "issue.decide", subjectId: i.issue_id, author: userId, body: { choice: d.choice, scope: d.choice === "partial" ? scope : null, reason, told_by: s(d.told_by, 80) || null } });
  return listIssues(deps, matterId).find((x) => x.issue_id === d.issue_id)!;
}

/** 律师自己加一项，或改文字（改过的不再标 AI）。项号：新加的接在最后。 */
export function setIssue(deps: FlowDeps, matterId: string, userId: string, d: { issue_id?: string | null; type?: string; text: string; choice?: string | null }): string {
  const text = s(d.text, 2000);
  if (!text) throw new DomainError("validation", "内容不能是空的", 422);
  const all = listIssues(deps, matterId);
  const old = d.issue_id ? all.find((i) => i.issue_id === d.issue_id) : null;
  if (d.issue_id && !old) throw new DomainError("not_found", "找不到这一项", 404);
  const type = (old?.type ?? d.type) as IssueType;
  if (!["ours", "opponent", "court"].includes(type) && !old) throw new DomainError("validation", "只能加我方的点、对方的主张或法庭归纳的焦点", 422);
  const id = old?.issue_id ?? newId("workItem");
  const order = old?.order ?? all.filter((i) => i.type === type).reduce((m, i) => Math.max(m, i.order), 0) + 1;
  writeRecord(deps, { matterId, kind: "issue.set", subjectId: id, author: userId, body: { type, order, text, ...(old ? { proc_key: old.proc_key, track: old.track, last_point: old.last_point, quote: old.quote, document_version_id: old.document_version_id, evidence: old.evidence } : {}), ai: false } });
  if (!old && d.choice && ISSUE_CHOICES[type].includes(d.choice) && d.choice !== "undecided") decideIssue(deps, matterId, userId, { issue_id: id, choice: d.choice });
  return id;
}

/**
 * 起草起诉状、申请书时律师逐条确认过的论点，写进争点页“我方可以打的点”，定为主打（V56 第八轮界面评审 S10，D-621）：
 * 原来只留在那张论点卡上，争点页空着，要件、风险两页也跟着空。
 * 争点页已经有助手列的或律师加的我方论点时不动（答辩那条路本来就先列在这里）；从前一份提纲写进来的，只补新的。
 */
export function oursFromOutline(deps: FlowDeps, matterId: string, userId: string, points: readonly { claim: string; counter: string | null }[]): { at: number; issue_id: string }[] {
  const mine = listRecords(deps, matterId, ["issue.set"]).filter((r) => r.body.type === "ours");
  if (mine.some((r) => r.body.from !== "outline")) return [];
  const had = new Set(listIssues(deps, matterId).filter((i) => i.type === "ours").map((i) => norm(i.text)));
  let order = mine.length;
  const added: { at: number; issue_id: string }[] = [];
  for (const [at, p] of points.entries()) {
    const text = s(p.claim, 1000);
    if (!text || had.has(norm(text))) continue;
    had.add(norm(text));
    const id = newId("workItem");
    writeRecord(deps, { matterId, kind: "issue.set", subjectId: id, author: userId, body: { type: "ours", order: ++order, text, reason: p.counter ? `对方可能反驳：${s(p.counter, 900)}` : null, from: "outline", ai: false } });
    if (!oursProblems(listIssues(deps, matterId)).get(id)) decideIssue(deps, matterId, userId, { issue_id: id, choice: "lead" });
    added.push({ at, issue_id: id });
  }
  return added;
}

export function askedOf(deps: FlowDeps, matterId: string): { to: string; by: string; at: string; note: string | null } | null {
  const r = latestBySubject(listRecords(deps, matterId, ["issue.ask"])).get(`ask:${matterId}`);
  return r && r.body.status === "open" ? { to: r.body.to, by: r.author, at: r.at, note: r.body.note ?? null } : null;
}

// ─── 稿中的标记与占位 ───

export const PLACEHOLDER_RE = /【第\s*(\d+)\s*项：([^】]{2,30})】/g;
export const placeholderOf = (i: Pick<IssueView, "order" | "advice">): string => (i.advice ? `【第 ${i.order} 项：AI 建议${i.advice === "deny" ? "否认" : "答“不知情”"}，待你确定】` : `【第 ${i.order} 项：回应方式待定】`);
const MARK_RE = /〖\s*回应\s*([\d、,，\s第项]+)〗/g;
const MARK_RE_ONE = /〖\s*回应\s*[\d、,，\s第项]+〗/;

export interface Marked {
  text: string;
  issues: string[];
}

/** 一段文字：去掉〖回应 N〗，没定的项换成占位（blank 为 false 时只去标记、照登对应）。没有标记的原样返回。 */
export function applyMarks(text: string, issues: readonly IssueView[], blank = true): { text: string; issues: string[]; blanked: number[]; unknown: number[] } {
  const nos = [...text.matchAll(MARK_RE)].flatMap((m) => (m[1]!.match(/\d+/g) ?? []).map(Number));
  const clean = text.replace(MARK_RE, "").trim();
  if (nos.length === 0) return { text: clean, issues: [], blanked: [], unknown: [] };
  const by = new Map(issues.filter((i) => i.type === "opponent").map((i) => [i.order, i]));
  const hit = [...new Set(nos)].flatMap((n) => (by.has(n) ? [by.get(n)!] : []));
  const open = blank ? hit.filter((i) => i.choice === "undecided") : [];
  return { text: open.length > 0 ? open.map(placeholderOf).join("") : clean, issues: hit.map((i) => i.issue_id), blanked: open.map((i) => i.order), unknown: [...new Set(nos)].filter((n) => !by.has(n)) };
}

/** 一份文书的各节：处理标记，并报出没有任何段落回应的对方主张（项号）。 */
export function applyMarksToSections<T extends { paragraphs?: unknown }>(sections: readonly T[], issues: readonly IssueView[], blank = true): { sections: T[]; marked: Marked[]; blanked: number[]; missing: number[]; unknown: number[] } {
  const marked: Marked[] = [];
  const blanked = new Set<number>();
  const unknown = new Set<number>();
  const note = (r: ReturnType<typeof applyMarks>): void => {
    r.unknown.forEach((n) => unknown.add(n));
    if (r.issues.length > 0) marked.push({ text: r.text, issues: r.issues });
    r.blanked.forEach((n) => blanked.add(n));
  };
  /** 表格按行处理：这一行回应的项还没定的，除第一格（证据名称、序号）外都换成占位，不留下写好的态度。 */
  const rowOf = (row: unknown): unknown => {
    if (!Array.isArray(row) || !row.some((c) => typeof c === "string" && MARK_RE_ONE.test(c))) return row;
    const all = applyMarks(row.filter((c) => typeof c === "string").join("\n"), issues, blank);
    all.unknown.forEach((n) => unknown.add(n));
    all.blanked.forEach((n) => blanked.add(n));
    const cells = row.map((c, i) => (typeof c !== "string" ? c : all.blanked.length > 0 && (i > 0 || row.length === 1) ? (c.trim() ? all.text : c) : c.replace(MARK_RE, "").trim()));
    for (const c of cells) if (typeof c === "string" && c && all.issues.length > 0) marked.push({ text: c, issues: all.issues });
    return cells;
  };
  const out = sections.map((sec0) => {
    const x = sec0 as T & { heading?: unknown; table?: { rows?: unknown } };
    const heading = typeof x.heading === "string" && MARK_RE_ONE.test(x.heading) ? applyMarks(x.heading, issues, blank) : null;
    if (heading) note(heading);
    const rows = Array.isArray(x.table?.rows) ? x.table.rows.map(rowOf) : null;
    const sec = (heading || rows ? { ...x, ...(heading ? { heading: heading.text } : {}), ...(rows ? { table: { ...x.table, rows } } : {}) } : x) as T;
    if (!Array.isArray(sec.paragraphs)) return sec;
    const paragraphs = sec.paragraphs.flatMap((t) => {
      if (typeof t !== "string") return [t];
      const r = applyMarks(t, issues, blank);
      r.unknown.forEach((n) => unknown.add(n));
      // 同一项写了几段：占位只留一处
      if (r.blanked.length > 0 && r.blanked.every((n) => blanked.has(n))) return [];
      if (r.issues.length > 0) marked.push({ text: r.text, issues: r.issues });
      r.blanked.forEach((n) => blanked.add(n));
      return [r.text];
    });
    // 整节只回应前面已经留过占位的项：这一节也留一处，不然定完之后它是个空标题
    const first = sec.paragraphs.find((t): t is string => typeof t === "string" && applyMarks(t, issues, blank).blanked.length > 0);
    return { ...sec, paragraphs: paragraphs.length === 0 && first && !rows ? [applyMarks(first, issues, blank).text] : paragraphs };
  });
  const got = new Set(marked.flatMap((m) => m.issues));
  return { sections: out, marked, blanked: [...blanked].sort((a, b) => a - b), unknown: [...unknown], missing: issues.filter((i) => i.type === "opponent" && !got.has(i.issue_id)).map((i) => i.order) };
}
