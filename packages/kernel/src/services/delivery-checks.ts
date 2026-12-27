/**
 * 交付前检查（V55 04 §3.4、§3.5）。这里全是确定性的：同一份稿子、同一组决定，结果永远一样。
 *
 * 承认类检查的前提是“这一段在回应哪一项主张”。对应关系确定的（起草时由占位与标记带出、随修改继承）按它判；
 * 没有对应记录、或对应是推断来的，照样拦，但标明“推断”。没有承认词的自认、回应是否到位靠模型复核，不在这里，界面上分开写。
 */
import { createHash } from "node:crypto";
import type { IssueView } from "./matter-record.ts";
import { cnAmountToNumber } from "./deliverable-check.ts";
import { PLACEHOLDER_RE, procDef } from "./issues.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";
import { blanksIn, emptySlots, type Blank } from "./placeholders.ts";
import { CHOICE_LABEL } from "./matter-record.ts";

export interface CheckBlock {
  key: string;
  no: number | null;
  kind: string;
  text: string;
  section: string;
  /** 对应的主张；null = 本机没有这一段的对应记录 */
  issues: readonly string[] | null;
  /** 对应是推断的（继承不了、AI 新加的段） */
  inferred: boolean;
}

export type DocType = "answer" | "complaint" | "statement" | "cross_exam" | "other";
export function docTypeOf(filename: string): DocType {
  // “答辩状及证据清单”“答辩状（附证据清单）”按前面那份文书认
  const t = filename.replace(/\.[a-z]+$/i, "").replace(/[（(](?:附|含|后附)[^）)]*[）)]/g, "").replace(/((?:答辩状|答辩书|起诉状|申请书|上诉状|代理词|(?:答辩|代理|质证)意见(?:书)?))(?:及|和|与|、|暨).*$/, "$1");
  // “答辩意见书”“代理意见书”“质证意见书”是诉讼文书；只有审查、法律、复核类的意见书不是
  if (/管辖权?异议|反诉状|清单|对照表|提纲|备忘录|汇报|(?:审查|法律|复核|咨询|论证|专家|尽调|律师)意见书|笔录|委托书|授权书/.test(t)) return "other";
  if (/答辩状|答辩书|答辩意见/.test(t)) return "answer";
  if (/起诉状|仲裁申请书|上诉状/.test(t)) return "complaint";
  if (/代理词|代理意见/.test(t)) return "statement";
  if (/质证意见/.test(t)) return "cross_exam";
  return "other";
}
const RESPONSE_DOCS: ReadonlySet<DocType> = new Set(["answer", "statement", "cross_exam"]);
const RAW_MARK_RE = /〖\s*回应[^〗]{0,20}〗?/;
export const LITIGATION_DOCS: ReadonlySet<DocType> = new Set(["answer", "complaint", "statement", "cross_exam"]);

const sha = (t: string): string => createHash("sha256").update(t).digest("hex").slice(0, 24);
export const sentencesOf = (t: string): string[] => t.split(/(?<=[。；！？!?;\n])/).map((x) => x.trim()).filter(Boolean);

/**
 * 承认类用词。带否定的不算；写明是对方承认、认可的不算（那是对方的自认）；转述、假设、讲法条的尽量不算。
 * 取舍：漏拦比误拦严重。拿不准的照拦，误拦的律师一次点掉；排除条件都只认紧挨着承认词的那几个字，不跨逗号猜。
 */
const ROLES = "被申请人|申请人|被上诉人|上诉人|被答辩人|答辩人|原告|被告|第三人";
const NO_DISPUTE = "(?:没有|并没有|并无|无|不持|不表|不表示|未提出|不提出?|未提)(?:任何|其他)?(?:异议|争议|意见|反对)";
const ADMIT_RE = new RegExp(`${NO_DISPUTE}|(?:不|不予|未|未予|并不|无从|无法)否认|属实|确认|认可|承认|自认|同意(?:${ROLES}|对方)[^，。；]{0,30}(?:陈述|主张|说法|意见|请求)|同意(?:全额|足额|另行|一次性)?(?:补足|补发|补付|支付|给付|返还|退还|赔偿)`, "g");
const NEG_RE = /(?:不|未|没有|并未|并不|从未|拒绝|难以|无法|不能|不予|未予|非|并非|不应|不得|不代表|不等于|不意味着|不视为|不视作|不表示|不表明)(?:能|予|予以|曾|作出?|以|是|经|作|属|过)?$/;
/** “并不表示答辩人认可”“不代表我方对该数额予以确认”：否定词隔着我方称谓。 */
const NEG_SELF = "(?:不|并不|不能|不得|不应|绝不)(?:表示|代表|等于|意味着|视为|视作|表明|说明|构成)";
/** 否定词与承认词之间隔了宾语的（未对签收单予以确认、未经双方确认、不构成被告的自认）。后面跟着“的事实”一类的不算否定。 */
const NEG_FAR_RE = /(?:(?:从未|未曾|始终未|一直未|没有|从来没有)(?:对|就|以|经)(?:(?!事实|情况|一事|一节)[^，。；]){1,16}|未经(?:(?!同意|许可|通知|事实|一事|情况|后)[^，。；的]){1,10}|(?:不构成|不存在|谈不上|不属于|不能视为|不应视为|不得视为|不视为|不等于|不代表|是否|并非)(?:(?!事实|一事|争议)[^，。；]){0,10})(?:予以)?$/;
/** 这里的“确认”不是在承认对方的事实：请求法院确认、须经盖章确认后生效、确认合同无效一类的请求。 */
const ASK_RE = /(?:请求|恳请|请|申请|诉请)(?:依法|贵院|贵会|贵委|法院|人民法院|仲裁庭|合议庭|法庭)[^，。；]{0,30}$/;
const NEEDS_RE = /(?:须|需|应(?!付|收|缴|补|退|还)|应当|必须|有待|尚待|待)(?:(?:经|由)[^，。；]{0,24}|[^，。；]{0,10})$/;
/** “双方从未就停机时长完成共同检测确认”：说的是没有确认过。中间有别的动作（拒绝、否认、提出异议）的不算。 */
const NEVER_RE = /(?:从未|从来没有|始终没有|一直没有|未曾)(?:(?!否认|拒绝|拒付|异议|争议|反对|表示|事实|情况)[^，。；]){0,40}$/;
/** “按第五条由双方共同检测确认”：讲由谁确认，没说已经确认了。 */
const BY_BOTH_RE = /(?<!已|已经|业)由(?:双方|各方|甲乙双方)共同(?:(?!已)[^，。；]){0,24}$/;
const IF_RE = /(?:^|[，。；：])(?:若|如|如果|假如|假设|假定|倘若|要是)[^，。；]{0,24}$/;
const SAID = "(?:诉称|声称|称|主张|认为|陈述|提出|所谓)";
export function admissionWords(sentence: string, ourRoles: readonly string[] = []): string[] {
  const out: string[] = [];
  // “被答辩人”里的“答辩人”不是我方（V56 第七轮界面评审 R2，D-599：6 句误报都是这样来的）
  const ours = ["我方", "我司", ...ourRoles.map((r) => (r.startsWith("被") ? r : `(?<!被)${r}`))].join("|");
  // 对方：没给我方地位时，只把原告、申请人、上诉人一侧当作对方（答辩状的写法），被告一侧不敢排除
  const them = ["对方", ...ROLES.split("|").filter((r) => (ourRoles.length > 0 ? !ourRoles.includes(r) : !/^(?:被告|被申请人|答辩人)$/.test(r)))].join("|");
  const subject = `(?<!被)(?:${them})`;
  const theirsNear = new RegExp(`(?:${subject}|其)(?:已|也|亦|曾|自己|均|在[^，。；]{0,20}中|[^，。；对就]{0,6}(?:一审|二审|庭审|笔录|谈话|诉讼|仲裁)[^，。；对就]{0,6}|当庭|明确|书面){0,4}$`);
  const theirsFar = new RegExp(`(?:^|[，。；：])${subject}(?:对|就)(?:(?!(?:${ours})(?!提交|提供|出具|支付|交付|的))[^，。；]){0,30}$`);
  const reported = new RegExp(`${subject}${SAID}(?:${ours})(?:(?!${ours})[^，。；]){0,16}$`);
  for (const m of sentence.matchAll(ADMIT_RE)) {
    const w = m[0];
    const before = sentence.slice(0, m.index);
    const after = sentence.slice(m.index + w.length);
    const verb = /^(?:确认|认可|承认|自认|属实)$/.test(w);
    if (w.startsWith("同意") && NEG_RE.test(before)) continue;
    if (verb && (NEG_RE.test(before) || NEG_FAR_RE.test(before))) continue;
    if (verb && new RegExp(`${NEG_SELF}(?:${ours}|${ROLES}|其|已|就此)?(?:(?!事实|情况)[^，。；]){0,14}$`).test(before)) continue;
    if (w === "确认") {
      if (ASK_RE.test(before) || NEEDS_RE.test(before) || NEVER_RE.test(before) || BY_BOTH_RE.test(before)) continue;
      // “确认”的用法很多，只有我方确认、双方确认、予以确认、表示确认，或者句首省了主语直接“确认……”的才算
      if (!new RegExp(`(?:(?:${ours})(?:对|就)?[^，。；]{0,30}|(?:双方|各方)[^，。；]{0,8}|予以|表示|(?:^|[，。；：]))$`).test(before)) continue;
      if (/^(?:书|函|单|合同无效|(?:其|该|案涉)?(?:协议|条款|合同)(?:无效|未生效))/.test(after)) continue;
    }
    // “更不能据此推定公司认可了”：说的是推不出来；“才确认收到发票”：收到票据、法院文书是说时间，不是认账（V56 第六轮界面评审 Q15）
    if (verb && /(?:不能|不得|无法|难以|不应|不足以)(?:据此|由此|以此|因此|就此|就)?(?:推定|推断|认定|推论|得出|视为|说明)[^，。；]{0,20}$/.test(before)) continue;
    if (w === "确认" && /^(?:收到|签收|收悉)[^，。；]{0,10}(?:发票|专票|普票|传票|应诉通知|起诉状|裁决书|判决书)/.test(after)) continue;
    if (w === "属实" && IF_RE.test(before)) continue;
    // “没有证据证明其主张属实”“未提供证据证实该说法”：说的是证不了，不是在承认
    if (verb && /(?:没有|并无|无|缺乏|缺少|未|未能|不足以|不能|无法)[^，。；]{0,14}(?:证据|证明|证实|表明)[^，。；]{0,24}$/.test(before)) continue;
    // “双方确认以银行流水为准”：约定按什么算，没有认下任何事实或数额
    if (w === "确认" && /^(?:一律|均|统一)?(?:以|按)[^，。；\d]{1,20}为准/.test(after)) continue;
    if (verb && (theirsNear.test(before) || reported.test(before))) continue;
    if (!verb && (theirsNear.test(before) || theirsFar.test(before))) continue;
    // 引号里是对方的说法：原告主张“被告已予以确认”
    const open = before.lastIndexOf("“");
    if (open > before.lastIndexOf("”") && after.includes("”") && new RegExp(`(?:${subject}[^，。；]{0,8}${SAID}|所谓)[：:，]?$`).test(before.slice(0, open))) continue;
    if (/所谓[^，。；“”]{0,8}$/.test(before)) continue;
    // 讲自认制度本身，不是在自认
    if (w === "自认" && /(?:规定的|关于|构成)$/.test(before)) continue;
    out.push(w);
  }
  return out;
}

/** 数额、日期、数量、比例，归一成可比的写法（386万元 = 3860000元；2024年3月12日 = 2024-03-12）。 */
export function quantitiesOf(text: string): { raw: string; norm: string }[] {
  const out: { raw: string; norm: string }[] = [];
  let t = text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const take = (re: RegExp, f: (m: RegExpExecArray) => string): void => {
    t = t.replace(re, (...a) => {
      const m = a.slice(0, -2) as unknown as RegExpExecArray;
      out.push({ raw: m[0], norm: f(m) });
      return "　".repeat(m[0].length);
    });
  };
  const num = (x: string): number => Number(x.replace(/[,，\s]/g, ""));
  take(/(\d{4})\s*(?:年|-|\/|\.)\s*(\d{1,2})\s*(?:月|-|\/|\.)\s*(\d{1,2})\s*日?/g, (m) => `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`);
  take(/(\d{4})\s*年\s*(\d{1,2})\s*月/g, (m) => `${m[1]}-${m[2]!.padStart(2, "0")}`);
  take(/(\d[\d,，]*(?:\.\d+)?)\s*(亿|万|千)?\s*元/g, (m) => `${Math.round(num(m[1]!) * ({ 亿: 1e8, 万: 1e4, 千: 1e3 }[m[2] ?? ""] ?? 1) * 100) / 100}元`);
  take(/(\d[\d,，]*(?:\.\d+)?)\s*(%|％|‰)/g, (m) => `${num(m[1]!)}${m[2] === "‰" ? "‰" : "%"}`);
  take(/(\d[\d,，]*(?:\.\d+)?)\s*(台|吨|件|套|只|箱|公斤|千克|平方米|米|份|个月|天|日|次|批|辆|股)/g, (m) => `${num(m[1]!)}${m[2]}`);
  return out;
}

/**
 * 部分承认比对范围用的数：在 quantitiesOf 之外，认汉字与大写数字、百分之几、没写“元”的万元、外币、以年和小时计的期间，以及省略了年份的日期。
 * 单独的“一”（一台、一次、一份函）太常见，不当数量。第几项、第几条不是数量。
 */
const CN_NUM = "[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]";
const CN_UNIT = "元|圆|台|吨|件|套|只|箱|公斤|千克|公里|平方米|立方米|米|亩|份|个月|个工作日|倍|个|天|日|次|批|辆|股|年|小时|课时|工作日|周|张|幅|人|名|桶|根|间|户|笔|‰|%";
const MORE_UNIT = "个工作日|倍|美元|欧元|英镑|日元|港元|港币|公里|立方米|亩|小时|课时|工作日|周|年|张|幅|人|名|桶|根|间|户|笔";
export function scopeQuantitiesOf(text: string): { raw: string; norm: string }[] {
  const out: { raw: string; norm: string }[] = [];
  const word = (x: string): number | null => cnAmountToNumber(x);
  const half = (v: string): number | null => ((n) => (n === null ? null : n + 0.5))(/^\d/.test(v) ? Number(v) : word(v));
  // ① 汉字数字换成阿拉伯数字（只换后面跟着单位的，和“百分之”“千分之”“万分之”后面的）。“十个半月”与“10.5 个月”是同一个数
  let t = text
    .replace(new RegExp(`(?<![第\\d${CN_NUM.slice(1, -1)}])(${CN_NUM}+|\\d{1,3})个半(月|小时)`, "g"), (all, v: string, u: string) => ((n) => (n === null ? all : `${n}${u === "月" ? "个月" : u}`))(half(v)))
    .replace(new RegExp(`(?<![第\\d${CN_NUM.slice(1, -1)}])(${CN_NUM}+|\\d{1,2})年半(?!年)`, "g"), (all, v: string) => ((n) => (n === null ? all : `${n}年`))(half(v)))
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(new RegExp(`(百|千|万)分之(${CN_NUM}+(?:点${CN_NUM}+)?|\\d+(?:\\.\\d+)?)`, "g"), (all, base: string, v: string) => {
      const [i, f] = v.split("点") as [string, string?];
      const n = /^\d/.test(v) ? Number(v) : word(i) === null ? null : Number(`${word(i)}${f ? `.${[...f].map((c) => word(c) ?? "").join("")}` : ""}`);
      return n === null ? all : `${n}${{ 百: "%", 千: "‰", 万: "‱" }[base]}`;
    })
    .replace(new RegExp(`(?<![第\\d${CN_NUM.slice(1, -1)}])(${CN_NUM}+)(余|多|来)?(万|亿)?(?:(${CN_UNIT})(整)?|(?=美元|欧元|英镑|日元|港元|港币))`, "g"), (all, v: string, _more, big: string | undefined, unit: string | undefined) => {
      if (v === "一") return all;
      const n = word(v + (big ?? ""));
      return n === null ? all : `${n}${unit === "圆" ? "元" : unit === "日" ? "天" : (unit ?? "")}`;
    });
  t = t.replace(/(\d)\s*(?:余|多)\s*(万|亿|元)/g, "$1$2").replace(/第\s*\d+\s*(?:份|批|次|台|件|笔|期|年|个月|天|项|条)/g, (x) => "　".repeat(x.length));
  const take = (re: RegExp, f: (m: string[]) => string | null): void => {
    t = t.replace(re, (...a) => {
      const m = a.filter((_x, i) => i < a.length - 2) as string[];
      const norm = f(m);
      if (norm === null) return m[0]!;
      out.push({ raw: m[0]!, norm });
      return "　".repeat(m[0]!.length);
    });
  };
  const num = (x: string): number => Number(x.replace(/[,，\s]/g, ""));
  const big = (x: string | undefined): number => ({ 亿: 1e8, 万: 1e4, 千: 1e3 })[x ?? ""] ?? 1;
  // ② quantitiesOf 不认的先取走，再交给它
  take(/(\d[\d,，]*(?:\.\d+)?)\s*‱/g, (m) => `${num(m[1]!)}‱`);
  take(/(\d[\d,，]*(?:\.\d+)?)\s*(亿|万|千)?\s*(美元|欧元|英镑|日元|港元|港币)/g, (m) => `${num(m[1]!) * big(m[2])}${m[3] === "港币" ? "港元" : m[3]}`);
  for (const q of quantitiesOf(t)) {
    out.push({ raw: q.raw, norm: q.norm.replace(/日$/, "天") });
    t = t.replace(q.raw, "　".repeat(q.raw.length));
  }
  take(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, (m) => `-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`);
  take(new RegExp(`(?<![\\d第])(\\d[\\d,，]*(?:\\.\\d+)?)\\s*(万)?\\s*(${MORE_UNIT})`, "g"), (m) => (m[3] === "年" && /^(?:19|20)\d\d$/.test(m[1]!) ? null : `${num(m[1]!) * big(m[2])}${m[3] === "名" ? "人" : m[3] === "个工作日" ? "工作日" : m[3]}`));
  take(/(?<![\d第])(\d[\d,，]*(?:\.\d+)?)\s*(亿|万)/g, (m) => `${Math.round(num(m[1]!) * big(m[2]) * 100) / 100}元`);
  return out;
}
/** 稿中的数在不在范围内。省略年份的日期按月日对；只写到月的，范围里有那个月的日期就算在内。 */
export const inScope = (norm: string, scope: ReadonlySet<string>): boolean =>
  scope.has(norm) || (/^-\d\d-\d\d$/.test(norm) && [...scope].some((x) => /^\d{4}-/.test(x) && x.endsWith(norm))) || (/^\d{4}-\d\d$/.test(norm) && [...scope].some((x) => x.startsWith(`${norm}-`)));

/**
 * 一句话里哪些数是在承认。只排除三种看得准的：明写不认可的那半句；“原告主张……，被告仅认可其中……”里对方主张的、合同约定的数；
 * “依某年某月某日的某合同”里指明文件用的日期。其余都算，宁可误拦。
 */
export function admittedQuantities(sentence: string, ourRoles: readonly string[] = []): { raw: string; norm: string }[] {
  const parts = sentence.split(/(?<=[，,])(?!\d)/);
  const admits = parts.map((c) => admissionWords(c, ourRoles).length > 0);
  const only = parts.findIndex((c, i) => admits[i] && /(?:仅|只)/.test(c) && scopeQuantitiesOf(c).length > 0);
  return parts.flatMap((c, i) => {
    if (!admits[i] && /(?:不|未|难以|无法)(?:能|予|予以)?(?:认可|承认|确认)|否认/.test(c) && !/(?:不|未|无从|无法)(?:予)?否认/.test(c)) return [];
    if (only > i && !admits[i] && new RegExp(`(?:${ROLES}|对方)(?:${SAID}|所称)|约定`).test(c)) return [];
    const cut = admits[i] ? c : c.replace(/(?:就|依|依据|根据|按照|按)\s*(?:双方)?(?:于)?\s*\d{4}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}\s*日?\s*(?=(?:签订|订立|签署|达成|出具)?的?(?:《|[^，。；]{0,10}(?:合同|协议|订单|约定书)))/g, "");
    return scopeQuantitiesOf(cut);
  });
}

export interface CheckFinding {
  /** 稳定编号：内容变了编号就变，原来的标记自动失效 */
  item: string;
  kind: "placeholder" | "admission" | "partial_number" | "served_date" | "no_response" | "cross_exam" | "procedural" | "decided_not_written";
  title: string;
  quote: string | null;
  block: string | null;
  block_no: number | null;
  issue_id: string | null;
  issue_no: number | null;
  inferred: boolean;
  /** fix 只能改稿或改决定；mark 起草人可以标误拦；reason 签发人凭理由放行 */
  release: "fix" | "mark" | "reason";
}

const bigrams = (t: string): Set<string> => {
  const c = t.replace(/[^\p{L}\p{N}]/gu, "");
  return new Set(Array.from({ length: Math.max(0, c.length - 1) }, (_x, i) => c.slice(i, i + 2)));
};
const overlap = (a: string, b: string): number => {
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / Math.min(A.size, B.size);
};

/**
 * 一段在回应哪一项主张，按什么认出来的：
 * recorded 起草时记下的；section 小标题、表格格子本来就不单独记，跟着它那一节、那张表前面的正文走；named 句子自己写明“对第二项请求”且内容也对得上；
 * similar 只是文字相近——只用来给律师指路，不用来放行。
 */
export type BlockAim = { list: IssueView[]; by: "recorded" | "section" | "named" | "similar" | "none" };
const headLevel = (kind: string): number | null => (kind === "heading" ? 1 : /^h[1-6]$/.test(kind) ? Number(kind[1]) : null);
const NAMED_RE = /(?:对|就|针对|关于)?(?:申请人|原告|上诉人|对方)?的?第\s*([一二三四五六七八九十]{1,3}|\d{1,2})\s*项[^，。；]{0,16}(?:请求|主张|差额)/g;
export function aimsOfBlocks(blocks: readonly CheckBlock[], opp: readonly IssueView[]): BlockAim[] {
  const own = (b: CheckBlock): IssueView[] => (b.issues && b.issues.length > 0 ? opp.filter((i) => b.issues!.includes(i.issue_id)) : []);
  const uniq = (xs: readonly IssueView[]): IssueView[] => [...new Map(xs.map((i) => [i.issue_id, i])).values()];
  let body: IssueView[] = []; // 这一节里最近一段记了对应的正文
  return blocks.map((b, at): BlockAim => {
    const rec = own(b);
    const level = headLevel(b.kind);
    if (level !== null) body = [];
    if (rec.length > 0) {
      body = rec;
      return { list: rec, by: "recorded" };
    }
    if (level !== null) {
      const under: IssueView[] = [];
      for (const x of blocks.slice(at + 1)) {
        const l = headLevel(x.kind);
        if (l !== null && l <= level) break;
        under.push(...own(x));
      }
      if (under.length > 0) return { list: uniq(under), by: "section" };
    }
    if (b.kind === "cell" && body.length > 0) return { list: body, by: "section" };
    const named = [...b.text.matchAll(NAMED_RE)].flatMap((m) => {
      const n = /^\d/.test(m[1]!) ? Number(m[1]) : cnAmountToNumber(m[1]!);
      const i = opp.find((x) => x.order === n);
      // 序号之外还要内容对得上：“第四项病假工资差额请求”里的“病假工资差额”在那一项的原话里有
      const said = m[0].replace(/^[\s\S]*?项/, "").replace(/请求|主张/g, "");
      return i && (overlap(said, i.text) >= 0.5 || overlap(b.text, i.text) >= 0.2) ? [i] : [];
    });
    if (named.length > 0) return { list: uniq(named), by: "named" };
    const best = opp.map((i) => [overlap(b.text, i.text), i] as const).sort((x, y) => y[0] - x[0])[0];
    return best && best[0] >= 0.5 ? { list: [best[1]], by: "similar" } : { list: [], by: "none" };
  });
}

/** 律师在承认范围里交代了要算、没有自己写出得数：“逐月算清楚写进正文”“写出具体差额”。 */
const TO_CALC_RE = /算清楚|算出|算明白|列(?:清楚|明|出)?算式|算式列|写(?:出|明)(?:具体)?(?:的)?(?:差额|数额|金额)|重(?:新)?(?:计)?算|按[^，。；]{0,24}(?:补足|折算|计算)/;
/** 承认范围里真正认下的数：“不认可用 7,420 元作基数”“是 5,600 元，不是 7,420 元”里被排除的不算。 */
export const scopeNorms = (scope: string | null): Set<string> =>
  new Set((scope ?? "").split(/[，。；;\n]/).filter((c) => !/不认(?:可|账)?|不承认|不同意|不是|而非|并非|否认/.test(c)).flatMap((c) => scopeQuantitiesOf(c).map((q) => q.norm)));
const yuanCents = (norm: string): number | null => (/^[\d.]+元$/.test(norm) ? Math.round(Number(norm.slice(0, -1)) * 100) : null);

/**
 * 这个数超没超出“承认到哪里”。calc：计算工具算出来过的数（分）。
 * 对方要的全额一律算超出——只认一部分的，不会正好等于他要的数；律师交代要算、或范围里没写金额的，用工具算出来的金额算在内。
 */
export function offScope(norm: string, partial: readonly IssueView[], calc: ReadonlySet<number> = new Set()): "claimed" | "out" | null {
  const scope = new Set(partial.flatMap((i) => [...scopeNorms(i.scope)]));
  if (inScope(norm, scope)) return null;
  const c = yuanCents(norm);
  if (c !== null && partial.some((i) => scopeQuantitiesOf(`${i.text}\n${i.quote ?? ""}`).some((q) => q.norm === norm))) return "claimed";
  if (c !== null && calc.has(c) && (partial.some((i) => TO_CALC_RE.test(i.scope ?? "")) || ![...scope].some((x) => yuanCents(x) !== null))) return null;
  return "out";
}
/** 一句写了承认的话里，哪些数超出了律师定的范围。写了不认可的半句不看；同一段里另外几项认下的数也算在内。 */
export function overScope(sentence: string, list: readonly IssueView[], ourRoles: readonly string[] | undefined, calc: ReadonlySet<number> | undefined): { raw: string; norm: string; off: "claimed" | "out"; issue: IssueView }[] {
  const partial = list.filter((i) => i.choice === "partial");
  if (partial.length === 0 || admissionWords(sentence, ourRoles).length === 0) return [];
  const given = new Set(list.filter((i) => i.choice === "admit").flatMap((i) => scopeQuantitiesOf(`${i.text}\n${i.quote ?? ""}`).map((q) => q.norm)));
  return admittedQuantities(sentence, ourRoles).flatMap((q) => {
    const off = given.has(q.norm) ? null : offScope(q.norm, partial, calc);
    return off === null ? [] : [{ ...q, off, issue: partial.find((i) => off === "claimed" && i.text.includes(q.raw)) ?? partial[0]! }];
  });
}
const clip = (t: string, n: number): string => ([...t].length > n ? `${[...t].slice(0, n).join("")}…` : t);

export interface CheckInput {
  /** 程序性事项算得出的截止日与今天（只有答辩状用） */
  procDues?: readonly { proc_key: string; due: string; registered: boolean; /** 日子是开庭那天 */ hearing?: boolean }[];
  today?: string;
  docType: DocType;
  blocks: readonly CheckBlock[];
  issues: readonly IssueView[];
  /** 有没有段落对应记录（没有的整份按推断） */
  refsKnown: boolean;
  /** 我方在本案的诉讼地位（被告、答辩人…） */
  ourRoles?: readonly string[];
  /** 计算工具算出来过的数（分） */
  calc?: ReadonlySet<number>;
}

export function runDeliveryChecks(p: CheckInput): CheckFinding[] {
  const out: CheckFinding[] = [];
  const opp = p.issues.filter((i) => i.type === "opponent");
  const byNo = new Map(opp.map((i) => [i.order, i]));
  const at = (b: CheckBlock) => ({ block: b.key, block_no: b.no });

  // ① 还有占位：不能放行。已经定了只是没写出来的，单列一类，一次“按已定的写出来”解决
  for (const b of p.blocks)
    for (const m of b.text.matchAll(PLACEHOLDER_RE)) {
      const i = byNo.get(Number(m[1]));
      const decided = i !== undefined && i.choice !== "undecided";
      out.push({ item: `ph:${b.key}:${m[1]}`, kind: decided ? "decided_not_written" : "placeholder", title: decided ? `第 ${m[1]} 项已定，还没写进稿子` : `第 ${m[1]} 项还没定怎么回应`, quote: m[0], ...at(b), issue_id: i?.issue_id ?? null, issue_no: Number(m[1]), inferred: false, release: "fix" });
    }

  // 助手用的内部标记不该出现在稿子里
  for (const b of p.blocks) if (RAW_MARK_RE.test(b.text)) out.push({ item: `mk:${sha(b.key + b.text)}`, kind: "placeholder", title: "这一段还留着内部标记“〖回应…〗”，请改掉", quote: RAW_MARK_RE.exec(b.text)?.[0] ?? null, ...at(b), issue_id: null, issue_no: null, inferred: false, release: "fix" });

  // ①′ 没定、稿里也没有占位的：占位被删掉、或者直接写了态度，都不能当成律师定过了
  if (RESPONSE_DOCS.has(p.docType)) {
    const held = new Set(p.blocks.flatMap((b) => [...b.text.matchAll(PLACEHOLDER_RE)].map((m) => Number(m[1]))));
    const open = opp.filter((i) => i.choice === "undecided" && !held.has(i.order));
    const writtenAt = (i: IssueView): CheckBlock | undefined => p.blocks.find((b) => b.issues?.includes(i.issue_id));
    const elsewhere: IssueView[] = [];
    for (const i of open) {
      const b = writtenAt(i);
      if (p.docType !== "answer" && !b) {
        elsewhere.push(i);
        continue;
      }
      out.push({ item: `und:${i.issue_id}`, kind: "placeholder", title: b ? `第 ${i.order} 项你还没定怎么回应，稿里已经写了` : `第 ${i.order} 项还没定怎么回应，稿里也没有写`, quote: b ? [...b.text].slice(0, 200).join("") : i.text, block: b?.key ?? null, block_no: b?.no ?? null, issue_id: i.issue_id, issue_no: i.order, inferred: false, release: "fix" });
    }
    // 代理词、质证意见不必逐项回应：合成一条，写明理由即可
    if (elsewhere.length > 0) out.push({ item: `und:${sha(elsewhere.map((i) => i.issue_id).sort().join())}`, kind: "no_response", title: `对方主张第 ${elsewhere.map((i) => i.order).join("、")} 项还没定，这份文书里也没有写到`, quote: null, block: null, block_no: null, issue_id: elsewhere[0]!.issue_id, issue_no: elsewhere[0]!.order, inferred: false, release: "reason" });
  }

  if ((p.docType === "answer" || p.docType === "statement" || p.docType === "cross_exam") && opp.length > 0) {
    const aims = aimsOfBlocks(p.blocks, opp);
    p.blocks.forEach((b, at_) => {
      if (b.kind === "title") return;
      const { list, by } = aims[at_]!;
      const inferred = by === "recorded" ? b.inferred : true;
      for (const st of sentencesOf(b.text)) {
        const words = admissionWords(st, p.ourRoles);
        if (words.length === 0) continue;
        const admitted = list.filter((i) => i.choice === "admit");
        const partial = list.filter((i) => i.choice === "partial");
        // ② 承认类用词对不上律师选的“承认”“部分承认”。只是文字相近的不放行，请人核一眼；话说清楚是哪一种，不能把定过的说成没定
        if ((admitted.length === 0 && partial.length === 0) || (by === "similar" && p.refsKnown)) {
          const wrote = `写了“${[...new Set(words)].join("”“")}”`;
          const i = admitted[0] ?? partial[0] ?? list[0] ?? null;
          const was = i ? `第 ${i.order} 项（${i.choice === "undecided" ? "还没定怎么回应" : `定的是“${CHOICE_LABEL[i.choice] ?? i.choice}”`}）` : "";
          const title = i
            ? by === "similar"
              ? `${wrote}，看着是在说${was}，请核对`
              : `${wrote}，可这里回应的是${was}`
            : opp.some((x) => x.choice === "admit" || x.choice === "partial")
              ? `${wrote}，系统没认出在说哪一项，请看一眼是不是定过要承认的`
              : `${wrote}，但没有哪一项定过承认`;
          out.push({ item: `adm:${sha(st + "|" + list.map((x) => `${x.issue_id}=${x.choice}`).join())}`, kind: "admission", title, quote: st, ...at(b), issue_id: i?.issue_id ?? null, issue_no: i?.order ?? null, inferred, release: "mark" });
          continue;
        }
        // ③ 部分承认：句中的数额、日期、数量要在“承认到哪里”之内
        if (admitted.length === 0 && partial.length > 0)
          for (const { off, issue: one, ...q } of overScope(st, partial, p.ourRoles, p.calc)) {
            const title = off === "claimed" ? `第 ${one.order} 项只承认一部分，这句却照写了对方主张里的“${q.raw}”` : `第 ${one.order} 项承认到“${clip(one.scope ?? "", 40)}”，没有提到“${q.raw}”`;
            out.push({ item: `num:${sha(`${st}|${q.norm}|${partial.map((i) => i.scope).join()}`)}`, kind: "partial_number", title, quote: st, ...at(b), issue_id: one.issue_id, issue_no: one.order, inferred, release: "mark" });
          }
      }
    });
    // ④ 已定回应方式、稿中没有对应段落
    if (p.docType === "answer" && p.refsKnown) {
      const covered = new Set(p.blocks.flatMap((b) => b.issues ?? []));
      for (const i of opp) if (i.choice !== "undecided" && !covered.has(i.issue_id)) out.push({ item: `resp:${i.issue_id}:${i.choice}`, kind: "no_response", title: `第 ${i.order} 项已定，但稿中找不到单独的回应`, quote: i.text, block: null, block_no: null, issue_id: i.issue_id, issue_no: i.order, inferred: false, release: "reason" });
    }
  }

  // ⑤ 签发答辩状、仲裁答辩书时，五项程序性事项不能停在待定
  if (p.docType === "answer")
    for (const i of p.issues.filter((x) => x.type === "procedural")) {
      const d = procDef(i.track, i.proc_key);
      if (d?.must && i.choice === "undecided") out.push({ item: `proc:${i.issue_id}`, kind: "procedural", title: `${i.text}：还没定提不提（${procLast(d.last, p.procDues?.find((x) => x.proc_key === i.proc_key), p.today)}）`, quote: null, block: null, block_no: null, issue_id: i.issue_id, issue_no: null, inferred: false, release: "fix" });
    }

  // ⑥ 质证意见：每份证据真实性、合法性、关联性、证明目的四项都要有意见
  if (p.docType === "cross_exam") out.push(...crossExamGaps(p.blocks));
  // 同一句话在稿里出现两次，编号相同：只列一条，处理一次
  return [...new Map(out.map((f) => [f.item, f])).values()];
}

/** “答辩期满前提出，12 月 24 日截止（还有 1 天），还没登记”：争点页上算出来的日子，签发页一样要看得到（V56 界面评审 N10）。 */
function procLast(last: string, hit: { due: string; registered: boolean; hearing?: boolean } | undefined, today: string | undefined): string {
  if (!hit || !today) return `${last}提出`;
  const n = Math.round((Date.parse(hit.due) - Date.parse(today)) / 86_400_000);
  const when = `${Number(hit.due.slice(5, 7))} 月 ${Number(hit.due.slice(8, 10))} 日`;
  if (hit.hearing) return `${last}提出，${when}开庭（${n < 0 ? "已过" : n === 0 ? "今天" : `还有 ${n} 天`}）`;
  return `${last}提出，${n < 0 ? `${when}已过` : `${when}截止（${n === 0 ? "今天" : `还有 ${n} 天`}）`}${hit.registered ? "" : "，还没登记"}`;
}

const FOUR = ["真实性", "合法性", "关联性", "证明目的"] as const;
/** 按表格行核对；同一行里某一栏空着、或整节没有提到某一项的列出来。 */
function crossExamGaps(blocks: readonly CheckBlock[]): CheckFinding[] {
  const out: CheckFinding[] = [];
  const groups = new Map<string, CheckBlock[]>();
  for (const b of blocks) groups.set(b.section, [...(groups.get(b.section) ?? []), b]);
  for (const [sec, bs] of groups) {
    if (!/证据\s*[一二三四五六七八九十\d]+|证据[（(]?[一二三四五六七八九十\d]+/.test(sec)) continue;
    const text = bs.map((b) => b.text).join("\n");
    const miss = FOUR.filter((f) => !text.includes(f) && !(f !== "证明目的" && /三性/.test(text)));
    if (miss.length > 0) out.push({ item: `xe:${sha(sec + miss.join())}`, kind: "cross_exam", title: `${sec}：没有${miss.join("、")}的意见`, quote: null, block: bs[0]!.key, block_no: bs[0]!.no, issue_id: null, issue_no: null, inferred: false, release: "reason" });
  }
  return out;
}

/** 时效抗辩没有选“提”，稿中又承认或部分承认了一项金钱债务：签发页在时效那一行提示。 */
/** 认的是“欠着多少、同意付”，才和时效有关；认签过合同、租金标准、交付过，不算（V56 第七轮界面评审 R6）。 */
const OWED = /欠|借款|未(?:支付|付|还|清偿|结清|偿还)|同意(?:支付|付|偿还|归还|给付)|应(?:付|还)(?!日|款日|时间)/;
/** 部分认可：看认的范围；范围只写了一个数（“200万元”）的，再看这一项说的是不是欠款。 */
const admitsDebt = (i: IssueView): boolean => i.choice !== "partial" || i.scope === null ? OWED.test(i.text) : OWED.test(i.scope) || (/^[约仅\s]*(?:人民币|￥|¥)?\s*[\d,，.]+\s*(?:亿|万|千)?元/.test(i.scope) && OWED.test(i.text));
export function limitationWarning(issues: readonly IssueView[]): IssueView | null {
  const lim = issues.find((i) => i.type === "procedural" && i.proc_key === "limitation");
  if (!lim || lim.choice === "raise") return null;
  return issues.find((i) => i.type === "opponent" && (i.choice === "admit" || i.choice === "partial") && admitsDebt(i)) ?? null;
}

// ─── 导出对外版时的三项检查 ───

export type ExportCheck = { key: "tokens" | "parties" | "placeholders" | "blanks" | "sheets"; label: string; state: "ok" | "fail" | "na"; detail: string | null; items?: Blank[] };

const TOKEN_RE = /〔[^〔〕]{1,12}·[0-9A-Z]{4,12}〕/g;
const OUR_ROLE: Readonly<Record<string, readonly string[]>> = {
  原告: ["原告", "起诉人", "上诉人", "申请人"],
  被告: ["被告", "答辩人", "被上诉人"],
  申请人: ["申请人", "申请执行人", "原告"],
  被申请人: ["被申请人", "答辩人", "被执行人", "被告"],
  上诉人: ["上诉人"],
  被上诉人: ["被上诉人", "答辩人"],
  第三人: ["第三人"],
};
const OPP_ROLE: Readonly<Record<string, readonly string[]>> = {
  原告: ["被告", "答辩人", "被上诉人"],
  被告: ["原告", "被答辩人", "上诉人"],
  申请人: ["被申请人", "答辩人", "被执行人"],
  被申请人: ["申请人", "被答辩人", "申请执行人"],
  上诉人: ["被上诉人"],
  被上诉人: ["上诉人", "被答辩人"],
  第三人: [],
};
/** 二审、反诉、不服仲裁起诉：称谓按这份文书所在的程序定，不按事项里登记的一审（仲裁）地位。返回 [我方可用的称谓, 对方可用的称谓]。 */
function rolesIn(key: string, docType: DocType, filename: string, text: string): [readonly string[], readonly string[]] {
  const appeal = /(?<!被)上诉人/.test(text) && /被上诉人/.test(text) && !key.includes("上诉");
  if (/上诉状/.test(filename)) return [["上诉人"], ["被上诉人"]];
  if (docType === "answer" && appeal) return [["答辩人", "被上诉人"], ["被答辩人", "上诉人"]];
  if (docType === "answer" && /再审(?:被)?申请人/.test(text)) return [["答辩人", "被申请人"], ["被答辩人", "申请人"]];
  // 第三人答辩：对方是原告还是被告都可以，只看我方那几处写的是不是第三人
  if (key === "第三人") return [["第三人", "答辩人", "上诉人", "被上诉人", "申请人", "被申请人"], ["原告", "被告", "被答辩人", "上诉人", "被上诉人", "申请人", "被申请人"]];
  const initiator = key === "原告" || key === "申请人";
  if (docType === "answer" && !/反诉状/.test(filename) && (/反诉/.test(filename) || (initiator && /反诉原告|反诉答辩|(?:提出|提起)的?反诉/.test(text)))) return [["答辩人", "反诉被告"], ["被答辩人", "反诉原告"]];
  if (docType === "complaint" && /起诉状/.test(filename) && key.includes("申请人")) return [["原告", "起诉人"], ["被告"]];
  const keep = (r: readonly string[]): readonly string[] => (appeal ? r.filter((x) => !x.includes("上诉")) : r);
  return [keep(OUR_ROLE[key]!), keep(OPP_ROLE[key]!)];
}
const ROLE_WORDS = "反诉原告|反诉被告|被上诉人|上诉人|被答辩人|答辩人|被执行人|申请执行人|被申请人|申请人|起诉人|原告|被告|第三人";
/** 名字前面写着的称谓与括注。名字后面紧跟着分公司、分行的是另一个主体，不算。 */
function roleHeads(text: string, name: string): { role: string; note: string }[] {
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${ROLE_WORDS})(?:（([^）]{0,24})）)?\\s*[：:]?\\s*${n}(?![^，,、；;。：:（(\\s]{0,12}(?:分公司|分行|支行|分所|分店|营业部|办事处|子公司|分部))`, "g");
  return [...text.matchAll(re)].map((m) => ({ role: m[1]!, note: m[2] ?? "" }));
}
/** 括注里的一审（本诉、仲裁）地位；反诉地位换算成本诉地位。没写的返回 null。 */
function baseRole(raw: string, key: string): "发起" | "应对" | null {
  // 登记的是仲裁地位、括注里也写了仲裁地位的，拿这一项比（“答辩人（被告、仲裁申请人）”）
  const arb = /仲裁(被)?申请人/.exec(raw);
  if (arb && key.includes("申请人")) return arb[1] ? "应对" : "发起";
  // “再审申请人、再审被申请人”说的是再审阶段，不是一审地位
  const note = raw.replace(/再审(?:被)?申请人/g, "");
  if (/反诉被告|被反诉人/.test(note)) return "发起";
  if (/反诉原告|反诉人/.test(note)) return "应对";
  if (/被告|被申请人/.test(note)) return "应对";
  if (/原告|申请人/.test(note)) return "发起";
  return null;
}
const clash = (role: string, base: "发起" | "应对" | null): boolean => (role === "答辩人" && base === "发起") || (role === "被答辩人" && base === "应对");
/** 括注说的那一方是不是事项里登记的我方；登记的就是二审地位、第三人的，括注核不了，当作一致。 */
const sameSide = (base: "发起" | "应对", key: string): boolean => (key === "原告" || key === "申请人" ? base === "发起" : key === "被告" || key === "被申请人" ? base === "应对" : true);

/**
 * 登记的立场是“用人单位”“卖方”“出租人”这类、不是诉讼地位的：按这份文书是谁提出的换算。
 * 起诉状、申请书、上诉状是提出的一方，答辩状是应对的一方；仲裁里叫申请人、被申请人，法院里叫原告、被告。
 * 代理词、质证意见两边都会写，只认文中“受某某（被申请人）委托”或事项名称里写明的地位；还判不出就返回 null，由界面如实说系统没能判断。
 */
export function litigationRole(p: { stance: string; docType: DocType; filename: string; text: string; title?: string | null; client?: string | null }): string | null {
  // “被告（反诉原告）”：先写的那个才是登记的地位
  const direct = Object.keys(OUR_ROLE).filter((k) => p.stance.includes(k)).sort((a, b) => p.stance.indexOf(a) - p.stance.indexOf(b) || b.length - a.length)[0];
  if (direct) return direct;
  if (!p.stance.trim() || /顾问|其他/.test(p.stance)) return null;
  const head = `${p.filename}\n${p.text.slice(0, 800)}`;
  // “不服仲裁裁决”起诉到法院的文书里也有“仲裁”两个字：先看文书名，再看有没有写给仲裁委
  const arb = /仲裁/.test(p.filename) || (!/民事|起诉|上诉/.test(p.filename) && /仲裁(?:委|庭)|劳人仲案|仲案字/.test(head) && !/人民法院|民初|民终/.test(head));
  if (/反诉|反请求|反申请|再审/.test(head)) return null;
  if (/上诉状/.test(p.filename)) return "上诉人";
  const side = (on: boolean): string => (arb ? (on ? "申请人" : "被申请人") : on ? "原告" : "被告");
  if (p.docType === "complaint") return side(true);
  if (p.docType === "answer") return /被上诉人/.test(head) ? "被上诉人" : side(false);
  const ours = (p.client ?? "").split(/[、,，;；\n]/).map((x) => x.trim()).filter((x) => x.length >= 2);
  const said = [...p.text.matchAll(new RegExp(`(?:接受|受|作为|系)(?:本案)?([^，。；\\n]{0,40}?)(?<!被)(${LIT_ROLES})([^，。；\\n]{0,40}?)(?:的)?(?:委托|代理)`, "g"))].filter((m) => ours.length === 0 || ours.some((n) => m[0].includes(n))).map((m) => m[2]!);
  const titled = new RegExp(`(?<!被)(${LIT_ROLES})(?:一?方|答辩|应诉|代理|申请|起诉|上诉)`).exec(p.title ?? "")?.[1];
  const found = new Set([...said, ...(said.length === 0 && titled ? [titled] : [])]);
  return found.size === 1 ? [...found][0]! : null;
}
const LIT_ROLES = "被申请人|申请人|被上诉人|上诉人|原告|被告|第三人";
export const ourRolesOf = (p: Parameters<typeof litigationRole>[0]): readonly string[] => OUR_ROLE[litigationRole(p) ?? ""] ?? [];

/**
 * 当事人名称与诉讼地位交叉核对：我方的名字只出现在我方的位置上。只对诉讼文书做；
 * 事项里没填当事人、或系统判断不出我方地位的，分别如实写，不打勾。
 */
export function exportChecks(p: { docType: DocType; text: string; filename: string; stance: string; client: string | null; counterparty: string | null; title?: string | null; blanks?: readonly Blank[] }): ExportCheck[] {
  const tokens = [...new Set([...p.text.matchAll(TOKEN_RE), ...p.filename.matchAll(TOKEN_RE)].map((m) => m[0]))];
  const out: ExportCheck[] = [{ key: "tokens", label: "代号残留", state: tokens.length > 0 ? "fail" : "ok", detail: tokens.length > 0 ? `还有 ${tokens.length} 个代号没有换回真名：${tokens.slice(0, 3).join("、")}` : null }];
  // 【待填】和“（原文待核）”：什么文书都不能带着它们交出去
  const blanks = p.blanks ?? blanksIn([{ key: null, no: null, text: p.text }]);
  // 合同里的【】是留给双方填的；函件、诉状里的多半是忘了填，只提一句不拦
  const empty = MAIN_OUTBOUND(p.filename) ? emptySlots(p.text) : 0;
  const blankCheck = (): number => out.push({ key: "blanks", label: "没补完的空", state: blanks.length > 0 ? "fail" : "ok", detail: blanks.length > 0 ? `还有 ${blanks.length} 处，补好或删掉才能交出去` : empty > 0 ? `另有 ${empty} 处空着的【】：是留给签字的人填的就不用管，不是的请补上` : null, ...(blanks.length > 0 ? { items: blanks.slice(0, 60) } : {}) });
  const raw = RAW_MARK_RE.test(p.text);
  if (!LITIGATION_DOCS.has(p.docType) && !raw) {
    out.push({ key: "parties", label: "当事人名称与地位", state: "na", detail: /异议|反诉|申请书/.test(p.filename) ? "这类文书系统不核对当事人地位，请自行核对首部" : null }, { key: "placeholders", label: "还没定怎么回应的主张", state: "na", detail: null });
    blankCheck();
    return out;
  }
  const key = litigationRole(p);
  const names = (v: string | null): string[] => (v ?? "").split(/[、,，;；\n]/).map((x) => x.trim()).filter((x) => x.length >= 2);
  const ours = names(p.client);
  const theirs = names(p.counterparty);
  const unknown =
    ours.length === 0 && theirs.length === 0
      ? "事项里没有填客户和相对方，没法核对，请自行核对首部"
      : !p.stance.trim()
        ? "事项里没有填我方立场，没法核对，请自行核对首部"
        : !key
          ? `系统没能判断我方在这份文书里是哪一方（事项里登记的立场是“${p.stance}”），请自行核对首部`
          : null;
  if (unknown || !key) out.push({ key: "parties", label: "当事人名称与地位", state: "na", detail: unknown });
  else {
    const bad: string[] = [];
    // 一审答辩状：答辩的就是被告。“答辩人（原告）：对方”括注与称谓自相矛盾，单看括注会放过
    const plain = p.docType === "answer" && !/上诉|再审|反诉|仲裁/.test(`${p.filename}\n${p.text.slice(0, 600)}`);
    const [oursRoles, oppRoles] = rolesIn(key, p.docType, p.filename, p.text);
    for (const [list, good, wrong, who] of [
      [ours, oursRoles, oppRoles, "我方"],
      [theirs, oppRoles, oursRoles, "对方"],
    ] as const)
      for (const n of list)
        for (const h of roleHeads(p.text, n)) {
          // 括注里写了原审、本诉、仲裁地位的，以括注为准：“上诉人（原审被告）”就是被告
          const base = baseRole(h.note, key);
          const ok = base && key !== "第三人" ? sameSide(base, key) === (who === "我方") : good.includes(h.role) || !wrong.includes(h.role);
          if (!ok || (plain && clash(h.role, base))) bad.push(`“${h.role}${h.note ? `（${h.note}）` : ""}”后面写的是${who}当事人“${n}”`);
        }
    for (const n of ours) if (!p.text.includes(n)) bad.push(`稿中没有出现我方当事人“${n}”的全称`);
    out.push({ key: "parties", label: "当事人名称与地位", state: bad.length > 0 ? "fail" : "ok", detail: bad.length > 0 ? [...new Set(bad)].slice(0, 4).join("；") : null });
  }
  const ph = [...p.text.matchAll(PLACEHOLDER_RE)].length + (raw ? 1 : 0);
  out.push({ key: "placeholders", label: "还没定怎么回应的主张", state: ph > 0 ? "fail" : "ok", detail: ph > 0 ? `还有 ${ph} 处` : null });
  blankCheck();
  return out;
}

/** 对外版的文件名：文书名-日期，不带内部文件名里的草稿、版本、内部版字样。 */
export function externalFilename(filename: string, date: string, form: "clean" | "redline" = "clean"): string {
  const ext = /\.[a-z0-9]+$/i.exec(filename)?.[0] ?? ".docx";
  const name = filename
    .slice(0, filename.length - ext.length)
    .replace(TOKEN_RE, "")
    .replace(/[（(][^（）()]*(?:草稿|内部|修订|清洁|讨论|征求意见|对外|v\d+|第\s*\d+\s*版)[^（）()]*[）)]/gi, "")
    .replace(/[-_—\s]*(?:草稿|内部版|内部稿|修订稿|清洁稿|终稿|定稿|final|draft|v\d+)$/gi, "")
    .replace(/[-_—](?:\d{8}|\d{4}-\d{2}-\d{2})$/, "")
    .trim()
    .replace(/[-_—\s]+$/, "");
  // 带修订痕迹发给对方的，名字上写明是修订稿；干净稿不写
  return `${name || "文书"}${form === "redline" ? "（修订稿）" : ""}-${date.replace(/-/g, "")}${ext}`;
}
