/** 一轮任务列给律师的复核意见，存在哪里、哪几条还没处理（V57 第十二轮界面评审：没处理的“必须改”再改一处别的就自己不见了）。 */
import type { KernelDb } from "../db.ts";
import { cnAmountToInt } from "../executor/casefile.ts";
import type { ReviewItem } from "./independent-review.ts";

interface Listed {
  items?: ReviewItem[];
}
const flat = (t: string): string => t.replace(/[^一-龥A-Za-z0-9]/g, "");
/** 引的那句后来动过几个字：找现在最像的一句（两个字一组，七成五以上还在）。 */
export const nowReads = (q: string, sentences: readonly string[]): string | null => {
  const pairs = (t: string): string[] => Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
  const want = pairs(q);
  if (want.length < 6) return null;
  const best = sentences.map((s) => ({ s, n: want.filter((w) => s.includes(w)).length / want.length })).sort((a, b) => b.n - a.n)[0];
  return best && best.n >= 0.75 ? best.s : null;
};
export const sentencesOf = (texts: readonly string[]): string[] => texts.flatMap((t) => t.split(/[。；！？\n]/)).map(flat).filter((x) => x.length >= 6);
/** 这一轮动过的地方：哪份文件，原来写什么、现在写什么。不知道动了哪里就不给。 */
export type Edits = readonly { file: string; was: string; wrote: string }[];
/** 复核人看的是“……（修订后全文）”，改动记在“……（修订稿）”名下：是同一份（架构第二十四轮）。 */
const nameOf = (filename: string): string => flat(filename.replace(/\.(?:docx|xlsx)$/i, "").replace(/（(?:修订后全文|修订稿|清洁稿)(?:·对外版)?）$/, ""));
/** 位置里写着全名的几份：“《解除通知（草稿）》”里也含着“解除通知”，名字更长的那份算，被它包着的短名字不另算。 */
export function fullyNamed(where: string, filenames: readonly string[]): string[] {
  const w = flat(where);
  const full = [...new Set(filenames)].filter((f) => nameOf(f).length >= 2 && w.includes(nameOf(f)));
  return full.filter((f) => !full.some((g) => nameOf(g) !== nameOf(f) && nameOf(g).includes(nameOf(f)) && !w.replaceAll(nameOf(g), "").includes(nameOf(f))));
}
/** 位置里点到的是哪几份文件：写着文件全名的；只写了简称（“《律师函》第3段”）的，恰好一份名字里有它才算。 */
export function filesNamed(where: string, filenames: readonly string[]): string[] {
  const all = [...new Set(filenames)].filter((f) => nameOf(f).length >= 2);
  const rest = fullyNamed(where, all);
  if (rest.length > 0) return rest;
  const short = [...where.matchAll(/《([^》]{2,40})》/g)].map((m) => flat(m[1]!)).filter((x) => x.length >= 2);
  const hit = short.map((x) => all.filter((f) => nameOf(f).includes(x))).filter((x) => x.length === 1).flat();
  return [...new Set(hit)];
}
/** 改法是在原处加话，不是把原来那句换掉：原句还在不等于没改。 */
const ADDS = /补|加上|加一|增加|写上|写明|另起|附上|随后|句后|段后|之后加/;
const REPLACES = /改成|改为|改写|改到|换成|替换|更正|删|去掉|拿掉|统一/;
/**
 * 上一轮列过的一条，现在说的那处怎么样了：stays 照旧列着；moved 那一句动过几个字、毛病可能还在；gone 已经不在或者照改法写上了。
 * “漏写”的意见引的正是应当写、稿子里没有的话，找不到不等于改好了（架构第二十二轮 M1、M2：“合同写着‘三十日内付款’，函里没有写”不见了）：
 * 只有这一轮动过的地方原来有这句、现在没有了，才算不在；拿不准的照旧列着。
 * 只看这条意见说的那份文书：律师函和核对表都写着“七日内”，改了函里的，表里那条不能跟着不见（架构第二十三轮 M1）。
 * 说的那句原话还在的，改法里的话在别处写上了也不算；要写几样的，全部写上才算。
 */
export function placeNow(i: { where?: string; problem: string; fix: string }, quotes: readonly string[], docs: readonly { filename?: string; text: string }[], edits: Edits | null): "stays" | "moved" | "gone" {
  const named = filesNamed(i.where ?? "", [...docs.flatMap((d) => d.filename ?? []), ...(edits ?? []).map((e) => e.file)]);
  const mine = named.length > 0 && docs.some((d) => d.filename && named.includes(d.filename)) ? docs.filter((d) => d.filename && named.includes(d.filename)) : docs;
  const touched = (edits ?? []).filter((e) => named.length === 0 || named.includes(e.file));
  const now = mine.map((d) => d.text);
  const join = (t: readonly string[]): string => t.map(flat).join("\n");
  const [all, was, wrote] = [join(now), join(touched.map((e) => e.was)), join(touched.map((e) => e.wrote))];
  const written = (x: string): boolean => wrote.includes(x) && !was.includes(x);
  // 改法叫写上的那几句、意见说“没有写”的那几句
  const quoted = (t: string): string[] => [...t.matchAll(/[“"「]([^”"」]{4,})[”"」]/g)].map((m) => m[1]!);
  const put = [...i.fix.matchAll(/(?<!去掉|删掉|删去|删除|拿掉|把|将)[“"「]([^”"」]{4,})[”"」]/g)].map((m) => m[1]!);
  const absent = [...i.problem.matchAll(/(?:没有写|没写|未写|漏写|漏了|缺了?|少了)((?:[^“”。；]{0,6}[“"「][^”"」]{4,}[”"」])+)/g)].flatMap((m) => quoted(m[1]!))
    .concat([...i.problem.matchAll(/[“"「]([^”"」]{4,})[”"」][^“”。；]{0,12}(?:没有写|没写|未写|漏写|漏了)/g)].map((m) => m[1]!));
  const wants = [...new Set([...put, ...absent].map(flat).filter((x) => x.length >= 4))];
  const done = wants.length > 0 && wants.every(written);
  const q = quotes.map(flat).filter((x) => x.length >= 4);
  // 引的原话还在：不是这一轮刚写上的，也不是改法叫写成的那一句，才说明那处没动
  const left = q.filter((x) => all.includes(x) && !written(x) && !wants.some((w) => w.includes(x)));
  if (left.length > 0) return done && ADDS.test(i.fix) && !REPLACES.test(i.fix) && (named.length > 0 || touched.some((e) => left.some((x) => flat(e.wrote).includes(x)) && wants.some((w) => flat(e.wrote).includes(w)))) ? "gone" : "stays";
  if (done) return "gone";
  if (q.length === 0 || q.some((x) => all.includes(x))) return "stays";
  const old = sentencesOf(touched.map((e) => e.was));
  if (!q.some((x) => was.includes(x) || nowReads(x, old) !== null)) return "stays";
  return q.some((x) => nowReads(x, sentencesOf(now)) !== null) ? "moved" : "gone";
}
const noComma = (t: string): string => flat(t.replace(/(?<=\d)[,，](?=\d{3})/g, ""));
const numsIn = (t: string): string[] => [...new Set((t.replace(/(?<=\d)[,，](?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x))))];
/** 汉字写的条文号、期限、金额，和数字写的当成同一个数比：“第五百八十五条”“十五日”“壹拾贰万元”。“一项、一条”不是数。 */
const HAN_NUM = /(第?)([零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]+)(?=个?(?:工作|自然)?(?:条|款|项|日|天|年|月|周|元|圆|倍|成|份|页|批|期|岁|号))/g;
const digits = (t: string): string =>
  t.replace(/(?<=\d)[,，](?=\d{3})/g, "").replace(HAN_NUM, (all, nth: string, m: string) => {
    if (m === "一" && !nth) return all;
    const n = /^[零〇一二三四五六七八九]{2,}$/.test(m) ? Number([...m].map((c) => "零一二三四五六七八九".indexOf(c === "〇" ? "零" : c)).join("")) : cnAmountToInt(m);
    return n === null ? all : `${nth}${n}`;
  });
/** 一句话拆成一个个字，数连成一个：改没改对，字按字比，数按数比。 */
const unitsOf = (t: string): string[] => (digits(t).match(/\d+(?:\.\d+)?|[一-龥A-Za-z]/g) ?? []).map((x) => (/^\d/.test(x) ? `#${Number(x)}#` : x));
/** 已经拆好、连成一串的，再拆开。 */
const piecesOf = (t: string): string[] => t.match(/#[^#]+#|[^#]/g) ?? [];
/** 两句共有的字去掉以后，to 多出来的几截，带上它前后各一个字。 */
function extra(from: readonly string[], to: readonly string[]): { text: string; near: string; next: string }[] {
  const n = Array.from({ length: from.length + 1 }, () => new Uint16Array(to.length + 1));
  for (let i = from.length - 1; i >= 0; i--) for (let j = to.length - 1; j >= 0; j--) n[i]![j] = from[i] === to[j] ? n[i + 1]![j + 1]! + 1 : Math.max(n[i + 1]![j]!, n[i]![j + 1]!);
  const out: { text: string; near: string; next: string }[] = [];
  let run = -1;
  const close = (j: number): void => {
    if (run >= 0) out.push({ text: to.slice(run, j).join(""), near: to.slice(Math.max(0, run - 1), j + 1).join(""), next: to[j] ?? "" });
    run = -1;
  };
  for (let i = 0, j = 0; j < to.length; ) {
    if (i < from.length && from[i] === to[j]) (close(j), i++, j++);
    else if (i < from.length && n[i + 1]![j]! >= n[i]![j + 1]!) i++;
    else ((run = run < 0 ? j : run), j++);
  }
  close(to.length);
  return out;
}
const count = (t: string, x: string): number => (x ? t.split(x).length - 1 : 0);
/** 写成了没有：前面多出“不、未、无、没、非”的，意思反了，不算（“可以”写成“不可以”）。 */
const wrote = (t: string, x: string): number => (x ? t.split(x).slice(0, -1).filter((y) => !/[不未无没非]$/.test(y)).length : 0);
const Q = "[“\"「]([^”\"」]{2,})[”\"」]";
const RUN = `(?:[^“”"「」。；，,]{0,6}${Q.replace("(", "(?:")}[、和及与]?)+`;
/** 改法里叫写成的话：“改成“……””“补上“……”“……””；没加引号的数：“金额改成126800元”“改成十五日”。 */
const VERB = "改成|改为|写成|写为|换成|替换为|更正为|调整为|统一为|补上?|补写|加上?|写上|写明|注明|增加|补充";
const WRITE = new RegExp(`(?:${VERB})[：:]?(${RUN})`, "g");
const WRITE_NUM = /(?:改成|改为|写成|换成|替换为|更正为|调整为|统一为)\s*((?:人民币|约|共|第)?\s*\d[^“”"「」。；，,]{0,24})/g;
/** 叫去掉的：点了哪几个字，或者就是这一句。“不要删”“不写成已经付款”不是叫删。 */
const DROP = "删去|删掉|删除|去掉|拿掉|撤下|不再写|不写|不附|删";
const DROP_THAT = new RegExp(`(?:${DROP})(${RUN})|[把将](${RUN})[^，。；]{0,8}(?:${DROP})`, "g");
const DROP_THIS = new RegExp(`(?:${DROP})(?:了)?(?:这|该|此|整)(?:一|整)?(?:句|段|项|条|行|处)|(?:这|该|此|整)(?:一|整)?(?:句|段|项|条|行|处)[^，。；]{0,4}(?:${DROP})`);
/**
 * 改法叫写成的、叫去掉的那几样，这一处做到了没有。只有改法写明了、又逐样对上的才是 done；写明了没对上的是 off；
 * 没写明写成什么、去掉什么的是 untold——原句动过不等于改对了，留给律师看一眼（架构第二十三轮 M2、第二十四轮 M1：
 * 128,600 元该改成 126,800 元，改成 128,000 元的也归掉了；真实账本里复核说没落实、那句又动过的 16 条，13 条被记成改过）。
 */
export function fixCheck(fix: string, quote: string, places: readonly { before: string; after: string }[]): "done" | "more" | "off" | "untold" {
  const at = checkSpot(fix, quote, places);
  // 改法还叫改别处的（“全文统一改成”“事实部分第二段一并改正”）：引的那一处改对了，别处改没改这里看不到，不归（架构第二十五轮 M3）
  return at === "done" && ELSEWHERE.test(fix.replace(new RegExp(Q, "g"), "")) ? "more" : at;
}
const ELSEWHERE = /全文|通篇|统一|同步|一并|各处|多处|两处|几处|逐处|其他|其它|其余|别处|凡是|所有|都(?:要)?(?:改|换|写)|均(?:应|需)?(?:改|换|写)|相应(?:地)?(?:调整|修改|改|更正)|随之|跟着(?:改|调整)|第[\d一二三四五六七八九十]+(?:段|条|款|项|页|行|处)[^，。；]{0,12}也|(?:也|还)(?:要|应|需)?(?:改|补|写|加|删)|(?:并|同时|另外|另|再)[^，。；]{0,4}(?:说明|写清|解释|列明|交代|核对|标注|附上|写明)/;
/** 一段话按标点拆成的小句：只看这一轮动过的几句，同一段别处本来就有的数、词不算这一处改成的。 */
const clausesOf = (t: string): string[] => t.split(/(?<=[，。；！？,;!?\n])(?!\d{3}(?!\d))/).map((x) => x.trim()).filter(Boolean);
/** 一串字里有多少还按原来的次序留着。 */
function kept(a: readonly string[], b: readonly string[]): number {
  let row = new Uint16Array(b.length + 1);
  for (const x of a) { const next = new Uint16Array(b.length + 1); for (let j = 0; j < b.length; j++) next[j + 1] = x === b[j] ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!); row = next; }
  return row[b.length]!;
}
function checkSpot(fix: string, quote: string, places: readonly { before: string; after: string }[]): "done" | "off" | "untold" {
  const spot = places.filter((p) => p.before && noComma(p.before).includes(noComma(quote)));
  if (spot.length === 0) return "untold";
  const say = digits(fix).replace(new RegExp(`(?:不要|别|不必|无需|不用|不得|不能|勿)[^，。；“”]{0,4}(?:${DROP}|写成|改成|改为)[^，。；]*|不(?:写|改)(?:成|为)[^，。；]*`, "g"), "");
  const olds = spot.flatMap((p) => clausesOf(p.before)).map((x) => unitsOf(x).join("")), news = spot.flatMap((p) => clausesOf(p.after)).map((x) => unitsOf(x).join(""));
  const [was, now] = [olds.filter((x) => !news.includes(x)).join(""), news.filter((x) => !olds.includes(x)).join("")] as [string, string];
  const whole1 = news.join("");
  const old = unitsOf(quote);
  // 换了说法的那一句，对照前后两版时有的记成“删一段、加一段”：加的几段也要看
  const addedToo = places.filter((p) => !p.before).flatMap((p) => clausesOf(p.after)).map((x) => unitsOf(x).join(""));
  const wrotes = [...news.filter((y) => !olds.includes(y)), ...addedToo];
  const nums = (t: string): string[] => numsIn(t.replaceAll("#", " "));
  // 该写成的数：写在这一轮动过的那几句里；同一段里原来就有、这次没动过的那几句里的也算在
  const has = [...new Set([...nums(now), ...nums(news.filter((x) => olds.includes(x)).join(""))])];
  const pick = (m: RegExpMatchArray): string[] => [...m.slice(1).join("").matchAll(new RegExp(Q, "g"))].map((x) => x[1]!);
  const told = [...say.matchAll(WRITE)];
  const told2 = [...say.matchAll(WRITE_NUM)];
  const puts = [...told.flatMap(pick).flatMap((x) => x.replace(/【[^】]*】/g, "…").split("…")).filter((x) => unitsOf(x).length >= 2), ...told2.map((m) => m[1]!)];
  const drops = [...say.matchAll(DROP_THAT)].flatMap(pick);
  const whole = DROP_THIS.test(say);
  // 每一个“改成、补上、删去”都得跟着写明的话，有一个没写明的就不替律师下结论
  const verbs = [...say.replace(new RegExp(Q, "g"), "").matchAll(new RegExp(`(?:${VERB})|(?:${DROP})`, "g"))].length;
  const plain = told.length + told2.length + (drops.length > 0 || whole ? [...say.replace(new RegExp(Q, "g"), "").matchAll(new RegExp(`(?:${DROP})`, "g"))].length : 0);
  const either = /[”"」句段项条行]\s*[，,]?\s*(?:或者?|\/)/.test(say);
  if (puts.length + drops.length + Number(whole) === 0 || (verbs > plain && !either)) return "untold";
  const put = (x: string): boolean => {
    const u = unitsOf(x);
    if (!nums(u.join("")).every((n) => has.includes(n))) return false;
    if (wrote(now, u.join("")) > wrote(was, u.join(""))) return true;
    const more = extra(unitsOf(spot.map((p) => p.before).join("\n")), u);
    // 比原句多出来的几截都写上了；一两个字的（“不”“乙”）连着前后的字看，数连着单位看（“126.8万元”写成“126.8元”），免得写在别处也算；
    // 只差一个字的，这一句里得有八成是这句话（“原告有权解除合同”，写成“被告无权解除合同，原告有权催告”不算）
    if (more.length > 0) return more.every((m) => (/^#[^#]+#$/.test(m.text) ? !/^[万亿年月日天倍条款个]$/.test(m.next) || (now + whole1).includes(m.text + m.next) : m.text.length > 1 ? wrote(now, m.text) > wrote(was, m.text) : wrote(now, m.near) > 0 && Math.max(kept(u, piecesOf(now)), /[，。；]/.test(x) ? kept(u, piecesOf(whole1)) : 0) >= u.length * 0.8));
    // 只是比原句少几个字的：少掉的那几个字得真的没了
    return wrote(whole1, u.join("")) > 0 && kept(u, piecesOf(was)) === u.length && extra(u, old).every((m) => count(now, m.text) < count(was, m.text));
  };
  // 叫删的，换个说法留着的不算删（“被告已经承认”写成“被告已承认”）
  // 引了两三句话、每小句都换个说法的：和整句比，不和单个小句比
  const rewrote = (u: readonly string[]): boolean => u.length >= 12 && kept(u, piecesOf(wrotes.join(""))) >= u.length * 0.7;
  const gone = (x: string): boolean => { const u = unitsOf(x); return u.length > 0 && count(now, u.join("")) < count(was, u.join("")) && !rewrote(u) && !(u.length >= 4 && wrotes.some((y) => kept(u, piecesOf(y)) >= u.length * 0.75)); };
  const did = [...puts.map(put), ...drops.map(gone), ...(whole ? [nowReads(flat(quote), sentencesOf(spot.map((p) => p.after))) === null && !rewrote(old) && !wrotes.some((x) => kept(old, piecesOf(x)) * 2 >= old.length)] : [])];
  if (!(either ? did.some(Boolean) : did.every(Boolean))) return "off";
  // 换数的：错的那个还留在原处，新的写在旁边（“128,600元（应为126,800元）”），不算改了
  const [putNums, fixNums, oldNums] = [puts.flatMap((x) => numsIn(digits(x))), numsIn(say), numsIn(digits(quote))];
  const fresh = putNums.filter((n) => !oldNums.includes(n));
  if (fresh.length === 0) return "done";
  // 改法点了名要换掉的数（“将‘11月16日’改为‘11月14日’”）；没点名的，原句里的数总得少掉一个
  const named = oldNums.filter((n) => fixNums.includes(n) && !putNums.includes(n));
  if (named.length > 0) return named.some((n) => has.includes(n)) ? "off" : "done";
  const wrong = oldNums.filter((n) => !fixNums.includes(n));
  return wrong.length === 0 || !wrong.every((n) => has.includes(n)) ? "done" : "off";
}
type Ev = { type: string; payload: any };
const eventsOf = (db: KernelDb, runId: string): Ev[] =>
  db.all<{ type: string; payload: string }>(`SELECT type, payload FROM run_events WHERE run_id = ? AND type IN ('review.completed','review.skipped','review.followup','review.fix_outcome') ORDER BY event_id`, [runId]).map((e) => ({ type: e.type, payload: JSON.parse(e.payload) }));
/** 最后一次复核从哪里开始；按勾选的意见修改的那一轮不再复核，接着列上一轮没勾的几条。没有的返回 -1。 */
const startOf = (evs: readonly Ev[]): number => evs.findLastIndex((e) => e.type === "review.completed" || (e.type === "review.skipped" && e.payload.reason === "review_apply" && !!e.payload.items));
/** 复核完成时列的，加上改稿以后新冒出来、单独编号的几条。没有复核记录的返回 null。 */
export function itemsOfRun(db: KernelDb, runId: string): ReviewItem[] | null {
  const evs = eventsOf(db, runId);
  const at = startOf(evs);
  if (at < 0) return null;
  const items = (evs[at]!.payload as Listed).items ?? [];
  const late = evs.slice(at).flatMap((e) => (e.type === "review.followup" ? ((e.payload.open_items ?? []) as ReviewItem[]) : []));
  return [...items, ...late.filter((x, i) => !items.some((y) => y.no === x.no) && late.findIndex((y) => y.no === x.no) === i)];
}
/** 没替律师改、要他自己看的几条：说了别的不动的，系统查出来拿不准的，和他的决定不一致的。 */
const NOT_DONE = /^（(?:复核人认为必须改；|系统照清单查到的，对不对请你看一眼；)|^【与律师(?:的决定|已确认的论点)冲突/;
/**
 * 这一轮结束时，任务页列给律师的是哪几条（架构第二十二轮 M2：接着列的用了复核完成时的整张清单，助手改好了的又列出来，
 * 改稿以后才编号的反而丢了）。和界面 lib/review-suggestions.ts 同一套规则，apps/desktop/test/b56-review-suggestions.test.ts 逐种对照。
 */
export function shownAtEnd(evs: readonly Ev[]): ReviewItem[] | null {
  const at = startOf(evs);
  if (at < 0) return null;
  const items = ((evs[at]!.payload as Listed).items ?? []) as ReviewItem[];
  if (evs[at]!.type === "review.skipped") return items;
  const after = evs.slice(at + 1);
  if (after.some((e) => e.type === "review.skipped" && (e.payload.reason === "suggestions_only" || e.payload.reason === "no_session"))) return items;
  const followUp = after.findLast((e) => e.type === "review.followup" && !e.payload.failed);
  if (followUp) {
    const open: number[] = (followUp.payload.open ?? []).map(Number);
    const late = ((followUp.payload.open_items ?? []) as ReviewItem[]).filter((x) => open.includes(x.no) && !items.some((y) => y.no === x.no));
    return [...items.filter((x) => open.includes(x.no) || (x.level !== "must" && NOT_DONE.test(x.problem))), ...late];
  }
  const outcome = after.findLast((e) => e.type === "review.fix_outcome");
  return outcome && outcome.payload.status !== "succeeded" ? items : [];
}
/** 一件任务结束时任务页列着的意见。 */
export const listedItems = (db: KernelDb, runId: string): ReviewItem[] | null => shownAtEnd(eventsOf(db, runId));
/** 追问链上最近一次列给律师的意见，去掉他已经处置过的。 */
export function lastListed(db: KernelDb, before: readonly string[], settled: (runId: string) => readonly number[]): ReviewItem[] {
  for (const rid of [...before].reverse()) {
    const items = shownAtEnd(eventsOf(db, rid));
    if (items) {
      const done = new Set(settled(rid));
      return items.filter((i) => !done.has(i.no));
    }
  }
  return [];
}

const HEAD = "按独立复核意见修改";
/** “按独立复核意见修改（以下是我勾选要采纳的 2 条）：【1】……【4】……”勾了哪几条。 */
export const pickedNos = (goal: string): number[] => (goal.trimStart().startsWith(HEAD) ? [...goal.matchAll(/^【(\d{1,2})】/gm)].map((m) => Number(m[1])) : []);

const plain = (t: string): string => t.replace(/[^一-龥A-Za-z0-9]/g, "");
const HEADS = /^（[^（）]{4,60}）/;
/** 同一道核对说的同一句：开头那几个字一样、引的第一句原话也一样。 */
const markOf = (problem: string): string | null => {
  const t = problem.replace(HEADS, "");
  const q = /[“「"]([^“”「」"]{8,})[”」"]/.exec(t)?.[1];
  return q ? `${plain(t.slice(0, t.indexOf(q))).replace(/\d+/g, "").slice(0, 10)}|${plain(q).slice(0, 60)}` : null;
};
/**
 * 前几轮里，助手说明过为什么不改、回看也认了的那几条：依据的东西没有变，就不再列一遍（V57 第十二轮界面评审该改 1：起草那一轮结过案的，
 * 追问加一行案号又列了回来）。grounds 是现在的依据摘要，与当时不同的不算。
 */
export function explainedBefore(db: KernelDb, before: readonly string[], grounds: string, said = ""): (problem: string) => boolean {
  const known = new Set<string>();
  if (grounds)
    for (const rid of before) {
      const get = (type: string): any => {
        const r = db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = ? ORDER BY event_id DESC LIMIT 1`, [rid, type]);
        return r ? JSON.parse(r.payload) : null;
      };
      const nos: number[] = get("review.followup")?.justified_nos ?? [];
      if (nos.length === 0 || get("review.started")?.grounds !== grounds) continue;
      for (const i of itemsOfRun(db, rid) ?? []) if (nos.includes(i.no)) known.add(markOf(i.problem) ?? "");
    }
  known.delete("");
  // 律师这一次又说到这件事的，照列：上一轮说“合同没有约定，先不写”，他回一句“合同我确认过了，写上”，助手还是没写（架构第二十二轮 M3）
  const now = plain(said);
  const again = (problem: string): boolean => [...problem.matchAll(/[“「"]([^“”「」"]{4,})[”」"]/g)].some((m) => { const q = plain(m[1]!); const n = Math.min(q.length, 8); return n >= 4 && Array.from({ length: q.length - n + 1 }, (_, i) => q.slice(i, i + n)).some((x) => now.includes(x)); });
  return (problem) => known.size > 0 && known.has(markOf(problem) ?? "") && !again(problem);
}
