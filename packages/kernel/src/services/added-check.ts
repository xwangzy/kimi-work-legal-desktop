/**
 * 修改轮新写进去的句子，单独过一遍（V55，D-476）。
 *
 * 独立出题的第六张卡：复核要求补一句“应当按解除前十二个月的平均工资看”，律师这句话讲的是赔偿金，却挂在加班工资那一项下面；
 * 修改轮把它补进加班一段，紧接着的下半句写的是“合同约定以基本工资 5,000 元为基数”——前后相抵，还把基数往高里说。
 * 回看只核“写到了没有”，判“已落实”。复核推着写进去的话，和起草时写的话一样要有人看一眼对我方有没有害处。
 *
 * 有没有害处由 AI 判断；句子是不是这一轮新加的、还在不在最新版里，由程序核。纯函数。
 */
import { clip } from "./lawyer-words.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import type { LawyerOrder } from "./lawyer-order-check.ts";
import { isToSign, MAIN_OUTBOUND } from "./outbound.ts";
import { heldIn, lostSentences } from "./rewrite-check.ts";

type Doc = { filename: string; text: string };
export interface Added {
  filename: string;
  text: string;
}
const ADDED_MAX = 40;
/** 改稿时从里面删掉过话的段落（D-668）：gone 是删掉的，text 是这一段现在写的。 */
export interface Trimmed extends Added {
  gone: string;
}
const TRIMMED_MAX = 10;
/** 给律师和客户看的意见书、报告也看（V56：尽调报告改了七轮，三处句子被改坏，回看只核要求的内容在不在）。 */
export const ADDED_DOC = (f: string): boolean => /\.docx$/i.test(f) && (MAIN_OUTBOUND(f) || isToSign(f) || (/意见书|报告|备忘录|研究|分析/.test(f) && !/复核意见|清单|对照|说明/.test(f)));
const flat = (t: string): string => t.replace(/[\s“”"'‘’｜|]/g, "");
/** 分段四舍五入后相加，和合起来算差几分钱：两种算法都对，不是算错（追加股东案真实任务：差 0.01 元列成必须改，改稿的人写明了口径，回看仍判没改）。 */
const PENNY = /(?:相差|差额|差|多|少)[^。；]{0,8}?(?:(?<![\d.])0\.0[1-5]\d?\s*元|[1-5一二两三四五]\s*分(?:钱|，|。|；|$))/;

/** after 里有、before 里找不到九成的句子：新写的，或改得和原来不一样了的。 */
export const addedSentences = (before: readonly string[], after: readonly string[]): string[] => lostSentences(after, before, 0.9).lost;

/** 一段里删了一句以上、其余大半还在的：删完剩下的话要重新看一眼。整段删掉、整段重写的不算（重写的走新写的句子）。 */
export function trimmedParagraphs(before: readonly string[], after: readonly string[]): { gone: string; text: string }[] {
  const out: { gone: string; text: string }[] = [];
  for (const was of before) {
    if (flat(was).length < 40 || after.includes(was)) continue;
    const gone = lostSentences([was], after, 0.7).lost;
    if (gone.length === 0) continue;
    // 改之前就有的一行（证据目录里的文件名）不是这一段剩下的话
    const now = after.map((a) => ({ a, n: heldIn(a, was) })).filter((x) => flat(x.a).length >= Math.max(14, flat(was).length * 0.2) && x.n >= 0.7 && !before.includes(x.a)).sort((x, y) => y.n - x.n)[0]?.a;
    if (now) out.push({ gone: gone.join("").slice(0, 400), text: now.slice(0, 600) });
    if (out.length >= TRIMMED_MAX) break;
  }
  return out;
}

/** 写着哪天办、几日内办、谁先谁后的句子。 */
const WHEN = /\d{4}-\d{1,2}-\d{1,2}|\d+\s*(?:年|月|日|天|个(?:工作日|月))|[一二两三四五六七八九十]+(?:个?工作日|日|天|个月)[内前后]|当[日天]|(?:签约|签署|签订|生效|付款|收款|开模|量产|上市|交付|验收|交割|登记|解除|届满)(?:之?[日前后时]|当)|[一二两三四五六七八九十]+日|(?:月底|月初|月中|年底|年中|季末|季度末|春节|元旦|国庆|中秋|五一|放假|开工|开业)(?:之?前|之?后|时)?|次[日月年]|当月|(?:付清|付讫|付齐|交齐|收到|到账|合格|完成|办妥|取得)[^，。；]{0,10}[，,]?(?:之?后|之?前|时)|先[^。；]{1,20}再|(?:签字|盖章|付款|发货)(?:之?前|之?后)/;
const FAR_DOCS = 3;
const FAR_CHARS = 8_000;
/**
 * 新写的句子说到哪天办、几日内办的，另外几份文件（给当事人的说明、起草说明、时间表）一起附上（律师第十六轮，形象授权合同：说明写“1 月 5 日对方交商标文件，
 * 不交齐不签”，改稿把合同那一条写成“生效后 5 个工作日内”，两份打架，回看没有发现）。整份附，不挑句子：同一件事两份的用词差得远，按词挑会漏掉要紧的那一行。纯函数。
 */
export function datedElsewhere(added: readonly Added[], docs: readonly Doc[]): Doc[] {
  if (!added.some((a) => WHEN.test(a.text))) return [];
  const mine = new Set(added.map((a) => a.filename));
  return docs
    .filter((d) => !mine.has(d.filename) && !ADDED_DOC(d.filename) && /\.(?:docx|xlsx)$/i.test(d.filename) && !/复核意见|草稿-|证据(?:目录|清单)/.test(d.filename) && WHEN.test(d.text))
    // 给当事人看的说明排前面：他照着那一份办事
    .sort((x, y) => Number(/\.xlsx$/i.test(x.filename)) - Number(/\.xlsx$/i.test(y.filename)))
    .slice(0, FAR_DOCS)
    .map((d) => ({ filename: d.filename, text: d.text.slice(0, FAR_CHARS) }));
}

/** asked：这一轮照着改的复核意见。不告诉它，它会叫人把刚按意见改过的地方再改回去（真实借款案：意见叫到账金额留空、到账后填，这里又判“仍留空”，填回了原来的数）。 */
export function addedCheckMessages(p: { added: readonly Added[]; trimmed?: readonly Trimmed[]; docs: readonly Doc[]; orders: readonly LawyerOrder[]; asked?: readonly string[]; stance: string }): { role: "system" | "user"; content: string }[] | null {
  const docs = p.docs.filter((d) => ADDED_DOC(d.filename));
  const catalog = docs.some((d) => MAIN_OUTBOUND(d.filename)) ? p.docs.filter((d) => /证据(?:目录|清单)/.test(d.filename)) : [];
  const added = p.added.slice(0, ADDED_MAX);
  const trimmed = p.trimmed ?? [];
  if (added.length + trimmed.length === 0 || docs.length === 0) return null;
  const far = datedElsewhere(added, p.docs);
  return [
    {
      role: "system",
      content: [
        `你是本所的复核律师，我方是${p.stance || "委托人"}。这份文书刚按复核意见改过一轮，下面列出的是这一轮新写进去或改动过的句子。只看这些句子，逐句问${catalog.length > 0 ? "五" : "四"}件事：`,
        "1. 和文书别处的话相抵吗？先看同一段、同一项请求（前半句说基数按十二个月平均工资，后半句说按合同约定的基本工资），再看全文：新写的日期、天数、金额代回时间表、付款表和其他几处同样的数，还对得上吗；新写的概括和正文自己的表、数字对得上吗。" + (far.length > 0 ? "另附“另外几份文件”，只拿来对日子、先后和条件：把“生效后几日内”代成日期，看同一件事两份写得一样吗；不一样的照列，写明和哪一份的哪句对不上、以哪个为准（律师交代过的为准；都没交代过的，以对我方稳妥的为准），“怎么改”写清改哪一份。" : ""),
        "2. 说错了对象吗？讲赔偿金的话写进了加班工资那一段，讲甲请求的理由用到了乙请求上。",
        "3. 对我方有害吗？承认了律师没让承认的事，把对方没提的弱点说了出来，把我方要付的数往高里说，替对方补了理由。",
        "4. 读得通吗？补的时候把原来的句子改坏了：两句粘成一句、主语宾语对不上、括号多一个少一个、同一段括注反复出现、当事人写错了（甲乙之间的事写成乙丙之间）。",
        // 股东查账案：照意见把四笔付款的金额写进诉状，目录里没有一份能证明
        catalog.length > 0 ? "5. 拿得出证据吗？新写进起诉状、申请书、函件的事实和数，证据目录里有没有一份能证明它。没有的列出来，怎么改写明二选一：案卷里有的，补上那一份和编号；没有的，这句从正文拿掉，列进给律师的清单。请求、主张、算式、法条不查；目录里已经有的不列。" : "",
        trimmed.length > 0
          ? "另附改稿时删掉过话的几段，只问一件事：删完剩下的话，是不是比原来更糟——我方的出路、保留、反驳理由被删掉了，留下的只有对我方不利的事实、对方要件的成立，或者一句没有下文的话；读起来等于认了却没有退路。是的才列：“有问题的原话”从这一段现在写的话里抄，“怎么改”写明是把剩下的那句一并删掉、移到给律师的清单里，还是把删掉的出路换成站得住的写法补回来。删得干净、剩下的话仍站得住的不列。"
          : "",
        docs.some((d) => MAIN_OUTBOUND(d.filename) || isToSign(d.filename)) ? "" : "这是给律师和客户看的内部文件：第 3 件不用问（弱点本来就该写出来），只问第 1、2、4 件。",
        "律师交代里明确让写的内容，不因为对我方不利就列；但它与上下句相抵、说错对象的，照列，并写明请律师定。换个说法更好的、只是语气问题的，不列。",
        (p.asked ?? []).length > 0 ? "照“这一轮照着改的意见”改成的写法，本身不算问题，不要叫人改回去（意见叫留空、签署时再填的，留空就是对的）。改完与别处相抵的，改别处或写明请律师定。" : "",
        "输出：有问题的每句一行，用竖线隔开四栏——句子序号｜有问题的原话（一字不差抄一段，8～80 字）｜问题（一两句话，写明和哪一句相抵或害处在哪）｜怎么改（删掉、挪到哪一段或改成什么；不添新事实）。一句都没有，只输出：无。",
      ].filter(Boolean).join("\n"),
    },
    {
      role: "user",
      content: [
        "=== 这一轮新写进去或改动过的句子 ===",
        ...added.map((a, i) => `${i + 1}. ${a.text.slice(0, 400)}`),
        "",
        ...(trimmed.length > 0 ? ["=== 改稿时删掉过话的几段（序号接着上面） ===", ...trimmed.map((t, i) => `${added.length + i + 1}. 删掉的话：${t.gone}\n   这一段现在写的是：${t.text}`), ""] : []),
        ...(far.length > 0 ? ["=== 另外几份文件（最新版，只拿来对日子、先后和条件） ===", ...far.map((x) => `--- 《${x.filename}》 ---\n${x.text}`), ""] : []),
        ...(p.orders.length > 0 ? ["=== 律师的交代 ===", ...p.orders.map((o) => `- ${o.at ? `${o.at.slice(0, 80)} → ` : ""}${o.text.slice(0, 500)}`), ""] : []),
        ...((p.asked ?? []).length > 0 ? ["=== 这一轮照着改的意见 ===", ...p.asked!.map((a) => `- ${a.slice(0, 400)}`), ""] : []),
        "=== 文书正文（最新版） ===",
        ...docs.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 60_000)}`),
        ...(catalog.length > 0 ? ["", "=== 证据目录（最新版） ===", ...catalog.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 20_000)}`)] : []),
      ].join("\n"),
    },
  ];
}

export const addedKey = (said: string): string => `added-bad|${flat(said).slice(0, 60)}`;
/** 指出过的那句话还一字不动地在文书里。 */
export const addedStill = (key: string, docs: readonly Doc[]): boolean => docs.some((d) => ADDED_DOC(d.filename) && flat(d.text).includes(key.slice("added-bad|".length)));

/** 只收这一轮新写的、最新版里找得到原话的。 */
export function parseAddedCheck(text: string, rows: readonly Added[], docs: readonly Doc[], trimmed: readonly Trimmed[] = []): CrossIssue[] {
  const out: CrossIssue[] = [];
  const news = rows.slice(0, ADDED_MAX);
  const added = [...news, ...trimmed];
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, l) => !(x === "" && (i === 0 || i === l.length - 1)));
    if (c.length < 4) continue;
    const at = Number(/\d+/.exec(c[0]!)?.[0] ?? 0) - 1;
    const a = added[at];
    const cut = at >= news.length ? trimmed[at - news.length]! : null;
    const said = c[1]!.replace(/^[“"]|[”"]$/g, "");
    if (!a || flat(said).length < 8 || heldIn(said, a.text) < 0.85 || PENNY.test(c[2]!)) continue;
    const key = addedKey(said);
    if (!addedStill(key, docs) || out.some((x) => x.key === key) || out.length >= 5) continue;
    out.push({
      key,
      filename: a.filename,
      where: cut ? "正文（这一轮删过话的一段）" : "正文（这一轮新写的）",
      text: said.slice(0, 100),
      problem: cut ? `修改时删掉了“${cut.gone.slice(0, 80)}”，剩下的这一句有问题：“${said.slice(0, 80)}”。${c[2]!.slice(0, 200)}` : `修改时新写的这一句有问题：“${said.slice(0, 80)}”。${c[2]!.slice(0, 200)}`,
      fix: cut ? `${clip(c[3]!, 300)}（只动这一段；复核意见点名要删的那半句不要原样补回来：要么把剩下的承认一并删掉、移到给律师的清单，要么换成站得住的写法）` : `${c[3]!.slice(0, 200)}（只动这一句，不再引出新的说法；这句话来自律师的交代而与上下文相抵的，先删，在答复里写明律师是在哪一项写的、为什么没放进去，请律师定）`,
      must: true,
      regress: true,
    });
  }
  return out;
}

/** 复核点名要删的原话里就有律师的这条交代：一轮叫删、下一轮叫补只会来回改（第十、十一张新案各出现一次）。 */
export const toldToDrop = (asked: string, findings: readonly { problem: string; fix: string; must: boolean }[]): boolean =>
  findings.some((f) => f.must && /删(?:除|掉|去)|去掉|撤回/.test(f.fix) && [...f.problem.matchAll(/“([^”]{6,200})”/g)].some((m) => heldIn(asked, m[1]!) >= 0.6));

/** 律师的这条交代，是不是刚因为与上下文相抵被拿掉的那一句。 */
export const pulledOut = (asked: string, keys: readonly string[]): boolean => keys.some((k) => heldIn(asked, k.slice("added-bad|".length)) >= 0.5 || heldIn(k.slice("added-bad|".length), asked) >= 0.6);
