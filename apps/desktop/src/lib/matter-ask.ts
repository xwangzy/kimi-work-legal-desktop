/** 事项里的输入框、抽屉、记录怎么写（V55 恢复第 3 项）。纯函数。 */
import type { AskContext, AskedNext, Draft, MatterDraft, Thread, Turn, ViewingRef } from "../api-matter-ask.ts";

/** 当前页签与地址里的那一项 → 正在看什么。材料页看的是打开预览的那一份；成果、记录等没有单一对象，不带。 */
export function viewingFor(tab: string, sub: string | null | undefined, previewDoc: string | null): ViewingRef | null {
  if (previewDoc) return { kind: "document", id: previewDoc };
  if (tab === "issues") return sub ? { kind: "issue", id: sub } : { kind: "issues" };
  if (tab === "deadlines") return sub ? { kind: "service", id: sub } : { kind: "deadlines" };
  return null;
}
export const viewingKey = (v: ViewingRef | null): string => (v ? `${v.kind}:${v.id ?? ""}` : "");

export const LIVE = new Set(["queued", "running", "recovering", "waiting_input", "waiting_approval", "budget_paused"]);
export const needsYou = (status: string): boolean => status === "waiting_input" || status === "waiting_approval" || status === "budget_paused";

/** 上一件还在做时，写了下一句话：说明按发送会怎样。 */
export const queuedNote = (status: string): string => (needsYou(status) ? "上一件在等你处理。按发送先排上，那件处理完、做完才轮到它" : "上一件还在做。按发送先排上，做完就轮到它");
/** 排着的那一件写什么：直接开始的、要他看一眼的、轮到了等他的。 */
export function queueLine(q: Pick<AskedNext, "mode" | "state" | "note">, liveStatus: string | null, first: boolean): string {
  if (q.state === "starting") return "正在接上…";
  if (q.state === "ready") return `${q.note ? `${q.note}，` : "上一件做完了，"}这件等你看一眼再开始`;
  if (!first) return "排在后面";
  if (liveStatus && needsYou(liveStatus)) return "上一件在等你处理，处理完、做完才轮到这件";
  return q.mode === "go" ? "上一件做完就开始，离开这一页也算数" : "上一件做完，给你确认卡再开始";
}

/** 输入框里的提示：说给谁听、接着哪件事。 */
/** 事项页底部输入框收成一行的时候：没聚焦、没写字、没有弹出的面板、正在做的事、报错或“不能用 AI”的说明。 */
export function askCompact(s: { focused: boolean; text: string; open: boolean; live: boolean; err: boolean; blocked: boolean; drawer: boolean }): boolean {
  return !s.focused && !s.text.trim() && !s.open && !s.err && !s.blocked && !s.drawer;
}

export function askPlaceholder(c: AskContext | null, fresh: boolean, live = false): string {
  if (live) return "想到下一件，现在就可以写下来…";
  if (c?.follow && !fresh) return "接着说…";
  return "在这个事项里，想让 AI 做什么？";
}

/**
 * “再写一份，催另一笔货款”：说的是另一件事，缺省另开（V57 第五轮界面评审小项）。“再写一份简短的”“另一种写法”还是在说同一份。
 * 只提到“另一笔”不算：“加上另一笔利息，照刚才的算法”是接着改（架构第十一轮 G8）。
 */
const ANEW = /(?:再|另|另外|重新)(?:写|起草|拟|出|做|发)(?:一)?(?:份|封|件|个)?[^。；\n]{0,24}另(?:外)?(?:一|有一)?(?:笔|件事|个案|宗|起案|位客户|家公司)|另(?:外)?(?:一|有一)?(?:笔|个案)[^。；，\n]{0,12}(?:催|起诉|告|要回)|(?:再|另|另外)(?:写|起草|拟|出|做|发)(?:一)?(?:份|封|件|个)(?!(?:更|简|短|精|详|正式|英文|中文|口气|语气|给(?:他|她|客户|对方)?看))[^。；\n]{0,40}(?:对方是|被告是|被申请人是|收件人是|发给|写给)/;
/** 话里说着上一件里的东西：接着说，不管前面提没提“另一笔”。 */
const SAME = /刚才|刚刚|照这个|照上(?:一)?[版稿]|(?:也|再|都)(?:写|加|算|放)(?:进去|上去|进来|到里面)|(?:写|加|算|放)进去|^(?:把|接着|继续|加上|补上)/;
/** “照这个改稿”“就按刚才说的”：指的是上一件事，只有接着那件事说，助手才知道“这个”是什么（V56 第七轮界面评审 R3）。 */
const BACK = /(?:照|按|用|依|就)(?:着)?(?:这个|那个|上面|前面|刚才|刚刚|上述|你(?:刚才|刚刚|上面|前面)?(?:说|算|写|讲|给)的?)(?!案|事项|合同|协议|文件|材料|模板|格式|样式|范本|判决|标准|时间|日期)|刚才(?:那|说|算|问|写|的)|上(?:一)?(?:件|条|次|稿|版|轮)(?:说|写|算|改|里|的|那)|(?:这|那)个(?:数|金额|算法|口径|结论|结果|说法|改法|写法)|^(?:接着|继续|再)(?:改|写|说|做|精简|压缩|短|补)/;
/**
 * “再写一份催款律师函，这次催第三笔”“再起草一份答辩状”：点了要写哪种文书，是另写一份（V57 第七轮界面评审该改 1：默认接着改上一封，上一封就被改掉了）。
 * “再写一份简短一点的律师函”“再写一份给客户看的”说的还是同一件事；照着刚才那些写的也是。
 */
const ANOTHER = /(?:^|[，。；,;\s]|请|帮我|麻烦|给我)(?:再|另|另外|重新)(?:写|来|起草|草拟|拟|出|做|发)(?:一)?(?:份|封|件|个)([^，。；,;\n]{0,24}?)(?:起诉状|答辩[状书]|代理词|上诉状|申请书|异议书|律师函|催告函|催款函|意见书|备忘录|协议|合同|函)/;
const RESTYLE = /更|简(?:短|洁|单|明|化)|精简|短(?:一)?[点些]|长(?:一)?[点些]|详细|正式|语气|口气|英文|中文|双语|(?:另|换)(?:一)?(?:种|个)?(?:写法|版本|说法)|(?:给|发给)?(?:客户|当事人|老板|对方)(?:看|版)/;
const another = (words: string): boolean => ANOTHER.test(words) && !RESTYLE.test(words) && !BACK.test(words.replace(ANOTHER, "，").trim());
export const startsAnew = (words: string): boolean => (ANEW.test(words) || another(words)) && !SAME.test(words.trim());
export const refersBack = (words: string): boolean => (BACK.test(words.trim()) || /^另外有(?:一)?件事[：:，,].*刚才/.test(words.trim())) && !startsAnew(words);
/** 说的是动手改，不是问一句：逐句看，问句里的“改到多少”不算。 */
export const wantsEdit = (words: string): boolean => words.split(/(?<=[。！；;\n?？])/).some((x) => /改|删|(?:打|写|填|录|弄|抄)错|错(?:别)?字|应(?:该|当)?(?:是|为)\s*[“"「]|换成|替换|恢复成|恢复到|还原|填成|填上|补上|加上|加一|精简|压缩|缩短|调整|修订|润色|更正|去掉|合并/.test(x) && !/[?？吗呢]\s*$/.test(x.trim()));
/** 点了名的那份“写清楚”“补充一句”，也是在改它；没点名的不算——“写一份函，写明利息”是要新的。 */
export const touchesNamed = (words: string): boolean => /写(?:清楚|清|明|成|进|死|全|短|长|简|细|详细|得|到)|补(?:充|进|一)|加(?:进|入|个)|填(?:上|进|成|好)|拿掉|划掉|[挪移]到|统一/.test(words) && !startsAnew(words);
/** 指一份文件的词。先长后短：“补充协议”不能只认成“协议”。 */
const DOC_WORD = /起诉状|答辩[状书]|代理词|上诉状|申请书|异议书|律师函|催告函|确认函|回函|通知书|通知(?!期限?|时间|方式|义务|送达|到达|对方|地址|后|之日)|意见书|备忘录|证据目录|质证意见|报告|补充协议|合同|协议|租约|章程|决议|确认书|承诺书|委托书|保证书|说明(?!一下|理由|情况|原因|为什么|清楚)|清单|对照表|核对表|修订稿|测算表|计算表|明细表?|方案(?![一二三四\d])|提纲|大纲|目录|答复(?!期限?|时间|对方)|笔录|函/g;
/** 这些词平常说话也用：文件名里有才当是点名，没有就当没点名。 */
const LOOSE = /^(?:通知|说明|清单|方案|目录|答复|明细表?|提纲|大纲|笔录|报告)$/;
const flat = (t: string): string => t.replace(/[\s《》“”"（）()·\-—：:，,、]+/g, "");
/** 两段话里一样的字有多少：先取最长的一截，拿掉再取，两个字以上才算。 */
function shared(a: string, b: string): number {
  let best = "";
  for (let i = 0; i < a.length; i++) for (let n = Math.max(2, best.length + 1); i + n <= a.length && b.includes(a.slice(i, i + n)); n++) best = a.slice(i, i + n);
  return best.length < 2 ? 0 : best.length + shared(a.replace(best, "\u0001"), b.replace(best, "\u0002"));
}
/** 文件名的几截各落在哪种文书上：“采购合同审查意见书”是意见书，不是合同；“-致某某”“（关于某合同）”说的不是它是什么。 */
function headsOf(title: string): Set<string> {
  const bare = title.replace(/ · .*$/, "").replace(/[-—\s]*[致给][^-—（(]*$/, (m) => (/说明|函|意见|答复|汇报/.test(m) ? m : ""));
  // 括号里写的就是它是什么的（“补充协议（修改对照表）”）也算一截；修订稿照原来那份的名字认，它就是那份合同
  const own = [...bare.matchAll(/[（(]([^）)]*)[）)]/g)].map((m) => m[1]!).filter((x) => /(?:表|清单|目录|书|函|报告|说明)$/.test(x));
  const plain = bare.replace(/[（(][^）)]*[）)]/g, "");
  return new Set([...(plain.trim() ? plain : bare).split(/[-—_]/), ...own].flatMap((x) => [...x.matchAll(DOC_WORD)].filter((m) => m[0] !== "修订稿").slice(-1).map((m) => m[0].replace("答辩书", "答辩状"))));
}
const NAME = "《?([^，。；;\\n》]{2,24}?)》?";
const KEEP = "(?:不要动|不用动|别动|不动|不用改|不要改|别改|不改|保持(?:原样|不变))";
/** “除了借款合同”“不要动借款合同”“借款合同别动”：点名的正是不让动的那份（架构第十七轮 S8）。 */
const KEPT = [new RegExp(`除(?:了|去|掉)?${NAME}(?:以外|之外|外)?(?=[，,。；;\\n]|$)`, "g"), new RegExp(`(?:不要动|别动|不用动|不要改|别改|不用改)${NAME}(?=[，,。；;\\n]|$)`, "g"), new RegExp(`(?<=^|[，,。；;\\n])\\s*${NAME}(?:就|先|也|都)?${KEEP}(?:了)?(?=[，,。；;\\n]|$)`, "g")];
/** “除了保证合同，别的都不动”：反过来，点名的正是要改的那份（架构第十八轮 S2）。 */
const ONLY = new RegExp(`除(?:了|去|掉)?${NAME}(?:以外|之外|外)?[，,]?\\s*(?:别的|其他的?|其它的?|其余的?|剩下的?|另外的?)?(?:地方|文件|[几两三四五]份)?(?:就|都|全|全都|一律|统统|也)*${KEEP}`, "g");
/**
 * 说到了、但不是要改的那份：照着它改别的（“根据证据目录修改起诉状”“和利息测算一致”“以起诉状为准”），
 * 或者是正文里引它、提它的那一处（“说明里引用回函的那段”）。架构第十八轮 S8。
 */
const BESIDE = [
  /(?:按照?|依照?|依据(?![与和])|照着?|根据|参照|参考|对照|比照)([^，。；;,\n]{1,24}?)(?=来|把|改|修改|调整|重排|重写|写|补|删|核|更新|修订|[，。；;,\n]|$)/g,
  /(?:和|与|跟)([^，。；;,\n和与跟]{2,20}?)(?=(?:里|中|上)?(?:的[^，。；;,\n改都]{0,8}?)?(?:一致|对上|对得上|相同|一样))/g,
  // “证据目录第4行的证明目的和答辩状对不上”：说的是前面那份；“答辩状和证据目录对不上”没说改哪份，不算
  /(?<=(?:的|第)[^，。；;,\n]{1,12})(?:和|与|跟)([^，。；;,\n和与跟]{2,20}?)(?=(?:里|中|上)?(?:的[^，。；;,\n]{0,8}?)?(?:对不上|不一致|不一样))/g,
  /(?:引用|提到|提及|提|说到|写到|讲到|关于|涉及)(?:了|的)?([^，。；;,\n]{2,20}?)(?=的|里|中|内容|那|[，。；;,\n]|$)/g,
];
const STANDARD = /以([^，。；;,\n]{2,20}?)(?:里|中)?(?:的[^，。；;,\n]{0,8}?)?为准/g;
/**
 * 话里说的是哪几份：写了全名、带书名号的先认；没写全名的，拿“……合同”“……说明”前面那几个字和文件名逐份比，留下最像的
 * （V57 第八轮界面评审必改 1：原来只认十几种文书名，认不出就取第一份，“把保证合同的保证期间改成三年”写成了改《借款合同》）。
 * 一份：就是它；几份一样像（sure 为假）：让律师挑；点了几份、每份都认得出（sure 为真）：几份都是；
 * 没说到任何文件：named 为假，由调用方取主文书；说了、但不在这几份里：空。
 */
export function draftsMeant<T extends { title: string }>(words: string, drafts: readonly T[]): { named: boolean; fits: T[]; sure: boolean } {
  const kept = new Set<T>();
  const named = (p: string): readonly T[] => (/第[^，。]{1,4}[条款项段页]|里/.test(p) ? [] : meant(p, drafts).fits);
  let left = words.replace(ONLY, (said, p: string) => (named(p).length > 0 ? `${p}，` : said));
  for (const re of KEPT)
    left = left.replace(re, (all, p: string) => {
      const fits = named(p);
      fits.forEach((d) => kept.add(d));
      return fits.length === 0 ? all : "，";
    });
  if (kept.size === 0) return aimed(left, drafts);
  const rest = drafts.filter((d) => !kept.has(d));
  const m = aimed(left, rest);
  // “除了借款合同，其他都改”：剩下几份由他挑，不能取第一份，第一份可能正是不让动的；说了“其他两份都改”、数也对得上的，就是这几份
  const said = "两三四五六".indexOf(/(?:其他|其它|其余|另外|剩下)的?([两三四五六])份[^，。；;,\n]{0,16}都(?![不别没])/.exec(left)?.[1] ?? "无") + 2;
  return m.named ? m : { named: true, fits: rest, sure: rest.length === 1 || (said > 1 && said === rest.length) };
}
/** 去掉只是拿来对照、引到的那几份再认；去掉以后一份也没剩的，照原话认。 */
function aimed<T extends { title: string }>(words: string, drafts: readonly T[]): { named: boolean; fits: T[]; sure: boolean } {
  const whole = meant(words, drafts);
  const base = new Set<T>();
  let left = words.replace(STANDARD, (all, p: string) => {
    const fits = meant(p, drafts).fits;
    fits.forEach((d) => base.add(d));
    return fits.length > 0 ? "照此" : all;
  });
  for (const re of BESIDE) left = left.replace(re, (all, p: string) => (meant(p, drafts).fits.length > 0 ? "照此" : all));
  if (left === words) return whole;
  const m = meant(left, drafts.filter((d) => !base.has(d)));
  return m.fits.length > 0 ? m : whole;
}
/** 话里说到了这个名字、或它的后半截（至少四个字、过半）：“发送前核对”说的是《依据与发送前核对》。没说到的返回空。 */
function tailSaid(name: string, words: string): string {
  for (let i = 0; name.length - i >= Math.max(4, name.length / 2); i++) {
    const at = words.indexOf(name.slice(i));
    // “律师函里的金额按金额测算改”：照着它改别的，要改的不是它
    if (at >= 0) return /(?:按照?|依照?|照着?|根据|参[照考]|对照|比照|跟着?|以)$/.test(words.slice(0, at)) ? "" : name.slice(i);
  }
  return "";
}
/**
 * 话里拿来认“是哪一笔”的那部分：改成什么、引号里的字、说到第几项以后的内容都不算。
 * “《依据与发送前核对》序号3的‘10月花材款已付’改成‘未付’”，说的是这一格的字，不是 10 月那一份（架构第二十一轮 S4）。
 */
const aboutWhich = (words: string): string =>
  words
    .replace(/(?:改|换|写|变|调|填)(?:成|为|到)[^，。；;\n]*/g, "，")
    .replace(/[“"「][^”"」]*[”"」]/g, "，")
    .replace(/((?:序号|第)\s*[\d一二三四五六七八九十]+\s*(?:项|条|段|行|格|处|点)?)[^，。；;\n]*/g, "$1");
function meant<T extends { title: string }>(words: string, drafts: readonly T[]): { named: boolean; fits: T[]; sure: boolean } {
  // 写了全名的先认，长的在前：“借款合同补充协议”里不再数一遍“借款合同”。认过的从话里拿掉，剩下的接着看
  const fits = new Set<T>();
  let rest = words.replace(/(保全|执行|鉴定|仲裁|回避)申请(?!书|人|执行|费|理由|材料)/g, "$1申请书");
  if (drafts.some((d) => /意见书/.test(d.title))) rest = rest.replace(/(审查|法律|核查|分析|尽调)意见(?!书)/g, "$1意见书");
  for (const d of [...drafts].sort((a, b) => b.title.length - a.title.length)) {
    const name = [...flat(d.title)].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s《》“”\"（）()·—：:，,、-]*");
    const cut = rest.replace(new RegExp(`《?${name}》?`, "g"), "，");
    if (cut !== rest) fits.add(d);
    rest = cut;
  }
  const quoted = [...rest.matchAll(/《([^》]{2,40})》/g)].map((m) => ({ phrase: flat(m[1]!), kind: "" }));
  const said = [...quoted];
  let from = 0;
  if (quoted.length === 0)
    for (const m of rest.matchAll(DOC_WORD)) {
      said.push({ phrase: flat(rest.slice(from, m.index).split(/[，。；,;\n！？!?]/).at(-1)!.slice(-14) + m[0]), kind: m[0] });
      from = m.index + m[0].length;
    }
  // 名字里没有写它是哪种文书的（“依据与发送前核对-某笔货款”“金额测算-……”），话里往往只说前半截、不打书名号：照前半截认
  // （第十批真窗口：说“依据与发送前核对第9项”，认成了律师函）。同一个前半截有几份的，看话里另外说的是哪一笔
  const stems = new Map<string, T[]>();
  if (fits.size === 0 && quoted.length === 0)
    for (const d of drafts) {
      const stem = flat(d.title.split(/\s*[-—·]\s*/)[0]!);
      const at = headsOf(d.title).size > 0 ? "" : tailSaid(stem, flat(rest));
      if (at) stems.set(at, [...(stems.get(at) ?? []), d]);
    }
  for (const [stem, group] of stems) {
    // “第 3 项改成10月5日”里的日期是要写进去的字，不是在说哪一笔
    const others = flat(aboutWhich(rest)).replace(stem, "，");
    const score = group.map((d) => shared(others, flat(d.title).replace(stem, "")));
    const top = Math.max(...score);
    // “8月的发送前核对第 9 项”：月份写在名字前面，说的就是那一笔（写在后面的多半是要改成的日期）
    const month = /(\d{1,2})月[^，。；、,;\n]{0,12}$/.exec(rest.slice(0, Math.max(0, rest.indexOf(stem))))?.[1];
    const by = month ? group.filter((d) => new RegExp(`(?<!\\d)${month}月`).test(d.title)) : [];
    (by.length === 1 ? by : group.filter((_, i) => top < 3 || score[i] === top)).forEach((d) => fits.add(d));
  }
  if (stems.size > 0) {
    // 别的分句里、或用“和”连着又点了一份的（“……第 9 项和律师函的期限都改”），一起算；同一句里顺口提到的不算
    const names = [...stems.keys()];
    const more = rest.split(/[，。；、,;\n！？!?]/).map(flat).map((t) => {
      const cut = names.reduce((x, n) => x.replace(n, ""), t);
      return cut === t ? t : (/(?:和|与|及|还有)(.*)$/.exec(cut)?.[1] ?? "");
    }).join("，");
    const m = meant(more, drafts.filter((d) => !fits.has(d)));
    const one = fits.size === stems.size;
    if (m.named) m.fits.forEach((d) => fits.add(d));
    return { named: true, fits: drafts.filter((d) => fits.has(d)), sure: one && (!m.named || m.sure) };
  }
  // “给顾总的那份压到一页”：只说了是给谁的
  const whose = said.length === 0 && fits.size === 0 ? /[给致]([\u4e00-\u9fa5]{2,8}?)的?[那这]一?[份封]/.exec(rest)?.[1] : undefined;
  if (whose) {
    const to = drafts.filter((d) => ["给", "致"].some((x) => flat(d.title).includes(`${x}${whose}`)));
    if (to.length > 0) return { named: true, fits: to, sure: to.length === 1 };
  }
  // “股东会那份的表决比例”：拿名字里的几个字指的，没有说是哪种文书
  const byName = said.length === 0 && fits.size === 0 ? /([\u4e00-\u9fa5]{2,10}?)[那这]一?[份封]/.exec(rest)?.[1]?.replace(/^(?:请|把|将|先|再|就|只|给我|帮我)+/, "") : undefined;
  if (byName && byName.length >= 2) {
    const of = drafts.filter((d) => flat(d.title).includes(byName));
    if (of.length > 0) return { named: true, fits: of, sure: of.length === 1 };
  }
  // “补充一段说明”是让写几句话，不是在说那份《……说明》
  // “两份说明都把日期改了”说的就是那两份
  const both = flat(rest);
  const asked = said.filter((x) => both.includes(`${x.phrase}都`) || !(LOOSE.test(x.kind) && /(?:[一几两]|加|补|写|附|列)[上个段句条份点张]?$/.test(x.phrase.slice(0, -x.kind.length))));
  const hits = asked.map(({ phrase, kind }) => {
    const is = (d: T): boolean => (kind === "修订稿" ? /修订稿/.test(d.title) : [...headsOf(d.title)].some((h) => h.endsWith(kind.replace("答辩书", "答辩状")) || h.startsWith(kind)));
    const own = drafts.filter((d) => (kind ? is(d) : shared(phrase, flat(d.title)) >= Math.min(4, phrase.length)));
    // “代理词的第三点”：手上只有《代理词提纲》，说的就是它
    const all = own.length > 0 || !kind ? own : drafts.filter((d) => ["提纲", "大纲", "要点", "初稿", "草稿", "框架"].some((x) => flat(d.title).includes(`${kind}${x}`)));
    // “审查意见书-增资补充协议”讲的是补充协议，但它是意见书：有一份就是补充协议的，先认那份
    const pure = kind ? all.filter((d) => headsOf(d.title).size <= 1) : [];
    // 名字里没有写它是哪种文书的（“依据与发送前核对”），拿字面比：说“核对表”指的是它
    const near = pure.length > 0 ? pure : all.length > 0 || !kind ? all : drafts.filter((d) => headsOf(d.title).size === 0 && shared(kind, flat(d.title)) >= 2);
    // “给蒙总的说明”和“……说明-致蒙知行”只有一个姓对得上
    const to = /[给致]([\u4e00-\u9fa5])/.exec(phrase)?.[1];
    const score = near.map((d) => shared(phrase, flat(d.title)) + (to && new RegExp(`[给致]${to}`).test(flat(d.title)) ? 2 : 0));
    const top = Math.max(0, ...score);
    // “8月绿植租摆费那份《依据与发送前核对》”：书名号里只写了前半截，是哪一笔在话里另外说了
    if (!kind && near.length > 1) {
      const about = flat(aboutWhich(rest)).replace(phrase, "，");
      const by = near.map((d) => shared(about, flat(d.title).replace(phrase, "")));
      const most = Math.max(...by);
      if (most >= 3 && by.filter((n) => n === most).length === 1) return { best: near.filter((_, i) => by[i] === most), exact: true, kind };
    }
    // “回函和说明里的金额”：并列着说的，也是点了一份
    const joined = /^(?:和|与|跟|及|以及|还有)$/.test(phrase.slice(0, phrase.length - kind.length)) && fits.size > 0;
    return { best: near.filter((_, i) => score[i] === top), exact: top > kind.length || joined, kind };
  });
  // 已经认出具体哪份的，后面光说“合同”“说明”两个字是在讲内容，不再当成又点了一份
  const specific = fits.size > 0 || hits.some((h) => h.exact && h.best.length > 0);
  let sure = true;
  for (const h of hits.filter((x) => !specific || x.exact)) {
    if (h.best.some((d) => fits.has(d))) continue;
    h.best.forEach((d) => fits.add(d));
    // “两份决议的日期都改”：一样像的几份就是要一起改的
    if (h.best.length > 1 && !(/全部|所有|[两几各每三四五][份封]/.test(rest) || new RegExp(`${h.kind || "》"}都(?![不别没])`).test(rest))) sure = false;
  }
  return { named: fits.size > 0 || asked.some((x) => !LOOSE.test(x.kind)), fits: drafts.filter((d) => fits.has(d)), sure };
}
/** 这件任务写的几份 Word 里，后面的任务又改出了更新的版本的（V56 第九轮界面评审 T5：旧任务页上写着第 3 版，其实已有第 4 版）。纯函数。 */
export function newerDrafts<T extends { title: string; version: number; versions?: readonly string[] }>(own: readonly { title: string; version: number; artifact_version_id?: string }[], latest: readonly T[]): T[] {
  return own.flatMap((o) => latest.filter((d) => sameDraft(o, d) && d.version > o.version).slice(0, 1));
}
/** 是不是同一份：有编号的认编号（三封“律师函”名字一样），没有的认名字。 */
export const sameDraft = (o: { title: string; artifact_version_id?: string }, d: { title: string; versions?: readonly string[] }): boolean => (d.versions && o.artifact_version_id ? d.versions.includes(o.artifact_version_id) : d.title === o.title);

/** 要改的是这件事写出来的哪一份：话里点了名的那份，没点名的取最近动过的那份；点的名对不上任何一份、或几份一样像的，返回 null。 */
export function draftMeant<T extends { title: string }>(words: string, drafts: readonly T[]): T | null {
  const { named, fits } = draftsMeant(words, drafts);
  return named ? (fits.length === 1 ? fits[0]! : null) : (drafts[0] ?? null);
}
/**
 * 要改的是哪一份（V56 第八轮界面评审 S2、D-618）：先看接着的那件事写出来的；上一件是问一句、没有稿子的，或话里点了名、那件事里没有的，
 * 到本事项全部成果里找。对得上一份的直接定；几份都像、又没点名的，title 为 null，列出来让律师点，不替他挑；一句话点了几份、份份认得出的，其余几份在 also 里。没有可改的返回 null。
 */
export interface DraftPicked {
  title: string | null;
  options: readonly (Draft | MatterDraft)[];
  also?: readonly (Draft | MatterDraft)[];
  /** 话里点了名 */
  named: boolean;
}
/** “十月的律师函”和“10月的律师函”是一回事。 */
const MONTHS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
const digitMonths = (t: string): string => t.replace(/(?<![十一二三四五六七八九两几第])(十[一二]?|[一二三四五六七八九])月(?!日)/g, (all, m: string) => (MONTHS.includes(m) ? `${MONTHS.indexOf(m) + 1}月` : all));
export function draftChoice(said: string, own: readonly Draft[], all: readonly MatterDraft[]): DraftPicked | null {
  const every = [...own, ...all.filter((d) => !own.some((o) => same(o, d)))];
  // “第2笔”和文件名里的“第二笔”是一回事
  const words = digitMonths(said).replace(/第([1-9])(?=[笔期批])/g, (m, n: string) => (every.some((d) => d.title.includes(m)) ? m : `第${MONTHS[Number(n) - 1]}`));
  const mine = draftsMeant(words, own);
  // 没点名：接着的那件事里的主文书；说的是第几条的，改的是合同本身，先认在原件上出的修订稿
  if (!mine.named && own[0]) return { title: ((/第[^，。]{1,4}条/.test(words) && own.find((d) => /修订稿/.test(d.title))) || own[0]).title, options: every, named: false };
  const wide = draftsMeant(words, every);
  // 同名的不止一封（三封律师函）、话里又没说哪一笔，或者说的那一笔不是接着的这件：看全部的
  const [only] = mine.fits;
  const twins = only && mine.fits.length === 1 ? wide.fits.filter((d) => twinOf(d, only)) : [];
  if (only && mine.fits.length === 1 && twins.length === 1 && same(twins[0]!, only)) return { title: only.title, options: every, named: true };
  if (twins.length > 1 && !wide.sure) return { title: null, options: twins, named: true };
  if (twins.length === 0 && mine.fits.length > 1) return severalOf(mine, every);
  if (wide.named) return wide.fits.length === 0 ? null : wide.fits.length === 1 ? { title: wide.fits[0]!.title, options: every, named: true } : severalOf(wide, every);
  const main = all.filter((d) => d.main);
  const fit = main.length > 0 ? main : all;
  return fit.length === 0 ? null : fit.length === 1 ? { title: fit[0]!.title, options: all, named: false } : { title: null, options: fit, named: false };
}
/**
 * 任务页上接着说的一句，要改的是哪一份（V57 第十轮界面评审该改 2）：和“记录”页认同一份清单——这一轮出的、这件事前几轮出的，
 * 还有本事项别的那几笔。说的是别的那件写的，不在这里接着改，给去那一件的路。
 */
export interface FollowTarget {
  picks: { title: string; version: number }[];
  sure: boolean;
  /** 说的是别的那件事写的这一份 */
  other: MatterDraft | null;
  /** 同名的另外几份：先当成这一页的那份，不是的可以换 */
  others?: { title: string; version: number }[];
}
/** 说的不是眼前这一份：另一份、上一封、最早那封、刚才那封、不是这一封。 */
const ELSEWHERE = /另|不是[这本]|(?:上|前)(?:[一两几]|个|次|回)|第[一二三四五六\d]+[份封张次批版回]|最[早先后新近初]|别的|之前|以前|早先|刚|昨|前天|旧/;
const monthOff = (t: string, title: string): boolean => {
  const months = [...t.matchAll(/(?<!\d)(\d{1,2})月/g)].map((m) => m[1]!);
  return months.length > 0 && !months.some((m) => new RegExp(`(?<!\\d)0?${m}月`).test(title));
};
/** 后面跟着另一样东西的，说的是函里写到的：“提到的那份对账单”“附件清单加上另一份合同”“写的那封回函日期”（架构第二十三轮：都多问了一次）。 */
const THING = /^(?:的)?(?:[^，。；！、：封份]{0,4})?(合同|协议|对账单|清单|发票|单据?|回函|来函|回信|邮件|判决|裁定|通知|证据|材料|报告|公证书|收据|凭证|附件|快递|声明|承诺书?|委托书|证明)/;
/** 名字后面又说了是哪一封：“律师函（10月那封）”“……，不是这封，是另一封”“律师函第二封”“花材那封”（架构第二十二轮）。要改的内容里的月份不算。 */
function namesOther(rest: string, title: string): boolean {
  // “加一句：……”冒号后面是要写进去的话；没有冒号的照看，“补一句逾期利息，是10月那封”说的就是另一封（架构第二十四轮）
  const tail = rest.split(/(?:加|添|补|写)上?一[句段条行](?:话)?[：:]/)[0]!;
  const next = /^[-—－·（(]+([^-—－·（）()，。]{1,14})/.exec(tail)?.[1];
  if (next && monthOff(next, title)) return true;
  return [...tail.matchAll(/([^，。；！、：（）()—\s]{0,14})(?<![月身股部])[封份](?!额|数|有)/g)].some((m) => {
    const t = m[1]!;
    const thing = THING.exec(tail.slice(m.index + m[0].length));
    // “是另一封回函”说的就是哪一封；论“封”的只有函和信；这份文书自己就叫“协议、通知”的，“10月那份协议”说的是另一份
    if (thing && !/(?:^|[，、])(?:改的|说的)?是[^，、]*$/.test(t) && (!m[0].endsWith("封") || /[函信]$|邮件|快递/.test(thing[0])) && !flat(title).includes(thing[1]!)) return false;
    if (/一式|[一二两三四五六七八九十\d]$/.test(t) && !/第[一二三四五六\d]+$|另[外]?一$/.test(t)) return false;
    if (/不是[这本]$/.test(t) || /另|第[二三四五六2-6]$|最[早先初]/.test(t)) return true;
    if (!/那$/.test(t)) return false;
    const which = t.replace(/^(?:是|改|就是|说的是)/, "").replace(/的?那$/, "").replace(/^(?:刚才|之前)?(?:发)?给?(?:对方|客户)?/, "");
    return monthOff(which, title) || (which.length >= 2 && !/月/.test(which) && !flat(title).includes(flat(which)));
  });
}
/**
 * 点名的话说的是别的一份：说了“另一份”，或者月份、对方名字和这一份对不上，就照旧先问，不替他定成这一页的
 * （架构第二十一轮 S4：“另一份律师函的期限改成十日”定成了眼前这封）。
 */
function pointsElsewhere(words: string, title: string): boolean {
  const said = words.replace(/[“"「][^”"」]*[”"」]/g, "，");
  const word = new RegExp(`${DOC_WORD.source}|《[^》]*》?|依据与|发送前核对|核对表`).exec(said);
  // “另外，”“刚才漏了一点：”“之前说的期限改一下，”是接话的话，说的不是哪一份
  const lead = (word ? said.slice(0, word.index) : "").split(/[。！；;\n]/).at(-1)!.split(/(?<=[，,：:])/).filter((t) => !/[，,：:]$/.test(t) || /[封份笔](?:的|里)?[，,：:]$/.test(t)).join("");
  if (ELSEWHERE.test(lead) || monthOff(lead, title)) return true;
  if (word && namesOther(said.slice(word.index + word[0].length), title)) return true;
  const to = /(?:给|致|发给)([一-龥A-Za-z0-9]{2,14}?)(?:公司)?的?(?:那|这)?[一]?[份封张个笔]?的?$/.exec(lead)?.[1];
  return !!to && !/^(?:客户|对方|他们|我们?)$/.test(to) && !flat(title).includes(flat(to));
}
const brief = (d: Draft): { title: string; version: number } => ({ title: d.title, version: d.version });
export function followTarget(words: string, own: readonly Draft[], all: readonly MatterDraft[], runId: string): FollowTarget | null {
  if (!words.trim() || asksOnly(words) || wantsNoFile(words)) return null;
  const ours = own.map((o) => all.find((d) => sameDraft(o, d)) ?? o);
  const here: Draft[] = [...ours, ...all.filter((d) => d.runs?.includes(runId) && !ours.some((o) => same(o, d)))];
  const c = draftChoice(words, here, all);
  if (!c || (!wantsEdit(words) && !(c.named && touchesNamed(words)))) return null;
  if (!c.named && here.length === 0) return null;
  if (c.title === null) {
    // 几笔的同名、话里又没说是哪一笔：人就在这一份的任务页上，说的先当是它，旁边留“换一份”（V57 第十一轮界面评审该改 4）
    const mine = c.options.filter((d) => here.some((h) => same(h, d)));
    if (mine.length === 1 && !pointsElsewhere(digitMonths(words), mine[0]!.title)) return { picks: mine.map(brief), sure: true, other: null, others: c.options.filter((d) => d !== mine[0]).map(brief) };
    return { picks: c.options.map(brief), sure: false, other: null };
  }
  const one = c.options.find((d) => d.title === c.title)!;
  const away = here.some((d) => same(d, one)) ? null : (all.find((d) => same(d, one)) ?? null);
  return { picks: [one, ...(c.also ?? [])].map(brief), sure: true, other: away };
}
const same = (a: Draft, b: Draft): boolean => (a.artifact_version_id && b.artifact_version_id ? a.artifact_version_id === b.artifact_version_id : a.title === b.title);
const bareOf = (d: Draft): string => d.title.replace(/ · .*$/, "");
/** 同一个名字、后面缀着各是哪一笔的（“依据与发送前核对-2026年8月货款”“依据与发送前核对-2026年10月货款”）：话里没说哪一笔就先问。 */
const stemOf = (d: Draft): string => /^(.{3,}?)[-—－_（(](?=[^-—－_]*(?:\d|第?[一二三四五六七八九十]+[月期笔]))/.exec(bareOf(d))?.[1] ?? bareOf(d);
const twinOf = (a: Draft, b: Draft): boolean => {
  const [x, y] = [stemOf(a), stemOf(b)];
  if (bareOf(a) === bareOf(b)) return true;
  // 有一份后面缀的是“花材供应货款”，没有月份、笔数，也是同名的一份（第十一轮小项：三份只列了两份）
  const under = (stem: string, own: Draft, d: Draft): boolean => stem !== bareOf(own) && bareOf(d).startsWith(stem) && /^[-—－_（(]/.test(bareOf(d).slice(stem.length));
  return (x !== bareOf(a) && x === y) || under(x, a, b) || under(y, b, a);
};
const severalOf = (m: { fits: readonly (Draft | MatterDraft)[]; sure: boolean }, every: readonly (Draft | MatterDraft)[]): DraftPicked => (m.sure ? { title: m.fits[0]!.title, options: every, also: m.fits.slice(1), named: true } : { title: null, options: m.fits, named: true });
/** 问一句，不是要一份东西：先直接答，要成稿的另点（V56 第八轮界面评审 S7）。 */
const ASKS = /[?？]\s*$|[吗呢么]\s*[。.]?$|多少|能不能|能否|可不可以|可否|是否|是不是|有没有|要不要|该不该|行不行|怎么|如何|哪[些个份条里年天几]|(?:还|都|是|有|缺|差|算|写|叫|说|讲|约定)(?:了)?(?:些)?什么|什么(?:时候|意思|区别|条件|后果|风险|证据)|为什么|为何|几[天年个]|多久|多长/;
const MAKES = /(?:写|起草|草拟|拟|出具?|做|列|生成|整理|制作|形成|准备|弄|给我|来)(?:一下|个|出|好|成)?(?:一?[份张个篇封版]|成|出)|(?:起草|草拟|撰写|制作|出具|生成|整理)|(?:审|审查|审核|审阅|核对|核验|比对|检索|脱敏|归档)(?:一?下|这|该|本|合同|协议)?|Word|WORD|文书|成稿|表格/;
export const asksOnly = (words: string): boolean => {
  const t = words.trim();
  // “逐条列出来”“讲清楚”是怎么答，不是要一份文件
  const how = t.replace(/(?:请|帮我|给我)?(?:逐[条项一个]|分[条点项]|一[条项]一[条项]|都|全部)?(?:地|来)?(?:列|写|讲|说|整理)(?:一下|清楚|明白|出来|给我(?:看|听)?)+/g, "");
  return [...t].length <= 160 && ASKS.test(how) && !MAKES.test(how) && !wantsEdit(t);
};
/** 问的是这份合同能不能签、有什么风险：要的是审查，不是一句话。 */
const REVIEW_ASK = /(?:能不能|可不可以|能|可以|该不该|要不要|敢)签|有(?:没有|什么|哪些)[^，。]{0,4}(?:问题|风险|坑|陷阱)|(?:风险|坑|陷阱)[^，。]{0,4}(?:大不大|在哪|吗)|注意(?:什么|哪些)|对(?:我们|我方)[^，。]{0,3}不利/;
/** 写明了不要文件、在对话里答：不管列清单还是写三行，都当问一句。 */
const NO_FILE = /(?:不用|不要|不需要|不必|无需|别)(?:再|另外|单独|帮我|给我)*(?:出|生成|写成|做成|做|建|保存|改|改动|动|更新)?(?:一?份|个|成)?(?:新的?|单独的?)?(?:文件|文档|文书|稿子|成稿|Word)|只(?:要|用|需)?(?:回答|答|说)(?:一句|一下|我)?|(?:直接|就|只)?(?:在|用)(?:这里|对话|聊天|答复|回复|消息)(?:框|窗口)?(?:里|中)?(?:直接)?(?:回答|答复|回复|答|列|写|说)/i;
/** 去掉“不用出文件”那半句，剩下的还是要一份文书、要改稿子的，照要文件办（“不要出 Word，写一份律师函”）。 */
const A_DOC = /(?:写|起草|草拟|拟|出具?|做)(?:一下|个|好)?一?[份张个篇封][^，。；]{0,10}(?:函|状|书|合同|协议|意见|方案|报告|目录)/;
export const wantsNoFile = (words: string): boolean => {
  const t = words.replace(/\s+/g, "");
  if (!NO_FILE.test(t)) return false;
  const rest = t.replace(new RegExp(NO_FILE.source, "gi"), "");
  return !A_DOC.test(rest) && !wantsEdit(rest);
};
/** 先直接答、要成稿的另点：问一句的都算；问合同怎么约定的也算，问这份合同能不能签的不算（第十一轮界面评审 V9）。 */
export const answerFirst = (words: string, skill?: string | null): boolean => wantsNoFile(words) || asksOnly(words) && (skill !== "contract-review" || !REVIEW_ASK.test(words));
/** 直接答的那一行。 */
export const answerLead = (title: string | null, docs: number): string => `直接答你，不出文件${docs > 0 ? `；读${title ? "上次的" : "本事项的"} ${docs} 份材料` : ""}。`;

/** 追加在律师那句话后面的一行：要改的是哪一份，写死，不让助手猜。 */
type Named = { title: string; version: number };
export const targetLine = (d: Named, also: readonly Named[] = []): string => `${also.length > 0 ? "话里说到的是" : "要改的是"}${[d, ...also].map((x) => `《${x.title}》第 ${x.version} 版`).join("、")}。`;

/** 接着说的一行确认。 */
export const followLead = (title: string, docs: number): string => `接着〈${title}〉往下做，${docs > 0 ? `材料同上次的 ${docs} 份` : "材料用本事项全部"}。`;
export const plainLead = (docs: number): string => `照你写的做，${docs > 0 ? `材料用本事项的 ${docs} 份` : "这个事项还没有材料"}。`;

/** 记录里一轮的状态：做完了不写，只写要律师知道的。 */
export function turnState(t: Pick<Turn, "status">, labels: Readonly<Record<string, string>>): { text: string; tone: "you" | "live" | "part" | "bad" } | null {
  if (t.status === "succeeded" || t.status === "done") return null;
  if (needsYou(t.status)) return { text: labels[t.status] ?? "等你处理", tone: "you" };
  if (LIVE.has(t.status)) return { text: labels[t.status] ?? "进行中", tone: "live" };
  return { text: labels[t.status] ?? t.status, tone: t.status === "partial" ? "part" : "bad" };
}

/** 一轮点回哪里：任务进执行页；按意见修改进那份文书。 */
export const turnHref = (t: Pick<Turn, "kind" | "id" | "files" | "artifact_version_id">, matterId: string): string => (t.kind === "run" ? `/run/${t.id}/${matterId}` : `/doc/${t.files[0]?.artifact_version_id ?? t.artifact_version_id ?? ""}`);

/** 打开这份文书就和指定的那一版逐段对照。 */
export const compareHref = (id: string, from: string): string => `/doc/${id}?from=${from}`;

/** 文书能在成果页打开的进成果页，其余在执行页看。 */
export const fileHref = (f: { artifact_version_id: string; filename: string }, t: Pick<Turn, "kind" | "id">, matterId: string): string => (/\.docx$/i.test(f.filename) ? `/doc/${f.artifact_version_id}` : `/run/${t.id}/${matterId}/${f.artifact_version_id}`);

/** 按天分组：今天、昨天、其余写月日。 */
export function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  const start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86_400_000);
  if (diff === 0) return "今天";
  if (diff === 1) return "昨天";
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1} 月 ${d.getDate()} 日` : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
export function byDay(threads: readonly Thread[], now: Date): { day: string; threads: Thread[] }[] {
  const out: { day: string; threads: Thread[] }[] = [];
  for (const t of threads) {
    const day = dayLabel(t.last_at, now);
    const g = out[out.length - 1];
    if (g?.day === day) g.threads.push(t);
    else out.push({ day, threads: [t] });
  }
  return out;
}
