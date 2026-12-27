/**
 * citations.verify — 引用四态核验（方案第 2 篇 §5.3、第 4 篇 §9 全部离线完成）。
 *
 * 四态：来源已核 / 版本已核 / 支持待判 / 律师已确认；无法核实 → 拦截（不静默删除）。
 * 生成器无权标记“律师已确认”（§4.3），本工具永远不会返回该状态。
 * 支持性判断不在确定性工具内完成：内容支持一律“支持待判”，交后续模型与律师。
 * 数据源为签名法规库包（@zr-legal/lawdb）：名称归一、条号存在性、按适用时点取版本、
 * 效力状态、条号迁移表；每次核验对来源做 Source Registry 展示动作校验（§2.2）。
 * 案号类引用：存在性核验需授权数据商在线接口，离线一律「未核实（离线）」——不得进入签发版。
 */
import { CitationState, DomainError, type CitationState as CitationStateT } from "@zr-legal/domain";
import { DELETED, versionAt, type Lawdb, type LawVersionRow } from "@zr-legal/lawdb";
import { cnToInt, intToCn } from "./cn-numerals.ts";
import { caseRefsIn } from "../../services/case-provenance.ts";
import { BARE_NAMES, INSTRUMENT_NAMES, LAW_ALIASES, lawNameCandidates, repealedInfo } from "./law-names.ts";

export interface RawCitation {
  raw: string;
  law: string;
  articleText: string;
  article: number;
  offset: number;
  /** 款、项（B-7）：有正文时核对是否存在，正文未采集时如实写“款项未核”。 */
  paragraph?: number | null;
  item?: number | null;
  /** “第X条之一”的“之一”。 */
  suffix?: string | null;
  /** 只写了条号，顺着前一句猜是哪部法的：条号对不上那部法，就是猜错了（见 citationsIn）。 */
  guessed?: true;
}

/**
 * 引用提取（v9.3 第 15 批 B-7；评审 Z1 P1-6：此前只认“《法名》第X条”，款、编、无书名号、司法解释全称都漏）：
 * - 书名号标题至多 80 字，标题里套的书名号（〈〉或误写的《》）都认；标题与条号之间可以有“合同编”“第三编第一分编”这类编章名；
 * - 条号后可带“之一”“第X款”“第X项 / 第（X）项”；同一法名后的“、第Y条”“至第Y条”“和第Y条”逐条提取；
 * - 没有书名号的“民法典第585条”“依照公司法第二十条”按简称表提取（只限“××法”“民法典”）；“该法 / 同法第X条”指上一部被引的法。
 * 覆盖边界如实：英美 citation、地方性法规无书名号的写法、只写“第二款”不写条号的回指不提取。
 */
const NUM = "[零〇一二两三四五六七八九十百千\\d]{1,12}";
const SMALL = "[一二三四五六七八九十\\d]{1,4}";
// 数字两侧允许空白（“第 585 条”，复核 R15B-02）。
// V32：条号可以是一串只在末尾写一个“条”的省略写法（“第六至八、十五条”“第六、七条”）——第 57 批全量验收合规问答一单：
// 依据表写《个人信息出境标准合同办法》“第六至八、十五条”，提取器一条都没认出，不存在的第十五条直接进了交付件
const REF = `第\\s*(${NUM})((?:\\s*(?:、|，|,|和|及|至|到|～|~|－|—)\\s*第?\\s*${NUM})*)\\s*条(之[一二三四五六七八九十]{1,3})?(?:\\s*第\\s*(${SMALL})\\s*款)?(?:\\s*第\\s*(${SMALL})\\s*项|\\s*第?[（(](${SMALL})[)）]项)?`;
// 标题后紧跟的一个括注里可以有逗号、顿号（V18 第 43 批续四真实任务：成果写“《公司法》（2023年修订，2024-07-01施行）第三十四条”，
// 逗号把编章段截断，整处引用提取不到——引用核验漏核、独立复核人拿不到法条原文而把已核对的引用判成“必须改”）；是不是版本括注仍由 partOk 判
const PART = "((?:\\s*[（(][^（）()《》〈〉\\n]{0,40}[）)])?[^，。；：、,;:《》〈〉\\n]{0,40}?)";
const TITLE_RE = new RegExp(`《((?:[^《》〈〉\\n]|〈[^〈〉\\n]{1,40}〉){2,80}?)》${PART}${REF}`, "g");
const LIST_RE = new RegExp(`^\\s*(?:、|，|,|和|及|以及|与|或者|或|至|到|—|－|-|～|~)\\s*${REF}`);
const BARE_RE = BARE_NAMES.length > 0 ? new RegExp(`((?:中华人民共和国)?(?:${BARE_NAMES.join("|")}))${PART}${REF}`, "g") : null;
// 回指词前面须是标点、空白或句首（复核 R15B-04：否则“劳动合同法第X条”里的“同法第X条”会再提一次）
// 第 61 批：“依该法第X条”照常回指（“该”前面只排除“应”）；“同法”“上述法律”仍要求前面不是汉字（“劳动合同法”里也有“同法”）
const SAME_LAW_RE = new RegExp(`(?:(?<!应)该法|(?:(?<![一-鿿])|(?<=[依据按照及和与]))(?:同法|上述法律|前述法律))${REF}`, "g");
/** “该办法 / 该条例 / 该规定 / 该解释第X条”（第 61 批：研读报告“依该办法第十六条减半”漏提取，复核拿不到原文、核验也没覆盖）：回指最近提到的同类规范。 */
const SAME_KIND_RE = new RegExp(`(?:(?<!应)该|(?<![一-鿿])(?:上述|前述))(办法|条例|规定|解释|决定|细则|规则)${REF}`, "g");
/** 同一句里分号之后接着写的“第X条”（“民事诉讼法第六十七条第三款……；第一百七十七条第一款……”）：归前一处引用的那部法。 */
const CONT_RE = new RegExp(`[；;，,]\\s*(?:(?:并|以及|及|且|同时|再)?(?:参照|结合|依据|根据|依照|按照|(?:也|均|仅|并)?不?适用于?))?\\s*${REF}`, "g");
/**
 * 后一句以“第X条……规定”开头的（“《民法典》第五百七十九条规定，……。第五百八十五条第一款规定，……”），顺着前一句引的那部法（V57 第四轮界面评审必改 2：
 * 律师函里违约金全靠这一条，却没核、也没算进“引用几处”）。只认写着“规定”的；中间另提过别的法、合同、协议的不猜。
 */
const NEXT_RE = new RegExp(`。\\s*(?:(?:同时|此外|另外|另)[，,]?)?(?:(?:依照|依据|根据|按照)?)\\s*${REF}(?=(?:\\s*[、和及]\\s*第?${SMALL}款)*的?(?:明确)?规定)`, "g");
const LONE_RE = new RegExp(REF, "g");
/** “聊天记录第700条”“案卷第900条证据”：数的是记录、证据，不是法条。 */
const RECORD_BEFORE = /(?:记录|案卷|卷宗|聊天|微信|短信|证据|笔录|邮件|清单|目录|留言|评论)(?:里|中|的)?(?:\s*第\s*[零〇一二两三四五六七八九十百千\d]{1,8}\s*条\s*[、和及至]\s*)*[^，。；\n第]{0,4}$/;
const RECORD_AFTER = /^\s*(?:证据|记录|消息|微信|短信|留言|评论|信息|邮件)/;
const isRecord = (t: string, at: number, len: number): boolean => RECORD_BEFORE.test(t.slice(Math.max(0, at - 40), at)) || RECORD_AFTER.test(t.slice(at + len, at + len + 6));
/** 文书里给司法解释起的简称：“解释（三）第十三条”。 */
const SHORT_KIND_RE = new RegExp(`(解释|规定|纪要)([（(][一二三四五六七八九十][)）])${REF}`, "g");
/** 不带书名号写全名的司法解释、会议纪要：“最高人民法院关于审理执行异议之诉案件适用法律问题的解释第一条”。 */
const FULL_NAME_RE = new RegExp(`((?:最高人民(?:法院|检察院)(?:、最高人民检察院)?关于[^，。；：\\n\\t|《》“”]{4,60}?(?:解释|规定|批复|意见|纪要)|全国法院[^，。；：\\n\\t|《》“”]{2,20}会议纪要)(?:[（(][一二三四五六七八九十]{1,3}[)）])?)((?:\\s*[（(][^（）()《》\\n]{0,30}[）)])?)\\s*${REF}`, "g");
const KIND_BEFORE = /(?:解释|规定|办法|条例|细则|纪要|意见|批复|规则|答复|法)(?:[（(][^（）()]{0,10}[）)])?\s*$/;
const bareLaw = (s: string): string => s.replace(/^中华人民共和国/, "");
/** 被引的法名（不论带不带条号），供“该法 / 同法”回指（复核 R15B-04：取最近提到的那部，不取最近带条号的那处）。 */
const TITLE_MENTION_RE = /《((?:[^《》〈〉\n]|〈[^〈〉\n]{1,40}〉){2,80}?)》/g;
const BARE_MENTION_RE = BARE_NAMES.length > 0 ? new RegExp(`(?:中华人民共和国)?(?:${BARE_NAMES.join("|")})`, "g") : null;

/**
 * 书名号里是合同、章程、函件、内部文件这类（《股权转让协议》第七条、《员工手册》第十五条）不是法：不当引用提取，免得都落到“须人工核对”。
 * 末尾的括注（《补充协议（二）》《公司章程（2021年修订）》）先去掉再比；“纪要”不排除（《九民纪要》要核）。复核 R15B-13。
 */
const DOC_TITLE_RE = /(协议|协议书|合同|合同书|章程|意向书|承诺函|确认函|通知书|备忘录|说明书|报告|清单|附件|手册|制度|规程|决议|委托书|起诉状|答辩状|申请书|意见书|招标文件|投标文件|文件)$/;
/** 带扩展名的是材料文件（“《02-增资协议与公司情况.docx》第 23 条”），不是法规。 */
const FILE_TITLE_RE = /\.(?:docx?|pdf|xlsx?|pptx?|wps|et|txt|md|rtf|csv|png|jpe?g)\s*$/i;
const isDocTitle = (title: string) => FILE_TITLE_RE.test(title) || DOC_TITLE_RE.test(title.replace(/\s*[（(][^（）()]{1,30}[)）]\s*$/, ""));

/** 标题后面可以带的括注：版本（“（2023年修订）”“（2024-07-01施行）”）或文号（“（法释〔2020〕17号）”），复核 R15B-02。 */
const VERSION_NOTE_RE = /[（(][^（）()]{0,30}(?:年|修订|修正|施行|生效|法释|〔|号)[^（）()]{0,20}[）)]/g;

/** 编章名只许出现“编、分编、章、节、总则、分则、附则”与序号（否则多半是正文里别的话，宁可不提取也不张冠李戴）；版本或文号括注先去掉。 */
function partOk(part: string): boolean {
  const p = part.replace(VERSION_NOTE_RE, "").replace(/\s+/g, "");
  return p === "" || (/(编|章|节|总则|分则|附则|通则)/.test(p) && !/[条款项]/.test(p) && p.length <= 20);
}

/**
 * 法名后面跟的不是编章名、而是另一份文件的名字（V16 第 41 批真实任务：意见书写“最高人民法院关于适用《中华人民共和国民法典》合同编通则若干问题的解释
 * （2023年12月5日施行）第10条”，被提取成“民法典第十条”，独立复核拿到的是民法典第十条的原文）：
 * - 前面紧挨着“关于适用”的，按“最高人民法院关于适用《法名》××的解释”这部司法解释提取；
 * - 没有书名号的“民法典合同编通则解释第65条”，后半段在简称表里的按简称对应的那部提取；
 * - 其余的不提取（宁可不提取也不张冠李戴）。返回 undefined 表示后面跟的是普通编章名，照旧归到这部法。
 */
const OTHER_INSTRUMENT_RE = /(解释|规定|批复|意见|纪要|答复)(?:[（(][一二三四五六七八九十]{1,3}[)）])?$/;
function otherInstrument(t: string, start: number, title: string, part: string, bracketed: boolean): string | null | undefined {
  const p = part.replace(VERSION_NOTE_RE, "").replace(/\s+/g, "");
  if (!OTHER_INSTRUMENT_RE.test(p)) return undefined;
  if (bracketed) return /关于适用\s*$/.test(t.slice(Math.max(0, start - 8), start)) ? `最高人民法院关于适用《${LAW_ALIASES[title] ?? title}》${p}` : null;
  // 简称表的键不带括号：“合同法解释（二）”按“合同法解释二”查
  const k = p.replace(/[（()）]/g, "");
  const short = title.replace(/^中华人民共和国/, "");
  return LAW_ALIASES[p] ?? LAW_ALIASES[k] ?? LAW_ALIASES[`${short}${p}`] ?? LAW_ALIASES[`${short}${k}`] ?? null;
}

/** 标题里误写的嵌套书名号改成〈〉、全角数字改半角（都是等长替换，位置不变）：《最高人民法院关于适用《中华人民共和国民事诉讼法》的解释》。 */
function foldNestedTitles(text: string): string {
  let depth = 0;
  let out = "";
  for (const ch of text) {
    if (ch === "《") {
      out += depth >= 1 ? "〈" : ch;
      depth += 1;
    } else if (ch === "》" && depth > 0) {
      depth -= 1;
      out += depth >= 1 ? "〉" : ch;
    } else if (ch >= "０" && ch <= "９") {
      out += String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
    } else {
      if (ch === "\n") depth = 0;
      out += ch;
    }
  }
  return out;
}

/** “之一” → 1；没有写的是 0。 */
export const suffixNo = (s: string | null | undefined): number => (s ? (cnToInt(s.slice(1)) ?? 0) : 0);
const smallInt = (s: string | undefined): number | null => (s ? cnToInt(s) : null);
const toInt = (s: string): number | null => cnToInt(s.replace(/〇/g, "零").replace(/两/g, "二"));

type Ref = Omit<RawCitation, "raw" | "law" | "offset">;

/** 一处 REF 匹配里的各个条号：“第六至八、十五条”是第六、八、十五条（“至”只取两端，与“至第Y条”同一口径）；款项只跟最后一个条号。 */
function refsOf(m: RegExpMatchArray | RegExpExecArray, at: number): Ref[] {
  const first = toInt(m[at]!);
  if (first === null) return [];
  const listed = [...(m[at + 1] ?? "").matchAll(new RegExp(`第?\\s*(${NUM})`, "g"))].map((x) => ({ text: x[1]!, n: toInt(x[1]!) })).filter((x) => x.n !== null);
  const all = [{ text: m[at]!, n: first }, ...listed] as { text: string; n: number }[];
  const tail = { suffix: m[at + 2] ?? null, paragraph: smallInt(m[at + 3]), item: smallInt(m[at + 4] ?? m[at + 5]) };
  return all.map((x, i) => (i === all.length - 1 ? { articleText: x.text, article: x.n, ...tail } : { articleText: x.text, article: x.n, suffix: null, paragraph: null, item: null }));
}

/** 一处引用（可能是省略写法的一串条号）逐条写进结果。 */
function pushRefs(out: RawCitation[], base: { raw: string; law: string; offset: number; guessed?: true }, m: RegExpMatchArray | RegExpExecArray, at: number): boolean {
  const refs = refsOf(m, at);
  for (const r of refs) out.push({ ...base, ...r });
  return refs.length > 0;
}

/** 法名后面写明的版本，没写的为空：后面跟着的条号也是那一版的（V57：“《公司法》（2018年修正）第十六条、第二十条”，第二十条原来按现行文本核成“已核”）。 */
const noteOf = (part: string): string => ((n) => (n ? `（${n.text}）` : ""))(versionNoteOf(part));

/** 一处引用之后紧跟的“、第Y条 / 至第Y条”（同一部法）。 */
function followers(text: string, from: number, law: string, titleRaw: string, out: RawCitation[]): void {
  let pos = from;
  for (let i = 0; i < 50; i += 1) {
    const m = LIST_RE.exec(text.slice(pos, pos + 120));
    if (!m) return;
    pushRefs(out, { raw: `${titleRaw}${m[0].replace(/^\s*(?:、|，|,|和|及|以及|与|或者|或|至|到|—|－|-|～|~)\s*/, "")}`, law, offset: pos + m.index! }, m, 1);
    pos += m[0].length;
  }
}

/** 无书名号的司法解释、规章简称（INSTRUMENT_NAMES），末尾序号可写“（二）”或“二”。 */
const INSTRUMENT_RE =
  INSTRUMENT_NAMES.length > 0 ? new RegExp(`(${INSTRUMENT_NAMES.map((k) => k.replace(/([一二三四五六七八九十])$/, "[（(]?$1[)）]?")).join("|")})${PART}${REF}`, "g") : null;

/** 逐个匹配；被判不通过的匹配只跳过一个字再找（复核 R15B-04：不吞掉后面的真引用）。 */
function* scan(re: RegExp, text: string): Generator<RegExpExecArray, void, boolean | undefined> {
  const g = new RegExp(re.source, "g");
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) {
    const accepted = yield m;
    if (!accepted) g.lastIndex = m.index + 1;
  }
}

/**
 * 表格里法名与条号分在两格（“最高人民法院关于适用《中华人民共和国民法典》合同编通则若干问题的解释 | 第64条”，表格转成文字时以“ | ”连接）：
 * 提取前把紧挨在条号前的格子分隔去掉，免得条号被归到名称里套着的《民法典》上（第 58 批真实复测：争点矩阵的依据表，
 * 复核拿到的是民法典第 64、65 条的原文）。只在分隔符前是法规名称收尾（法、解释、规定、办法、条例、纪要、批复、意见、细则、规则、决定）时去掉。纯函数。
 */
export function joinCitationCells(text: string): string {
  return text
    .replace(/((?:法|典|解释|规定|办法|条例|纪要|批复|意见|细则|规则|决定)(?:[（(][^（）()\n]{1,12}[)）])?》?(?:[（(][^（）()\n]{1,20}[)）])?)[ \u3000]*[|｜\t][ \u3000]*(?=第[一二三四五六七八九十百千零〇两\d、，及和至]+条)/g, "$1")
    // Word 表格一格一行：上一格整格就是带书名号的法规名，下一格整格就是条号（一串条号可以很长：五个条号就三十多字，原先超过 24 字的整格不认）
    .replace(/((?:^|\n)[^\n《》]{0,16}《[^\n》]{2,60}(?:法|典|解释|规定|办法|条例|纪要|批复|意见|细则|规则|决定)(?:[（(][^（）()\n]{1,12}[)）])?》(?:[（(][^（）()\n]{1,20}[)）])?)[ \u3000]*\n[ \u3000]*(?=第[一二三四五六七八九十百千零〇两\d]+条(?:[^\n]{0,24}|[第条款项之一二三四五六七八九十百千零〇两\d、，,；;及和与或至到以 —－～~-]{0,240})(?:\n|$))/g, "$1");
}

/**
 * 引用里写明的版本（第 61 批，D-261）：“（2018年修正）”“（2023年修订）”“公司法（2018年修正）”按修正、修订的通过年份比；
 * “（2024年7月1日施行）”“（2024-07-01施行）”按施行日比；只写年份加“施行”的按施行年份比。文号括注（法释〔2020〕17号）不算。
 */
export function versionNoteOf(raw: string): { text: string; year: string; date: string | null; by: "promulgated" | "effective" } | null {
  const t = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const amend = /[（(]\s*((\d{4})\s*年?\s*(?:\d{1,2}\s*月\s*\d{1,2}\s*日\s*)?(?:第[一二三四五六七八九十]+次)?(?:修正|修订|修改)(?:本|版)?)\s*[）)]/.exec(t);
  if (amend) return { text: amend[1]!.replace(/\s+/g, ""), year: amend[2]!, date: null, by: "promulgated" };
  const eff = /[（(]\s*((\d{4})\s*(?:年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日|-(\d{2})-(\d{2}))?\s*(?:起)?(?:施行|生效))\s*[）)]/.exec(t);
  if (eff) {
    const mm = eff[3] ?? eff[5];
    const dd = eff[4] ?? eff[6];
    const date = mm && dd ? `${eff[2]}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}` : null;
    return { text: eff[1]!.replace(/\s+/g, ""), year: eff[2]!, date, by: "effective" };
  }
  return null;
}

/** 名称里写明了版本的，是库里哪一版（没收的 row 为 null）；没写版本的返回 null。 */
export function notedVersion(rows: readonly LawVersionRow[], raw: string): { text: string; row: LawVersionRow | null } | null {
  const noted = versionNoteOf(raw);
  if (!noted) return null;
  return { text: noted.text, row: rows.find((r) => (noted.by === "promulgated" ? r.promulgated.slice(0, 4) === noted.year : noted.date ? r.effective === noted.date : r.effective.slice(0, 4) === noted.year)) ?? null };
}

export function extractCitations(text: string): RawCitation[] {
  const t = foldNestedTitles(text);
  const out: RawCitation[] = [];
  const covered: [number, number][] = [];
  const titles = scan(TITLE_RE, t);
  for (let it = titles.next(); !it.done; ) {
    const m = it.value;
    let ok = false;
    // 标题后面是“的解释”“若干问题的规定（三）”这类另一部文件名的（V32：前面紧挨“关于适用”的才认），不受编章名的限制
    const otherFirst = isDocTitle(m[1]!) ? null : otherInstrument(t, m.index, m[1]!, m[2]!, true);
    const partFine = partOk(m[2]!) || (typeof otherFirst === "string" && m[2]!.replace(/\s+/g, "").length <= 30);
    if (partFine && !isDocTitle(m[1]!) && refsOf(m, 3).length > 0) {
      const start = m.index;
      const end = start + m[0].length;
      const other = otherFirst;
      if (other !== null) {
        const law = other ?? m[1]!;
        pushRefs(out, { raw: text.slice(start, end), law, offset: start }, m, 3);
        covered.push([start, end]);
        followers(t, end, law, `《${law}》${noteOf(m[2]!)}`, out);
        ok = true;
      }
    }
    it = titles.next(ok);
  }
  const inTitle = (i: number) => covered.some(([a, b]) => i >= a && i < b);
  // 没有书名号的“民法典第585条”（不在已提取的书名号引用里、前一个字不是书名号）
  if (BARE_RE) {
    const bare = scan(BARE_RE, t);
    for (let it = bare.next(); !it.done; ) {
      const m = it.value;
      const start = m.index;
      let ok = false;
      if (!inTitle(start) && t[start - 1] !== "《" && t[start - 1] !== "〈" && partOk(m[2]!)) {
        if (refsOf(m, 3).length > 0) {
          const end = start + m[0].length;
          const other = otherInstrument(t, start, m[1]!, m[2]!, false);
          const law = other ?? `${m[1]!}`.replace(/^中华人民共和国/, "");
          if (other !== null) {
            pushRefs(out, { raw: text.slice(start, end), law, offset: start }, m, 3);
            covered.push([start, end]);
            followers(t, end, law, `${law}${noteOf(m[2]!)}`, out);
            ok = true;
          }
        }
      }
      it = bare.next(ok);
    }
  }
  // 无书名号的司法解释、规章简称（V32）：“合同编通则解释第六十五条”“民诉解释第九十条”“合同法解释（二）第二十四条”
  if (INSTRUMENT_RE) {
    const inst = scan(INSTRUMENT_RE, t);
    for (let it = inst.next(); !it.done; ) {
      const m = it.value;
      const start = m.index;
      let ok = false;
      // 长名在前、从左往右扫：“民事诉讼证据规定”在“民”字处就按长名取了，里面的“证据规定”落在已取的范围里不再取
      if (!inTitle(start) && !/[《〈]/.test(t[start - 1] ?? "") && partOk(m[2]!) && refsOf(m, 3).length > 0) {
        const key = m[1]!.replace(/[（()）]/g, "");
        const law = LAW_ALIASES[key] ?? key;
        const end = start + m[0].length;
        pushRefs(out, { raw: text.slice(start, end), law, offset: start }, m, 3);
        covered.push([start, end]);
        followers(t, end, law, law, out);
        ok = true;
      }
      it = inst.next(ok);
    }
  }
  for (const m of t.matchAll(FULL_NAME_RE)) {
    const start = m.index ?? 0;
    if (inTitle(start) || inTitle(start + m[0].length - 1) || /[《〈]/.test(t[start - 1] ?? "")) continue;
    pushRefs(out, { raw: text.slice(start, start + m[0].length), law: m[1]!, offset: start }, m, 3);
    covered.push([start, start + m[0].length]);
    followers(t, start + m[0].length, m[1]!, m[1]!, out);
  }
  // “该法 / 同法第X条”：指在它之前最近提到的那部法（带不带条号都算；合同等文件标题不算）
  const mentions: { at: number; law: string }[] = [];
  for (const m of t.matchAll(TITLE_MENTION_RE)) if (!isDocTitle(m[1]!)) mentions.push({ at: m.index ?? 0, law: m[1]! });
  if (BARE_MENTION_RE) for (const m of t.matchAll(BARE_MENTION_RE)) if (!inTitleMention(t, m.index ?? 0)) mentions.push({ at: m.index ?? 0, law: m[0].replace(/^中华人民共和国/, "") });
  for (const m of t.matchAll(SAME_LAW_RE)) {
    const start = m.index ?? 0;
    const prev = mentions.filter((x) => x.at < start).sort((a, b) => b.at - a.at)[0];
    if (!prev) continue;
    pushRefs(out, { raw: text.slice(start, start + m[0].length), law: prev.law, offset: start }, m, 1);
  }
  for (const m of t.matchAll(SAME_KIND_RE)) {
    const start = m.index ?? 0;
    const kind = m[1]!;
    const prev = mentions.filter((x) => x.at < start && x.law.replace(/[（(][^（）()]*[）)]$/, "").endsWith(kind)).sort((a, b) => b.at - a.at)[0];
    if (!prev) continue;
    pushRefs(out, { raw: text.slice(start, start + m[0].length), law: prev.law, offset: start }, m, 2);
  }
  // 分号后续写：前一处引用在同一句（中间没有句号、书名号），且相距不超过 200 字
  const sorted = [...out].sort((a, b) => a.offset - b.offset);
  for (const m of t.matchAll(CONT_RE)) {
    const start = (m.index ?? 0) + m[0].indexOf("第");
    if (sorted.some((c) => c.offset === start)) continue;
    const prev = sorted.filter((c) => c.offset < start).at(-1);
    if (!prev) continue;
    const gap = t.slice(prev.offset, start);
    // 逗号后面的只在没说到合同、证据，也不是“第三条约定……”时才顺着算（V56 第六轮界面评审 Q15）
    if (/^[，,]/.test(m[0]) && (/合同|协议|章程|证据|约定/.test(gap.slice(prev.raw.length).replace(/(?:另有|没有|未作|无)(?:特别)?约定|约定不明/g, "")) || /^[^，。；\n]{0,8}(?:约定|条款)/.test(t.slice((m.index ?? 0) + m[0].length)))) continue;
    if (gap.length > 260 || /[。《\n]/.test(gap.slice(Math.min(gap.length, prev.raw.length)))) continue;
    // 前一处写在括号里、括号已经收了，是顺带注的一笔，正文说的未必是它（“（《民法典》第四百六十九条第三款），……则第八十九条”说的是海商法）：
    // 全文只说到一部法的照旧；别处写明过是哪部法的这一条，就归那一部；都不是就不猜，算作没认出
    const law = !aside(t, prev.offset, start) || sorted.every((c) => c.law === prev.law) ? prev.law : only(sorted.filter((c) => c.article === refsOf(m, 1)[0]?.article).map((c) => c.law));
    if (law) pushRefs(out, { raw: text.slice(start, (m.index ?? 0) + m[0].length), law, offset: start }, m, 1);
  }
  // 条号过了五百五十二的，现行规定里只有民法典和刑事诉讼法的解释（六百五十五条）（继承意见书里“依第一千一百三十七条”写了十四处，全算成没写明）
  if (/民法典/.test(t))
    for (const m of t.matchAll(LONE_RE)) {
      const start = m.index ?? 0;
      const n = refsOf(m, 1)[0]?.article ?? 0;
      if (n <= (/刑事诉讼|刑诉/.test(t) ? 660 : 552) || n > 1260 || out.some((c) => start >= c.offset && start < c.offset + c.raw.length) || isRecord(t, start, m[0].length)) continue;
      pushRefs(out, { raw: m[0], law: "民法典", offset: start }, m, 1);
    }
  for (const m of t.matchAll(NEXT_RE)) {
    const start = (m.index ?? 0) + m[0].indexOf("第");
    if (out.some((c) => c.offset === start)) continue;
    const prev = out.filter((c) => c.offset < start).sort((a, b) => b.offset - a.offset)[0];
    const between = prev ? t.slice(prev.offset + prev.raw.length, start) : "";
    if (!prev || between.length > 260 || /[《\n]/.test(between) || OTHER_DOC.test(between.replace(LAW_TALK, "")) || aside(t, prev.offset, start)) continue;
    // 同一段前面引过两部法的，说的是哪一部看不出来，不猜（真实继承意见书：前一句是继承编解释第二十四条，后一句“第一千一百三十七条规定”说的是民法典，猜成解释就判“条号不存在”，签发被挡住）
    const para = t.lastIndexOf("\n", start) + 1;
    // 从几百条跳回十几条的，多半说的是合同自己的条
    if (prev.article > 100 && (refsOf(m, 1)[0]?.article ?? 0) <= 60) continue;
    if (only(out.filter((c) => c.offset >= para && c.offset < start).map((c) => c.law)) === null) continue;
    pushRefs(out, { raw: text.slice(start, (m.index ?? 0) + m[0].length), law: prev.law, offset: start, guessed: true }, m, 1);
  }
  const taken = (at: number): boolean => out.some((c) => at >= c.offset && at < c.offset + c.raw.length);
  // “解释（三）第十三条”：全文只有一部名字以“解释（三）”结尾的
  for (const m of t.matchAll(SHORT_KIND_RE)) {
    const start = m.index ?? 0;
    if (taken(start) || /[》〉\u4e00-\u9fff]/.test((t[start - 1] ?? "").replace(/[依据按照及和与由受人]/, ""))) continue;
    // 公司法的几部叫“规定（三）”，文书里都写“解释（三）”
    const tail = new RegExp(`(?:解释|规定)${m[2]!.replace(/[（()）]/g, "")}$`);
    const law = only([...new Set(mentions.map((x) => x.law).filter((x) => tail.test(x.replace(/[（()）]/g, ""))))]);
    if (law) pushRefs(out, { raw: text.slice(start, start + m[0].length), law, offset: start, guessed: true }, m, 3);
  }
  // 只写“第八十八条”、别处写明过这一条是哪部法，而且只有一部：就是它。四十条以内的不猜，多半是合同自己的条
  // （真实备忘录：第一次写全《公司法》第八十八条，后面十几处只写条号，律师看到“二十多处没写明是哪部法规”）
  const byNo = new Map<number, string[]>();
  for (const c of out) if (!c.guessed) byNo.set(c.article, [...(byNo.get(c.article) ?? []), bareLaw(c.law)]);
  for (const m of t.matchAll(LONE_RE)) {
    const start = m.index ?? 0;
    const law = only(refsOf(m, 1).map((r) => (r.article >= 40 ? only(byNo.get(r.article) ?? []) ?? "" : "")));
    // “同解释第四十二条”说的是那部解释，不是别处引过的劳动合同法第四十二条
    if (!law || taken(start) || isRecord(t, start, m[0].length) || ofDeal(t, start, m[0]) || KIND_BEFORE.test(t.slice(Math.max(0, start - 16), start))) continue;
    // 同一段里刚说过手册、章程的：多半是它的第几条，不猜（架构第十一轮 S2）
    const lately = t.slice(Math.max(0, start - 160, t.lastIndexOf("\n", start) + 1), start);
    const own = lately.search(/(?:手册|规章制度|管理制度|考勤制度|章程|守则|规程|细则)(?![\s\S]*(?:手册|规章制度|管理制度|考勤制度|章程|守则|规程|细则))/);
    if (own >= 0 && !/》|[\u4e00-\u9fff]法(?!院|定|庭|官|律|人)|条例|解释/.test(lately.slice(own))) continue;
    pushRefs(out, { raw: text.slice(start, start + m[0].length), law, offset: start, guessed: true }, m, 1);
  }
  // 紧跟在认出来的一条后面列着的（“该法第四十条、第四十一条”）：同一部
  for (const m of t.matchAll(LONE_RE)) {
    const start = m.index ?? 0;
    if (taken(start)) continue;
    const prev = out.find((c) => c.offset + c.raw.length < start && start - c.offset - c.raw.length <= 3 && /^\s*[、和及或]\s*$/.test(t.slice(c.offset + c.raw.length, start)));
    if (prev) pushRefs(out, { raw: text.slice(start, start + m[0].length), law: prev.law, offset: start, ...(prev.guessed ? { guessed: true as const } : {}) }, m, 1);
  }
  return out.sort((a, b) => a.offset - b.offset);
}

/** 中间提到了别的文件，后面的“第九条规定”多半是它的条款。法条里自己说的“合同义务”“订立合同”不算提到。 */
const OTHER_DOC = /合同|协议|手册|制度|章程|条例|办法|细则|规程|守则|来函|订单|(?:招标|投标)文件|公约|标准|公告|须知|(?:保险|免责|协议|补充|特别)条款|(?:考勤|公司|单位|内部|学校|物业|管理|财务|奖惩|薪酬|请假)规定|(?:另有|之间的?|双方|股东|各方)[^，。；]{0,6}约定/;
const LAW_TALK = /(?:履行|违反|订立|解除|终止|变更|转让|签订|撤销)(?:劳动|买卖|借款|租赁)?合同|合同(?:义务|目的|权利|标的|当事人|成立|生效|无效|解除|履行|编|法)/g;

/**
 * 从文字里取引用，并用法规库对一遍“猜的”：猜出的条号比那部法的总条数还大，就是猜错了，照旧算“没写明是哪部法”，不判成写错。
 */
export function citationsIn(lawdb: Pick<Lawdb, "findLawVersions">, text: string): RawCitation[] {
  return extractCitations(text).filter((c) => {
    if (!c.guessed) return true;
    const rows = [c.law, ...lawNameCandidates(c.law)].map((n) => lawdb.findLawVersions(n)).find((r) => r.length > 0) ?? [];
    return rows.length === 0 || c.article <= Math.max(...rows.map((r) => r.total_articles));
  });
}

/** 不带法规库的地方用：猜出来的（没写明是哪部法、按上下文归的）不算。 */
export const sureCitations = (text: string): RawCitation[] => extractCitations(text).filter((c) => !c.guessed);

/** at 这一处在括号里，而括号在 before 之前已经收了。 */
function aside(t: string, at: number, before: number): boolean {
  let depth = 0;
  for (const c of t.slice(Math.max(0, t.lastIndexOf("\n", at) + 1), at)) depth = c === "（" || c === "(" ? depth + 1 : c === "）" || c === ")" ? Math.max(0, depth - 1) : depth;
  if (depth === 0) return false;
  for (const c of t.slice(at, before)) depth += c === "（" || c === "(" ? 1 : c === "）" || c === ")" ? -1 : 0;
  return depth <= 0;
}
const only = (xs: readonly string[]): string | null => (new Set(xs).size === 1 ? xs[0]! : null);

/** 这个位置是不是在某个书名号标题里面（无书名号法名的“提到”不算书名号里的字）。 */
function inTitleMention(t: string, at: number): boolean {
  const open = t.lastIndexOf("《", at);
  if (open < 0) return false;
  const close = t.lastIndexOf("》", at);
  return close < open;
}

/**
 * 写了“第X条”却没被认出是哪部法的地方（复核 R15B-02 兜底）：问答与复核页如实说“有 N 处没认出，请自行核对”，不显示成“没有引用”。
 * 前面紧挨着合同、协议、章程、“本 / 该 / 前”等的（“本合同第七条”）是文件内部条款，不算。
 */
export const unrecognizedArticleRefs = (text: string, found: RawCitation[]): number => unrecognizedRefsAt(text, found).length;
const LAW_WORD = /《[^》]{0,40}(?:法|典|条例|解释|规定|规则|办法|意见|纪要)[^》]{0,12}》|民法典|(?:公司|合同|劳动合同|劳动|民事诉讼|仲裁)法/g;
const DEAL_WORD = /《[^》]{0,40}(?:合同|协议|章程|订单)[^》]{0,12}》|(?:本|该|案涉|涉案|原|上述|双方|按|依|据)(?:合同|协议)(?!法)|合同(?:约定|载明|写明)|协议(?:约定|载明|写明)/g;
/** 紧挨在条号前面的几个字，说明是某份文件自己的条（“授权书第三条”“背面印有第九条”“现行第三条”）。 */
const DOC_BEFORE = /(合同|协议|章程|细则|手册|制度|决议|办法|规则|约定书|订单|招标文件|证据[零〇一二两三四五六七八九十百\d]*|写入|新增|授权书|许可书|承诺书|说明书|保险单|保单|运单|提单|声明|须知|公告|通知书?|告知书|背面|正面|(?:原|现|初|修订|对方|我方|总部|投资方)稿|现行|原文|条款|本|该|前|上|下|其|此)[^，。；\n]{0,4}$/;
/** 同一句前面最后说到的是合同（“《租赁合同》约定了……停机扣减（第五条）”），或者全文别处写着“合同第三条”、这一句又没提哪部法：说的是合同条款（V56 第七轮界面评审 R2，D-599）。 */
function ofDeal(t: string, at: number, ref: string): boolean {
  if (DOC_BEFORE.test(t.slice(Math.max(0, at - 10), at))) return true;
  const line = t.slice(Math.max(t.lastIndexOf("。", at), t.lastIndexOf("\n", at)) + 1, at);
  const law = Math.max(...[...line.matchAll(LAW_WORD)].map((x) => x.index), -1);
  const deal = Math.max(...[...line.matchAll(DEAL_WORD)].map((x) => x.index), -1);
  return deal > law || (law < 0 && inContract(t, ref));
}
/** “第一条路”“第二条意见”“第3条消息”：数的是路、意见、消息，不是条文。 */
const COUNTED = /^(?:路|出路|思路|意见|理由|途径|路径|线|链|消息|微信|短信|记录|留言|评论|新闻|信息(?!处理|网络|公开|披露)|证据|注|备注|船|街|河)/;
/** “第二条抗辩不成立”数的是抗辩；“依第八十八条主张”“以第五十四条抗辩”引的是条文（架构第十一轮 S2）。 */
const ARGUED = /^(?:建议|主张|抗辩)/;
const RELIED = /(?:依据?|根据|按照?|以|援引|引用|适用)\s*$/;
/** 谈合同、制度逐条修改的稿子：表格里单独一格的“第五条”、“16. 第八条：争议管辖”是那份合同的条。 */
const CLAUSE_TALK = /修订稿|现稿|原稿|现有条款|原条款|建议新增|(?:甲|乙)方|本制度|现行制度|制度原文|合同原文/;
const inContract = (t: string, ref: string): boolean => new RegExp(`(?:合同|协议)(?!法)[》”]?\\s*${ref.replace(/\s/g, "")}`).test(t);
/** 同上，返回每一处的位置，签发页点过去看。 */
export function unrecognizedRefsAt(text: string, found: RawCitation[]): number[] {
  const t = foldNestedTitles(text);
  const spans: (readonly [number, number])[] = found.map((c) => [c.offset, c.offset + c.raw.length]);
  // 合同自己的条号：段首的条题，和正文里指回这些条的（“按第八条处理”），都不是法条（V57 界面评审第二轮第 17 条）
  // 只有一两处、又没有第一条的，是意见书、诉状在段首抄了一条法条原文，不是文件自己的条（架构第九轮小项）
  // 写在书名号里的是名称的一部分：《关于〈公司法〉第八十八条第一款不溯及适用的批复》（V57 第七轮界面评审小项）
  for (const m of t.matchAll(/《[^《》\n]{2,120}》/g)) if (/第[^》]{1,12}条/.test(m[0])) spans.push([m.index, m.index + m[0].length]);
  const free = (at: number): boolean => !spans.some(([a, b]) => at >= a && at < b);
  // 条题写“第九条”、正文写“违反第9条”的是同一条：按数比（真实借款合同，签发页报“没写明是哪部法规”）
  const no = (r: string): number | null => toInt(r.replace(/[第条\s]/g, ""));
  const nos = (re: RegExp): Set<number | null> => new Set([...t.matchAll(re)].filter((m) => free(m.index + m[0].indexOf("第"))).map((m) => no(m[1]!)));
  const heads = nos(/(?:^|\n)[#*\s]*(第\s*[零〇一二两三四五六七八九十百\d]{1,8}\s*条)(?!第|的?(?:明确)?规定)/g);
  const own = heads.size >= 3 || heads.has(1) ? heads : new Set<number | null>();
  // 逐条谈合同、制度的问题清单、审查意见：一格里单独写着的条号、编号后面跟着的条号，说的是那份合同的条
  if (CLAUSE_TALK.test(t))
    for (const n of nos(/(?:^|[\n\t|｜])[#*\s]*(?:(?:[（(][一二三四五六七八九十\d]{1,3}[）)]|(?:问题)?\s*\d{1,3}\s*[.、．：:])\s*){0,2}(第\s*[零〇一二两三四五六七八九十百\d]{1,8}\s*条)(?=\s*(?:[\n\t|｜：:，,、（(]|$)|[后前]|[ \u3000][^\n\t])(?!第|的?(?:明确)?规定)/g))
      if (n !== null && n <= 60) own.add(n);
  const out: number[] = [];
  /** 上一处文件内部条款写到哪里：“合同第二条、第三条”“合同第二条约定……，第五条约定……”后面的也是合同的条款 */
  let inner = -1;
  let ownAt = -1;
  for (const m of t.matchAll(/第\s*[零〇一二两三四五六七八九十百千\d]{1,12}\s*条/g)) {
    const at = m.index ?? 0;
    if (!free(at) || COUNTED.test(t.slice(at + m[0].length)) || (ARGUED.test(t.slice(at + m[0].length)) && !RELIED.test(t.slice(Math.max(0, at - 4), at))) || isRecord(t, at, m[0].length)) continue;
    if (own.has(no(m[0])) || (ownAt >= 0 && /^[、和及与至\s]*$/.test(t.slice(ownAt, at)))) {
      ownAt = at + m[0].length;
      continue;
    }
    if (DOC_BEFORE.test(t.slice(Math.max(0, at - 10), at)) || /^\s*第[^条]{1,12}条(?:[^，。；\n第]{0,10}条款|[^，。；\n第]{0,4}约定)/.test(t.slice(at, at + 30)) || (inner >= 0 && !/[。\n]|法(?!院|定|庭|官)|条例|解释|规定(?=第)/.test(t.slice(inner, at))) || ofDeal(t, at, m[0])) {
      inner = at + m[0].length;
      continue;
    }
    inner = -1;
    out.push(at);
  }
  return out;
}

/**
 * 案号粗粒度提取（如实说明覆盖边界）：只覆盖「(20xx 或 （20xx 开头、以「号」收尾」的中文案号形态，
 * 如（2023）最高法民终123号、(2024）京01民终1234号；年份与主体间允许全半角括号与数字字母混排。
 * 不覆盖：无「号」收尾的引用、英美 citation、非诉讼编号变体、括号内非 20xx 年份——未覆盖形态按未提取处理（不伪造核验结论）。
 */
// 第 61 批（D-258）：与案号溯源（services/case-provenance.ts）共用一套提取口径——法院与仲裁两种写法、19xx～20xx 年、须有案件类型代字，
// 文号（法释〔2020〕17号）不算；否则签发页的“案号未核实”计数与交付前检查报出的案号对不上。
export function extractCaseNumbers(text: string): string[] {
  return caseRefsIn(text).map((r) => r.raw);
}

/** 案号在文字里的位置（与 extractCaseNumbers 同序；成果的论断—依据对照取原句用）。 */
export function caseNumberOffsets(text: string): number[] {
  return caseRefsIn(text).map((r) => r.offset);
}

export interface CitationVerifyParams {
  text?: string;
  citations?: { law: string; article: number }[];
  as_of: string; // 适用时点（分析截止日）
  topic_hint?: string; // 该引用在上下文中的主题（如“保密义务”），用于改引核验
}

export interface CitationVerdict {
  raw: string;
  kind: "statute" | "case";
  law_input: string;
  article: number | null;
  matched_law_name: string | null;
  lsv_id: string | null;
  effectiveness: string | null;
  state: CitationStateT;
  reasons: string[];
  suggestion: string | null;
  historical_note: string | null;
  checked_at: string;
}

export interface CitationVerifyResult {
  verdicts: CitationVerdict[];
  summary: {
    total: number;
    source_verified: number;
    version_verified: number;
    support_pending: number;
    intercepted: number;
    /** 案号离线未核实数量（不得进入签发版）。 */
    unverified_offline: number;
  };
  intercepted: CitationVerdict[]; // 拦截可见：单独列出，不静默删除
  /** 签名法规库包版本（§9「法规库最后更新日」数据源）。 */
  registry_coverage: string;
}

/** 法规库查不到、却写了条号的引用该怎么改（V32；citations.verify 的 suggestion 与交付前检查共用）。 */
// 第 58 批（主会话）：原先一律“不写条号”。九民纪要、部分部门规章等常被引用而库里没有，确知的条号删掉反而降低文书质量（交易研究卡评分：九民纪要只列名称、没有条目）。
// 改为：记不准的删条号；确知且对结论重要的保留，最终答复里列明请律师核对原文。有总条数登记的（法规目录）照样按越界判错
export const UNKNOWN_SOURCE_FIX = "法规库未收录该规范，条号系统核不了：记不准的删去条号，只写名称、发布机关与要点；确知且对结论重要的可以保留，但须在最终答复里列明这条依据请律师核对原文";

export function citationsVerify(lawdb: Lawdb, params: CitationVerifyParams): CitationVerifyResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.as_of ?? "")) {
    throw new DomainError("validation", "citations.verify 需要 as_of(YYYY-MM-DD)", 422);
  }
  const raws: RawCitation[] = [];
  if (params.text) raws.push(...citationsIn(lawdb, params.text));
  for (const c of params.citations ?? []) {
    if (!c.law || !Number.isInteger(c.article)) throw new DomainError("validation", "citations[] 需要 law 与整数 article", 422);
    raws.push({ raw: `《${c.law}》第${intToCn(c.article)}条`, law: c.law, articleText: String(c.article), article: c.article, offset: -1 });
  }
  const checkedAt = new Date().toISOString();
  const verdicts: CitationVerdict[] = raws.map((rc) => verifyOne(lawdb, rc, params.as_of, params.topic_hint, checkedAt, rc.offset >= 0 ? (params.text ?? null) : null));
  // 案号：离线一律「未核实（离线）」（§9：存在性核验需授权数据商在线接口）
  if (params.text) {
    for (const caseNo of extractCaseNumbers(params.text)) {
      verdicts.push({
        raw: caseNo,
        kind: "case",
        law_input: caseNo,
        article: null,
        matched_law_name: null,
        lsv_id: null,
        effectiveness: null,
        state: CitationState.unverifiedOffline,
        reasons: ["case_offline_unverified:案例存在性与摘录核验需授权数据商在线接口（§9），离线显示「未核实（离线）」；该引用不得进入签发版，联网后补核"],
        suggestion: "联网后经授权数据商补核（只发案号等去标识查询）；在此之前改用可离线核验的法条引用或人工核验链接",
        historical_note: null,
        checked_at: checkedAt,
      });
    }
  }
  const intercepted = verdicts.filter((v) => v.state === CitationState.intercepted);
  return {
    verdicts,
    summary: {
      total: verdicts.length,
      // 口径：「来源已核」只计非拦截且非离线未核实；案号离线未核实独立计数，不冒充已核
      source_verified: verdicts.filter((v) => v.state !== CitationState.intercepted && v.state !== CitationState.unverifiedOffline).length,
      version_verified: verdicts.filter((v) => v.state === CitationState.versionVerified || v.state === CitationState.supportPending).length,
      support_pending: verdicts.filter((v) => v.state === CitationState.supportPending).length,
      intercepted: intercepted.length,
      unverified_offline: verdicts.filter((v) => v.state === CitationState.unverifiedOffline).length,
    },
    intercepted,
    registry_coverage: lawdb.packageVersion,
  };
}

function verifyOne(lawdb: Lawdb, rc: RawCitation, asOf: string, topicHint: string | undefined, checkedAt: string, text: string | null = null): CitationVerdict {
  const base: CitationVerdict = {
    raw: rc.raw,
    kind: "statute",
    law_input: rc.law,
    article: rc.article,
    matched_law_name: null,
    lsv_id: null,
    effectiveness: null,
    state: CitationState.intercepted,
    reasons: [],
    suggestion: null,
    historical_note: null,
    checked_at: checkedAt,
  };
  let rows = lawdb.findLawVersions(rc.law);
  // 简称、去或加“中华人民共和国”、标题里的〈〉（B-7）：原样查不到再按候选写法查
  for (const name of lawNameCandidates(rc.law)) {
    if (rows.length > 0) break;
    rows = lawdb.findLawVersions(name);
  }
  if (rows.length === 0) {
    // 已废止的法律与司法解释（法规库不收废止文本）：分析时点在废止之后的，明确告知“已废止”，不与“库里没收”混在一起
    const rep = repealedInfo(rc.law);
    if (rep && asOf >= rep.on) base.reasons.push(`repealed:已于 ${rep.on} 废止（${rep.by}）`);
    base.reasons.push("unknown_source:注册库中不存在该法源，无法核实来源");
    // V32（主会话根因复盘 m47/m46：提示里写了“库外规范不写条号”，模型没守）：确定性地告诉助手怎么改，交付前检查按它报“必须改”
    if (!(rep && asOf >= rep.on)) base.suggestion = UNKNOWN_SOURCE_FIX;
    return base;
  }
  base.matched_law_name = rows[0]!.law_name;
  // 版本括注对版（第 61 批，D-261；外部评估 R1 实跑复现）：写明“（2018年修正）”“（2021年修正）”的引用此前丢掉括注、按分析时点的现行版核，
  // 判成“来源与适用版本已核”——错版条文假通过。现在：括注指向的版本库里有、且不是分析时点适用的版本 → 按该版本核条号并报“版本不符”；
  // 库里没有 → 报“该版本未收录”。两者都归“须人工核对”，不再判已核。
  const noted = notedVersion(rows, rc.raw);
  if (noted) {
    const hit = noted.row;
    const cur = versionAt(rows, asOf);
    if (!hit) {
      base.reasons.push(`version_not_collected:所引“${noted.text}”的版本法规库没有收录，系统没有按该版本核对（库里收录的是 ${rows.map((r) => `${r.effective} 施行`).join("、")} 的版本）；须对照该版本的官方文本核对条号与内容`);
      base.suggestion = `作为行为时法引用旧版本的，写明适用旧法的依据（行为发生时间与时间效力规定），条号与内容请律师对照该版本原文核对；否则改引现行版本（用 law.get_article 按分析时点取原文）`;
      return base;
    }
    if (cur && hit.lsv_id !== cur.lsv_id) {
      base.lsv_id = hit.lsv_id;
      base.effectiveness = hit.effectiveness;
      if (rc.article < 1 || rc.article > hit.total_articles) {
        base.reasons.push(`article_out_of_range:第 ${rc.article} 条超出所引版本的总条数 ${hit.total_articles}（《${hit.law_name}》${hit.effective} 起施行的版本共 ${hit.total_articles} 条，没有第${intToCn(rc.article)}条）`);
        return base;
      }
      base.reasons.push(`version_mismatch:所引是 ${hit.effective} 施行的版本，分析时点 ${asOf} 适用的是 ${cur.effective} 施行的版本，两版条号与内容可能不同`);
      base.suggestion = `作为行为时法引用的，写明适用旧法的依据（行为发生时间与时间效力规定）；否则改引 ${cur.effective} 施行版本的对应条文（用 law.get_article 按内容查准条号，不凭记忆换算）`;
      return base;
    }
  }
  const v = versionAt(rows, asOf);
  if (!v) {
    base.reasons.push(`no_applicable_version:适用时点 ${asOf} 无适用版本`);
    return base;
  }
  base.lsv_id = v.lsv_id;
  base.effectiveness = v.effectiveness;
  // Source Registry 运行时强制（§2.2）：展示动作未授权即停（不让模型补全未获授权的全文）
  lawdb.assertAction(v.source_license_id, "display");
  if (rc.article < 1 || rc.article > v.total_articles) {
    // V32：写成律师能直接照着改的话（“该法共 13 条，没有第十五条”）；前缀 article_out_of_range: 不变（交付前检查、签发核对按它判“必须改”）
    base.reasons.push(`article_out_of_range:第 ${rc.article} 条超出该版本总条数 ${v.total_articles}（《${v.law_name}》${v.effective} 起施行的版本共 ${v.total_articles} 条，没有第${intToCn(rc.article)}条）`);
    base.suggestion = `《${v.law_name}》共 ${v.total_articles} 条，没有第${intToCn(rc.article)}条：用 law.get_article 查准条号后改正，查不准的删去条号`;
    return base;
  }
  // 改引核验：上下文主题在迁移映射中有登记，且条号与所引不一致 → 拦截并提示改引
  if (topicHint) {
    const correct = lawdb.topicArticle(v.lsv_id, topicHint);
    if (correct !== null && correct !== rc.article) {
      base.reasons.push(`renumbered:${asOf} 起施行的版本（${v.lsv_id}）中，“${topicHint}”为第 ${correct} 条，所引第 ${rc.article} 条已不对应`);
      base.suggestion = `改引《${v.law_name}》第${intToCn(correct)}条（${v.effective} 施行版本）`;
      const older = lawdb.topicArticleInOtherVersion(v.law_id, v.lsv_id, topicHint, rc.article);
      if (older) {
        base.historical_note = `第 ${rc.article} 条系 ${older.effective} 施行版本（${older.lsv_id}，${older.effective > asOf ? "尚未施行" : older.effectiveness === "repealed" ? "已废止" : "已修改"}）的条号`;
      }
      return base;
    }
  }
  // 款、项（B-7）：有条文正文时按正文的段落与“（一）”列项核对是否存在；正文未采集只核到条，如实注明（只在本机计数，正文不出本函数）
  const notes: string[] = [];
  const label = `第${intToCn(rc.article)}条${rc.suffix ?? ""}`;
  // “第X条之一”是单独的一条（V57 收了刑法，有 53 条）：正文收了的按它自己的正文核，正文没收的只核到主条
  const parts = lawdb.articleParts(v.lsv_id, rc.article);
  const body = parts.find((x) => x.suffix === suffixNo(rc.suffix))?.text ?? null;
  if (parts.length > 0 && (body === null || body === DELETED)) {
    base.reasons.push(`article_out_of_range:${body === null ? `《${v.law_name}》${v.effective} 起施行的版本没有${label}` : `《${v.law_name}》${label}已经删去`}`);
    base.suggestion = `《${v.law_name}》${body === null ? `没有${label}` : `${label}已经删去，不能引用`}：用 law.get_article 查准条号后改正，查不准的删去条号`;
    return base;
  }
  if (rc.paragraph || rc.item) {
    const where = `${label}${rc.paragraph ? `第${intToCn(rc.paragraph)}款` : ""}${rc.item ? `第（${intToCn(rc.item)}）项` : ""}`;
    if (!body) notes.push(`subdivision_unchecked:法规库只收了条号、没有${where}的正文，款项没有核对`);
    else {
      const st = articleStructure(body);
      if (rc.paragraph && rc.paragraph > st.length) {
        base.reasons.push(`paragraph_out_of_range:第 ${rc.article} 条${rc.suffix ?? ""}只有 ${st.length} 款，没有第 ${rc.paragraph} 款`);
        return base;
      }
      if (rc.item) {
        const items = rc.paragraph ? st[rc.paragraph - 1]! : (st.find((n) => n > 0) ?? 0);
        if (rc.item > items) {
          base.reasons.push(`item_out_of_range:${rc.paragraph ? `第 ${rc.article} 条${rc.suffix ?? ""}第 ${rc.paragraph} 款` : `第 ${rc.article} 条${rc.suffix ?? ""}`}${items > 0 ? `只有 ${items} 项` : "没有分项"}，没有第 ${rc.item} 项`);
          return base;
        }
      }
    }
  }
  if (rc.suffix && body === null) notes.push(`suffix_unchecked:法规库没有收${label}的正文，只核到第${intToCn(rc.article)}条`);
  // 第 78 批（V52 内置法规库 A/B/C 对照 Q18）：引用后面紧跟“规定，……”或引号转述条文的，把转述里的倍数、百分比、日数、月数与库内原文对一遍。
  // 原文里同一单位只有别的数（“三倍”对原文“二倍”）→ 判错（确定性的错，不是“待判”）；原文没有这类数、或数对得上的不判。
  // 北大法宝的引用核验会做逐字比对，内置库此前只核来源与版本，“三倍”这类错引会以“来源与适用版本已核”放过
  if (text) {
    const diff = body ? contentMismatch(text, rc, body) : null;
    if (diff) {
      base.reasons.push(`content_mismatch:转述里的“${diff.said}”与《${v.law_name}》${label}原文不符（原文是“${diff.actual.join("”“")}”）`);
      base.suggestion = `用 law.get_article 取《${v.law_name}》${label}原文，按原文改正转述（原文写的是“${diff.actual.join("”“")}”）`;
      return base;
    }
  }
  // 来源与版本均已核；内容是否支持命题不由确定性工具判断
  base.state = CitationState.supportPending;
  // 合读提示（V16 第 41 批）：这一条被别的文件限定的，核验结果里写明，免得“已核”被读成“可以直接适用”
  for (const n of lawdb.articleNotes(v.lsv_id, rc.article, suffixNo(rc.suffix))) notes.push(`read_with:${n}`);
  if (lawdb.isWholeText(v.lsv_id)) notes.push("whole_text:该文件不分条，引用时写文件名称与文号，不写条号");
  base.reasons.push("source_and_version_verified:来源与适用版本已核，内容支持待判", ...notes);
  return base;
}


/**
 * 引用后面紧跟的、明说是条文内容的转述（第 78 批）：“第八十二条规定，……。”“第八十二条：“……””。
 * 只认“规定”“明确规定”“载明”或冒号、引号直接起头的——“依据第八十二条，公司应支付 11 个月的二倍工资”这类是律师自己的计算，不当转述核。
 */
function assertedContent(text: string, rc: RawCitation): string | null {
  const tail = text.slice(rc.offset + rc.raw.length, rc.offset + rc.raw.length + 240);
  const m = /^\s*(?:第[一二三四五六七八九十\d]{1,4}款)?\s*(?:(?:明确|亦|也|同时)?规定|载明)\s*[，,：:]?\s*[“"「]?([^。；;”"」]{4,200})/.exec(tail) ?? /^\s*[：:]\s*[“"「]([^”"」]{4,200})/.exec(tail);
  return m ? m[1]! : null;
}

/**
 * “依照第三十二条，人民法院受理破产申请前一年内……”：没有“规定”二字，可能是照抄条文，也可能是律师自己的计算（V57 D-693）。
 * 分不清，所以只在数字紧前面四个字与原文逐字相同、数却不同时才算不符。
 */
function appliedContent(text: string, rc: RawCitation): string | null {
  const tail = text.slice(rc.offset + rc.raw.length, rc.offset + rc.raw.length + 240);
  return /^\s*(?:第[一二三四五六七八九十\d]{1,4}款)?\s*(?:之规定|的规定)?\s*[，,]\s*([^。；;]{4,200})/.exec(tail)?.[1] ?? null;
}

/** 引用后面的话与条文原文的数对不对得上；对得上、或没有可比的返回 null。 */
export function contentMismatch(text: string, rc: RawCitation, body: string): { said: string; actual: string[] } | null {
  const said = assertedContent(text, rc);
  if (said) return quantityMismatch(said, body);
  const applied = appliedContent(text, rc);
  return applied ? quantityMismatch(applied, body, true) : null;
}

const QNUM = "[零一二两三四五六七八九十百千\\d]{1,6}";
const QUANTITY_UNITS: { unit: string; re: RegExp }[] = [
  { unit: "倍", re: new RegExp(`(${QNUM})倍`, "g") },
  { unit: "百分之", re: new RegExp(`百分之(${QNUM})`, "g") },
  { unit: "%", re: /(\d{1,3})\s*%/g },
  // “2024年3月1日”的“1日”不算期间：前面紧挨“月”的跳过
  { unit: "日", re: new RegExp(`(?<![月\\d零一二两三四五六七八九十])(${QNUM})(?:个)?(?:工作)?日`, "g") },
  { unit: "个月", re: new RegExp(`(${QNUM})个月`, "g") },
  // 期间的“年”：年份（2024年）、“一年期”利率、“第三年”不算
  { unit: "年", re: /(?<![\d零〇一二三四五六七八九十第])([一二两三四五六七八九十]{1,3}|\d{1,2})年(?![期度月])/g },
];

/** v：可以互相比的值——年折成月，“一年”与“六个月”才比得出来 */
interface Quantity { unit: string; n: number; v: string; text: string; index: number }

// “加计30—50%”“三至五年”：前一个数的单位省在后面，先补上再取
const RANGE = new RegExp(`(${QNUM})\\s*[—–\\-~～至到]{1,2}\\s*(${QNUM})\\s*(倍|%|个月|年|日)`, "g");
/** 由条文算出来的数（“其中包含正常工资，故另付200%”），不是在转述条文 */
const DERIVED = /另付|另行|之外|差额|扣除|合计|共计|折合|并非|而非/;

function quantityList(raw: string): Quantity[] {
  const out: Quantity[] = [];
  const s = raw.replace(RANGE, "$1$3—$2$3");
  for (const { unit, re } of QUANTITY_UNITS) {
    for (const m of s.matchAll(re)) {
      const n = cnToInt(m[1]!.replace(/两/g, "二"));
      const u = unit === "%" ? "百分之" : unit;
      if (n !== null) out.push({ unit: u, n, v: u === "年" ? `${n * 12}个月` : `${n}${u}`, text: m[0], index: m.index! });
    }
  }
  return out;
}

/**
 * 转述与原文同一单位的数对不上：返回转述里的写法与原文里的写法；对得上或原文没有这一单位的返回 null。
 * 两步：①紧挨数字前面的几个字（“不得少于”）在原文里也有、后面跟的是别的数 → 不符（同一条里别处另有这个数也不算对上，公司法第五十二条“三十日”）；
 * ②原文里这一单位只有别的数 → 不符。
 */
export function quantityMismatch(asserted: string, body: string, verbatimOnly = false): { said: string; actual: string[] } | null {
  const flat = body.replace(/\s+/g, "").replace(RANGE, "$1$3—$2$3");
  const said = asserted.replace(RANGE, "$1$3—$2$3");
  const real = quantityList(flat);
  for (const q of quantityList(asserted)) {
    const ctx = said.slice(Math.max(0, q.index - 4), q.index).replace(/^.*[，。；：、,;:“”"（）()]/, "");
    if (ctx.length < (verbatimOnly ? 4 : 2)) continue;
    const near = real.filter((r) => (r.unit === q.unit || (/^(年|个月)$/.test(r.unit) && /^(年|个月)$/.test(q.unit))) && r.index >= ctx.length && flat.slice(r.index - ctx.length, r.index) === ctx);
    // “已满10年”在原文另一段里也有（“已满10年不满20年”）：前两个字相同、数也相同，就是对上了
    const elsewhere = real.some((r) => r.v === q.v && r.index >= 2 && flat.slice(r.index - 2, r.index) === ctx.slice(-2));
    if (near.length > 0 && !elsewhere && !near.some((r) => r.v === q.v)) return { said: q.text, actual: [...new Set(near.map((r) => r.text))] };
  }
  if (verbatimOnly) return null;
  const mine = quantityList(asserted);
  for (const q of mine) {
    // 同一单位已经有一个数对上原文的，其余的是律师接着算的；明说是另算、相减的也不判
    if (mine.some((x) => x.unit === q.unit && real.some((r) => r.v === x.v))) continue;
    if (DERIVED.test(said.slice(0, q.index).replace(/^.*[，。；,;]/, ""))) continue;
    const same = real.filter((r) => r.unit === q.unit);
    if (same.length > 0 && !real.some((r) => r.v === q.v)) return { said: q.text, actual: [...new Set(same.map((r) => r.text))] };
  }
  return null;
}

/**
 * 条文结构：每款下有几项。款 = 不以“（一）”这类序号开头的段落；项 = 跟在某款后面、以“（一）”开头的段落。
 * 整段在全角括号里、括号里不是序号的是编者注（例如演示文本说明），不算款。
 */
export function articleStructure(body: string): number[] {
  const out: number[] = [];
  for (const line of body.split(/\n+/).map((x) => x.trim()).filter(Boolean)) {
    // 项号的括号全角、半角都认（V10 第 36 批：民事诉讼法解释的官方文本项号写作半角“(一)”，原先每一项被当成一款，引用“第（一）项”会误判超范围）
    if (/^[（(][一二三四五六七八九十]{1,3}[）)]/.test(line)) {
      if (out.length === 0) out.push(0);
      out[out.length - 1]! += 1;
      continue;
    }
    if (/^[（(][^）)]*[）)]$/.test(line)) continue;
    out.push(0);
  }
  return out;
}
