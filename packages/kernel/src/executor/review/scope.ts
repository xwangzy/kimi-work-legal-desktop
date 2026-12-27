/**
 * 复核意见里不该替律师动手的几类（V56 第六轮界面评审 Q4、Q5，D-583）。
 *
 * - 追问写了“其他不动”：独立复核仍把别处的意见列成必须改，修改轮照着改了答辩请求，律师以为只动了一段，不会再通读。
 *   现在只有落在这一轮改动过的句子上的才自动改，其余列成建议，写明没有替他改；
 * - 复核人叫删的话正是固定规则叫写的（“是否同意认可并支付”）：两条都算必须改就永远有一条没落实，按固定规则那条走；
 * - 系统自动附的“事实对照”表：助手改不了，不列进要它改的。
 *
 * 只调级别与说明，不删意见。除读成果外为纯函数。
 */
import type { ReviewFinding, ReviewItem } from "../../services/independent-review.ts";
import { changeHunks } from "@zr-legal/docx-engine";
import { APPEND_LOST } from "../../services/append-only.ts";
import { newWords, type RoundDelta } from "../../services/round-delta.ts";
import { nowReads, placeNow, sentencesOf, type Edits } from "../../services/review-items.ts";

/** “第三条”“第2款”“（一）”。 */
const NTH = "(?:第\\s?[一二三四五六七八九十百零\\d]{1,6}\\s?(?:条|款|项|段|部分|点|节|页)|[（(][一二三四五六七八九十\\d]{1,3}[）)])";
/** 说“别动”的几种话：“其他不动”“别的先别碰”“其余约定不变”“除第三条外都别动”“第三条以外的不要改”。 */
const KEEP = "(?:不动|不改|不变|不碰|[别勿](?:乱)?(?:动|改|碰|修改)|(?:不[要用必]|无[需须]|不需要?)(?:再)?(?:乱)?(?:作|做)?(?:动|改|碰|修改|调整)|不(?:作|做|再)(?:任何)?(?:修改|调整|改动|变动|变更)|照旧|(?:保持|维持)(?:不变|原[样状文]|现状|原来的?(?:写法|说法|内容|表述))|先放着)";
/** 倒过来说的：“别动其他地方”“不要改别的”。 */
const KEEP_FIRST = "(?:[别勿]|不[要用必]|请勿)(?:乱)?(?:动|改|碰|修改|调整)(?:其他|其它|其余|别的|别处|剩下)";
const LIMITED = new RegExp(`${KEEP_FIRST}|(?:其他|其它|其余|余下|别的|别处|剩下)(?![^，。；\\n]{0,6}(?:口径|参数|数据|假设|信息))[^，。；\\n]{0,8}?(?:请|先|都|一律)?${KEEP}|(?:除(?!名)[^，。；\\n]{1,16}?外|以外的?)[，]?[^，。；\\n]{0,6}?(?:${KEEP}|(?:都|全部?|一律)保留)|(?:别处|其余|其他|余下)(?:都|一律|全部)?保留|除了?[^，。；\\n]{1,16}?[，][^，。；\\n]{0,8}?(?:其他|其余|别的)[^，。；\\n]{0,8}?${KEEP}|(?:正文|主文|全文)(?:部分|内容)?(?:都|一律|请)?(?:不改|不动)|(?:正文|主文|全文)(?:部分|内容)?(?:都|一律|请)?(?:不用|不要|不必|别|勿|无需|不需要?)(?:再)?(?:动|改|碰|修改)|(?:正文|其他|其余)(?:部分|内容)?原封不动`);
/** “只改管辖条款”“我只要你改第三条”“就改第三条”“修改限于第三条”。 */
const ONLY = new RegExp(`(?:^|[，。；\\s我])(?:只|仅)(?:把|将|对|就)[^，。；\\n]{2,40}?(?:改|换|删|调整|修改|精简)|(?:改|动|修改)(?:一下)?[这那](?:一|两)?(?:处|段|条|句|点|个地方)(?:就行|就好|就可以|即可|就够)|(?:^|[，。；\\s我])(?:只|仅)(?:需要?|要|用|想)?(?:你|您)?(?:改|动|调整|精简|修改)(?![了好])[^，。；\\n]{2,}|(?:^|[，。；\\s])就(?:只)?(?:改|动|修改|调整)(?:一下)?${NTH}|(?:^|[，。；\\s]|修改|改动|调整)(?:范围)?(?:仅|只)?限(?:于|在)?[^，。；\\n]{0,4}${NTH}|(?:^|[，。；\\s])单(?:独)?(?:改|调|换)[^，。；\\n]{2,20}(?=[，。；]|$)`);
/** 叫助手另写一份文书：“起草补充协议……其他不变”“续签一年，其他条件不变，重新出一份”，后半句是要写进去的内容（D-592）。 */
const DRAFTS = /(?:起草|草拟|撰写)(?!的|好)|(?:拟|写|出|做|来)(?:一|个|份|了?一份)|(?:补充|变更)协议(?:里|中)?(?:写明|约定|写上)/;
const WRITE = "(?:写明|写上|写入|写进|载明|约定|注明|写清楚?|[加补](?:上)?一?[句条])";
/** “写明：原合同其他条款不变”“约定除付款期限外其他条款不变”：紧挨着的、冒号后面的，也是要写进去的内容；“补一句保密期限，其余不变”不是。 */
const TO_WRITE = new RegExp(`${WRITE}[^，。；\\n]{0,20}$|${WRITE}[^，。；\\n]{0,6}[：:]|(?:原|本)(?:合同|协议)(?:的)?$`);
const EDITS = new RegExp(`${NTH}[^。；\\n]{0,40}(?:改|删|加上|补上|换|调整|精简)|(?:改|删|换|调整|精简)[^。；\\n]{0,16}${NTH}`);
/** 不是在限定范围：转述对方的话、问句、说“只改这些不够”“要全面改”。 */
const NOT_LIMIT = /(?:他们|对方|对面|客户)说[^。；\n]{0,30}(?:不对|不同意|有问题|查一下|核一下)|(?:限于|只改|只动|仅改|只调)[^。]{0,16}(?:不够|不行|不合适|解决不了)|(?:他们|对方|对面|客户)说[^。；\n]{0,40}(?:有没有|行不行|可不可以|能不能|怎么看)|(?:不变|不动|照旧)[，]?(?:但|不过|只是)[^。；\n]{0,20}(?:重写|大改|重新写|要改)|是对方的|对方(?:说|认为|主张|要求)[^，。；\n]*$|全面(?:改|审|过|检查|修改)|通篇(?:改|审)|(?:吗|呢|是真的)(?:[？?]|$)|[？?]\s*$/;
/** 这一次追问限定了只动哪里。 */
export function limitedScope(said: string): boolean {
  // 逐句看：转述、问句、“不够”只作废它所在的那一句
  const text = said
    .split(/(?<=[。！？?\n])/)
    .filter((x) => !NOT_LIMIT.test(x.trim()))
    .join("");
  return limitedIn(text);
}
function limitedIn(said: string): boolean {
  if (ONLY.test(said)) return true;
  for (const m of said.matchAll(new RegExp(LIMITED, "g"))) {
    // “不变、照旧、原样”既可能是对助手说的，也可能是要写进文书的话；“别动、不要改”只会是对助手说的
    if (!/不变|照旧|原[样状文]/.test(m[0])) return true;
    const before = said.slice(0, m.index);
    if (/[“"「][^”"」]*$/.test(before) || DRAFTS.test(said)) continue;
    if (!TO_WRITE.test(before.slice(before.search(/[^。！？\n]*$/))) || (EDITS.test(before) && !new RegExp(`${WRITE}[^，。；\\n]{0,4}$`).test(before))) return true;
  }
  return false;
}

/** 一句话里的金额、日期、比例、数量（去掉千分号）。 */
const figures = (t: string): string[] => [...t.matchAll(/\d[\d,，]*(?:\.\d+)?\s?(?:万|亿)?(?:元|%|％|‰|日|天|个月|台|件|吨)|\d{4}年\d{1,2}月\d{1,2}日/g)].map((m) => m[0].replace(/[,，\s]/g, "")).filter((x) => x.length >= 3);
export interface Changed {
  /** 新写进去的话：整句大半是新的算整句，只换了几个字的只算那几个字。 */
  added: string[];
  /** 原来就有的文件里动过的段落、格子现在的样子。 */
  edited: string[];
  /** 这一轮换掉的旧数：改过的地方原来有、现在没有了的。 */
  replaced: string[];
  /** 改动落在哪几个字上：改后的整段，和换上去（或去掉）那一处前后各两个字以内的位置。 */
  spots?: { text: string; from: number; to: number }[];
}
/** 换上去的（或去掉的）那几处在改后的整段里从哪到哪。 */
function spotsOf(before: string, after: string): { text: string; from: number; to: number }[] {
  let shift = 0;
  return changeHunks(before, after).map((h) => {
    const from = h.a0 + shift;
    shift += h.added.length - (h.a1 - h.a0);
    return { text: after, from, to: from + h.added.length };
  });
}
/** 这一轮追问新写了哪些话、换掉了哪些数。有文件比不出来的返回 null：不知道动了哪里。 */
export function changedThisRound(delta: RoundDelta, freshText: (filename: string) => string): Changed | null {
  if (delta.unread.length > 0) return null;
  const edited = delta.places.map((p) => p.after).filter(Boolean);
  const spots = delta.places.filter((p) => p.after).flatMap((p) => (p.before ? spotsOf(p.before, p.after) : [{ text: p.after, from: 0, to: p.after.length }]));
  const kept = new Set([...edited, ...delta.fresh.map(freshText)].flatMap(figures));
  return {
    added: [...delta.places.flatMap(newWords), ...delta.fresh.flatMap((f) => freshText(f).split(/\n+/).filter(Boolean))],
    edited,
    spots,
    replaced: [...new Set(delta.places.flatMap((p) => figures(p.before)))].filter((x) => !kept.has(x)),
  };
}

const flat = (t: string): string => t.replace(/[^一-龥A-Za-z0-9]/g, "");
/**
 * 位置里打引号的多半是表名、栏名：“发送前核对”第 13 行“当前状态”格。拿它认“说的是不是同一处”，同一张表里只要有一条新意见，
 * 旧的几条就全当成已经列过、不见了（V57 第十二轮界面评审必改 1）。
 */
const PLACE_NAME = /[“"「][^”"」]*[”"」](?=\s*(?:[“"「]|工作表|页签|表|第|序号|[一二三四五六七八九十\d]+\s*[行列格项号]|[行列格栏节段中里内的]))/g;
const quotesOf = (f: ReviewFinding): string[] => [...`${f.where.replace(PLACE_NAME, "")} ${f.problem}`.matchAll(/[“"「]([^”"」]{5,})[”"」]/g)].map((m) => flat(m[1]!)).filter((q) => q.length >= 5);
const lower = (f: ReviewFinding, why: string): ReviewFinding => ({ ...f, must: false, level: "should", yours: true, problem: `（${why}）${f.problem}` });

/** 两段话里最长的一截一样的字有没有 n 个（只比汉字、字母、数字）。 */
function shares(a: string, b: string, n: number): boolean {
  for (let i = 0; i + n <= a.length; i++) if (b.includes(a.slice(i, i + n))) return true;
  return false;
}
/** 复核人认为必须改、律师说了别的不动：不替他改，但也不降成一般建议，写明是必须改、为什么没有改（架构第十九轮 S1：降成建议，下一轮就再也看不见了）。 */
const HELD = "复核人认为必须改；";
export const HELD_BACK = `${HELD}因为你说了别的不动，没有改`;
/**
 * 系统照清单查出来、对不对要人判断的（有没有依据、算不算让步），不说成“复核人认为必须改”：
 * 九条里错了五条，照着勾会删掉律师确认过的事实和保留权利的话（V57 第十二轮界面评审该改 1）。
 */
const HINTED = "系统照清单查到的，对不对请你看一眼；";
const HINT_BACK = `${HINTED}因为你说了别的不动，没有改`;
const carried = (problem: string): boolean => problem.startsWith(`（${HELD}`) || problem.startsWith(`（${HINTED}`);
/** 意见引的原句里包含这次改的那几个字：“七日日内”“……三日内向本会提出”。整段都引上的也算。 */
function onSpot(f: ReviewFinding, spots: NonNullable<Changed["spots"]>): boolean {
  const quotes = [...`${f.where} ${f.problem}`.matchAll(/[“"「]([^”"」]{2,})[”"」]/g)].map((m) => m[1]!.replace(/(?:…|\.{3})+$/, "").trim()).filter((q) => q.length >= 2);
  return spots.some((s) => quotes.some((q) => {
    for (let i = s.text.indexOf(q); i >= 0; i = s.text.indexOf(q, i + 1)) if (i <= s.to && i + q.length >= s.from) return true;
    return false;
  }));
}
/** 律师叫改成什么：“改成‘已核，仅内部用’”“换成七日”。 */
const WANTED = /(?:改成|改为|换成|换为|写成|写为|调到|调成|调为|更正为|填上?|加上?一?句?)\s*[：:]?\s*(?:[“"「]([^”"」]{2,80})[”"」]|([^“”"「」，。；\s]{2,30}))/g;
const wantedOf = (said: string): string[] => [...said.matchAll(WANTED)].map((m) => flat(m[1] ?? m[2] ?? "")).filter((x) => x.length >= 2);
/**
 * 限定了范围的追问：只有说的是这一轮新写的话、叫改的没改到的，才自动改；其余一律只提意见，不动手（V57 第九轮界面评审）。
 * 只换了几个字的，不因为意见引了那一整句就算在范围里：律师叫去掉“前述”二字，复核把整句改成了“据委托人陈述……”。
 * change 为 null（不知道动了哪里）时同样不动手：律师已经说了别的不动，认不准就留给他定。
 */
export function withinScope(findings: readonly ReviewFinding[], change: (Pick<Changed, "added" | "replaced"> & Partial<Changed>) | null, said = ""): ReviewFinding[] {
  const touched = (change?.added ?? []).map(flat).filter((x) => x.length >= 5);
  // 律师叫把一个数换掉，别处还剩着旧的那个：也是这次要改的（V56 第七轮界面评审 R4：正文里 30,193.55 与 26,838.71 并存，复核指出了却说“在你说不动的部分”）
  const now = new Set([...(change?.added ?? []), ...(change?.edited ?? [])].flatMap(figures));
  const leftover = (f: ReviewFinding): boolean => {
    const nums = new Set(figures(`${f.where} ${f.problem} ${f.fix}`));
    return (change?.replaced ?? []).some((x) => nums.has(x)) && [...now].some((x) => nums.has(x));
  };
  const wanted = wantedOf(said);
  const written = [...(change?.added ?? []), ...(change?.edited ?? [])].map(flat).join("\n");
  // 叫改的没改到：逐条对委托那道核对报的、抄的又是这一次说的话（早先几轮的要求不算），或者意见的改法正是律师要的那句、而改过的地方里没有
  const now0 = flat(said);
  const askedNow = (f: ReviewFinding): boolean => !!f.hint_key?.startsWith("ask-missing|") && (() => { const q = flat(/委托里要求的“([^”]+)”/.exec(f.problem)?.[1] ?? ""); return q.length >= 4 && (now0.includes(q) || q.includes(now0)); })();
  const undone = (f: ReviewFinding): boolean => askedNow(f) || wanted.some((w) => flat(f.fix).includes(w) && !written.includes(w));
  const hit = (q: string): boolean => touched.some((t) => t.includes(q) || q.includes(t));
  return findings.map((f) => {
    // 只叫加字却删了原来的：正是这次动坏的，自己放回去
    if (!f.must || f.machine_key?.startsWith(APPEND_LOST) || leftover(f) || undone(f)) return f;
    // 复核人标明说的是这次改的地方、引的话里也确有这次改的那几个字：改错了自己改回来（架构第十八轮 N4：“七日日内”多一个字，却说“在你说不动的部分”）
    if (f.this_round && onSpot(f, change?.spots ?? [])) return f;
    const quotes = quotesOf(f);
    if (quotes.some(hit)) return f;
    // 逐条对委托的那道例外：说的是律师自己的话有没有照办
    const hinted = !!f.hint_key && !f.hint_key.startsWith("ask-missing|");
    if (quotes.length === 0) return touched.some((t) => shares(flat(`${f.problem}${f.fix}`), t, 5)) ? f : lower(f, hinted ? HINT_BACK : `${HELD}看不出说的是不是这次改的地方，先没有替你改`);
    if (hinted) return lower(f, HINT_BACK);
    // 复核人忘了标【这次改的】、引的话里却有这次改的字：不能说成“在你说不动的部分”（架构第十九轮 S4）
    if (onSpot(f, change?.spots ?? [])) return lower(f, `${HELD}引的这句里有这次改的字，看不出说的是不是这次改的，先没有替你改`);
    return lower(f, HELD_BACK);
  });
}
const CHANGED_SINCE = "这一句后来改过几个字，这条说的毛病还在不在，请看一眼；";
/**
 * 上一轮因为“别的不动”没有改的几条：小改的一轮不重核全文，接着列，直到改掉为止。
 * 同一句后来又动了一两个字、毛病还在的，也接着列（架构第二十轮 S6：日期写错那条，律师叫去掉“前述”以后就不见了）；改法要写的字已经写上了的不列。
 */
export function stillHeld(before: readonly ReviewItem[], docs: readonly { filename?: string; text: string }[], now: readonly ReviewFinding[], edits: Edits | null = null): ReviewFinding[] {
  const texts = docs.map((d) => d.text);
  const all = texts.map(flat).join("\n");
  const sentences = sentencesOf(texts);
  const done = (f: ReviewFinding, q: string, s: string): boolean => {
    // 叫去掉的那几个字已经去掉了一处
    const cut = [...f.fix.matchAll(/(?:去掉|删掉|删去|拿掉)[^“"「]{0,6}[“"「]([^”"」]+)[”"」]/g)].map((m) => flat(m[1]!)).filter(Boolean);
    if (cut.some((x) => { for (let i = q.indexOf(x); i >= 0; i = q.indexOf(x, i + 1)) if (s.includes(q.slice(0, i) + q.slice(i + x.length))) return true; return false; })) return true;
    const put = [...f.fix.matchAll(/[“"「]([^”"」]{2,})[”"」]/g)].map((m) => flat(m[1]!)).concat(figures(f.fix).map(flat)).filter((x) => x.length >= 2 && !q.includes(x));
    return put.length > 0 && put.some((x) => s.includes(x));
  };
  const listed = new Set(now.flatMap(quotesOf));
  return before
    .map((i): ReviewFinding => ({ no: i.no, where: i.where, problem: i.problem, basis: i.why ?? "", fix: i.fix, must: false, level: "should", yours: true }))
    .filter((f) => carried(f.problem))
    .flatMap((f) => {
      const q = quotesOf(f);
      if (q.some((x) => listed.has(x))) return [];
      // 引不出原句的（“没有写收款账号”）：改法里要写上的那句已经在了，就不再列
      if (q.length === 0 && [...f.fix.matchAll(/[“"「]([^”"」]{4,})[”"」]/g)].some((m) => all.includes(flat(m[1]!)))) return [];
      const at = placeNow(f, q, docs, edits);
      if (at === "gone") return [];
      if (at === "stays" && (q.length === 0 || q.some((x) => all.includes(x)))) return [f];
      const moved = q.flatMap((x) => { const s = nowReads(x, sentences); return s ? [{ x, s }] : []; });
      if (moved.length === 0) return [f];
      if (moved.every((m) => done(f, m.x, m.s))) return [];
      return [f.problem.includes(CHANGED_SINCE) ? f : { ...f, problem: f.problem.replace(/^（(?:复核人认为必须改；|系统照清单查到的，对不对请你看一眼；)/, (m) => `${m}${CHANGED_SINCE}`) }];
    });
}

const DROPS = /删(?:去|除|掉)?|去掉|撤(?:回|下)|不(?:应|宜|要|得)?(?:再)?(?:写|出现|保留)/;
/** 固定规则叫写上的那句（“补上“……””“改成“……””）；它自己也叫删、叫改的那句不算 */
const WRITES = /(?:写上|写明|写成|写作|补上|补写|补一句|补充|加上|加一句|改成|改为|换成|应写|要写|(?<![不没别勿])写)[^“”。；]{0,8}$/;
/** “不要写成“……””“不能再写“……””：是叫别写 */
const NOT_WRITES = /(?:不|别|勿|避免|禁止|莫)[^“”。；，]{0,6}(?:写|改|换|补|加|作|出现|保留)[^“”。；，]{0,8}$/;
/** 复核人叫删、固定规则叫写的同一句话：按固定规则走。系统附的表不交助手改。 */
export function yieldToRules(findings: readonly ReviewFinding[]): ReviewFinding[] {
  const asked = findings.filter((f) => f.must && f.machine_key).flatMap((f) => [...f.fix.matchAll(/([^“”。；]{0,14})“([^”]{5,60})”/g)].filter((m) => WRITES.test(m[1]!) && !NOT_WRITES.test(m[1]!)).map((m) => flat(m[2]!))).filter((q) => q.length >= 5);
  return findings.map((f) => {
    if (!f.must || f.machine_key) return f;
    if (/事实对照/.test(f.where)) return lower(f, "文末的事实对照由系统附上，助手改不了");
    const said = flat(`${f.problem}${f.fix}`);
    return DROPS.test(f.fix) && asked.some((q) => said.includes(q)) ? lower(f, "本所固定的核对要求写这句，与这条意见相反，先照固定要求") : f;
  });
}

/**
 * 按勾选的意见修改的那一轮不再复核：没勾的几条接着列，不然勾一条、其余的在这一轮就都看不见了（V57 第十二轮界面评审必改 1）。
 * 这一轮顺带改掉了的不列；引的话本来就不在稿子里的（“律师交代要写的……没有写”）照列。
 */
export function notPicked(before: readonly ReviewItem[], picked: readonly number[], docs: readonly { filename?: string; text: string }[], edits: Edits | null = null, real: (t: string) => string = (t) => t): ReviewItem[] {
  const now = docs.map((d) => ({ ...(d.filename ? { filename: real(d.filename) } : {}), text: real(d.text) }));
  return before.filter((i) => {
    if (picked.includes(i.no)) return false;
    const f = { no: i.no, where: real(i.where), problem: real(i.problem), basis: "", fix: real(i.fix), must: false } as ReviewFinding;
    return placeNow(f, quotesOf(f), now, edits) !== "gone";
  });
}
