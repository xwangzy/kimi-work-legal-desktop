/**
 * 表格窄格子里折成两三行的身份证号和电话（V56，D-589、D-597；第七轮、第八轮安全评审）：一行一行读出来时，上半截和下半截分在两行，
 * 中间还隔着别的格子（“女 3205011985061 138000011 | 出纳”下一行“23418 | 11”）。断成两截的号码后面认不出来，姓名、证件号都会原样发出。
 *
 * 只在换代号时用，**材料原文一个字不动**：第七轮的做法是解析时就把下半截挪上去，借款本金 1500000 接上了日期 0301，存成 15000000301；
 * 少写一位的证件号拿走了下一行的序号，律师再也看不出原件写错。这里只指出“这几截合起来是一个号码”，各截都换成同一个代号，还原时各自还原。
 *   · 身份证号：接起来 18 位、生日合法、末位校验码对得上，才算一个号码。写在“身份证号”那一列、对不上的，各截按各自的字盖住（suspect），不接。
 *   · 电话：要在“电话”那一列下面——从左数或从右数第几格跟表头对得上，或者跟同一行的证件号隔的格数和表头一样。没有表头的，
 *     同一行刚接上一个证件号、上半截至少 8 位又不是整数金额，才接。
 *   · 一格折成三行的：前两截一样长，第三截不更长。
 *   · 单元格底端、居中对齐的（Excel 缺省就是底端），识别出来上半截单独先成一行（“3205831968010 139200000”下一行“1 孙立军 男 42017 | 00 钳工”）：
 *     下半截到格数更多的下一行、再下一行里找，仍以校验码为准（第九轮安全评审 M1）。
 *   · 账号、卡号（第十轮安全评审 M1）：流水表、工资表的“对方账号”“银行卡号”那一列，数字旁边没有“账号”两个字，对公账号又没有校验位，
 *     不看表头就整列明文。表头写着账号、卡号、账户的，下面 12 位以上的数字都换；那一列里不到 12 位的、折成两三行的也换。
 *     翻到第二页、只摘出中间几行时没有表头：靠 known（本事项已经认出来的号码）接着认。
 */
import { idCardValid, luhnValid } from "./patterns.ts";

const ID_COLUMN = /身份证|公民身份号码|证件号/;
const ACCOUNT_COLUMN = /(?:[账帐]号|卡号|[账帐]户)(?:号码?)?(?:[（(][^（）()]*[）)])?$|(?:[账帐]号|卡号)[\/、与及和]?(?:户名|姓名|名称)$|^(?:a\/c|acc(?:oun)?t|card)(?:no\.?|number|num\.?|#)$|^iban$|(?:对方|对手|交易对[手方]|收款[方人]|付款[方人]|往来(?:单位|方)?)(?:信息|资料|明细)$|^交易对手$/i;
/** 外文流水的表头：“Account No.”“A/C Number”，中间有空格也算一格。 */
const EN_ACCOUNT = /(?:\b(?:payee|payer|beneficiary|bank|counterparty)\s)?\b(?:a\/c|acc(?:oun)?t|card)\s?(no\b\.?|number\b|num\b\.?|#)/gi;
/** 一行表格的开头：“[行12]”、年月日、只有月日、时分秒。 */
const LEADS = [/^\s*\[行\d+\]/, /^\s*\|?\s*(?:\d{4}[-\/.年]\d{1,2}[-\/.月]\d{1,2}日?|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?=\s*[|\s]))/, /^\s*\|?\s*\d{1,2}(?:[-\/]|月)\d{1,2}(?:日|(?=\s*[|\s]))/, /^\s*\|?\s*\d{1,2}:\d{2}(?::\d{2})?/];
const leadOf = (l: string): { kind: number; end: number } | null => {
  for (const [kind, re] of LEADS.entries()) {
    const m = re.exec(l);
    if (m) return { kind, end: m[0].length };
  }
  return null;
};
/** 起止日期折成两行的上半截：“2024-01-01 至” */
const SPAN = /\d{4}[-\/.年]\d{1,2}[-\/.月]\d{1,2}日?\s*(?:至|到|~|～|—|–|-(?!\d))/;
const YMD = /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
/** 同一张表里别的放长数字的列：正好落在这些列下面的不当账号 */
const OTHER_COLUMN = /流水|凭证|订单|编号|单号|票号|代码|条码|合同|身份证|证件|电话|手机|时间|日期|序号/;
/** 14 位、17 位的时间戳（20240110093045） */
const STAMP = /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])(?:[0-5]\d){2}(?:\d{3})?$/;
const PHONE_COLUMN = /(?:电话|手机|联系方式|联系号码)(?:号码?)?$/;
/** 一截号码：只有数字（末位可以是 X），左右不挨着字母、小数点、千分位；后面跟“元、年、%”的是金额、日期 */
const PIECE = /(?<![0-9A-Za-z.,¥-])(?:\d{1,20}[Xx]?|[Xx])(?![0-9A-Za-z.,-]|\s*[元年月日%])/g;
const ID_SHAPE = /^[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/;
const isId = (s: string): boolean => ID_SHAPE.test(s) && idCardValid(s);
const PHONE = /^1[3-9]\d{9}$/;
/** 地区加出生年份开头：证件号的上半截 */
const ID_PART = /^[1-8]\d{5}(?:19|20)\d{2}/;
/** 一行格数再多就不是花名册的一行了（整份连成一行的材料），不找折行 */
const CELLS_MAX = 120;

interface Piece { line: number; at: number; text: string; cell: number; used: boolean }
export interface FoldedNumber { category: "id_number" | "phone" | "account"; start: number; end: number; /** 整个号码（suspect 时是这一截自己） */ value: string }

/** known：本事项已经认出来的号码（只有数字和末位 X）。摘出来的几行没有表头时，靠它认。 */
export function foldedNumbers(text: string, known: ReadonlyMap<string, "id_number" | "phone" | "account"> = new Map()): FoldedNumber[] {
  if (!/\d{6}/.test(text)) return [];
  const lines = text.split("\n");
  const starts: number[] = [];
  let p = 0;
  for (const l of lines) (starts.push(p), (p += l.length + 1));
  const cellsOf = (l: string): { text: string; at: number }[] => [...l.matchAll(/[^\s|]+/g)].map((m) => ({ text: m[0], at: m.index! }));
  const cells = lines.map(cellsOf);
  const pieces: Piece[][] = lines.map((l, i) =>
    cells[i]!.length > CELLS_MAX ? [] : [...l.matchAll(PIECE)].map((m) => ({ line: i, at: starts[i]! + m.index!, text: m[0], cell: cells[i]!.findIndex((c) => m.index! >= c.at && m.index! < c.at + c.text.length), used: false })));
  /** 整行都是号码的上半截：底端、居中对齐的表，上半截先单独成一行 */
  const upper = lines.map((_, i) => {
    const cs = cells[i]!;
    // 头一格可以是序号（“1 | 3205831968010 139200000”）
    return cs.length > 0 && cs.length <= 6 && pieces[i]!.length === cs.length && pieces[i]!.every((x, k) => x.text === cs[k]!.text && (x.text.length >= 7 || (k === 0 && cs.length > 1 && x.text.length <= 4))) && pieces[i]!.some((x) => ID_PART.test(x.text) || /^1[3-9]/.test(x.text));
  });
  /** 每一行上面最近的表头：证件号、电话各在第几格；账号可以有几列（本方账号、对方账号） */
  type Head = { n: number; id: number; phone: number; accounts: number[]; names: string[] };
  const heads: (Head | null)[] = [];
  let head: Head | null = null, since = 0;
  /**
   * 有文字层的 PDF，表头自己折成几行（“记账日期 货币 …… 交易摘 / 要 / 对手信息”）：连着几行都是短词、没有数字，合起来认（第十三轮技术评审 M3）。
   * 后面那几行里整个的词另算一列；一两个字的是上一行折下来的，不另算。
   */
  const foldedHead = (i: number, first: readonly string[]): string[] | null => {
    if (first.length < 3 || !first.some((c) => /日期|时间|金额|余额|摘要?$|币种|货币/.test(c))) return null;
    const names = [...first];
    for (let j = i; j < i + 6 && j < lines.length; j++) {
      const cs = cells[j]!;
      if (cs.length === 0 || cs.length > first.length || /[\d，。；！？“”：:]/.test(lines[j]!) || cs.some((c) => c.text.length > 12)) return j > i + 1 ? names : null;
      if (j === i) continue;
      for (const c of cs) {
        const last = names.at(-1)!;
        if (c.text.length > 2) names.push(c.text);
        else if (!ACCOUNT_COLUMN.test(last) && ACCOUNT_COLUMN.test(last + c.text)) names[names.length - 1] = last + c.text;
      }
    }
    return names;
  };
  lines.forEach((l, i) => {
    // “账 号”两字之间有空格的、折成两行的（“对方账”下一行“号”），都算一格
    const own = (/[账帐卡]\s[号户]/.test(l) || EN_ACCOUNT.test(l) ? cellsOf(l.replace(/([账帐卡])\s([号户])/g, "$1$2").replace(EN_ACCOUNT, "Account$1")) : cells[i]!).map((c) => c.text);
    const merged = /\d/.test(l) || own.some((c) => ACCOUNT_COLUMN.test(c)) ? null : foldedHead(i, own);
    const names = merged?.some((c) => ACCOUNT_COLUMN.test(c)) ? merged : own;
    const under = cells[i + 1] ?? [];
    const wrapped = under.length > 0 && under.length <= names.length && under.every((c) => !/\d/.test(c.text)) ? under.find((c) => /^(?:号码?|户)$/.test(c.text))?.text : undefined;
    const id = names.findIndex((c) => ID_COLUMN.test(c)), phone = names.findIndex((c) => PHONE_COLUMN.test(c));
    // 表头是一行短词，不是一句话
    const accounts = /[，。；！？“”]/.test(l) || names.some((c) => c.length > 20) ? [] : names.flatMap((c, k) => (ACCOUNT_COLUMN.test(c) || (wrapped !== undefined && /[账帐卡]$/.test(c)) ? [k] : []));
    if ((names.length >= 3 ? id >= 0 || phone >= 0 || accounts.length > 0 : names.length === 2 && accounts.length > 0) && !/\d{4}/.test(l)) (head = { n: names.length, id, phone, accounts, names }), (since = i);
    else if (head && names.length >= Math.max(2, head.n - 2) && names.length <= head.n + 6 && /\d/.test(l) && !/[，。；！？]/.test(l)) since = i; // 还在这张表里：几百行的流水只有开头一行表头
    else if (i - since > 80) head = null;
    heads.push(head);
  });
  const inColumn = (f: Piece, col: "id" | "phone"): boolean => {
    const h = heads[f.line];
    if (!h || h[col] < 0) return false;
    const n = cells[f.line]!.length;
    return f.cell === h[col] || n - f.cell === h.n - h[col];
  };
  const out: FoldedNumber[] = [];
  const take = (category: FoldedNumber["category"], ps: Piece[], value?: string): void => {
    for (const x of ps) (x.used = true), out.push({ category, start: x.at, end: x.at + x.text.length, value: value ?? x.text });
  };
  const free = (i: number): Piece[] => (pieces[i] ?? []).filter((x) => !x.used);
  /** 上一行折下来的那一行：格数比上一行少，也没有自己的长号码（少写一位的证件号不拿下一个人的序号去补） */
  const rest = (i: number, of: number): Piece[] => ((pieces[i] ?? []).some((x) => x.text.length > 9) || (cells[i]?.length ?? 0) >= cells[of]!.length ? [] : free(i));
  /** 上半截单独成行时，下半截在哪：下一行；下一行里没有的，再看再下一行 */
  const below = (i: number): Piece[] => (upper[i] ? [...free(i + 1), ...(upper[i + 1] ? [] : free(i + 2))] : []);
  const idAt = new Map<number, Piece>();
  const tailAt = new Map<number, Piece>();
  const three = new Set<number>();
  for (let i = 0; i < lines.length - 1; i++)
    for (const f of free(i)) {
      if (!/^\d+$/.test(f.text) || f.text.length < 6 || f.text.length > 17) continue;
      const fits = (x: Piece): boolean => f.text.length + x.text.length === 18 && isId(f.text + x.text);
      // 只差一两位的不到格数更多的行里去找：那里头一格多半是下一个人的序号
      const g = f.text.length >= 7 ? (rest(i + 1, i).find(fits) ?? (f.text.length <= 15 ? below(i).find(fits) : undefined)) : undefined;
      if (g) {
        take("id_number", [f, g], f.text + g.text);
        idAt.set(i, f);
        tailAt.set(i, g);
        continue;
      }
      for (const mid of rest(i + 1, i).filter((x) => x.text.length === f.text.length && /^\d+$/.test(x.text))) {
        const whole = (x: Piece): string => f.text + mid.text + x.text;
        const h = rest(i + 2, i).find((x) => x.text.length <= f.text.length && 2 * f.text.length + x.text.length === 18 && (isId(whole(x)) || (inColumn(f, "id") && ID_SHAPE.test(whole(x)))));
        if (!h) continue;
        // 校验码对不上的（可能是识别错了一位）：各截各盖各的
        take("id_number", [f, mid, h], isId(whole(h)) ? whole(h) : undefined);
        idAt.set(i, f);
        three.add(i);
        break;
      }
    }
  const phoneCell = (f: Piece): boolean => {
    if (inColumn(f, "phone")) return true;
    const h = heads[f.line], id = idAt.get(f.line);
    if (h && h.phone >= 0) return (id !== undefined && h.id >= 0 && f.cell - id.cell === h.phone - h.id) || upper[f.line]!;
    // 整张表都没有写着“电话”的表头（表头在上一页）
    return h === null && id !== undefined && f.text.length >= 8 && !f.text.endsWith("00");
  };
  for (let i = 0; i < lines.length - 1; i++)
    for (const f of free(i)) {
      if (!/^1[3-9]\d*$/.test(f.text) || f.text.length < 4 || f.text.length > 10) continue;
      const digits = (x: Piece): boolean => /^\d+$/.test(x.text);
      if (f.text.length >= 7 && phoneCell(f)) {
        const fits = (x: Piece): boolean => digits(x) && x.text.length <= 4 && PHONE.test(f.text + x.text);
        const id = idAt.get(i), tail = tailAt.get(i);
        // 上半截单独成行的：下半截离证件号下半截的格数，和上面两截之间一样；对不上的取最右边那个（最左边是序号）
        const low = below(i).filter(fits);
        const g = rest(i + 1, i).find(fits) ?? low.find((x) => !!id && !!tail && x.line === tail.line && x.cell - tail.cell === f.cell - id.cell) ?? low.at(-1);
        if (g) {
          take("phone", [f, g], f.text + g.text);
          continue;
        }
      }
      if (!three.has(i) || !(phoneCell(f) || heads[i] === null)) continue;
      for (const mid of rest(i + 1, i).filter((x) => digits(x) && x.text.length === f.text.length)) {
        const h = rest(i + 2, i).find((x) => digits(x) && x.text.length <= f.text.length && PHONE.test(f.text + mid.text + x.text));
        if (!h) continue;
        take("phone", [f, mid, h], f.text + mid.text + h.text);
        break;
      }
    }
  // “身份证号”那一列里对不上的（少一位、多一位、识别错一位）：各截按自己的字盖住，不接
  // 不在那一列、但表头里有这一列，又是地区加出生年份开头的，一样盖住；上半截单独成行的电话也是
  for (let i = 0; i < lines.length; i++)
    for (const f of free(i)) {
      const n = f.text.length, h = heads[i];
      if (n >= 10 && n <= 20 && /^[1-9]/.test(f.text) && (inColumn(f, "id") || (!!h && h.id >= 0 && ID_PART.test(f.text)))) {
        take("id_number", [f]);
        const near = (x: Piece): boolean => n + x.text.length >= 17 && n + x.text.length <= 19;
        const more = n < 17 ? (rest(i + 1, i).find(near) ?? (n <= 15 ? below(i).find((x) => near(x) && x.cell > 0) : undefined)) : undefined;
        if (more) take("id_number", [more]);
      } else if (!!h && h.phone >= 0 && n >= 7 && n <= 10 && /^1[3-9]\d+$/.test(f.text) && phoneCell(f)) take("phone", [f]);
    }
  accounts();
  if (known.size > 0) again();
  return out;

  /** 表头写着账号、卡号的：整个的、折成两三行的 */
  function accounts(): void {
    const digits = (x: Piece): boolean => /^\d+$/.test(x.text);
    // 横着写的（“账号 | 3205… | 4978…”）：这一格后面连着的几格号码
    for (let i = 0; i < lines.length; i++) {
      const cs = cells[i]!;
      if (cs.length > CELLS_MAX) continue;
      for (let k = 0; k < cs.length - 1; k++) {
        if (!ACCOUNT_COLUMN.test(cs[k]!.text)) continue;
        for (let j = k + 1; j < cs.length && /^(?:[A-Z]{1,4})?\d{8,30}(?:-\d{1,6})?$/.test(cs[j]!.text); j++) {
          const start = starts[i]! + cs[j]!.at, end = start + cs[j]!.text.length;
          if (isId(cs[j]!.text) || out.some((x) => x.start < end && start < x.end)) continue;
          for (const x of pieces[i]!) if (x.at >= start && x.at < end) x.used = true;
          out.push({ category: "account", start, end, value: cs[j]!.text });
        }
      }
    }
    for (let i = 0; i < lines.length; i++) {
      const h = heads[i];
      if (!h || h.accounts.length === 0 || cells[i]!.length > CELLS_MAX) continue;
      const n = cells[i]!.length;
      const left = (c: number): boolean => h.accounts.includes(c), right = (c: number): boolean => h.accounts.includes(h.n - n + c);
      const cellAt = (at: number): number => cells[i]!.findIndex((c) => at >= c.at && at < c.at + c.text.length);
      // 先看折行：上半截有 12、13 位的，不能当成整个账号，把下半截留在外面
      const alone = cells[i]!.every((c, k) => /^\d{6,17}[Xx]?$/.test(c.text) || (k === 0 && n > 1 && /^\d{1,4}$/.test(c.text)));
      // 居中、底端对齐，日期那一格也折了行：“2024-01-01至 | 6217005422919”，下半截在格数更多的下一行
      const dated = !alone && n <= 3 && cells[i]!.some((c) => /^\d{6,14}$/.test(c.text)) && cells[i]!.every((c) => /^\d{6,14}$/.test(c.text) || /^(?:\d{4}[-\/.年][\d\-\/.年月日]*[至到~～—-]?|至)$/.test(c.text));
      // 下一行自己有行号、日期、接着上一行的序号的，是另一行，不是折下来的下半截：摘要空着的那一行也少一格，整数金额会被接到上一行去盖掉（第十一轮技术评审 M1）
      const serial = (j: number): string => /^\s*\|?\s*(\d{1,4})(?=\s*[|\s])/.exec(lines[j] ?? "")?.[1] ?? "";
      // “12 号”“3 单元”是地址折下来的，不是“序号＋姓名”
      const named = (j: number): boolean => /^\s*\|?\s*\d{1,3}\s*[|\s]\s*(?!号|楼|室|层|栋|幢|座|单元|弄|巷|组|户|[年月日天元个份])[\u4e00-\u9fa5〔]/.test(lines[j] ?? "");
      const ownRow = (f: Piece, x: Piece): boolean => {
        const j = x.line, b = leadOf(lines[j]!);
        // 那一行自己有一个写全的账号：是另一行（同一天只写一次日期、合并单元格的表，开头那格是空的）
        if (pieces[j]!.some((y) => y !== x && /^\d{12,}$/.test(y.text))) return true;
        if (b) {
          if (b.kind === 0) return true;
          // 日期那一格自己也折了行：日期下面是时分秒，“2024年”下面是月日，“……至”下面是止日——是同一行，下半截就在这里
          const a = leadOf(lines[i]!);
          if (a ? a.kind !== b.kind : b.kind > 1) return false;
          if (b.kind === 1 && SPAN.test(lines[i]!)) return false;
          // 除了日期只剩一格数字、上半截又明显不够长的（交易日、记账日上下两行）
          return !(f.text.length <= 14 && /^[\s|]*\d{2,14}[\s|]*$/.test(lines[j]!.slice(b.end)));
        }
        const m = serial(i), n2 = serial(j);
        // 两行都以序号打头：接着往下排的，或都是“序号＋姓名”
        return !!m && !!n2 && (named(j) || !/[\u4e00-\u9fa5〔]/.test(lines[j]!)) && ((Number(n2) > Number(m) && Number(n2) - Number(m) <= 2) || (named(i) && named(j)));
      };
      // 开头的日期、时间本身不是账号的下半截
      const inLead = (x: Piece): boolean => x.at - starts[x.line]! < (leadOf(lines[x.line]!)?.end ?? 0);
      for (const f of free(i)) {
        if (!digits(f) || f.text.length < 5 || f.text.length > 24) continue;
        const inCol = left(f.cell) || right(f.cell);
        // 写成 20240510 的日期不是账号的上半截（第十四轮技术评审建议 6：日期和账号拼成一个代号，账号真正的上半截反而明文）
        if (YMD.test(f.text) && !(left(f.cell) && right(f.cell))) continue;
        const under = (x: Piece): boolean => {
          const m = cells[x.line]!.length;
          return m <= 2 || m < n || dated || h.accounts.includes(x.cell) || h.accounts.includes(h.n - m + x.cell);
        };
        // 下半截：下一行；上半截自己单独成行的（底端、居中对齐），再看再下一行
        const near = [...((cells[i + 1]?.length ?? 0) < n || alone || dated ? free(i + 1) : []), ...(alone ? free(i + 2) : [])].filter((x) => digits(x) && heads[x.line] === h && !/[合小总共]计/.test(lines[x.line]!) && !inLead(x) && (alone || dated || !ownRow(f, x)));
        // 门牌号“14”接上去校验位也可能凑巧对得上：一行里有几截的，从长的试起；两位以内的，旁边另有更长的一截时不算
        const whole = near
          .filter((x) => f.text.length >= 6 && f.text.length + x.text.length >= 15 && f.text.length + x.text.length <= 19 && luhnValid(f.text + x.text) && (x.text.length > 2 || !near.some((y) => y.line === x.line && y.text.length > 2 && f.text.length + y.text.length <= 24 && under(y))))
          .sort((x, y) => y.text.length - x.text.length)[0];
        if (whole && (inCol || alone || under(whole))) {
          take("account", [f, whole], f.text + whole.text);
          continue;
        }
        if (!inCol && !alone) continue;
        const mid = near.find((x) => x.line === i + 1 && x.text.length === f.text.length && under(x));
        const third = mid && [...free(i + 2)].find((x) => digits(x) && x !== mid && x.text.length <= f.text.length && 2 * f.text.length + x.text.length >= 15 && 2 * f.text.length + x.text.length <= 24 && under(x) && cells[x.line]!.length < n && !inLead(x) && (alone || !ownRow(f, x)));
        if (mid && third) {
          const all = f.text + mid.text + third.text;
          take("account", [f, mid, third], all.length <= 19 && luhnValid(all) ? all : undefined);
          continue;
        }
        // 有几截都说得通的取最长的：“12 号 7890123”的 12 是门牌
        const g = near.filter((x) => x.text.length >= 2 && x.text.length <= 14 && f.text.length + x.text.length >= 12 && f.text.length + x.text.length <= 24 && under(x)).sort((x, y) => y.text.length - x.text.length)[0];
        if (g) take("account", [f, g]);
      }
      // 12 位以上的：除非正好落在“流水号、订单号、时间”这样的列下面。开户行、户名里有空格时格数会错开，不能只认正好对上的
      for (const m of lines[i]!.matchAll(/(?<![0-9A-Za-z.,¥/_%=:#"'-])(?:[A-Z]{1,4})?\d{12,30}(?:-\d{1,6})?(?![0-9A-Za-z.,/_%="'])/g)) {
        const start = starts[i]! + m.index!, c = cellAt(m.index!);
        if (out.some((x) => x.start < start + m[0].length && start < x.end) || isId(m[0])) continue;
        const other = (k: number): boolean => OTHER_COLUMN.test(h.names[k] ?? "") && !left(k);
        if (!left(c) && !right(c) && (STAMP.test(m[0]) || (n > 1 && (other(c) || other(h.n - n + c))))) continue;
        for (const x of pieces[i]!) if (x.at >= start && x.at < start + m[0].length) x.used = true;
        out.push({ category: "account", start, end: start + m[0].length, value: m[0] });
      }
      // 四位一组写、校验位对不上的（“3205 0198 7654 3210 9876”）
      for (const m of lines[i]!.matchAll(/(?<![0-9A-Za-z.,¥-])\d{4}(?:[ -]\d{4}){2,6}(?:[ -]\d{1,3})?(?![0-9A-Za-z.,-])/g)) {
        const start = starts[i]! + m.index!;
        if (m[0].split(/[ -]/).every((x) => /^(?:19|20)\d{2}$/.test(x)) || out.some((x) => x.start < start + m[0].length && start < x.end)) continue;
        for (const x of pieces[i]!) if (x.at >= start && x.at < start + m[0].length) x.used = true;
        out.push({ category: "account", start, end: start + m[0].length, value: m[0] });
      }
      // 不到 12 位的账号：格数、位置都正好对上才算
      for (const f of free(i)) if (digits(f) && f.text.length >= 8 && n === h.n && left(f.cell)) take("account", [f]);
    }
  }

  /** 摘出来的几行没有表头：接起来是认过的号码，或者两截都是认过的，照换 */
  function again(): void {
    for (let i = 0; i < lines.length; i++)
      for (const f of free(i)) {
        if (f.text.length < 6) continue;
        const next = [...free(i + 1), ...free(i + 2)];
        const g = next.find((x) => known.has(f.text + x.text));
        if (g) take(known.get(f.text + g.text)!, [f, g], f.text + g.text);
        else if (f.text.length >= 10 && known.has(f.text)) {
          const tail = next.find((x) => x.text.length >= 5 && known.has(x.text));
          take(known.get(f.text)!, [f]);
          if (tail) take(known.get(tail.text)!, [tail]);
        }
      }
  }
}

/** 前后没有分隔、连成一长串的号码（扫描的花名册，相邻两格读成一段）：切出校验码对得上的证件号，剩下正好 11 位的是电话。 */
const ID_HEAD = /^\d{0,3}[1-8]\d{5}(?:19|20)\d{2}[01]/;
const HAS_ID_WORD = /身份证|证件号/;
export function fusedNumbers(text: string): FoldedNumber[] {
  const out: FoldedNumber[] = [];
  for (const m of text.matchAll(/(?<![0-9A-Za-z.])\d{17,40}[Xx]?\d{0,40}(?![0-9A-Za-z])/g)) {
    const run = m[0];
    // 银行卡号、账号里也能凑出一段像证件号的数字
    if (run.length < 19 || (run.length === 19 && luhnValid(run)) || /(?:[账帐][号户]|卡号)(?:号码)?[是为：:\s]*$/.test(text.slice(Math.max(0, m.index! - 8), m.index!))) continue;
    // 卡号后面紧接着电话
    if (/^\d{27,30}$/.test(run) && PHONE.test(run.slice(-11)) && luhnValid(run.slice(0, -11)) && !isId(run.slice(0, 18))) {
      const cut = m.index! + run.length - 11;
      out.push({ category: "account", start: m.index!, end: cut, value: run.slice(0, -11) }, { category: "phone", start: cut, end: cut + 11, value: run.slice(-11) });
      continue;
    }
    let cut = false;
    for (let k = 0; k + 18 <= run.length; k++) {
      const id = run.slice(k, k + 18);
      // 后面正好接着一个手机号的，生日合法就算，校验码对不上也切开（识别错一位的不该整串明文）
      if (!isId(id) && !(ID_SHAPE.test(id) && k <= 4 && PHONE.test(run.slice(k + 18)))) continue;
      // 前后剩下的要说得通：序号（不超过 4 位）、电话，或者什么也没有
      const before = run.slice(0, k), after = run.slice(k + 18);
      if (!(before.length <= 4 || PHONE.test(before.slice(-11)))) continue;
      const at = m.index!;
      if (before.length >= 11) out.push({ category: "phone", start: at + k - 11, end: at + k, value: before.slice(-11) });
      out.push({ category: "id_number", start: at + k, end: at + k + 18, value: id });
      if (PHONE.test(after.slice(0, 11))) out.push({ category: "phone", start: at + k + 18, end: at + k + 29, value: after.slice(0, 11) });
      cut = true;
      break;
    }
    // 折行以后上半截证件号和上半截电话又粘在一起，切不准：文中有“身份证、证件号”一栏、开头又是地区加出生年份的，整串盖住
    if (!cut && run.length >= 20 && ID_HEAD.test(run) && HAS_ID_WORD.test(text)) out.push({ category: "id_number", start: m.index!, end: m.index! + run.length, value: run });
  }
  return out;
}
