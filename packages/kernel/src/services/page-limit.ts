/**
 * 律师按页说的篇幅（V57 D-696）：“两页以内”“不超过 3 页”。
 *
 * 助手自己数不出页数：真实任务里要求三页以内，交出来四页，答复里也没有提。电脑上装着和“版面”同一套的排版引擎，
 * 写完一份 Word 就排一遍、数实际页数，超了随工具结果告诉助手。只看律师说得明确的一个上限；说了几个不同的、说的是材料页码的，不猜。
 */
import type { OfficeEngine } from "./office-engine.ts";
import { isForClient, MAIN_OUTBOUND } from "./outbound.ts";

const NUM = "([一二两三四五六七八九十]{1,3}|\\d{1,3})";
const BEFORE = new RegExp(`(?:(?<![不有时期年权局上下])限(?:在|于)?|控制在|不超过|不要超过|不得超过|别超过|不多于|最多|至多|压缩到|压到|缩到)\\s*${NUM}\\s*(?:页|张纸|张\\s*A4)`, "g");
const AFTER = new RegExp(`(?<![第前后每\\d一二两三四五六七八九十]\\s*)${NUM}\\s*(?:页|张纸|张\\s*A4)(?:纸)?\\s*(?:以内|之内|内(?!部))`, "g");
const DIGIT: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const toNumber = (s: string): number => {
  if (/^\d+$/.test(s)) return Number(s);
  const [a, b] = s.split("十");
  return b === undefined ? (DIGIT[a!] ?? 0) : (a ? (DIGIT[a] ?? 0) : 1) * 10 + (b ? (DIGIT[b] ?? 0) : 0);
};

/**
 * “写一页纸”“出两页纸的说明”：按这么多页交。说材料的不算——“写了一张纸条承认欠款”“只给出两页纸的合同”“双方就写了一页纸”“对方出具一页纸的说明”
 * （架构第五轮 B1：这几句会让起诉状必须压到一页）。
 */
const PAPER = new RegExp(`(?<![给拿交提])(?<!(?:对方|被告|原告|申请人|[他她]们?|双方)[^，。；]{0,4})(?:写|出|做|起草|整理|归纳|准备)(?![了过的])[^，。；、了过\\d一二两三四五六七八九十]{0,8}${NUM}\\s*(?:页纸|张\\s*A4\\s*纸?)(?![条片])(?!的(?!说明|摘要|汇报|报告|备忘录|意见|纪要|总结|小结|提纲|函|信))`, "g");

/** “另外写一页内部意见给某董”“再写一页给某总的意见”“另写一页说明给他”：页数后面跟着要写的是什么（律师第十轮：两案都没认出，交出来是 2 页、3 页）。 */
const NOTE = "意见|说明|摘要|汇报|报告|备忘录?|纪要|总结|小结|提纲|答复";
const SHEET = new RegExp(`(?<![给拿交提])(?<!(?:对方|被告|原告|申请人|[他她]们?|双方)[^，。；]{0,4})(?:写|出|做|起草|整理|归纳|准备|附)(?![了过的])[^，。；、了过\\d一二两三四五六七八九十]{0,8}(?<!第\\s*)${NUM}\\s*页(?!纸|码|以内|之内|内(?!部))(?=[^，。；：:]{0,14}?(${NOTE}))`, "g");

/** “另给某人一页纸：现在退不退得了……”“再给老板两页纸”：没有“写”字，说的也是要交的东西（退伙案：没认出来，交了两页，谁也没提）。
 * “给老板的说明现在是两页，压到一页”说的是现在几页，不是要几页（架构第十九轮 N3）；只看紧挨着页数的那几个字是不是在说现状，
 * “给老板的说明两页”“再给共有人两页纸”照样是要求（第二十轮 N2：一概排除，最平常的说法也认不出了）。 */
const GIVE = new RegExp(`(?:^|[，。；：\\n]|另外?|再|还要?|并|也|请)给([^，。；：、\\n了过\\d一二两三四五六七八九十]{1,18})${NUM}\\s*(?:页纸|页(?!码|以内|之内|内|的(?!说明|摘要|汇报|意见))|张纸)(?![条片])`, "g");
const AS_IT_IS = /现在|目前|眼下|这会儿|原来|原先|本来|(?:排|写|打印?|交|算|做)(?:出来|下来)|(?:已经?|是|有|共|占|排|超出?|多出?)$/;
const given = (goal: string): { pages: number; at: number }[] =>
  [...goal.matchAll(GIVE)].filter((m) => !AS_IT_IS.test(m[1]!)).map((m) => ({ pages: toNumber(m[2]!), at: m.index + m[0].lastIndexOf(m[2]!) }));

/** “给老板的说明，一页纸讲清楚”：页数跟在逗号后面开头。 */
const TOLD = new RegExp(`(?<=(?:${NOTE}|函|信)[，,]\\s*)${NUM}\\s*(?:页纸|张纸)(?=[讲说写列就够])`, "g");

/** 委托里说得明确的页数上限：几页、出现在第几个字、要写的是什么（“写一页某某”才有）。 */
function limitsIn(goal: string): { pages: number; at: number; note?: string }[] {
  return [...goal.matchAll(BEFORE), ...goal.matchAll(AFTER), ...goal.matchAll(PAPER), ...goal.matchAll(SHEET), ...goal.matchAll(TOLD)].map((m): { pages: number; at: number; note?: string } => ({ pages: toNumber(m[1]!), at: m.index, ...(m[2] ? { note: m[2] } : {}) })).concat(given(goal)).filter((x) => x.pages > 0);
}

/** “写一页某某”说的是哪一份：给人看的短文，不是对外文书，也不是起草说明、复核意见。名字对不上时，只剩一份给人看的才认。 */
const noteFile = (note: string, word: readonly string[]): string | undefined => {
  const free = word.filter((f) => !MAIN_OUTBOUND(f) && !/起草说明|复核意见|核对|修订|对照|证据/.test(f));
  const same = free.filter((f) => nameOf(note).test(f));
  const any = same.length > 0 ? same : free.filter((f) => new RegExp(`${NOTE}|致`).test(f));
  return any.length === 1 ? any[0] : undefined;
};

const TO_WHOM = /(?:给|为|向)([^，。；：、\n给为向]{1,12}?)(?:另外|单独|[再另也])*\s*$/;
/** 委托人以外的人：名字对不上，就不能拿写给委托人的那份顶上（“给法官两页纸就行”认成了《致某某的说明》）。 */
const OUTSIDER = /法官|法院|法庭|仲裁|检察|审判|合议庭|对方|对手|被告|原告|投资人|投资方|监管|主管|评审/;
/** 称呼前面的职务：“给总经理裴以宁一页纸”说的就是《给裴以宁的说明》；“客户的老板”连着两层，都去掉。 */
const POST = /^(?:我们?|咱们?|他们?)?(?:(?:公司)?(?:的|那边)?(?:总经理|副总经理|董事长|执行董事|法定代表人|法人代表|负责人|老板|总监|经理|当事人|委托人|客户))+/;
/** 名字后面的称呼。 */
const CALL = /(?:副?总经理|董事长|副总|总监|经理|主任|书记|律师|老师|先生|女士|小姐|总|董|工)$/;
/** 说的就是委托人这一边、没有点名字的：“再给老板一页纸”。 */
const OUR_SIDE = /^(?:我们?|咱们?|他们?|她们?)?(?:公司|单位)?(?:的)?(?:公司|管理层|领导|对接人|家里人?|家属|本人|自己|他|她)?$/;
/** 这份是写给谁的：“给裴以宁的说明”“一页纸-给对方的回函要点”。 */
const addressee = (f: string): string => /(?:给|致)([^的.（()）\-—_]{1,14})/.exec(f)?.[1]?.trim() ?? "";
/** 给某人看的是哪一份：名字里写着他的；写给别人的那份不拿来顶（架构第二十三轮：“再给某乙一页纸”，压到了《给某甲的说明》头上）；没有写着他的，叫“一页纸”的那份，或者只剩一份给人看的短文。尽调报告、意见书、听取意见的方案不是短文，认不出就说认不出（架构第十九轮 S7）。 */
const whomFile = (who: string, word: readonly string[]): string | undefined => {
  const free = word.filter((f) => !MAIN_OUTBOUND(f) && !/起草说明|复核意见|核对|修订|对照|证据/.test(f));
  const name = who.trim().replace(POST, "").trim();
  // “裴以宁先生”“裴总经理”“老裴”“我们裴总”“裴总和财务”：称呼去掉再比（架构第二十四轮）
  const called = name.replace(/(?<=[\u4e00-\u9fff]{2})[和与及跟、].*$/, "").replace(/^(?:我们?|咱们?)(?=[\u4e00-\u9fff]{2})/, "");
  const bare = called.replace(CALL, "").replace(/^[老小](?=[\u4e00-\u9fff]$)/, "");
  const sur = bare !== "" && bare !== called ? bare : undefined;
  const his = free.filter((f) => f.includes(who.trim()) || [name, called, bare].some((x) => x.length >= 2 && f.includes(x)) || (sur !== undefined && addressee(f).startsWith(sur)));
  const ours = OUR_SIDE.test(name);
  const notes = OUTSIDER.test(who) ? [] : free.filter((f) => (ours ? !OUTSIDER.test(addressee(f)) : addressee(f) === "")).filter((f) => !/意见书|(?:听取|征求)意见|(?:尽职?调查?|尽调|审查|评估|分析|检索|研究)[^.]{0,4}报告/.test(f) && new RegExp(`${NOTE}|致|给|一页|信`).test(f));
  const sheet = notes.filter((f) => /一页/.test(f));
  const any = his.length > 0 ? his : sheet.length > 0 ? sheet : notes;
  return any.length === 1 ? any[0] : undefined;
};

/** 律师要求的页数上限；没说、说得不止一个的返回 null。 */
export function pageLimitOf(goal: string): number | null {
  const found = new Set(limitsIn(goal).map((x) => x.pages));
  return found.size === 1 ? [...found][0]! : null;
}

/** 主要的文书；“说明对方违约的经过”里的“说明”是动词，不算文件名。 */
const MAIN_KIND = /答辩(?:状|书|意见)|起诉状|上诉状|申请书|申辩书|代理(?:词|意见)|备忘录|(?:法律|审查|咨询)意见(?!书)|意见书|律师函|催告函|催款函|回函|复函|方案|报告|(?:情况|书面|补充)说明(?!了)|纪要|汇报|函|一页纸|信(?!息)|正文/g;
/** 随附的小件：说的是它，就只核它，对不上名字的也不拿主文书顶。 */
const SIDE_KIND = /证据目录|证据清单|附件清单|材料清单|对照表|核对表|摘要|附件|附表|目录|清单|提纲/g;
/** 同一样东西的几种叫法：文件名和律师说的常常差几个字。 */
/** “给某总写一份说明，不超过两页”：说的是前半句刚说的那份短文，页数跟在逗号后面（回租合同案：没认出来，四页的说明答复报成“两页内”）。 */
const JUST_SAID = new RegExp(`(?:写|出|做|附|拟|起草|准备|整理)[^，。；：、\\n]{0,14}?[份封篇个][^，。；：、\\n]{0,8}?(${NOTE})(?:给[^，。；：、\\n]{1,12})?[，,（(]?(?!全文|正文|通篇|总共|合计)[^，。；：\\n]{0,6}$`);
const nameOf = (k: string): RegExp =>
  k === "一页纸" ? /一页|汇报|管理层|老板|致/ : /^答辩/.test(k) ? /答辩/ : /^代理/.test(k) ? /代理/ : /意见/.test(k) ? /意见/ : /函$|^信$/.test(k) ? /函|信/ : new RegExp(k);

/**
 * 页数上限说的是哪一份（V57 架构复评 A4、B1）：“起草尽调报告，另附一页以内的摘要”说的是摘要，压到报告头上会逼着助手删正文。
 * 看同一句里离页数最近的文件：说的是随附的小件，只核那一件；说的是主要文书，核名字对得上的，对不上而只有一份 Word 的就核它。
 * 说了页数却认不出是哪一份的，filename 为 null——由调用的一方写明没有核，不能不出声。没说页数的返回 null。
 */
export function pageLimitTarget(goal: string, filenames: readonly string[]): { filename: string; limit: number } | { filename: null; limit: number } | null {
  const word = filenames.filter((f) => /\.docx$/i.test(f));
  const limits = limitsIn(goal);
  if (word.length === 0 || limits.length === 0) return null;
  const hit = new Map<string, Set<number>>();
  for (const { pages, at, note } of limits) {
    if (note) {
      const file = noteFile(note, word);
      if (file) hit.set(file, (hit.get(file) ?? new Set()).add(pages));
      continue;
    }
    const from = Math.max(...["。", "；", "\n", "！", "？"].map((c) => goal.lastIndexOf(c, at))) + 1;
    // 页数后面只看到最近的一个逗号：“控制在三页以内，证据目录另附”说的不是目录
    const stop = goal.slice(at).search(/[，。；\n！？]/);
    const s = goal.slice(from, stop < 0 ? undefined : at + stop);
    const seen = (re: RegExp, side: boolean) => [...s.matchAll(re)].map((m) => ({ k: m[0], side, at: m.index, far: m.index < at - from ? at - from - m.index : (m.index - (at - from)) * 2 }));
    const side = seen(SIDE_KIND, true);
    const kinds = [...side, ...seen(MAIN_KIND, false).filter((x) => !side.some((y) => x.at >= y.at && x.at < y.at + y.k.length))].sort((x, y) => x.far - y.far);
    // “一页以内的摘要”：后面跟着“的”，说的就是它
    const own = /^[^，。；、的]{1,14}的[^，。；、]{0,6}/.exec(goal.slice(at));
    const named = own ? kinds.find((x) => x.k !== "一页纸" && x.at >= at - from && x.at < at - from + own[0].length + 6) : undefined;
    const near = named ?? kinds.find((x) => x.k !== "正文" || kinds.length === 1) ?? kinds[0];
    // “给滕总写一份不超过两页的说明”：页数后面跟着“的说明”，说的是给人看的那份短文（门店租赁案：没认出来，交了三页，答复写“两页”）
    const its = near?.side ? null : new RegExp(`^[^，。；：、\\n]{1,16}?的[^，。；：、\\n]{0,10}?(${NOTE})`).exec(goal.slice(at));
    const said = near?.side || named ? null : JUST_SAID.exec(goal.slice(from, at));
    const short = its ? noteFile(its[1]!, word) : said ? noteFile(said[1]!, word) : undefined;
    // “给老板的说明现在是两页，压到一页”：说的是同一句前面点了名的那一份
    const whose = near?.side || its ? null : [...goal.slice(from, at).matchAll(new RegExp(`(?:给|致)([^，。；：、\\n给致的]{1,14})的(?:${NOTE}|信|那[份封篇])`, "g"))].at(-1);
    // 名字和页数之间又说到别的文件、或者说的是几份合起来的，页数不是这份说明的（架构第二十轮 N2：“给老板的说明写清楚利弊，合同三页以内”）
    const between = whose ? goal.slice(from, at).slice(whose.index + whose[0].length) : "";
    const together = /全部|所有|合起来|加起来|合计|几份|各份|每份|(?:文件|材料|文书)[^，。；]{0,4}$/.test(between);
    const another = /合同|协议/.exec(between)?.[0];
    if (together || another) {
      const f = together ? undefined : word.find((x) => x.includes(another!));
      if (f) hit.set(f, (hit.get(f) ?? new Set()).add(pages));
      continue;
    }
    const theirs = whose && !new RegExp(MAIN_KIND.source).test(between) ? whomFile(whose[1]!, word) : undefined;
    if (theirs) {
      hit.set(theirs, (hit.get(theirs) ?? new Set()).add(pages));
      continue;
    }
    // “再给权知夏写一页纸：能不能上线……”：后面没有写是什么文件，说的是给这个人看的那一份（真实任务：没认出来，交了两页，答复写“一页”）
    const whom = near?.side || named || its || said ? null : TO_WHOM.exec(goal.slice(from, at));
    if (whom && /^(?:写|出|做|起草|整理|归纳|准备|\d|[一二两三四五六七八九十])[^函状书词]{0,14}$/.test(goal.slice(at, at + 14).split(/[，。；：:]/)[0]!)) {
      const f = whomFile(whom[1]!, word);
      if (f) hit.set(f, (hit.get(f) ?? new Set()).add(pages));
      continue;
    }
    const file = short ?? (near?.side
      ? word.find((f) => f.includes(near.k))
      : near?.k === "正文"
        ? word[0]
        : kinds.filter((x) => !x.side).flatMap((x) => word.filter((f) => nameOf(x.k).test(f) && !new RegExp(SIDE_KIND.source).test(f)).slice(0, 1))[0] ?? (word.length === 1 ? word[0] : undefined));
    if (file) hit.set(file, (hit.get(file) ?? new Set()).add(pages));
  }
  // 主文书排在前面；同一份说了两个数的不猜
  for (const f of word) if (hit.get(f)?.size === 1) return { filename: f, limit: [...hit.get(f)!][0]! };
  return { filename: null, limit: limits[0]!.pages };
}

/**
 * 给委托人本人看的说明，律师没说几页时也有个数（V57 第十二轮律师评审：五件里三件 8～12 页，当事人翻到第二页就不看了）。
 * 四页以内不提；超过六页的必须压。法律意见书、尽调报告本来就长，不在内。
 */
export const CLIENT_PAGES = 4;
export const CLIENT_PAGES_MAX = 6;
/** 给客户的审查意见书（V57 产品负责人评审：两页的合同，意见书写了 19 页，客户不会读）：五页以内，逐条细节放《问题清单》 */
export const CLIENT_REVIEW_PAGES = 5;
export const CLIENT_REVIEW_PAGES_MAX = 8;
export const isClientReview = (filename: string): boolean => /\.docx$/i.test(filename) && /审查意见/.test(filename) && /[致给](?:客户|委托人)/.test(filename);
/** 写给本人看的：当事人自己、老板。给公司、董事会、法务部的不算。 */
const PERSON = /(?:给|让)[^，。；\n]{0,10}(?:本人|老板|[他她](?!们|公司))|向[^，。；\n]{0,10}(?:本人|老板|[他她](?!们|公司))[^，。；\n]{0,4}(?:说明|解释|汇报|交代|讲)|(?:给|致)[^，。；\n]{1,8}(?:总(?!监|部|公司|局|行|会|工会)|董(?!事)|先生|女士|老板|大姐|大哥|师傅)(?![^，。；\n]{0,6}(?:公司|会|办公室))|(?:给|致)〔自然人·[^〕]*〕|给(?!公司|客户|法务|业务|董事|对方|法院|法庭)[一-龥]{2,3}看的|[他她](?:能)?(?:看得|听得|读得)懂|看得懂|听得懂|大白话|不懂法/;
const ORG = /(?:致|给)[^.的（(\-—]{0,16}(?:董事会|股东会|监事会|管理层|法务|公司|集团|银行|中心|委员会|部(?!长|落))/;
/** 律师说了不限长短、写详细点的：不套四页。 */
const ROOMY = /[\d一二两三四五六七八九十]+\s*(?:来|多)?页(?:也(?:可以|行|没关系)|都(?:可以|行))|(?:不限|不管|不用管|不必管|不拘|不用控制|不必控制)[^，。；\n]{0,4}(?:页数|篇幅|长短|字数)|(?:页数|篇幅|长短|字数)[^，。；\n]{0,4}(?:不限|不管|不拘|无所谓|不用控制)|(?:越详细越好|(?:写|说|讲)得?(?:详细|细|长|全)(?:一)?(?:点|些)|长(?:一)?点没关系|展开(?:来)?写)/;
/** 委托里说了这份答复写给公司、部门的：有人“看得懂”也不套四页。 */
const TO_ORG = /(?:给|致)[^，。；\n的]{0,10}(?:董事会|股东会|监事会|管理层|法务|总部|总监|经理|集团|(?:业务|财务|人事|采购|合规)部|办公室|委员会|(?:本|贵)?公司(?!老板|的?[^，。；\n]{1,3}总))/;
const NOTE_WORD = /说明|答复|意见|汇报|一封信|给[他她]/;
/**
 * 哪几份按四页管（架构第十五轮 K3：给公司法务部的顾问答复写了 9 页，写完就被叫压到四页，和方法里“依据、相反意见都要写”打架）。
 * goal 是律师的委托原话。名字里写着给谁、致谁的说明算；叫“顾问答复”的，委托里说了写给本人、老板看才算；写给公司、董事会的不算；
 * 律师说了“不限页数”“写详细点”的不管；说了“两页左右”的照他说的数（clientPages）。
 */
export function clientNotes(filenames: readonly string[], goal: string): string[] {
  const parts = goal.split(/[。；;\n！!？?]/);
  const roomy = parts.some((x) => ROOMY.test(x) && (NOTE_WORD.test(x) || !OTHER_PART.test(x)));
  if (roomy) return [];
  return filenames.filter((f) => /\.docx$/i.test(f) && (isClientReview(f) || isForClient(f)) && (isClientReview(f) || !/意见书|法律意见|尽(?:职)?调|审查(?:意见|报告)/.test(f)) && !ORG.test(f) && (!/顾问答复|咨询答复|法律(?:建议|分析)/.test(f) || /(?:给|致)[^.]{1,20}/.test(f) || (PERSON.test(goal) && !TO_ORG.test(goal))));
}
/** 说的是别的文件、或者文件里的一部分（“证据部分写细一点”） */
const OTHER_PART = /状|书|代理词|辩护词|函|合同|协议|方案|报告|目录|清单|证据|部分|那[段条]|第[\d一二三四五六七八九十]+[条项段]/;
const ABOUT = new RegExp(`(?:大概|大约|差不多|约莫?|写个|写)\\s*${NUM}\\s*(?:来|多)?(?:页|张纸)|(?<![第前后每])${NUM}\\s*(?:来|多)?(?:页|张纸)(?:纸)?\\s*(?:左右|上下|就(?:行|够|好|可以)|即可)`);
/** 页数说的是手头的材料、别人写的东西，不是要写的说明 */
const THEIRS = /材料|案卷|卷宗|对方|录音|记录|流水|来的|寄来|收到|原来|原稿/;
/**
 * 给本人看的说明写到几页就提醒（fine）、超过几页必须压（max）。律师说了“两页左右”的按他说的数，多出一页不提
 * （架构第十六轮 M1：说了两页左右、交出来 9 页，反而比没说页数更松，什么都不提）。
 */
export function clientPages(goal: string, filename = ""): { fine: number; max: number } {
  for (const x of goal.split(/[。；;\n！!？?]/)) {
    // 页数要和“说明”挨着：同一小句里，或者跟在它后面（“写一份说明，大概两页”）；“起诉状十页左右，另写一份说明”说的不是说明（架构第十七轮 S5）
    let noted = !/[，,]/.test(x.trim());
    for (const c of x.split(/[，,]/)) {
      const m = ABOUT.exec(c);
      const n = m && !OTHER_PART.test(c) && !THEIRS.test(c) && (noted || NOTE_WORD.test(c)) ? toNumber(m[1] ?? m[2]!) : 0;
      if (n > 0) return { fine: n + 1, max: n + 2 };
      noted = NOTE_WORD.test(c) && !THEIRS.test(c) ? true : OTHER_PART.test(c) ? false : noted;
    }
  }
  return isClientReview(filename) ? { fine: CLIENT_REVIEW_PAGES, max: CLIENT_REVIEW_PAGES_MAX } : { fine: CLIENT_PAGES, max: CLIENT_PAGES_MAX };
}

/** 排版引擎出的 PDF 有几页（页对象不压缩，直接数）。 */
export const pdfPageCount = (pdf: Buffer): number => pdf.toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;

/** 这份 Word 排出来几页；引擎不在、排不出来的返回 null，不编一个数。 */
export async function docxPages(engine: Pick<OfficeEngine, "available" | "convert"> | undefined, bytes: Buffer): Promise<number | null> {
  if (!engine?.available) return null;
  try {
    return pdfPageCount((await engine.convert({ from: bytes, fromExt: "docx", to: "pdf", title: "页数" })).bytes) || null;
  } catch {
    return null;
  }
}

export function pagesNote(limit: number, pages: number): { pages: number; limit: number; over: number; note: string } {
  const over = Math.max(0, pages - limit);
  return {
    pages,
    limit,
    over,
    note: over > 0
      ? `排出来实际 ${pages} 页，律师要的是 ${limit} 页以内。必须压到 ${limit} 页：先删重复的话、可有可无的背景、与别的文件重复的部分（来源目录、附表里已有的表、处理过程），再把并列情形收成一张表、把短段并起来；放不下的明细另存成附件，正文写一句“见附件”。依据、事实、请求和落款留在正文，不把话写成电报体。改完会重新数。`
      : `排出来实际 ${pages} 页，在律师要的 ${limit} 页以内。`,
  };
}
