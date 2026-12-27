/**
 * 成果里的事实角标（v9.4 第 21 批 C-03 残余；评审 C1 §4.3“事实引用也要同样可回溯”）：
 * 文书里写到的事实（“2026 年 3 月 1 日买方签收”）对到本事项的事实行——对上律师已确认的事实，角标显示“已确认事实”；
 * 只对上 AI 提交、律师还没确认的，显示“未确认事实”。悬停看事实原句、出处文件与原文。把“只有确认过的事实进文书”这条规则显示出来。
 *
 * 第 75 批（D-332）：界面上角标改为标在“事实所在段落”的右上角；关联也收紧——状态必须来自真实确认记录，关联本身也要可信：
 * - 锚仍是完整日期（YYYY-MM-DD；事实行里最稳定的字段），但日期所在句必须**写的就是这条事实**：句子与事实原句的字二元组重合
 *   （代号〔…〕按整体算）≥ 1/3；或该日期只有这一条事实、句中至少有一处与它相同；或句中出现它的主体 / 金额且重合 ≥ 0.15，才算对上；
 * - 法条施行 / 生效 / 公布 / 修正日期（“2024 年 7 月 1 日起施行”）不是案件事实，不参与；
 * - 同一日期多条事实时取最像的一条（并列时取较弱的状态：宁可标“未确认”，不把没确认的说成已确认）；
 * - 同段同日的其他事实：日期对上之后，同一日期的其他事实若在**日期所在段落**里写得很清楚（事实原句的字二元组 ≥ 1/2 出现在该段），
 *   也挂到这一处——段落右上角取段内最弱状态，不会因为只挂了最像的一条而把段里另一条没确认的事实说成“已确认”
 *   （集成走查 12-03：“2026 年 3 月 1 日签订合同……合同第五条约定……”一段，只确认签订就显示了“已确认事实”）；
 * - 对不上的不标（不是“没有依据”的结论）；已驳回的事实行不参与。纯读，不存结论（事实状态变了角标跟着变）。
 * 不对上的那一处照样计数（第几次出现），与界面 lib/cite-scan.ts scanMarks 的编号保持一致。
 *
 * 第 75 批复评 P0（否决：只按日期挂事实）：段落另按本事项全部事实算相关，段内每处具体内容（日期、金额、期限、数量）
 * 都要有已确认事实对上才是“已确认事实”；推算出来、事实里没有的写进 unmatched。规则见 artifactFactMarks。
 */
import type { KernelDb } from "../db.ts";
import { extractCitations } from "../tools/tools/citations.ts";
import { calcCentsOf, calcDaysOf } from "./unchecked-amounts.ts";

export interface FactMark {
  /** 成果里的日期原文（第 nth 次出现）。 */
  raw: string;
  nth: number;
  status: "confirmed" | "proposed";
  /** 这一处所在段落写到的事实（日期对上的在前，再是段落写的就是它的、写了段内具体内容的；至多 6 条，未确认的优先列出）。段内各处相同。 */
  facts: { fact_id: string; statement: string; status: "confirmed" | "proposed"; filename: string | null; quote: string | null; decided_by: string | null }[];
  /**
   * 第 75 批复评 P0：段内写了、却没有任何已确认事实原句对上的具体内容（日期、金额、期限、数量），
   * 如由“验收合格之日起 30 日内”推算出的“2026年4月14日”。有则整段“未确认事实”；没有时不给这个字段。
   */
  unmatched?: string[];
  /** 对不上的具体内容里，这件事的材料原件写着的（V57 第六轮界面评审必改 2）：不是凭空来的，只是没进事实清单。 */
  sourced?: { value: string; filename: string }[];
  /** 事实清单里也写着这个日期、数字，只是没认出这一句说的是不是同一件事（V56 第十轮界面评审 U5，D-662）：请律师自己看一眼。 */
  elsewhere?: string[];
  /** unmatched、elsewhere 里的每一处在成果里第几次出现：点过去要停在那个日期、金额上，不是停在这一句别的字上（V57 第七轮界面评审该改 3） */
  spots?: { value: string; nth: number }[];
  /** 段内由计算工具算出来的金额、日期（V56 第八轮界面评审 S11，D-623）：不当成没确认的事实，悬停里写“由计算得出”。 */
  computed?: string[];
  /** 事实是对上了，可这一句还写了确认过的事实里没有的内容：悬停里说清；只靠日期对上、大半写的是别的事的，标“未确认”（V56 第十三轮技术评审建议 1，D-658）。 */
  other?: true;
  /** 第 75 批第二轮评审 N3：所在段落的序号（按换行数，从 0 起）。界面每段只画一枚角标，汇总按段数（同段几处日期只算一段）。 */
  para: number;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 一个日期在中文文书里的常见写法（按长度从长到短，避免短写法先命中长写法的一部分）。 */
export function dateForms(day: string): string[] {
  const m = DAY.exec(day);
  if (!m) return [];
  const [, y, mo, d] = m as unknown as [string, string, string, string];
  const mi = String(Number(mo));
  const di = String(Number(d));
  return [...new Set([`${y} 年 ${mo} 月 ${d} 日`, `${y} 年 ${mi} 月 ${di} 日`, `${y}年${mo}月${d}日`, `${y}年${mi}月${di}日`, `${y}-${mo}-${d}`, `${y}.${mi}.${di}`])].sort((a, b) => b.length - a.length);
}

/** 句子边界：句号、分号、问叹号与换行（表格单元格经文字提取后也是换行或制表符）。 */
const SENT_END = /[。；;！!？?\n\t]/;
/** 法条与规范的施行、生效、公布、修正日期：不是案件事实。看日期后面紧跟的几个字。 */
const NORM_DATE_AFTER = /^\s*[)）]?\s*(?:起)?\s*(?:施行|实施|生效|公布|颁布|修正|修订|发布)/;
/** 与日期无关的字：空白、标点、数字（日期、金额的数字另算）。 */
const NOISE = /[\s\p{P}\p{S}0-9０-９年月日号]/gu;
const TOKEN = /〔[^〕]{1,40}〕/g;
/**
 * 第 75 批第三轮复核 R2：行内代码（反引号里）与文件名（“计算明细-截至2026-12-03.xlsx”）不是正文写的事实——
 * 不当具体内容（预览里行内代码也不画角标，原来汇总多算一段）。按原长度换成空格，位置不变。
 */
const NOT_PROSE = /`[^`\n]*`|[^\s`，。；、（）()]*\.(?:docx?|xlsx?|pdf|csv|md|txt|pptx?|zip)(?![A-Za-z])/gi;
/** 整格就是一个文件名（清单里“出处”那一列）：不是在写事实 */
const FILE_CELL = /^\s*[^，。；\n\t]{1,80}\.(?:docx?|xlsx?|pdf|csv|md|txt|pptx?|zip|jpe?g|png)\s*$/i;
const prose = (para: string) => para.replace(NOT_PROSE, (m) => " ".repeat(m.length));

/** 一段文字的特征：代号整体 + 去掉代号后的字二元组（单字句时用单字）。 */
export function textGrams(text: string): Set<string> {
  const out = new Set<string>();
  const rest = text.replace(TOKEN, (t) => {
    out.add(t);
    return " ";
  });
  const chars = [...rest.replace(NOISE, " ")];
  for (let i = 0; i < chars.length; i++) {
    const a = chars[i]!;
    const b = chars[i + 1];
    if (a === " ") continue;
    if (b && b !== " ") out.add(a + b);
    else if ((chars[i - 1] ?? " ") === " ") out.add(a);
  }
  return out;
}

/** 日期和当事人称谓（诉讼的、交易的）哪一句里都有，不说明两句写的是同一件事（V56 T3：“经 EMS 寄出”被同一天的“转账 3,000 元”拖成未确认）。 */
const COMMON = /\d{4}\s*年(?:\s*\d{1,2}\s*月)?(?:\s*\d{1,2}\s*日)?|\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-.]\d{1,2}[-.]\d{1,2}|被申请人|申请人|被上诉人|上诉人|原告|被告|第三人|双方|甲方|乙方|买受人|出卖人|买方|卖方|供方|需方|供应商|承租[人方]|出租[人方]|出借[人方]|借款[人方]|贷款人|保证人|担保人|发包[人方]|承包[人方]|分包[人方]|定作人|承揽人|委托[人方]|受托[人方]|用人单位|劳动者|员工|公司|单位|客户/g;
const coreGrams = (text: string): Set<string> => textGrams(text.replace(COMMON, " ").replace(/\d[\d,.]*\s*(?:万?元|[年月日号])?/g, " "));

/** 事实原句的特征在句子里出现的比例（0～1）。 */
export function factOverlap(fact: Set<string>, sentence: Set<string>): number {
  if (fact.size === 0) return 0;
  let n = 0;
  for (const g of fact) if (sentence.has(g)) n++;
  return n / fact.size;
}

/** 说出处、说算法、起承转合的字，不是另一件事 */
const FILLER = /再如|例如|其中|此后|据此|根据|依据|按照|材料|证据|原文|载明|记载|显示|证明|印证|所示|为证|[^\s，。；]{0,3}[单函书据证表](?=载明|记载|显示|证明)|以(?=[^，。；]{0,12}为基数)|为基数|为基准|按日|每日|暂计|计算|计至|实际清偿之日|实际付清之日|实际履行之日/g;
/**
 * 这一句的各个分句，有多大一部分是确认过的事实里写过的（0～1）：对上的几条合起来看，别的确认过的事实一条一条看。
 * best 是最像的那个分句，least 是最不像的；短得没有内容可比的分句不算，一个都没有时都是 1。
 */
function clauseHeld(sentence: string, facts: readonly Set<string>[], others: readonly Set<string>[]): { best: number; least: number } {
  const known = new Set(facts.flatMap((f) => [...f]));
  const held: number[] = [];
  for (const c of sentence.split(/[，；;：:]|(?<!\d),|,(?!\d)/)) {
    const own = coreGrams(c.replace(FILLER, " "));
    if (own.size >= 3) held.push(Math.max(factOverlap(own, known), ...others.map((f) => factOverlap(own, f))));
  }
  return held.length ? { best: Math.max(...held), least: Math.min(...held) } : { best: 1, least: 1 };
}
/** 只靠日期对上的，一半以上写的是别的，就不能说这一句“已确认” */
const HELD = 0.5;
/** 哪个分句几乎都是确认过的事实里没有的，悬停里提醒一句 */
const EXTRA = 0.2;

/** 金额在文书里的几种写法（元为单位的整数部分；“50000”“50,000”“5 万”“5万”）。 */
function amountForms(yuan: number | null): string[] {
  if (yuan === null || !Number.isFinite(yuan) || yuan <= 0) return [];
  const int = Math.round(yuan);
  const out = [String(int), int.toLocaleString("en-US")];
  if (int % 10_000 === 0) out.push(`${int / 10_000}万`, `${int / 10_000} 万`);
  return out;
}

/** 对上的门槛（第 75 批 D-332）：句子写的就是这条事实。 */
const STRONG = 0.34;
const WEAK = 0.15;
/** 去掉日期、称谓以后至少还要有这么多相同，才算说的是同一件事。 */
const SAME = 0.12;
/** 段落写的就是这条事实（第 75 批复评 P0）：事实原句的字二元组 ≥ 1/2 出现在段内，且至少一句 ≥ STRONG。 */
const PARA = 0.5;
/**
 * 第 75 批第四轮复核 P2-2：清单类短行（“7. 2026 年 6 月 1 日催款及 6 月 3 日妥投”）与事实原句整体不够像（< WEAK），
 * 但这一天只有一条事实的原句写过、且短行去掉日期金额后的字二元组至少这么多落在那条事实原句里——就挂上它。
 */
const LIST_BACK = 0.2;
/** 一处角标悬停里至多列几条事实（状态按全部相关事实算，不受这个上限影响）。 */
const MAX_FACTS = 6;

type Row = { fact_id: string; statement: string; status: string; occurred_on: string | null; quote: string | null; filename: string | null; decided_by: string | null; party: string | null; amount_yuan: number | null };

/** 文中写到的一项具体内容（第 75 批复评 P0）：完整日期、年月、月日、金额、期限与数量。at 为在原文中的位置。 */
export interface Specific {
  key: string;
  raw: string;
  kind: "date" | "ym" | "md" | "amount" | "qty";
  at: number;
  value: number;
}

const FULL_DATE = /(?<![\d.\-])(\d{4})\s*(?:年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日|-(\d{1,2})-(\d{1,2})(?![\d-])|\.(\d{1,2})\.(\d{1,2})(?![\d.]))/g;
const YEAR_MONTH = /(?<!\d)(\d{4})\s*年\s*(\d{1,2})\s*月(?!\s*\d)/g;
const MONTH_DAY = /(?<![\d年])(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const AMOUNT = new RegExp(String.raw`(?<![\d.,])${NUM}\s*(万)?\s*元`, "g");
const QTY = new RegExp(String.raw`(?<![\d.,])${NUM}\s*(个工作日|工作日|个月|小时|日|天|周|台|件|套|只|份|次|吨|箱|辆|%|％)`, "g");

/**
 * 一段文字里的具体内容（第 75 批复评 P0）：先认完整日期，再认年月、月日（已认作完整日期的部分不再算），然后金额，最后期限与数量。
 * 代号（〔…〕）里的不算；全角数字按半角。纯函数。
 */
export function specificsOf(text: string): Specific[] {
  let t = text.replace(TOKEN, (m) => " ".repeat(m.length)).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const out: Specific[] = [];
  const p2 = (v: string) => v.padStart(2, "0");
  const take = (re: RegExp, f: (m: RegExpMatchArray) => Omit<Specific, "raw" | "at"> | null) => {
    const ms = [...t.matchAll(re)];
    for (const m of ms) {
      const at = m.index ?? 0;
      const sp = f(m);
      if (!sp) continue;
      out.push({ ...sp, raw: text.slice(at, at + m[0].length), at });
      t = t.slice(0, at) + " ".repeat(m[0].length) + t.slice(at + m[0].length);
    }
  };
  const okMd = (mo: number, d: number) => mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
  take(FULL_DATE, (m) => {
    const mo = Number(m[2] ?? m[4] ?? m[6]);
    const d = Number(m[3] ?? m[5] ?? m[7]);
    return okMd(mo, d) ? { key: `d:${m[1]}-${p2(String(mo))}-${p2(String(d))}`, kind: "date", value: 0 } : null;
  });
  take(YEAR_MONTH, (m) => (Number(m[2]) >= 1 && Number(m[2]) <= 12 ? { key: `ym:${m[1]}-${p2(m[2]!)}`, kind: "ym", value: 0 } : null));
  take(MONTH_DAY, (m) => (okMd(Number(m[1]), Number(m[2])) ? { key: `md:${p2(m[1]!)}-${p2(m[2]!)}`, kind: "md", value: 0 } : null));
  take(AMOUNT, (m) => {
    const v = Math.round(Number(`${m[1]!.replace(/,/g, "")}${m[2] ? `.${m[2]}` : ""}`) * (m[3] ? 10_000 : 1));
    return v > 0 ? { key: `a:${v}`, kind: "amount", value: v } : null;
  });
  take(QTY, (m) => {
    const n = Number(`${m[1]!.replace(/,/g, "")}${m[2] ? `.${m[2]}` : ""}`);
    const unit = ({ 天: "日", 工作日: "个工作日", "％": "%" } as Record<string, string>)[m[3]!] ?? m[3]!;
    return n > 0 ? { key: `q:${n}${unit}`, kind: "qty", value: n } : null;
  });
  return out.sort((a, b) => a.at - b.at);
}

/** 具体内容的比对键；完整日期另给出年月、月日两个键（“2026年5月”“5月15日”对得上 2026-05-15）。 */
function keysOf(specs: readonly Specific[]): Set<string> {
  const s = new Set<string>();
  for (const x of specs) {
    s.add(x.key);
    if (x.kind === "date") {
      s.add(`ym:${x.key.slice(2, 9)}`);
      s.add(`md:${x.key.slice(7)}`);
    }
  }
  return s;
}

/** 法律规定的倍数、月数、期限：不是案件事实，律师没法去“事实”里确认（V56 第九轮界面评审 T3）。 */
const LAW_CITED = /(?:法|条例|解释[^》]{0,12}|规定|办法)》[^。；]{0,16}第[一二三四五六七八九十百零\d]+条/;
/** 案件里的人：同一句引了法条，“被申请人提前 30 日通知”“拖延 8 个月未签合同”说的还是本案的事 */
const CASE_PARTY = /被?申请人|原告|被告|被?上诉人|被?答辩人|双方|本案|我方|对方|公司|员工|买方|卖方|承租人|出租人|借款人|甲方|乙方|未(?!满|超过)|已经?|拖延|拖欠|逾期/;
/** 这个数是法条自己规定的：和法条写在同一个分句里、分句里没有案件的人和事；或者后面的分句说的是期限、时效、上限，也没有案件的人和事。 */
function ruled(sp: Specific, sentence: string): boolean {
  const from = Math.max(...[..."，。；,;"].map((c) => sentence.lastIndexOf(c, sp.at))) + 1;
  const to = sentence.slice(sp.at).search(/[，。；,;]/);
  const clause = sentence.slice(from, to < 0 ? undefined : sp.at + to);
  if (CASE_PARTY.test(clause.replace(/《[^》]*》/g, ""))) return false;
  if (LAW_CITED.test(clause)) return true;
  return LAW_CITED.test(sentence.slice(0, from)) && /时效|期限|期间|上限|不超过|不得|以内|之内|日内|个月内|年内|每满|最长|最高|最低/.test(clause);
}
function fromLaw(sp: Specific, sentence: string): boolean {
  if (sp.kind !== "qty") return false;
  if (/(?:%|％|个月|年|日|天|倍)$/.test(sp.raw.trim()) && ruled(sp, sentence)) return true;
  if (/[%％]$/.test(sp.raw.trim()) && [150, 200, 300].includes(sp.value) && /加班|延时|延长|休息日|休假日|工资报酬/.test(sentence)) return true;
  return /个月$/.test(sp.raw.trim()) && /^\s*(?:的)?(?:月)?工资/.test(sentence.slice(sp.at + sp.raw.length)) && /经济补偿|赔偿金/.test(sentence);
}

/** 数字连着前后几个字一起写在这条事实里（“签订后5日”“30%即”）：句子短、整句不够像，说的也是这一条（V56 第十轮界面评审 U5）。 */
function besideIt(sp: Specific, para: string, statement: string): boolean {
  const flat = (t: string): string => t.replace(/\s/g, "").replace(/天(?![\u4e00-\u9fa5]{0,1}然)/g, "日");
  const [body, raw] = [flat(statement), flat(sp.raw)];
  const [before, after] = [flat(para.slice(Math.max(0, sp.at - 12), sp.at)).slice(-3), flat(para.slice(sp.at + sp.raw.length, sp.at + sp.raw.length + 12)).slice(0, 3)];
  const words = (t: string): boolean => (t.match(/[\u4e00-\u9fa5]/g) ?? []).length >= 2;
  return (words(before) && body.includes(before + raw)) || (words(after) && body.includes(raw + after));
}
/** “距 6 月 5 日验收已相隔 154 日”“7 月 1 日至 8 月 7 日逾期 38 日”：同一段里两个日子相减得出来的天数，是算出来的，不是要确认的事实。 */
function daysBetween(sp: Specific, para: string): boolean {
  if (sp.kind !== "qty" || !/^q:\d+日$/.test(sp.key)) return false;
  const at = specificsOf(para).filter((x) => x.kind === "date").map((x) => Date.parse(x.key.slice(2)) / 86_400_000);
  return at.some((a, i) => at.slice(i + 1).some((b) => Math.abs(Math.abs(a - b) - sp.value) <= 1));
}

/** 这份稿子是哪几天写的（本机日期，含两头）。 */
export interface WroteOn {
  from: string;
  to: string;
}

type Hit = { raw: string; nth: number; at: number; end: number; facts: Row[] | null; anchor: boolean };

/**
 * V56 第九轮界面评审 T3 起**一句一判**：同一段里的每一句各按自己写的内容定“已确认 / 未确认”（下面说的“段内”都指这一句）；
 * 相似度去掉日期、金额和当事人称谓再比；法律规定的倍数、月数不算事实；一句里找不到落点时标在句末，不丢。
 * 成果里的事实角标（按段落）。第 75 批复评 P0（否决 1：“段落角标只按日期挂事实”）重写：
 * - 日期仍是首选锚（规则同前：日期所在句写的就是这条事实）；
 * - 每段另按**本事项全部事实**（含没有日期的、日期不同的）算相关：事实原句 ≥ 1/2 出现在段内、且至少一句 ≥ 1/3，即“这段写的就是它”；
 * - 段内每一处具体内容（日期、年月、月日、金额、期限与数量）都要有已确认事实的原句（或事实行的日期、金额）对上：
 *   对不上的，先找写了它的事实（原句或出处原文里有、所在句写的是它）挂上；连这样的事实也没有（如由“验收后 30 日内”推算出的
 *   “2026年4月14日”），记进 unmatched、整段“未确认”，并挂上该句最像的事实作为可能的出处；
 * - 段内状态：相关事实全部已确认、且没有 unmatched，才是“已确认事实”；否则“未确认事实”。段内每一处角标给同一状态与同一组事实。
 * - 没有日期锚、但段落写的就是某条事实的（“合同第五条约定……由甲方所在地人民法院管辖”），取段内一小段全文唯一、
 *   不碰日期与法条引用的文字作锚（nth 恒为 1），界面照样按（写法，第几次）落到这一段。
 * 纯读，不存结论（事实状态变了角标跟着变）。不对上的日期那一处照样计数（第几次出现），与界面 lib/cite-scan.ts scanMarks 的编号一致。
 */
export function artifactFactMarks(db: KernelDb, matterId: string, text: string, wrote: WroteOn | null = null): FactMark[] {
  if (!text) return [];
  const rows = db.all<Row>(
    `SELECT f.fact_id, f.statement, f.status, f.occurred_on, f.quote, d.filename, f.party, f.amount_yuan, CASE f.status WHEN 'confirmed' THEN f.decided_by END AS decided_by
       FROM matter_facts f LEFT JOIN document_versions d ON d.document_version_id = f.document_version_id
      WHERE f.matter_id = ? AND f.status IN ('confirmed','proposed')
      ORDER BY CASE f.status WHEN 'confirmed' THEN 0 ELSE 1 END, f.seq`,
    [matterId],
  );
  if (rows.length === 0) return [];
  const info = new Map(
    rows.map((r) => {
      const cover = keysOf(specificsOf(r.statement));
      const stated = new Set(cover);
      if (r.occurred_on && DAY.test(r.occurred_on)) for (const k of [`d:${r.occurred_on}`, `ym:${r.occurred_on.slice(0, 7)}`, `md:${r.occurred_on.slice(5)}`]) cover.add(k);
      if (r.amount_yuan !== null && Number.isFinite(r.amount_yuan) && r.amount_yuan > 0) cover.add(`a:${Math.round(r.amount_yuan)}`);
      const explain = new Set([...cover, ...keysOf(specificsOf(r.quote ?? ""))]);
      return [r.fact_id, { grams: textGrams(r.statement), core: coreGrams(r.statement), told: coreGrams(`${r.statement}\n${r.quote ?? ""}`), cover, explain, stated }] as const;
    }),
  );
  const g = (r: Row) => info.get(r.fact_id)!;
  const hits = dateHits(text, rows, g);

  // 计算工具算出来的金额不是待核对的事实（V56 第七轮界面评审：角标太密，自己算出来的数也标“未确认”）：口径与输入在计算表里核
  const calc = new Set([...calcCentsOf(db, matterId)].map((c) => Math.round(c / 100)));
  const calcDays = calcDaysOf(db, matterId);
  /** 计算工具给过这个数、这一天：口径与输入在计算明细里，律师没法去“事实”里确认它 */
  const isCalc = (sp: Specific): boolean => (sp.kind === "amount" ? sp.value >= 100 && calc.has(sp.value) : sp.kind === "date" ? calcDays.has(sp.key.slice(2)) : sp.kind === "md" ? [...calcDays].some((d) => d.slice(5) === sp.key.slice(3)) : false);
  const confirmed = rows.filter((r) => r.status === "confirmed");
  const out: FactMark[] = [];
  const byPos = new Map<FactMark, number>();
  let hi = 0;
  let paras = 0;
  let pi = -1;
  // 一句一判（V56 第九轮界面评审 T3）：原来一段里只要有一处对不上，整段都标“未确认”，律师确认了六条事实，稿子上十七处照样全是“未确认”
  const units = (para: string, p0: number, pHits: readonly Hit[], owned: readonly Row[]): void => {
    if (FILE_CELL.test(para)) return;
    const anchored: Row[] = [];
    for (const h of pHits) for (const f of h.facts ?? []) if (!anchored.includes(f)) anchored.push(f);
    const sents = sentencesOf(para);
    const core = coreGrams(para);
    const about = (r: Row): boolean => g(r).core.size < 4 || factOverlap(g(r).core, core) >= SAME;
    const related = [...anchored, ...owned.filter((r) => !anchored.includes(r))];
    // 第 75 批第二轮评审 N1：段落与哪条事实都不是“写的就是它”（没有日期锚、重合度不到 PARA），但写了具体内容——
    // 推算出的日期（“异议期于2026年3月30日届满”）、算出的金额（诉讼请求、“合计335,450.00元”）——原来整段跳过、没有角标，
    // 律师会以为“这段不涉及事实”。现在这类段落（loose）照样逐处核对，规则比“写的就是它”的段落更严：
    // - 每一处挂上写了它的事实（原句或出处原文里有；1,000 元以上的金额不要求句子相像，日期、期限、数量要求该句与事实重合 ≥ WEAK——
    //   同日写别的事的句子不挂，规则同日期锚），
    //   挂上的事实里有未确认的，整段就是“未确认事实”——确认的事实越多只会越接近“已确认”，不会出现确认之后角标反而消失；
    // - 没有事实写过的，记进 unmatched，挂上该句最像的事实（≥ WEAK）作为可能的出处；
    // - 一条可挂的事实都没有时，只有“算出来的金额”（不是整万的 1,000 元以上金额，如“合计334,950.00元”）才单独标“未确认事实”；
    //   落款日期、附件份数、法条里的数额门槛不标。法条施行日期（“…起施行”）两类段落都不当作具体内容。
    const loose = related.length === 0;
    const specs = specificsOf(prose(para)).filter((sp) => !((sp.kind === "date" || sp.kind === "ym") && NORM_DATE_AFTER.test(para.slice(sp.at + sp.raw.length, sp.at + sp.raw.length + 8))))
      // “已读的 5 份材料”说的是做了什么，不是案件事实（S11）
      .filter((sp) => !(sp.kind === "qty" && /份$/.test(sp.raw.trim()) && /^\s*(?:材料|文件|资料)/.test(para.slice(sp.at + sp.raw.length))))
      .filter((sp) => !fromLaw(sp, para));
    if (loose && specs.length === 0) return;
    // 段内每一处具体内容都要有已确认事实对上
    const unmatched: string[] = [];
    const unmatchedAt: Specific[] = [];
    let computed = false;
    const derived = new Set<string>();
    // 确认过的事实里也写着这一处、只是没认出说的是同一件事的，另外说：不能告诉律师“不在已确认的事实里”
    const elsewhere: string[] = [];
    const spots: { value: string; nth: number }[] = [];
    /** 清单里没有写它的，才记进 unmatched；写这份稿子那几天的日期是落款、暂计日，不是案件事实 */
    const miss = (sp: Specific, wide: boolean, like: (r: Row) => number): boolean => {
      const raw = sp.raw.trim();
      const known = confirmed.some((r) => g(r).cover.has(sp.key));
      const open = known ? [] : rows.filter((r) => r.status !== "confirmed" && g(r).cover.has(sp.key));
      if (!known && open.length === 0 && wrote && sp.kind === "date" && sp.key.slice(2) >= wrote.from && sp.key.slice(2) <= wrote.to) return false;
      unmatchedAt.push(sp);
      // 有一条还没确认的事实写着它：挂上那一条，去确认就是了；期限、件数这类哪里都有的，和写别的事的同一天，不硬挂
      const mine = wide ? open.filter((r) => sp.kind === "amount" || about(r)).sort((a, b) => like(b) - like(a))[0] : open.find((r) => besideIt(sp, para, r.statement));
      if (mine) {
        if (!related.includes(mine)) related.push(mine);
        return false;
      }
      const to = known || open.length > 0 ? elsewhere : unmatched;
      if (!to.includes(raw)) {
        to.push(raw);
        spots.push({ value: raw, nth: text.slice(0, p0 + sp.at + sp.raw.indexOf(raw)).split(raw).length });
      }
      return true;
    };
    const whole = text.slice(text.lastIndexOf("\n", Math.max(0, p0 - 1)) + 1, ((e) => (e < 0 ? text.length : e))(text.indexOf("\n", p0 + para.length)));
    for (const sp of specs) {
      const wide = sp.kind !== "qty" && !(sp.kind === "amount" && sp.value < 1_000);
      const sg = (sents.find((s) => sp.at >= s.from && sp.at < s.to) ?? sents[0])?.grams ?? new Set<string>();
      const by = (r: Row) => factOverlap(g(r).grams, sg);
      if (loose) {
        const sum = sp.kind === "amount" && sp.value >= 1_000;
        // 第 75 批第四轮复核 P2-2 / P2-3：清单短行点名的是某条事实（这一天只有它的原句写过、短行的字落在它原句里）——挂上它：
        // 悬停列出它，状态随它的确认而变（未确认时是“未确认事实”，确认后是“已确认事实”，不会确认之后角标消失）。
        // 先于“同日的已确认事实覆盖”判断：清单第 1 条“2026 年 3 月 1 日合同订立及设备数量、价款”写的是未确认的签约事实，
        // 不能因为已确认的付款期限、异议期条款也发生在这一天就不标
        if (sp.kind === "date") {
          const stated = rows.filter((r) => g(r).stated.has(sp.key));
          const sent = sents.find((s) => sp.at >= s.from && sp.at < s.to);
          if (stated.length === 1 && sent) {
            const chars = [...para.slice(sent.from, sent.to)];
            for (const x of specs) if (x.at < sent.to && x.at + x.raw.length > sent.from) for (let i = Math.max(x.at, sent.from); i < Math.min(x.at + x.raw.length, sent.to); i++) chars[i - sent.from] = " ";
            const words = [...textGrams(chars.join(""))].filter((t) => /^\p{Script=Han}{2}$/u.test(t));
            const back = words.length ? words.filter((t) => g(stated[0]!).grams.has(t)).length / words.length : 0;
            if (back >= LIST_BACK) {
              if (!related.includes(stated[0]!)) related.push(stated[0]!);
              continue;
            }
          }
        }
        const speak = rows.filter((r) => g(r).explain.has(sp.key) && (sum || related.includes(r) || (about(r) && by(r) >= WEAK))).sort((a, b) => by(b) - by(a));
        const top = speak[0];
        if (top) {
          if (!related.includes(top)) related.push(top);
          // 已确认事实的原句（或事实行的日期、金额）写明了它：这一处对上；只在出处原文里、或只有未确认的事实写了它：整段随所挂事实为“未确认”
          if (speak.some((r) => r.status === "confirmed" && g(r).cover.has(sp.key)) || top.status !== "confirmed") continue;
        }
        if (!top) {
          const same = confirmed.find((r) => g(r).cover.has(sp.key) && besideIt(sp, para, r.statement));
          if (same) {
            if (!related.includes(same)) related.push(same);
            continue;
          }
          if (isCalc(sp) || daysBetween(sp, whole)) {
            derived.add(sp.raw.trim());
            continue;
          }
        }
        if (!miss(sp, wide, by)) continue;
        if (!top) {
          const source = rows.map((r) => ({ r, s: by(r) })).filter((x) => x.s >= WEAK && about(x.r)).sort((a, b) => b.s - a.s)[0]?.r;
          if (source && !related.includes(source)) related.push(source);
          if (sum && sp.value % 10_000 !== 0) computed = true;
          // 第 75 批第三轮复核 R1：完整日期在有实际内容的一行里，没有挂上任何事实、也没有哪条已确认事实写过这一天
          // （推算的时效届满日“2029年4月16日”、只出现在未确认事实里的“2026年6月1日”），同样单独标“未确认事实”。
          // 已确认事实写过这一天的不标（D-332：同日写别的事的句子不挂）；落款、只有日期的行、具状人 / 申请人等署名行不标
          if (sp.kind === "date" && !confirmed.some((r) => g(r).cover.has(sp.key)) && substantive(para, specs)) computed = true;
        }
        continue;
      }
      if ((wide ? confirmed : related.filter((r) => r.status === "confirmed")).some((r) => g(r).cover.has(sp.key))) continue;
      const explainers = rows
        .filter((r) => g(r).explain.has(sp.key) && (related.includes(r) || (about(r) && factOverlap(g(r).grams, sg) >= WEAK)))
        .sort((a, b) => factOverlap(g(b).grams, sg) - factOverlap(g(a).grams, sg));
      const byConfirmed = explainers.find((r) => r.status === "confirmed" && g(r).cover.has(sp.key));
      const byProposed = explainers.find((r) => r.status !== "confirmed");
      const pick = byConfirmed ?? byProposed;
      if (pick) {
        if (!related.includes(pick)) related.push(pick);
        continue;
      }
      const same = confirmed.find((r) => g(r).cover.has(sp.key) && besideIt(sp, para, r.statement));
      if (same) {
        if (!related.includes(same)) related.push(same);
        continue;
      }
      if (isCalc(sp) || daysBetween(sp, whole)) {
        derived.add(sp.raw.trim());
        continue;
      }
      if (!miss(sp, wide, by)) continue;
      // 可能的出处：出处原文里写了它的已确认事实，或该句最像的事实
      const source =
        explainers[0] ??
        rows
          .map((r) => ({ r, s: factOverlap(g(r).grams, sg) }))
          .filter((x) => x.s >= WEAK && about(x.r))
          .sort((a, b) => b.s - a.s)[0]?.r;
      if (source && !related.includes(source)) related.push(source);
    }
    if (related.length === 0 && !computed) return;
    const sure = unmatched.length === 0 && elsewhere.length === 0 && related.every((r) => r.status === "confirmed");
    // 对上了律师确认过的事实，可是这一句大半写的是别的事：确认的是“卖方催款”，稿子写“买方回函称已经付清”。
    // 金额也对得上的不这么判（“认可其中的 2,180 元”说的就是那一笔），只在悬停里提醒
    const held = sure ? clauseHeld(para, related.map((r) => g(r).told), confirmed.map((r) => g(r).told)) : null;
    const off = !!held && held.best < HELD && !specs.some((sp) => sp.kind === "amount");
    const other = off || (!!held && held.least < EXTRA);
    const status: FactMark["status"] = sure && !off ? "confirmed" : "proposed";
    const listed = related.length > MAX_FACTS ? [...related.filter((r) => r.status !== "confirmed"), ...related.filter((r) => r.status === "confirmed")].slice(0, MAX_FACTS) : related;
    const facts = listed.map((f) => ({ fact_id: f.fact_id, statement: f.statement, status: f.status as "confirmed" | "proposed", filename: f.filename, quote: f.quote, decided_by: f.decided_by ?? null }));
    const mark = (raw: string, nth: number): FactMark => ({ raw, nth, status, facts, ...(unmatched.length > 0 ? { unmatched: unmatched.slice(0, 4) } : {}), ...(elsewhere.length > 0 ? { elsewhere: elsewhere.slice(0, 4) } : {}), ...(spots.length > 0 ? { spots: spots.slice(0, 8) } : {}), ...(derived.size > 0 ? { computed: [...derived].slice(0, 4) } : {}), ...(other ? { other: true as const } : {}), para: pi });
    const marked = pHits.filter((h) => h.facts);
    if (marked.length > 0) for (const h of marked) out.push(mark(h.raw, h.nth));
    else {
      const free = pHits.find((h) => h.anchor);
      if (free) out.push(mark(free.raw, free.nth));
      else {
        // 第 75 批第三轮复核 R1 / R9：段里有对不上的具体内容时，锚就落在它本身（下划线标在“2026年3月30日”“300,000.00元”上，
        // 不再落在一截截断的文字上）；短行（凑不出 6 个连续汉字的文字锚）也因此有角标。第几次出现在最后统一按界面的扫描规则数。
        const sp = unmatchedAt.find((x) => x.raw.trim().length >= 4);
        const w = sp ? null : textAnchor(text, para, sents, related[0] ? g(related[0]).grams : new Set<string>());
        if (w) out.push(mark(w, 1));
        else {
          const at = sp ?? specs.find((x) => x.raw.trim().length >= 4) ?? tailOf(para);
          if (at) {
            const raw = at.raw.trim();
            const abs = p0 + at.at + at.raw.indexOf(raw);
            if (text.startsWith(raw, abs)) {
              const m = mark(raw, 0);
              byPos.set(m, abs);
              out.push(m);
            }
          }
        }
      }
    }
  };
  for (let ps = 0; ps < text.length && out.length < 500; ) {
    pi++;
    let pe = text.indexOf("\n", ps);
    if (pe < 0) pe = text.length;
    const pHits: Hit[] = [];
    while (hi < hits.length && hits[hi]!.at < pe) pHits.push(hits[hi++]!);
    const para = text.slice(ps, pe);
    const paraFrom = ps;
    ps = pe + 1;
    if (!/\p{Script=Han}/u.test(para)) continue;
    const allSents = sentencesOf(para);
    // 段落写的就是它（含没有日期的、日期不同的事实）：归到最像的那一句；超长成果只看前 3,000 段
    const owned = new Map<number, Row[]>();
    if (para.length <= 4_000 && ++paras <= 3_000) {
      const pGrams = textGrams(para);
      const cores = new Map<number, Set<string>>();
      const coreAt = (i: number): Set<string> => cores.get(i) ?? (cores.set(i, coreGrams(para.slice(allSents[i]!.from, allSents[i]!.to))), cores.get(i)!);
      for (const r of rows) {
        if (g(r).grams.size < 4 || factOverlap(g(r).grams, pGrams) < PARA) continue;
        const best = allSents.map((x, i) => ({ i, s: factOverlap(g(r).grams, x.grams) })).sort((a, b) => b.s - a.s)[0];
        const mine = best && (g(r).core.size < 4 || factOverlap(g(r).core, coreAt(best.i)) >= SAME * 2);
        if (best && mine && best.s >= STRONG) owned.set(best.i, [...(owned.get(best.i) ?? []), r]);
      }
    }
    for (const [si, unit] of allSents.entries()) {
      if (out.length >= 500) break;
      units(para.slice(unit.from, unit.to), paraFrom + unit.from, pHits.filter((h) => h.at >= paraFrom + unit.from && h.at < paraFrom + unit.to), owned.get(si) ?? []);
    }
  }
  // 落在具体内容上的锚：按界面的扫描规则（lib/cite-scan.ts scanMarks：最早出现、同位置最长写法优先、从左到右不重叠，全部角标写法一起数）
  // 算第几次出现；被更长的写法吞掉的（极少见）不出这一枚
  if (byPos.size > 0) {
    const raws = [...new Set(out.map((m) => m.raw))].sort((a, b) => b.length - a.length);
    const nthAt = new Map<string, number>();
    const seen = new Map<string, number>();
    for (const { at, hit } of scan(text, raws)) {
      const n = (seen.get(hit) ?? 0) + 1;
      seen.set(hit, n);
      nthAt.set(`${at}:${hit}`, n);
    }
    for (const [m, abs] of byPos) m.nth = nthAt.get(`${abs}:${m.raw}`) ?? 0;
  }
  return out.filter((m) => m.nth > 0).slice(0, 500);
}

/** 各种写法在文中出现的位置：最早出现、同位置最长写法优先、从左到右不重叠（raws 按长度从长到短）。一次扫完，不逐种写法各找一遍。 */
function scan(text: string, raws: readonly string[]): { at: number; hit: string }[] {
  if (raws.length === 0) return [];
  return [...text.matchAll(new RegExp(raws.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g"))].map((m) => ({ at: m.index, hit: m[0] }));
}

/** 文中所有事实日期出现的位置（规则见文件头）：对上的带上事实；对不上的也计数（nth 与界面一致）。 */
function dateHits(text: string, rows: readonly Row[], g: (r: Row) => { grams: Set<string>; core: Set<string> }): Hit[] {
  const byDay = new Map<string, Row[]>();
  for (const r of rows) if (r.occurred_on && DAY.test(r.occurred_on)) byDay.set(r.occurred_on, [...(byDay.get(r.occurred_on) ?? []), r]);
  if (byDay.size === 0) return [];
  // 编号与界面一致（复核 Q3-04）：界面（apps/desktop/src/lib/cite-scan.ts scanMarks）按“最早出现、同位置最长写法优先、从左到右不重叠”
  // 逐处数第几次出现——这里用同一规则扫全文；对不上的那一处照样计数，只是不加角标
  const raws = [...new Set([...byDay.keys()].flatMap((day) => dateForms(day)))].sort((a, b) => b.length - a.length);
  const dayOf = new Map([...byDay.keys()].flatMap((day) => dateForms(day).map((f) => [f, day] as const)));
  const seen = new Map<string, number>();
  const out: Hit[] = [];
  for (const { at, hit } of scan(text, raws)) {
    const end = at + hit.length;
    const nth = (seen.get(hit) ?? 0) + 1;
    seen.set(hit, nth);
    if (/\d/.test(text[at - 1] ?? "") || /\d/.test(text[end] ?? "")) continue;
    if (NORM_DATE_AFTER.test(text.slice(end, end + 8))) continue;
    const sentence = sentenceAround(text, at, end);
    const sGrams = textGrams(sentence);
    const sCore = coreGrams(sentence);
    const candidates = byDay.get(dayOf.get(hit)!)!;
    const scored = candidates
      .map((f) => {
        const score = factOverlap(g(f).grams, sGrams);
        const named = (!!f.party && f.party.trim().length > 0 && sentence.includes(f.party.trim())) || amountForms(f.amount_yuan).some((a) => sentence.includes(a));
        const same = g(f).core.size < 4 || factOverlap(g(f).core, sCore) >= SAME;
        const ok = same && (score >= STRONG || (candidates.length === 1 && score > 0) || (named && score >= WEAK));
        return { f, score, ok };
      })
      .filter((x) => x.ok)
      .sort((a, b) => b.score - a.score);
    if (scored.length === 0) {
      out.push({ raw: hit, nth, at, end, facts: null, anchor: true });
      continue;
    }
    // 最像的一条；与它分数相同的并列（取较弱状态，宁可说“未确认”）
    const best = scored.filter((x) => Math.abs(x.score - scored[0]!.score) < 1e-9).map((x) => x.f);
    // 同段同日的其他事实：段里写得很清楚的一并挂上
    if (candidates.length > best.length) {
      for (const f of candidates) if (!best.includes(f) && factOverlap(g(f).grams, sGrams) >= PARA) best.push(f);
    }
    out.push({ raw: hit, nth, at, end, facts: best, anchor: true });
  }
  return out;
}

/** 日期、金额、唯一的一小段字都没有时，标在这一句的末尾（标点之前）：不能因为找不到落点就把“未确认”丢掉。引用、代号、标记符号里不落。 */
function tailOf(sentence: string): { raw: string; at: number } | null {
  const end = sentence.replace(/[\s，。；、：:;,.）)”"》]+$/u, "").length;
  const run = /[^\s，。；、：:;,.（）()《》“”"〔〕*`|_#\n]{3,10}$/u.exec(sentence.slice(0, end));
  if (!run) return null;
  try {
    if (extractCitations(sentence).some((c) => c.offset < end && c.offset + c.raw.length > run.index)) return null;
  } catch {
    return null;
  }
  return { raw: run[0], at: run.index };
}

/** 这一行除了具体内容之外还写了事（至少 4 个汉字），且不是落款、署名行（第 75 批第三轮复核 R1）。 */
const SIGN_LINE = /^[\s\-*>#\d.、)）]*(?:具状人|起诉人|申请人|被申请人|答辩人|上诉人|被上诉人|代理人|委托诉讼代理人|落款|日期|此致|签发)/;
function substantive(para: string, specs: readonly Specific[]): boolean {
  if (SIGN_LINE.test(para)) return false;
  let rest = para;
  for (const sp of specs) rest = rest.replace(sp.raw, " ");
  return (rest.match(/\p{Script=Han}/gu) ?? []).filter((c) => !/[年月日元至起止及和与的为于]/.test(c)).length >= 4;
}

/** 段内各句（句号、分号、问叹号、制表符为界）及其在段内的位置。 */
export function sentencesOf(para: string): { from: number; to: number; grams: Set<string> }[] {
  const out: { from: number; to: number; grams: Set<string> }[] = [];
  let s = 0;
  for (let i = 0; i <= para.length; i++) {
    if (i === para.length || SENT_END.test(para[i]!)) {
      if (i > s) out.push({ from: s, to: i + 1, grams: textGrams(para.slice(s, i)) });
      s = i + 1;
    }
  }
  return out;
}

/** 文字锚里不用的字：日期、条款编号用字（免得与日期、法条引用的写法重叠）。 */
const ANCHOR_SKIP = /[第条款项年月日号]/;
const ANCHOR_LEN = 8;

/**
 * 没有日期的段落取一小段文字作锚：只用汉字（不含条款、日期用字），避开代号与法条引用，全文只出现一次。
 * 先在与这条事实最像的一句里找，再看段内其余各句；找不到返回 null（这一段不加角标）。
 */
export function textAnchor(text: string, para: string, sents: readonly { from: number; to: number; grams: Set<string> }[], grams: Set<string>): string | null {
  const masked = [...para];
  const blank = (a: number, n: number) => {
    for (let i = a; i < a + n && i < masked.length; i++) masked[i] = "\u0000";
  };
  for (const m of para.matchAll(TOKEN)) blank(m.index ?? 0, m[0].length);
  try {
    for (const c of extractCitations(para)) blank(c.offset, c.raw.length);
  } catch {
    return null;
  }
  const order = [...sents].sort((a, b) => factOverlap(grams, b.grams) - factOverlap(grams, a.grams));
  for (const s of order) {
    let run = "";
    const runs: string[] = [];
    for (let i = s.from; i <= Math.min(s.to, masked.length); i++) {
      const ch = masked[i];
      if (ch !== undefined && /\p{Script=Han}/u.test(ch) && !ANCHOR_SKIP.test(ch)) run += ch;
      else {
        // 被日期条款用字截断的（“支付货|款”）后面还是汉字，不作锚——挂上去就是词中间
        if (run.length >= 6 && !(ch !== undefined && /\p{Script=Han}/u.test(ch))) runs.push(run);
        run = "";
      }
    }
    // 锚只取一段汉字的**结尾**（后面紧跟标点、数字或日期条款用字）：角标挂在锚后，取中间会把词拆开——
    // 第 77 批起诉状实测“支付货^已确认^款”“因合同引起或与合^已确认^同有关的争议”。从 8 字起往前加长，取全文唯一的最短一段。
    for (const r of runs) {
      for (let len = Math.min(ANCHOR_LEN, r.length); len <= r.length; len++) {
        const w = r.slice(r.length - len);
        const first = text.indexOf(w);
        if (first >= 0 && text.indexOf(w, first + 1) < 0) return w;
      }
    }
  }
  return null;
}

/** 日期所在的一句（含日期本身之外的文字，最长前后各 120 字）。 */
function sentenceAround(text: string, at: number, end: number): string {
  let s = at;
  while (s > 0 && at - s < 120 && !SENT_END.test(text[s - 1]!)) s--;
  let e = end;
  while (e < text.length && e - end < 120 && !SENT_END.test(text[e]!)) e++;
  return text.slice(s, at) + " " + text.slice(end, e);
}

/** 材料里的单价、合计常常只有数字、不带“元”（表格）：有千分位或两位小数的当金额。 */
const BARE = /(?<![\d.,\-])(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{2})(?![\d.,\-%％])/g;
interface MaterialKeys {
  keys: Set<string>;
  /** 百分比、天数、件数：同一个数到处都有，连同前后几个字一起记 */
  around: Map<string, Set<string>[]>;
}
const materialKeys = new Map<string, MaterialKeys>();
/** 前后各十来个字里的两字词。 */
const nearby = (line: string, at: number, len: number): Set<string> => {
  const out = new Set<string>();
  for (const side of [line.slice(Math.max(0, at - 14), at), line.slice(at + len, at + len + 10)]) for (const seg of side.split(/[^\u4e00-\u9fff]+/)) for (let i = 0; i + 2 <= seg.length; i++) out.add(seg.slice(i, i + 2));
  return out;
};
const MATERIALS_KEPT = 3_000;
/** 一份材料里写着哪些日期、金额、期限（逐行认；一份只认一次）。 */
function keysOfMaterial(parseVersionId: string, read: () => string): MaterialKeys {
  const had = materialKeys.get(parseVersionId);
  if (had) return had;
  const keys = new Set<string>();
  const around = new Map<string, Set<string>[]>();
  for (const line of read().split("\n")) {
    if (!/\d/.test(line)) continue;
    const specs = specificsOf(line);
    for (const k of keysOf(specs)) keys.add(k);
    for (const x of specs) if (x.kind === "qty") around.set(x.key, [...(around.get(x.key) ?? []), nearby(line, x.at, x.raw.length)]);
    for (const m of line.matchAll(BARE)) keys.add(`a:${Math.round(Number(m[1]!.replace(/,/g, "")))}`);
  }
  if (materialKeys.size >= MATERIALS_KEPT) materialKeys.delete(materialKeys.keys().next().value!);
  const found = { keys, around };
  materialKeys.set(parseVersionId, found);
  return found;
}

/** 清单里没有的数，去这件事的材料里找一遍：写着的注明是哪一份。没有要找的就不读材料。 */
export function withSources(db: KernelDb, matterId: string, marks: FactMark[], text = ""): FactMark[] {
  if (!marks.some((m) => m.unmatched?.length)) return marks;
  const docs = db.all<{ pv: string; filename: string }>(
    `SELECT pv.parse_version_id AS pv, dv.filename FROM document_versions dv JOIN parse_versions pv ON pv.document_version_id = dv.document_version_id WHERE dv.matter_id = ? ORDER BY dv.created_at, dv.rowid`,
    [matterId],
  );
  const paras = text.split("\n");
  // “超过 10% 法定上限”和材料里中标价的 10% 是两件事：百分比、天数、件数要前后几个字也对得上才说材料里写着（架构第十四轮 S4）
  const from = (value: string, para: number): string | undefined => {
    const spec = specificsOf(value)[0];
    if (!spec) return undefined;
    const line = paras[para] ?? "";
    const mine = spec.kind === "qty" ? specificsOf(line).filter((x) => x.key === spec.key).map((x) => nearby(line, x.at, x.raw.length)) : null;
    return docs.find((d) => {
      const m = keysOfMaterial(d.pv, () => db.get<{ content: string }>(`SELECT content FROM parse_texts WHERE parse_version_id = ?`, [d.pv])?.content ?? "");
      return mine ? mine.some((a) => m.around.get(spec.key)?.some((b) => [...a].filter((w) => b.has(w)).length >= 2)) : m.keys.has(spec.key);
    })?.filename;
  };
  const found = new Map<string, string | undefined>();
  return marks.map((m) => {
    const sourced = (m.unmatched ?? []).flatMap((value) => {
      const id = `${m.para}|${value}`;
      if (!found.has(id)) found.set(id, from(value, m.para));
      const filename = found.get(id);
      return filename ? [{ value, filename }] : [];
    });
    return sourced.length > 0 ? { ...m, sourced } : m;
  });
}
