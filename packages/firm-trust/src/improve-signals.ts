/**
 * 共性问题信号（V57 三级学习闭环的平台一级）：律师电脑发给平台的，只有这里列出的代码、版本号和次数。
 *
 * 这份字典两边共用——内核按它组装、控制面按它收。字典里没有的代码、多出来的字段，整批拒收；所以“带案情的字段发不出去”
 * 不靠写代码的人自觉，靠格式本身装不下。
 *
 * - 一条 = 一件做完的任务里、一个技能的一个版本：哪几个环节出了哪几类问题、各几处、成稿被律师改了多少（五档）。
 *   没出问题的任务也发一条（hits 为空），否则只有分子没有分母，算不出发生率。
 * - 时间只到周（周一的日期）。编号是本机随机钥算出来的，看不出是哪件事项、哪次任务。
 * - 律师补的那句话不在这里：走单独的接口，发送前本人逐字看过（ImproveNoteWire）。
 */

export const IMPROVE_FORMAT = "kwl-improve/1";
/**
 * 字典版本：加代码、加技能都要加一（用例按内容的摘要盯着）。字典只加不删，所以控制面收所有不高于自己的版本；
 * 比自己新的回“不认识”，客户端留着、等云端升级后再发，不丢。
 */
export const IMPROVE_DICT = 2;

/** 环节：问题是在哪一步被看见的。 */
export const IMPROVE_STAGES = {
  review: { label: "复核指出", means: "复核人写的必须改的意见，按关键词归类，会有归错的" },
  fix: { label: "改过仍在", means: "按复核意见改过一轮，回看时这处还没改好" },
  check: { label: "程序核对", means: "程序按写死的规则核对出来的问题，归类是准的" },
  ask: { label: "律师补要求", means: "成稿之后律师又补的要求" },
  edit: { label: "律师大改", means: "律师自己动手，把这一部分改掉了一大半" },
  tool: { label: "工具失败", means: "读材料、查法条、出文件这些步骤报错" },
  finish: { label: "没做完", means: "任务没有正常结束" },
} as const;
export type ImproveStage = keyof typeof IMPROVE_STAGES;

/** 文稿内容类：复核、程序核对、改过仍在都可能出现；有几类律师也会补要求。 */
const CONTENT = ["review", "check", "fix"] as const;
const CONTENT_ASK = ["review", "check", "fix", "ask"] as const;

interface ReasonDef {
  label: string;
  /** 律师与平台人员看的解释 */
  means: string;
  /** 只在这些环节里算数：别的组合拒收 */
  stages: readonly ImproveStage[];
}
export const IMPROVE_REASONS = {
  amount: { label: "金额或算法不对", means: "金额前后不一致、合计对不上、算法写错", stages: CONTENT },
  date: { label: "日期或期限不对", means: "日期前后不一致、期限算错、没跟着更正", stages: CONTENT },
  party: { label: "当事人或主体写混", means: "名称、身份、代表人写错或写混", stages: CONTENT },
  inconsistent: { label: "前后说法不一", means: "同一件事在正文、清单、不同文件里写得不一样", stages: CONTENT },
  regress: { label: "改稿带出新问题", means: "按意见改的时候，新写的话又有毛病", stages: CONTENT },
  stance: { label: "站错立场", means: "把对方的主张写成我方的，或替对方说话", stages: CONTENT },
  admission: { label: "写成了自认", means: "对外文书里出现对我方不利的承认", stages: CONTENT },
  law: { label: "法条引用有误", means: "条文原文不符、条号不对、已失效或不适用", stages: CONTENT_ASK },
  evidence: { label: "证据引用有误", means: "证据编号、页码、名称、证明目的对不上", stages: CONTENT_ASK },
  evidence_unused: { label: "证据没用上", means: "手里有的证据，稿子里没有引用", stages: CONTENT },
  unsupported: { label: "写了材料里没有的事实", means: "事实在材料里找不到出处", stages: CONTENT },
  fact_missed: { label: "漏了关键事实", means: "材料里有、对结果有影响的事实没写", stages: CONTENT_ASK },
  issue_missed: { label: "漏了该写的内容", means: "漏了争点、条款、答辩理由或该回应的点", stages: CONTENT_ASK },
  request: { label: "请求与理由对不上", means: "请求事项、结论与正文理由不配套", stages: CONTENT },
  internal: { label: "内部内容进了对外稿", means: "策略、底线、给客户看的话写进了对外文书", stages: CONTENT },
  order: { label: "没照律师的要求做", means: "律师写明的要求没有落到稿子里", stages: CONTENT },
  blank: { label: "留了空没填", means: "占位、待填项留在成稿里", stages: CONTENT },
  procedure: { label: "程序事项没处理", means: "管辖、时效、前置程序、举证期限等没有交代或写错", stages: CONTENT },
  structure: { label: "结构或格式不对", means: "层次、编号、表格、格式要求没做到", stages: CONTENT_ASK },
  wording: { label: "措辞不当", means: "语气、用词不合适，话说得过满或过软", stages: CONTENT_ASK },
  thin: { label: "论证不够", means: "理由太短、没有展开、只有结论", stages: CONTENT_ASK },
  long: { label: "太长", means: "篇幅过长、重复", stages: CONTENT_ASK },
  other: { label: "其他", means: "归不进上面任何一类", stages: CONTENT_ASK },

  check_wrong: { label: "核对拦错了", means: "程序拦下来，律师标了“拦错了”", stages: ["check"] },

  edit_head: { label: "首部与当事人", means: "标题、抬头、当事人信息这一部分", stages: ["edit"] },
  edit_request: { label: "请求与结论", means: "诉讼请求、答辩请求、结论意见这一部分", stages: ["edit"] },
  edit_fact: { label: "事实部分", means: "事实经过、案情概述这一部分", stages: ["edit"] },
  edit_reason: { label: "理由与分析", means: "理由、法律分析这一部分", stages: ["edit"] },
  edit_clause: { label: "合同条款", means: "合同里的条款", stages: ["edit"] },
  edit_table: { label: "表格", means: "表格里的内容", stages: ["edit"] },
  edit_tail: { label: "结尾与落款", means: "结尾、落款、附件清单这一部分", stages: ["edit"] },
  edit_body: { label: "其他正文", means: "看不出属于哪一部分的正文", stages: ["edit"] },

  tool_read: { label: "读材料出错", means: "打开、识别、搜索材料的步骤报错", stages: ["tool"] },
  tool_law: { label: "查法规案例出错", means: "查法条、案例、企业信息的步骤报错", stages: ["tool"] },
  tool_write: { label: "出文件出错", means: "生成 Word、表格的步骤报错", stages: ["tool"] },
  tool_edit: { label: "改文件出错", means: "在已有文件上改的步骤报错，多半是没找到要改的那一处", stages: ["tool"] },
  tool_calc: { label: "计算出错", means: "金额、期间测算的步骤报错", stages: ["tool"] },
  tool_other: { label: "其他步骤出错", means: "以上之外的步骤报错", stages: ["tool"] },

  no_file: { label: "没有出主文书", means: "任务结束了，但该交的那份文件没有出来", stages: ["finish"] },
  timeout: { label: "到时限没做完", means: "超过工作时限停下", stages: ["finish"] },
  model_down: { label: "AI 服务不可用", means: "模型繁忙、连不上或已下线", stages: ["finish"] },
  blocked: { label: "AI 服务拒绝处理", means: "内容被模型一侧拦下", stages: ["finish"] },
  internal_error: { label: "程序出错", means: "本机程序异常结束", stages: ["finish"] },
  stopped: { label: "律师中途停下", means: "没等做完，本人按了停止", stages: ["finish"] },
  review_failed: { label: "复核没做成", means: "独立复核没有跑完", stages: ["finish"] },
} as const satisfies Record<string, ReasonDef>;
export type ImproveReason = keyof typeof IMPROVE_REASONS;

/**
 * 随产品发布的技能。只收这里列出的：律师自己写的方法、团队的方法、从外面导入的，一律不发——那是律所的东西，而且出了问题也不该算到平台的技能头上。
 * general：没有选技能的任务，版本写客户端版本。
 * 与 content/skills 的一致性由 packages/kernel/test/v57-improve-dict.test.ts 核对。
 */
export const IMPROVE_SKILLS: Readonly<Record<string, string>> = {
  general: "没有选技能的任务",
  "agency-statement": "代理词",
  "amount-calc": "金额与期间测算",
  "appeal-draft": "民事上诉状",
  "arbitration-application": "仲裁申请书",
  "case-analysis": "案情分析与诉讼策略",
  "case-report": "案件进展汇报",
  "case-visuals": "案件图示",
  "casefile-organize": "案卷整理",
  "citation-check": "文稿体检",
  "client-advice": "顾问答复",
  "closing-checklist": "交割清单",
  "contract-draft": "起草合同",
  "contract-history": "合同沿革与现行条款",
  "contract-redline": "修订说明与谈判要点",
  "contract-review": "合同审查",
  "corporate-resolutions": "股东会与董事会文件",
  "cross-exam-opinion": "质证意见",
  "defense-draft": "民事答辩状",
  "demand-letter": "律师函",
  "doc-revise": "按意见修改文书",
  "due-diligence": "法律尽职调查",
  "enforcement-application": "强制执行申请书",
  "hearing-outline": "庭审提纲",
  "intake-notes": "访谈纪要与收集清单",
  "issue-evidence-matrix": "争点与证据矩阵",
  "labor-arbitration-draft": "劳动仲裁申请书与答辩书",
  "labor-dispute": "劳动争议",
  "legal-research-memo": "法律研究备忘录",
  "litigation-budget": "诉讼成本与回收测算",
  "performance-check": "合同履约体检",
  "pleading-draft": "民事起诉状",
  "policy-review": "规章制度审查",
  "preservation-application": "财产保全申请书",
  "privacy-compliance": "个人信息保护合规审查",
  "procedure-check": "管辖与时效核查",
  "redraft-review": "回稿比对与重审",
  "regulatory-letter": "监管来函应对",
  "review-rules-draft": "从范本整理审查要点",
  "ruling-digest": "裁判文书研读",
  "tabular-review": "表格审阅",
};

export interface ImproveHit {
  s: ImproveStage;
  r: ImproveReason;
  /** 几处，1～9（9 = 9 处及以上） */
  n: number;
}
/** 成稿被律师自己改了多少：0 没动，1 不到 5%，2 不到 20%，3 不到一半，4 一半以上；null = 没有定稿，看不出。 */
export type ImproveTouch = 0 | 1 | 2 | 3 | 4 | null;
export const TOUCH_LABEL = ["没改就用了", "改了不到 5%", "改了 5%～20%", "改了 20%～50%", "改了一半以上"] as const;
export const touchOf = (ratio: number): Exclude<ImproveTouch, null> => (ratio <= 0 ? 0 : ratio < 0.05 ? 1 : ratio < 0.2 ? 2 : ratio < 0.5 ? 3 : 4);

export interface ImproveTaskWire {
  id: string;
  /** 任务开始那一周的周一（北京时间） */
  week: string;
  skill: string;
  ver: string;
  touch: ImproveTouch;
  hits: ImproveHit[];
}
export interface ImproveNoteWire {
  id: string;
  skill: string;
  ver: string;
  s: ImproveStage;
  r: ImproveReason;
  text: string;
}
/** 控制面签名发回给律师的：他报过的那几类问题，平台处理到哪一步。 */
export interface ImproveOutcome {
  key: string;
  skill: string;
  s: ImproveStage;
  r: ImproveReason;
  state: "reproduced" | "fixed" | "watching" | "closed" | "returned";
  /** 改在哪一版；还没改的为 null */
  fixed_ver: string | null;
  /** 改了什么（平台人员写给律师看的） */
  what: string | null;
  /** 改了之后有没有变好；数据不够为 null */
  effect: "better" | "same" | "worse" | null;
  at: string;
}
export interface ImproveOutcomesBody {
  v: 1;
  tid: string;
  uid: string;
  issued_at: string;
  outcomes: ImproveOutcome[];
}

export const IMPROVE_LIMITS = {
  /** 每批至多几条任务 */
  batch: 100,
  /** 每台电脑每天至多几条：一个律师一天做不了这么多件，多出来的是程序在刷 */
  perDeviceDay: 40,
  /** 每人每天至多补几句话 */
  notesPerDay: 5,
  noteMax: 200,
  hitsMax: 24,
  /** 太旧的不收：技能早换过几版了 */
  maxAgeDays: 60,
} as const;

export const IMPROVE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const IMPROVE_VER_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
const own = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.hasOwn(o, k);

/** 北京时间那一天所在周的周一。 */
export function weekOf(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}
const isMonday = (s: string): boolean => {
  const t = Date.parse(`${s}T00:00:00.000Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s && new Date(t).getUTCDay() === 1;
};

export const improveComboOk = (s: unknown, r: unknown): boolean => own(IMPROVE_STAGES, s) && own(IMPROVE_REASONS, r) && (IMPROVE_REASONS[r].stages as readonly string[]).includes(s);

/** 一条任务记录合不合格。返回问题代码或 null；多一个字段都算不合格。 */
export function improveTaskProblem(x: unknown): string | null {
  if (!isObj(x) || !onlyKeys(x, ["id", "week", "skill", "ver", "touch", "hits"])) return "fields";
  if (typeof x.id !== "string" || !IMPROVE_ID_RE.test(x.id)) return "id";
  if (typeof x.week !== "string" || !WEEK_RE.test(x.week) || !isMonday(x.week)) return "week";
  if (!own(IMPROVE_SKILLS, x.skill)) return "skill";
  if (typeof x.ver !== "string" || !IMPROVE_VER_RE.test(x.ver)) return "version";
  if (!(x.touch === null || (Number.isInteger(x.touch) && (x.touch as number) >= 0 && (x.touch as number) <= 4))) return "touch";
  if (!Array.isArray(x.hits) || x.hits.length > IMPROVE_LIMITS.hitsMax) return "hits";
  const seen = new Set<string>();
  for (const h of x.hits) {
    if (!isObj(h) || !onlyKeys(h, ["s", "r", "n"])) return "hit_fields";
    if (!improveComboOk(h.s, h.r)) return "hit_code";
    if (!Number.isInteger(h.n) || (h.n as number) < 1 || (h.n as number) > 9) return "hit_count";
    if (seen.has(`${String(h.s)}|${String(h.r)}`)) return "hit_repeat";
    seen.add(`${String(h.s)}|${String(h.r)}`);
  }
  return null;
}

/** 补充说明合不合格。内容干不干净由发出一侧核（本机才知道当事人是谁），这里只核格式、长度，外加不论谁写都不该出现的几样。 */
export function improveNoteProblem(x: unknown): string | null {
  if (!isObj(x) || !onlyKeys(x, ["id", "skill", "ver", "s", "r", "text"])) return "fields";
  if (typeof x.id !== "string" || !IMPROVE_ID_RE.test(x.id)) return "id";
  if (!own(IMPROVE_SKILLS, x.skill)) return "skill";
  if (typeof x.ver !== "string" || !IMPROVE_VER_RE.test(x.ver)) return "version";
  if (!improveComboOk(x.s, x.r)) return "hit_code";
  if (typeof x.text !== "string" || !x.text.trim() || [...x.text].length > IMPROVE_LIMITS.noteMax) return "text_length";
  return noteTextProblem(x.text);
}
/** 处理结果的形状：签名服务签之前核一次，律师电脑收到再核一次。 */
export function improveOutcomesProblem(x: unknown): string | null {
  if (!isObj(x) || !onlyKeys(x, ["v", "tid", "uid", "issued_at", "outcomes"]) || x.v !== 1 || typeof x.uid !== "string") return "improve_outcomes_malformed";
  if (!Array.isArray(x.outcomes) || x.outcomes.length > 100) return "improve_outcomes_malformed";
  for (const o of x.outcomes) {
    if (!isObj(o) || !onlyKeys(o, ["key", "skill", "s", "r", "state", "fixed_ver", "what", "effect", "at"])) return "improve_outcome_invalid";
    if (!own(IMPROVE_SKILLS, o.skill) || !improveComboOk(o.s, o.r) || o.key !== issueKeyOf(o.skill, o.s as ImproveStage, o.r as ImproveReason)) return "improve_outcome_invalid";
    if (!["reproduced", "fixed", "watching", "closed", "returned"].includes(o.state as string) || !(o.effect === null || ["better", "same", "worse"].includes(o.effect as string))) return "improve_outcome_invalid";
    if (!(o.fixed_ver === null || (typeof o.fixed_ver === "string" && IMPROVE_VER_RE.test(o.fixed_ver))) || !(o.what === null || (typeof o.what === "string" && [...o.what].length <= 120)) || !Number.isFinite(Date.parse(String(o.at)))) return "improve_outcome_invalid";
  }
  return null;
}
/** 一看就带案情的：长数字、案号、证件号、电话、邮箱、网址、具体年月日、公司全称。 */
const NOTE_BAD: readonly [RegExp, string][] = [
  [/[（(〔【\[]\s*\d{4}\s*[）)〕】\]]\s*[一-龥\d]{1,12}\d+\s*号/, "text_case_no"],
  [/\d{6,}/, "text_long_number"],
  [/[\d,，.]+\s*(?:万|亿)?\s*元/, "text_amount"],
  [/\d{4}\s*[年.\-/]\s*\d{1,2}\s*[月.\-/]/, "text_date"],
  [/[\w.+-]+@[\w-]+\.[\w.]+|https?:|www\./i, "text_address"],
  [/[一-龥（）()]{2,30}(?:有限责任公司|股份有限公司|有限公司|集团|律师事务所|人民法院|仲裁委员会|仲裁院)/, "text_org"],
  // eslint-disable-next-line no-control-regex
  [/[\u0000-\u0008\u000b-\u001f\u007f]/, "text_control"],
];
export function noteTextProblem(text: string): string | null {
  for (const [re, code] of NOTE_BAD) if (re.test(text)) return code;
  return null;
}

export const issueKeyOf = (skill: string, s: ImproveStage, r: ImproveReason): string => `${skill}|${s}|${r}`;
export function parseIssueKey(key: string): { skill: string; s: ImproveStage; r: ImproveReason } | null {
  const [skill, s, r, more] = key.split("|");
  return more === undefined && own(IMPROVE_SKILLS, skill) && improveComboOk(s, r) ? { skill, s: s as ImproveStage, r: r as ImproveReason } : null;
}
export function cmpVer(a: string, b: string): number {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

// ─── 前后发生率比较 ───

export interface RateSide {
  /** 任务件数（每人每侧封顶之后的） */
  tasks: number;
  hit: number;
  people: number;
}
export type RateVerdict = "insufficient" | "better" | "same" | "worse";
export interface RateCompare {
  verdict: RateVerdict;
  before: RateSide;
  after: RateSide;
  /** 发生率之差（后减前）与它的区间；数据不够为 null */
  diff: number | null;
  low: number | null;
  high: number | null;
}
/** 每一侧至少这么多件、这么多人才下结论：再少，一两个人的习惯就能翻转结果。 */
export const COMPARE_MIN_TASKS = 20;
export const COMPARE_MIN_PEOPLE = 5;

/** 单个比例的威尔逊区间：件数少、比例接近 0 或 1 时，普通的正态近似会给出不可能的范围。 */
function wilson(hit: number, n: number, z: number): [number, number] {
  const p = hit / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}
/**
 * 两个版本的发生率差得是不是真的（Newcombe 区间，由两侧的威尔逊区间合成）。区间整个在 0 以下才说变好，整个在 0 以上才说变坏，
 * 跨着 0 只说“看不出变化”。z 缺省 1.96（95%）；同时比很多类时由调用方调严（compareZ）。
 */
export function compareRates(before: RateSide, after: RateSide, z = 1.96): RateCompare {
  if (before.tasks < COMPARE_MIN_TASKS || after.tasks < COMPARE_MIN_TASKS || before.people < COMPARE_MIN_PEOPLE || after.people < COMPARE_MIN_PEOPLE) {
    return { verdict: "insufficient", before, after, diff: null, low: null, high: null };
  }
  const [p1, p2] = [before.hit / before.tasks, after.hit / after.tasks];
  const [l1, u1] = wilson(before.hit, before.tasks, z);
  const [l2, u2] = wilson(after.hit, after.tasks, z);
  const diff = p2 - p1;
  const low = diff - Math.sqrt((p2 - l2) ** 2 + (u1 - p1) ** 2);
  const high = diff + Math.sqrt((u2 - p2) ** 2 + (p1 - l1) ** 2);
  return { verdict: high < 0 ? "better" : low > 0 ? "worse" : "same", before, after, diff, low, high };
}
/** 同时比 k 类时，每一类用的 z：比得越多，碰巧“变坏”的越多，按类数收紧（邦弗朗尼）。 */
export function compareZ(k: number): number {
  const p = 0.025 / Math.max(1, k);
  // 正态分布上尾分位数的有理近似（Abramowitz & Stegun 26.2.23，误差 < 4.5e-4）
  const t = Math.sqrt(-2 * Math.log(p));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
}
