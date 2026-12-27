/**
 * 材料初判（v9.4 第 22 批；评审 C1 §1 #28“开审前分诊”，借鉴 LegalOn Triage Agent）：材料一多，先知道每份是什么、多长、该用哪个方法。
 *
 * 在这台电脑上按规则判断（不调用 AI）：先看文件名与标题行（开头几行里短的那几行），认不出才看正文开头；认文书类型（合同、补充协议、起诉状、判决书、裁决书、规章制度、公司决议等）、
 * 合同类型（与合同审查方法的十类同名）与篇幅。**只做建议**：不改文件名、不移动原件、不替律师决定用哪个方法（评审 C1 §5：AI 不整理原件）；
 * 认不出的写“其他”，不猜。
 */
import type { KernelDb } from "../db.ts";
import { INSIDER_NAME, SHARED, talksToLawyer } from "./insider-names.ts";

export type MaterialKind =
  | "contract"
  | "supplement"
  | "complaint"
  | "defense"
  | "appeal"
  | "arbitration_application"
  | "labor_application"
  | "judgment_first"
  | "judgment_final"
  | "ruling"
  | "award"
  | "mediation"
  | "letter"
  | "policy"
  | "corporate"
  | "evidence_list"
  | "transcript"
  | "court_notice"
  | "application"
  | "other";

export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = {
  contract: "合同",
  supplement: "补充协议",
  complaint: "起诉状",
  defense: "答辩状",
  appeal: "上诉状",
  arbitration_application: "仲裁申请书",
  labor_application: "劳动仲裁申请书",
  judgment_first: "一审判决书",
  judgment_final: "终审判决书",
  ruling: "裁定书",
  award: "仲裁裁决书",
  mediation: "调解书",
  letter: "函件",
  policy: "规章制度",
  corporate: "公司决议或章程",
  evidence_list: "证据目录",
  transcript: "笔录",
  court_notice: "法院、仲裁机构通知",
  application: "申请书",
  other: "其他",
};

export interface MaterialTriage {
  document_version_id: string;
  kind: MaterialKind;
  label: string;
  /** 合同类型（与合同审查方法 references/contract-types.md 的十类同名）；不是合同或认不出为 null。 */
  contract_type: string | null;
  chars: number;
  pages: number | null;
  /** 篇幅：short 短（< 3,000 字）/ medium 中 / long 长（≥ 20,000 字）。 */
  size: "short" | "medium" | "long";
  /** 用途初判（V56 P1-7）：只做建议，律师点一下才标上；判不出为 null。 */
  role_guess?: RoleGuess | null;
}
export type RoleGuess = { role: "ours" | "theirs" | "reference" | "internal"; why: string };

/** 像内部材料：给律师、给公司内部看的说明、请示、纪要。文件名、标题行或开头几行里出现才算。 */
const INTERNAL_RE = /内部(?!审批|承包|流程|决策|程序|控制|管理|装修|结构|通道|布局|规章|制度|转让|股东)|仅供(?:内部|参考|律师)|不得外传|情况说明|请示|签报|会议纪要|备忘录|工作底稿|调查报告|致[：:]\s*[^\n]{0,16}(?:法务|律师|管理层)/;
/** 对方出的、机关出的、两边签过字的：名字里有“情况说明”“备忘录”也不是我方内部材料。 */
const FROM_OUTSIDE = /^(?:对方|被告|原告|被申请人|申请人|相对方)|派出所|公安|法院|仲裁委|街道|居委会|村委会|(?:双方|各方|共同|三方)[^，。\s]{0,4}(?:签字|签署|盖章|确认)/;
const SENT = new Set<MaterialKind>(["contract", "supplement", "letter", "policy"]);
const DEFENDING_RE = /被告|被申请人|被上诉人|被执行人|被答辩人/;
const FILED = new Set<MaterialKind>(["complaint", "appeal", "arbitration_application", "labor_application", "application", "evidence_list"]);
/** 用人单位手里、由它出具的；劳动者手里、由其提供的。只用在劳动争议里 */
const EMPLOYER_DOC_RE = /员工手册|规章制度|管理制度|考勤|工资(?:台账|表|条|明细)|薪酬(?:制度|明细)|花名册|社保(?:缴费|缴纳)|(?:解除|终止|变更|续订)[^\n]{0,8}(?:通知|证明)|(?:岗位|工作|返岗|上岗|报到|调岗)[^\n]{0,8}通知|工会[^\n]{0,8}(?:函|意见|复函)|民主程序/;
const WORKER_DOC_RE = /病历|诊断(?:证明|书)|病(?:假|休)(?:条|证明|建议)|出院(?:小结|记录)|医疗(?:费|票据)|(?:个人)?(?:所得税|银行流水)/;
const OFFICIAL = new Set<MaterialKind>(["judgment_first", "judgment_final", "ruling", "award", "mediation", "court_notice", "transcript"]);
/** 解除、终止通知是谁发的：抬头写给单位、自称“本人”的是劳动者；写给某某先生、女士，自称“公司”的是用人单位。看不出为 null。 */
function noticeFrom(head: string): "worker" | "employer" | null {
  const top = head.slice(0, 600);
  const worker = /(?:^|\n)\s*(?:致[：:]?\s*)?[^\n：:，。]{2,30}(?:公司|厂|店|中心|医院|学校|事务所|集团)\s*[：:]/.test(top) || /本人/.test(top);
  const employer = /(?:先生|女士|同志|员工)\s*[：:（(]|(?:我|本)(?:公司|司|单位)|公司(?:决定|现决定|经研究)|(?:您|你)(?:于|的|与|自|在|因)/.test(top);
  return worker === employer ? null : worker ? "worker" : "employer";
}
/**
 * 纯函数：材料用途的初判。先认内部材料（文件名与开头几行），再按文书类型与我方立场认谁提交的；合同、函件、制度这类两边都可能出的不猜。
 * 劳动争议里用人单位一方通常是被申请人：劳动仲裁申请书多是对方提的。
 */
export function guessRole(filename: string, head: string, kind: MaterialKind, stance: string): RoleGuess | null {
  // 合同、函件这类发给对方看的，正文开头写着“内部”也不是我方私下的材料；和客户的谈话、沟通记录，看文件名就知道
  const outside = FROM_OUTSIDE.test(filename);
  const own = outside ? null : filename.match(INTERNAL_RE) ?? (SHARED.test(filename.replace(INSIDER_NAME, "")) || /对方|原告|被告/.test(filename) ? null : filename.match(INSIDER_NAME));
  if (own) return { role: "internal", why: `文件名写着“${own[0].replace(/\s+/g, "")}”` };
  const said = outside || SENT.has(kind) || SHARED.test(filename) ? null : head.slice(0, 300).match(INTERNAL_RE);
  if (said) return { role: "internal", why: `开头写着“${said[0].replace(/\s+/g, "")}”` };
  if (!outside && !SENT.has(kind) && talksToLawyer(filename, head)) return { role: "internal", why: "写的是交代给律师的话" };
  if (OFFICIAL.has(kind)) return { role: "reference", why: `是${MATERIAL_KIND_LABELS[kind]}` };
  if (!stance) return null;
  const defending = DEFENDING_RE.test(stance) || (stance.includes("用人单位") && kind === "labor_application");
  const claiming = !defending && /原告|申请人|上诉人|劳动者|申请执行人/.test(stance);
  if (FILED.has(kind) && (defending || claiming)) return { role: defending ? "theirs" : "ours", why: `是${MATERIAL_KIND_LABELS[kind]}，事项里我方是“${stance}”` };
  // 劳动争议里材料是谁手里的，多半看得出来
  const side = stance.includes("用人单位") ? "employer" : stance.includes("劳动者") ? "worker" : null;
  if (side && !FILED.has(kind) && kind !== "defense") {
    const by = EMPLOYER_DOC_RE.exec(filename) ?? EMPLOYER_DOC_RE.exec(head.slice(0, 120));
    // 解除、终止劳动合同的通知两边都会发：看抬头写给谁、自称什么，看不出的不猜（V56 第九轮界面评审 T10：员工寄给公司的解除通知被标成对方）
    if (by && head.trim() && /^(?:解除|终止|变更|续订)/.test(by[0]) && /通知/.test(by[0])) {
      const from = noticeFrom(head);
      return from ? { role: from === side ? "ours" : "theirs", why: from === "worker" ? "通知是劳动者写给用人单位的" : "通知是用人单位写给劳动者的" } : null;
    }
    if (by) return { role: side === "employer" ? "ours" : "theirs", why: `“${by[0]}”一般由用人单位出具` };
    const w = WORKER_DOC_RE.exec(filename);
    if (w) return { role: side === "worker" ? "ours" : "theirs", why: `“${w[0]}”一般由劳动者提供` };
  }
  if (kind === "defense" && (defending || claiming)) return { role: defending ? "ours" : "theirs", why: `是${MATERIAL_KIND_LABELS[kind]}，事项里我方是“${stance}”` };
  return null;
}

/**
 * 先认律师自己写的文书（诉状、申请书、证据目录），再认判决、裁决、调解书——诉状的正文开头几乎都会提到被诉、被上诉的判决或裁决（复核 Q4-04：
 * 上诉状曾被认成一审判决书、劳动争议起诉状被认成仲裁裁决书）。同一类里先认更具体的（劳动仲裁申请书先于仲裁申请书、补充协议先于合同）。
 */
const KIND_RULES: [MaterialKind, RegExp][] = [
  // V55 走查：庭审笔录开头写“宣读起诉状”，被认成起诉状
  ["transcript", /(庭审|开庭|审理|调查|询问|谈话|质证|听证|勘验)笔\s*录/],
  // 法院通知的正文都会提到起诉状副本；证据目录里逐条列的不算
  ["court_notice", /^(?!证据[目清]|[（(]?\d+[）).、．])[^\n，。；]{0,24}?(举证通知书|应诉通知书|受理(案件)?通知书|参加诉讼通知书|开庭通知|出庭通知|答辩通知书|传\s*票)/m],
  ["labor_application", /劳动(人事)?争议仲裁申请书|劳动仲裁申请书/],
  ["arbitration_application", /仲裁申请书/],
  ["appeal", /上\s*诉\s*状/],
  ["defense", /答\s*辩\s*状|答辩书/],
  ["complaint", /起\s*诉\s*状|起诉书/],
  ["evidence_list", /证据目录|证据清单/],
  ["application", /申请书|申请执行书/],
  ["supplement", /补充协议|变更协议|修订协议|补充合同/],
  ["corporate", /股东(大)?会决议|董事会决议|公司章程|股东会会议记录/],
  ["policy", /员工手册|规章制度|管理制度|管理办法|考勤制度|薪酬制度|奖惩制度/],
  ["letter", /律师函|催告函|通知函|告知函|催款函/],
  ["award", /裁\s*决\s*书/],
  ["mediation", /调\s*解\s*书/],
  ["judgment_first", /判\s*决\s*书/],
  ["ruling", /裁\s*定\s*书/],
  ["contract", /(合同|协议书?|契约)(（[^）]*）|\([^)]*\))?$/m],
];

const CONTRACT_TYPES: [string, RegExp][] = [
  ["股权转让", /股权转让/],
  ["投资协议（增资 / 股权收购）", /增资|投资协议|股权收购|认购/],
  ["技术开发", /技术开发/],
  ["劳动合同（用人单位）", /劳动合同/],
  ["保密与竞业限制", /保密协议|竞业限制|竞业禁止/],
  ["建设工程施工", /施工合同|建设工程/],
  ["租赁", /租赁/],
  ["借款与担保", /借款|贷款|保证合同|担保|抵押|质押/],
  ["买卖", /买卖|采购|销售|购销|供货/],
  ["服务 / 技术服务", /服务/],
];

/** 纯函数：文件名 + 解析文本开头 → 初判。 */
export function triageText(filename: string, head: string, chars: number, pages: number | null): Omit<MaterialTriage, "document_version_id"> {
  const name = filename.replace(/\.[a-z0-9]{2,5}$/i, "");
  const lines = head.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6);
  // 标题行：开头四行里不超过 30 字的行（法院名、文书名、案号通常各占一行）；“证据一：”“附件”开头的不算标题
  const titleLines = lines.slice(0, 4).filter((l) => [...l].length <= 30 && !/^(证据[一二三四五六七八九十\d]+|附件|附表)[：:、\s]/.test(l));
  const title = [name, ...titleLines].join("\n");
  const match = (text: string, skipContract: boolean) => KIND_RULES.find(([k, re]) => !(skipContract && (k === "contract" || k === "supplement")) && re.test(text))?.[0] ?? null;
  // 先看文件名与标题行；认不出再看正文开头 300 字（合同与补充协议只认标题，证据、发票、函件正文里常提到“合同”）
  let kind: MaterialKind = match(title, false) ?? match(head.slice(0, 300), true) ?? "other";
  // 判决书：案号带“终”、或写明终审的是终审判决
  if (kind === "judgment_first" && /[(（〔]\d{4}[)）〕][^\s]{0,12}终\d+号|本判决为终审判决/.test(`${lines.join("\n")}\n${head}`)) kind = "judgment_final";
  const isContract = kind === "contract" || kind === "supplement";
  // 先只看写着“合同、协议”的那几行：“甲方（采购方）：某某零售公司”这种当事人行会把技术服务合同认成买卖
  const typeOf = (text: string): string | null => CONTRACT_TYPES.find(([, re]) => re.test(text))?.[0] ?? null;
  const rest = title.split("\n").filter((l) => !/^[甲乙丙丁]方|^(?:委托|受托|采购|供应|买|卖|出租|承租|服务)(?:方|人)/.test(l));
  const contract_type = isContract ? (typeOf(rest.filter((l) => /合同|协议|契约/.test(l)).join("\n")) ?? typeOf(rest.join("\n"))) : null;
  return { kind, label: MATERIAL_KIND_LABELS[kind], contract_type, chars, pages, size: chars < 3_000 ? "short" : chars < 20_000 ? "medium" : "long" };
}

/** 事项里每份材料（最新解析版本）的初判；没解析出文字的不列。 */
export function triageMatter(db: KernelDb, matterId: string): MaterialTriage[] {
  const rows = db.all<{ document_version_id: string; filename: string; head: string | null; chars: number | null; page_count: number | null }>(
    `SELECT dv.document_version_id, dv.filename, substr(pt.content, 1, 4000) AS head, length(pt.content) AS chars, pv.page_count
       FROM document_versions dv
       JOIN parse_versions pv ON pv.parse_version_id = (SELECT p2.parse_version_id FROM parse_versions p2 WHERE p2.document_version_id = dv.document_version_id ORDER BY p2.created_at DESC, p2.rowid DESC LIMIT 1)
       JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id
      WHERE dv.matter_id = ? AND dv.quarantined_at IS NULL
      ORDER BY dv.created_at DESC LIMIT 500`,
    [matterId],
  );
  const stance = db.get<{ stance: string | null }>(`SELECT stance FROM matters WHERE matter_id = ?`, [matterId])?.stance ?? "";
  return rows.map((r) => {
    const t = triageText(r.filename, r.head ?? "", r.chars ?? 0, r.page_count ?? null);
    return { document_version_id: r.document_version_id, ...t, role_guess: guessRole(r.filename, r.head ?? "", t.kind, stance) };
  });
}
