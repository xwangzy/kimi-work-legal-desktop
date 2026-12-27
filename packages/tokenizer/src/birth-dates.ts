/**
 * 出生年月的写法与名册里的出生年月列（V57 第七轮隐私评审必改 2）。
 *
 * 原来只认“出生于……”“……生，”这类紧挨着的写法：裁员名册“姓名｜出生年月｜入职时间”下面的日期原样发给了模型，
 * 前面就是这个人的代号；本机算的年龄也一个都没有给到。姓名早就按列头认，这里照同一个办法认日期。纯函数。
 */
const Y4 = "(?:19|20)\\d{2}";
const MM = "(?:1[0-2]|0?[1-9])";
const DD = "(?:3[01]|[12]\\d|0?[1-9])";
/** 日期写法：1985年3月2日 / 1985年3月 / 1985-03-02 / 1985.3.2 / 1985/3/2 / 1985-03（年月）。 */
export const DATE_SRC = `${Y4}\\s*年\\s*${MM}\\s*月(?:\\s*${DD}\\s*[日号])?|${Y4}-${MM}-${DD}(?!\\d)|${Y4}\\.${MM}\\.${DD}(?!\\d)|${Y4}/${MM}/${DD}(?!\\d)|${Y4}[-./]${MM}(?![-./]?\\d)`;
const CN_M = "(?:十[一二]?|[一二三四五六七八九正元冬腊])\\s*月";
const CN_D = "(?:初[一二三四五六七八九十]|[二三]十[一二三四五六七八九]?|十[一二三四五六七八九]?|廿[一二三四五六七八九]?|[一二三四五六七八九])(?:\\s*[日号])?";
/** 只有挨着“出生、生于、生日”时才认：农历、汉字数字、两位年份、只写年份的。 */
const NEAR = [DATE_SRC, `${Y4}\\s*年\\s*(?:农历|阴历|旧历)?\\s*${CN_M}(?:\\s*${CN_D})?`, `[一二三四五六七八九〇零○]{4}\\s*年(?:\\s*${CN_M}(?:\\s*${CN_D})?)?`, `(?<!\\d)[3-9]\\d\\s*年(?:\\s*${MM}\\s*月(?:\\s*${DD}\\s*[日号])?)?`, `${Y4}\\s+${MM}\\s+${DD}(?!\\d)`, `${Y4}\\s*年(?!代)`].join("|");
/** “生于”：排除“发生于/产生于/先生于/学生于/医生于”等（“王先生于2020年3月2日签订”不是出生日期）。 */
export const BORN_AT = "(?<![发产诞滋派衍寄共新重再先学医考师门书后众卫民人终一平余此今天野写接偷苟群丛营谋摄])生于";
const SEP = "(?:[：:\\s]|为|是|在|\\|(?!\\s*\\n))*";
/**
 * “生日”：排除“发生日、产生日、学生日均、实习生日”。算期限的结果写着“起算事实发生日 2026-11-30”，一度被当成出生日期，事故那天、到期那天从此处处换成代号，
 * 复核的人看见“不满一周岁”，以为她有个吃奶的孩子（第十六轮律师评审那件交通事故案；四件真实任务中了这一条）。
 */
const BIRTHDAY = "(?<![发产诞学习])生日";
/** 写明“出生日期”的，后面还常隔着“应为、登记为”“（年月日）”；笔录是一问一答：“问：你的出生日期？答：……”（隐私第九轮 B1）。 */
const SEP_SAID = "(?:[：:\\s？?“\"（(]|[（(][^（）()\\d\\n]{1,20}[）)]|(?:应|登记|记载|载明|写明|更正|变更|填写)?为|答|是|在|由|\\|(?!\\s*\\n))*";
const EN_DATE = "\\d{1,2}[ \\-]{0,2}(?:\\d{1,2}\\s*月\\s*/\\s*)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ \\-,.]{0,3}(?:19|20)\\d{2}";
const EIGHT = "(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?!\\d)";
/** 汉字写的整个日期。 */
const CN_DATE = `[一二三四五六七八九〇零○]{4}\\s*年\\s*${CN_M}\\s*${CN_D}`;
/**
 * 前面那个日期说的就是孩子出生的日子：“于2018年5月6日生育一子”“2018年5月6日，婚生女某某出生”（隐私第九轮 P1）。中间不能隔着别的日期、别的事：
 * “2015年3月1日登记结婚，于2018年5月6日生育一子”只认后一个。
 */
const CHILD_BORN = "(?=(?![^。；\\n]{0,14}(?:结婚|登记|离婚|起诉|签订|签署|相识|认识|恋爱|同居|分居|入职|购买|怀孕|开始|约定))[^\\d。；\\n]{0,14}?(?:生育(?!待遇|津贴|保险|假|险|费|证|登记|意愿|权)|育有|生下|产下|诞下|顺产|剖(?:腹|宫)产|分娩(?![日期前后假时])|(?<![先学医发产新人])生了?(?:有)?[一两二三]?[个名]?(?:子|女|儿|男|婴)|(?:子|女|儿子|女儿|孩子|男孩|女孩|婴儿)[^\\d，。；\\n]{0,6}?(?:出生|降生)(?!证明|医学|地|日期|年月|时间)))";
export const BIRTH_RULES: readonly { re: RegExp; group: number }[] = [
  // 身份证、户口簿上单独写“出生”两个字，后面隔着空格、冒号、换行就是日期（隐私第八轮 N2：“出生 1969年11月6日”原样发了出去）
  // 日期在下一行的，那一行只有日期才算：“……在云溪市出生”换行接着“2010年5月入职”，说的是另一件事
  { re: new RegExp(`(?<![日号月年\\d]\\s*)出\\s*生(?!\\s*(?:地|证明|医学|率|人口|后|前|缺陷|于|日|年|时))(?:[：: \\t\u3000]|为|是|在|\\|(?!\\s*\\n))*(${NEAR})`, "g"), group: 1 },
  { re: new RegExp(`(?<![日号月年\\d]\\s*)出\\s*生[：: \\t\u3000|]*\\n\\s*(${NEAR})(?=[ \\t\u3000|]*(?:\\n|$))`, "g"), group: 1 },
  // “洪某，男，1970年3月18日，汉族”“（男，1970.03.18）”：没写“出生”，夹在性别和民族中间
  // 只认逗号、顿号：名册的列是“性别、入职日期、民族”时，隔着制表符的入职日期不是出生日期（隐私第九轮）
  { re: new RegExp(`[男女]\\s?[，,、]\\s{0,2}(${DATE_SRC})(?=\\s?[，,、]\\s{0,2}[一-龥]{1,3}族|\\s*[）)])`, "g"), group: 1 },
  // “男，汉族，1970年3月18日，住……”
  { re: new RegExp(`[男女]\\s?[，,、]\\s{0,2}[一-龥]{1,3}族\\s?[，,、]\\s{0,2}(${DATE_SRC})(?=\\s?[，,、]\\s{0,2}(?:现?住|户籍|籍贯|身份证|公民身份|职业|文化|无业|务农|农民|个体|退休|[高初]中|大专|本科|工人|职工))`, "g"), group: 1 },
  { re: new RegExp(`(?:出\\s*生\\s*(?:日\\s*期|年\\s*月\\s*日|年\\s*月|时\\s*间|年\\s*份)|出生于|${BORN_AT}|${BIRTHDAY})${SEP_SAID}(${EIGHT}|${EN_DATE}|${NEAR}|${Y4}\\s?-\\s?${MM}\\s?-\\s?${DD}(?!\\d))`, "gi"), group: 1 },
  { re: new RegExp(`(?:\\bd\\.?o\\.?b\\.?|date of birth|birth ?date)[）)]?[：:\\s]*(${EN_DATE}|${EIGHT}|${DATE_SRC})`, "gi"), group: 1 },
  { re: new RegExp(`出生(?:日期|年月)[^。；\\n]{0,40}?(?:更正|变更|改)为\\s*[“"]?(${NEAR})`, "g"), group: 1 },
  { re: new RegExp(`哪[年天一月]{1,2}(?:出)?生[^\\n？?]{0,4}[？?][\\s—\\-答：:]*(${NEAR})`, "g"), group: 1 },
  // 性别写在后面的：“某某，1970年3月18日，男，汉族”
  { re: new RegExp(`(?<!\\d)(${DATE_SRC})(?=\\s?[，,、]\\s{0,2}[男女]\\s?[，,、）)])`, "g"), group: 1 },
  // 一句话里只隔着空格的；一行里有制表符、竖线的是表格，按列头认
  { re: new RegExp(`(?<![\\t|｜][^\\n]{0,80})[男女][ \u3000]{1,3}(${DATE_SRC})(?=[ \u3000]{1,3}(?:[一-龥]{1,3}族|(?:公民)?身份))`, "g"), group: 1 },
  // 生卒：“死者某某（1970年3月18日—2026年2月1日）”，只认前一个
  { re: new RegExp(`(?:死者|逝者|被继承人|生卒)[^，。；\\n（(]{0,10}[（(：:]\\s?(${DATE_SRC})(?=\\s*[—–\\-~～至]{1,2}\\s*(?:${DATE_SRC}))`, "g"), group: 1 },
  // “我是70年3月的，今年满56”“我70年的，属狗”“我女儿18年5月生的”
  { re: new RegExp(`(?<!\\d)([3-9]\\d\\s*年(?:\\s*${MM}\\s*月)?)(?=的[，,]\\s?(?:今年|属|快|刚|满))`, "g"), group: 1 },
  { re: new RegExp(`(?<!\\d)([0-2]\\d\\s*年\\s*${MM}\\s*月(?:\\s*${DD}\\s*[日号])?)\\s*(?=出?生(?:的|人)|出生)`, "g"), group: 1 },
  { re: new RegExp(`(?<!\\d)(${DATE_SRC}|${CN_DATE})${CHILD_BORN}`, "g"), group: 1 },
  // “婚生子某某（2018年5月6日）”
  { re: new RegExp(`(?:婚生[子女]|[长次独养继][子女]|儿子|女儿|生育[一两二]?[个名]?[子女]|育有[一两二]?[个名]?[子女])[一-龥\\s\u3000]{0,6}[（(](${DATE_SRC})[）)]`, "g"), group: 1 },
  // “姓名 樊青 出生日期 19860318”：八位数字，隔着空格或冒号
  { re: /(?:出生(?:日期|年月日?)|生日)[ \t\u3000:：]{1,4}((?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d)/g, group: 1 },
  { re: new RegExp(`${BIRTHDAY}${SEP}((?:农历|阴历)?\\s*(?:${MM}\\s*月\\s*${DD}\\s*[日号]|${CN_M}\\s*${CN_D}))`, "g"), group: 1 },
  { re: new RegExp(`(?<!\\d)(${NEAR})\\s*(?:出\\s*生(?!\\s*(?:率|人口|证明|医学))|生人|生于|的?生日|生(?=[，,。；;、\\s）)的]|$))`, "g"), group: 1 },
  { re: new RegExp(`(${DATE_SRC}|${CN_DATE})(?=在[^，。；\\n]{2,16}出生(?!证明|医学|率))`, "g"), group: 1 },
];

/** 列头里有“出生日期、出生年月、生日”的就算，前后带什么字不管：“被扶养人出生日期”“*出生日期”“出生年月/年龄”（隐私第八轮 N2）。 */
const HEAD = { test: (t: string): boolean => t.length <= 20 && !/[，。；？！]|(?<!^(?:性别|民族|年龄))[、和及].*(?:出生|生日)/.test(t) && (/^[*＊※★]?出生(?:[（(*＊]|$)/.test(t) || /出生(?:年月日?|日期|时间|年份)|(?<![发产诞学习])生日(?!期|礼|会|宴)|^生[辰年]$/.test(t) || /^(?:date\s*of\s*birth|birth\s*(?:date|day)|d\.?o\.?b\.?)$/i.test(t)) };
const DATE_HEAD = /日期|时间|年月|出生|生日|birth/i;
/** 出生年月那一列的一格：写着年份或一串数字的，整格都算（“1970.3”“70年3月”“19700318”、没设日期格式的序列号）。 */
const VALUE = /\d{4}|^\d{1,2}\s*月\s*\d{1,2}\s*[日号]$|\d{2}\s*年|^[3-9]\d\s*[.\-/]\s*(?:1[0-2]|0?[1-9])(?!\d)|[一二三四五六七八九〇零○]{2,4}\s*年/;
const ANY_DATE = new RegExp(DATE_SRC, "g");
/** 或者八位数字的年月日 */
const DATE_OR_DIGITS = new RegExp(`(?:${DATE_SRC})|(?<!\\d)(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?!\\d)`, "g");
const ONE_DATE = new RegExp(`^(?:${DATE_SRC})$`);
/** 整格就是一个出生日期：带性别的、只写年份的、连着写八位的也算。 */
const BORN_CELL = new RegExp(`^(?:[男女]\\s*)?(?:${NEAR}|\\d{8}|(?:19|20)\\d{2}(?:[-./]\\d{1,2})?)$`);

const STARTS_BORN = new RegExp(`^(?:${NEAR}|\\d{8}(?!\\d)|(?:19|20)\\d{2}(?:[-./]\\d{1,2})?(?!\\d))`);
const BORN_SPACED = /(?:出\s*生\s*(?:日\s*期|年\s*月\s*日?|时\s*间)|生\s*日)[：:\s]*\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]/;
const OTHER_DATE = /(?:(?<!出生)(?:日期|时间)|[起自从于至到])[：:\s]*$/;

interface Cell { t: string; start: number; end: number }
/** 一行切成几格，带着每一格在全文里的位置：制表符、竖线（半角全角都算），行首的“［第 3 行］”和 Excel 的行号“[行3]”不算格子。 */
function cellsAt(line: string, at: number): Cell[] | null {
  const lead = (/^［[^］\n]{1,12}］/.exec(line) ?? /^\[行\d+\]\t(?=[^\n]*\t)/.exec(line))?.[0].length ?? 0;
  const body = line.slice(lead);
  const cut = body.includes("\t") ? "\t" : body.includes("|") ? "|" : body.includes("｜") ? "｜" : null;
  if (!cut) return null;
  const out: Cell[] = [];
  let from = 0;
  for (const part of body.split(cut)) {
    const l = part.length - part.trimStart().length;
    out.push({ t: part.trim(), start: at + lead + from + l, end: at + lead + from + l + part.trim().length });
    from += part.length + 1;
  }
  if (cut !== "\t" && out.length > 2) {
    if (out[0]!.t === "" && /^\s*[|｜]/.test(body)) out.shift();
    if (out.at(-1)!.t === "" && /[|｜]\s*$/.test(body)) out.pop();
  }
  return out;
}
const wordsAt = (line: string, at: number): Cell[] => [...line.matchAll(/[^ \u3000\t]+/g)].map((m) => ({ t: m[0], start: at + m.index!, end: at + m.index! + m[0].length }));

/** 带着日期的栏目名：“2025年12月工资”“截至2026年1月5日工龄”“2026-01-05在岗”。 */
const DATED_TITLE = /工资|薪|工龄|司龄|年龄|在岗|在职|在册|出勤|考勤|缺勤|休假|年假|加班|奖金|绩效|社保|公积金|个税|应发|实发|余额|累计|合计|天数|截至|截止|月末|年末/;

/** 名册里“出生年月”那一列的各格（cells），和认作列头的那几行（heads：里面写的“2025年12月”是栏目名，不是谁的生日）。 */
export function birthColumns(text: string): { cells: { start: number; end: number }[]; heads: { start: number; end: number }[] } {
  const out: { start: number; end: number }[] = [];
  const heads: { start: number; end: number }[] = [];
  if (!/出生|生日|生[辰年]|birth|d\.?o\.?b/i.test(text)) return { cells: out, heads };
  const lines: { t: string; at: number }[] = [];
  for (let at = 0; ; ) {
    const e = text.indexOf("\n", at);
    lines.push({ t: text.slice(at, e < 0 ? text.length : e), at });
    if (e < 0) break;
    at = e + 1;
  }
  const take = (c: Cell | undefined): void => {
    if (!c || c.t.length > 24 || !VALUE.test(c.t)) return;
    // “性别、出生日期”并成一格的，只换日期
    const only = /^[男女]/.test(c.t) ? [...c.t.matchAll(ANY_DATE)][0] : undefined;
    out.push(only ? { start: c.start + only.index!, end: c.start + only.index! + only[0].length } : { start: c.start, end: c.end });
  };
  // 这一行自己就填着日期、代号的，是一条记录，不是列头：“姓名 某某　性别 女　出生 1978年4月12日　住址……”下面几行里的事故日、认定书日，
  // “孩子出生日期为代号｜……｜2027-01-08”下面几行里的截止日，都不是谁的生日（第十六轮律师评审）
  // 栏目名里也常带日期（“2025年12月工资”“2025.12”），整列出生日期曾经因此原样发出：下面几行同一列写着出生日期的，这一行才是列头（隐私第十一轮 N1）
  const dated = (t: string): boolean => new RegExp(DATE_SRC).test(t.replace(/[（(][^（）()]*[）)]?/g, ""));
  const bare = (c: Cell): string => (/[A-Za-z]/.test(c.t) ? c.t : c.t.replace(/\s+/g, ""));
  const filled = (cs: readonly Cell[], i: number): boolean => {
    const rows = [1, 2, 3].flatMap((n) => { const l = lines[i + n]; const row = l ? (cellsAt(l.t, 0) ?? wordsAt(l.t, 0)) : []; return row.length === cs.length ? [row] : []; });
    const cols = cs.flatMap((c, k) => (HEAD.test(bare(c)) && !dated(c.t) ? [k] : []));
    const head = rows.some((r) => cols.some((k) => BORN_CELL.test(r[k]!.t)));
    return cs.some((c, k) => c.t.includes("〔") || (dated(c.t) && (HEAD.test(bare(c)) || (head ? rows.some((r) => r[k]!.t.includes("〔") || dated(r[k]!.t)) : !DATED_TITLE.test(c.t)))));
  };
  lines.forEach((l, i) => {
    if (!/出生|生日|生[辰年]|birth|d\.?o\.?b/i.test(l.t)) return;
    const head = cellsAt(l.t, l.at);
    // 左右两栏、三栏的表：“出生日期｜男方的｜女方的”，后面几格都是日期的，几个人的生日都写在这一行（隐私第十二轮 M2）
    const side = head?.findIndex((c) => c.t !== "") ?? -1;
    const values = head && side >= 0 && HEAD.test(bare(head[side]!)) ? head.slice(side + 1).filter((c) => !/^(?:[\/／—\-无]|不详|不明)?$/.test(c.t)) : [];
    if (values.length >= 2 && values.every((c) => STARTS_BORN.test(c.t))) return void values.forEach(take);
    // PDF、扫描件读出来的左右两栏，中间只剩空格：“出生日期 1986年3月18日 1988年5月2日”，后面全是日期的，每个都是生日（隐私第十三轮 M1）
    if (!head && HEAD.test(bare(wordsAt(l.t, l.at)[0] ?? { t: "", start: 0, end: 0 }))) {
      const all = [...l.t.matchAll(DATE_OR_DIGITS)];
      const rest = l.t.replace(DATE_OR_DIGITS, "").replace(/^\s*\S+/, "");
      if (all.length >= 2 && !/[^\s\u3000：:、，,；;|｜\/／—\-]/.test(rest)) return void all.forEach((m) => out.push({ start: l.at + m.index!, end: l.at + m.index! + m[0].length }));
    }
    // “出生日期 1986 年 3 月 18 日”：数字和年月日之间隔着空格，按空格切开就看不出这一行填着日期
    if (!head && BORN_SPACED.test(l.t)) return;
    if (filled(head ?? wordsAt(l.t, l.at), i)) return;
    const had = out.length;
    const done = (): void => void (out.length > had && heads.push({ start: l.at, end: l.at + l.t.length }));
    if (head && head.length >= 2) {
      const cols = head.flatMap((c, k) => (HEAD.test(bare(c)) ? [k] : []));
      for (let r = i + 1; cols.length > 0 && r < lines.length; r++) {
        if (lines[r]!.t.length > 0 && !lines[r]!.t.trim()) continue;
        const row = cellsAt(lines[r]!.t, lines[r]!.at);
        // 表中夹一行小计、说明，或者一行粘了两格的：后面列数又对得上就接着读（与姓名列同一口径）
        if (!row || row.length !== head.length) {
          if (lines[r]!.t.trim() && [1, 2].some((n) => lines[r + n] && cellsAt(lines[r + n]!.t, 0)?.length === head.length)) continue;
          break;
        }
        for (const k of cols) take(row[k]);
      }
      done();
      return;
    }
    const words = wordsAt(l.t, l.at);
    const col = words.findIndex((c) => HEAD.test(c.t));
    if (col < 0) return;
    if (words.length >= 3) {
      // 列与列之间只剩空格的（PDF 读出来的）：格数对得上按格取；对不上的，日期个数和表头里的日期列一样多，按第几个日期取
      const dates = words.flatMap((c, k) => (DATE_HEAD.test(c.t) ? [k] : []));
      for (let r = i + 1, off = 0; r < lines.length && off < 8; r++) {
        const row = wordsAt(lines[r]!.t, lines[r]!.at);
        // 写成一句话的不是名册里的一行
        const got = /[。；]/.test(lines[r]!.t) ? [] : [...lines[r]!.t.matchAll(ANY_DATE)];
        // 前面写着“领证日期、自、于”的，说的是另一件事
        const nth = got.length === dates.length && !(dates.length === 1 && OTHER_DATE.test(lines[r]!.t.slice(0, got[0]!.index))) ? got[dates.indexOf(col)] : undefined;
        if (nth) out.push({ start: lines[r]!.at + nth.index!, end: lines[r]!.at + nth.index! + nth[0].length });
        else if (row.length === words.length && VALUE.test(row[col]!.t)) take(row[col]);
        else {
          off++;
          continue;
        }
        off = 0;
      }
    } else if (words.length === 1) {
      // 一格一行读出来的：隔同样的行数取，连着两个以上都是日期才算
      let best: number[] = [];
      for (let step = 3; step <= 12; step++) {
        const found: number[] = [];
        for (let r = i + step; r < lines.length && ONE_DATE.test(lines[r]!.t.trim()); r += step) found.push(r);
        if (found.length >= 2 && found.length > best.length) best = found;
      }
      for (const r of best) take({ t: lines[r]!.t.trim(), start: lines[r]!.at + lines[r]!.t.indexOf(lines[r]!.t.trim()), end: lines[r]!.at + lines[r]!.t.trimEnd().length });
    }
    done();
  });
  return { cells: out, heads };
}

const DIGIT: Readonly<Record<string, number>> = { 〇: 0, 零: 0, "○": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const cnMonth = (t: string): number => (t === "十" ? 10 : t === "十一" ? 11 : t === "十二" ? 12 : (DIGIT[t] ?? 0));
/** 一个出生日期写到了哪一步：只有年份、农历的，月份给 null。认不出的返回 null。 */
export function bornOf(value: string): { y: number; m: number | null; d: number | null } | null {
  const v = value.replace(/\s+/g, "").replace(/\d{1,2}:\d{2}(?::\d{2})?$/, "");
  const at = /^(\d{4})(\d{2})(\d{2})$/.exec(v) ?? /^(\d{4}|[3-9]\d(?=[年.\-/]))(?:[年\-./](?:(\d{1,2})(?:[月\-./](?:(\d{1,2})[日号]?)?)?)?)?$/.exec(v);
  if (at) {
    const y = at[1]!.length === 2 ? 1900 + Number(at[1]) : Number(at[1]);
    const m = at[2] ? Number(at[2]) : null;
    const d = at[3] ? Number(at[3]) : null;
    return y >= 1900 && y < 2100 && (m === null || (m >= 1 && m <= 12)) && (d === null || (d >= 1 && d <= 31)) ? { y, m, d } : null;
  }
  const cn = /^([一二三四五六七八九〇零○]{4})年(?:([一二三四五六七八九十]{1,2})月(?:.{1,4}[日号])?)?$/.exec(v);
  if (cn) return { y: Number([...cn[1]!].map((c) => DIGIT[c]).join("")), m: cn[2] ? cnMonth(cn[2]) || null : null, d: null };
  // 农历的月份和公历差一个来月，只当写了年份
  const lunar = /^(\d{4})年.*月/.exec(v);
  return lunar ? { y: Number(lunar[1]), m: null, d: null } : null;
}
