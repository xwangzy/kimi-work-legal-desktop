/**
 * 只叫名字、只说谁家（“你们要就去问宛青”“晏家给了十八万八”）。
 *
 * 根因（V57 律师第十五～十七轮，三轮都有人名代号惹的错）：全名换了代号，“宛青”照原文发了出去——既漏了半个名字，
 * 模型又看不出它和被告是同一个人，核对清单里写“核实‘宛青’是否即被告”，还把对我方有利的一层证明目的删了。
 * 这里只认本事项已知全名的那几个人。全名靠得住的，别处只叫名字都算（原先要先有一处“去问宛青”，“收条是宛青签的”“给宛青转了三万”
 * 二十个里漏二十个，隐私第十三轮 M2）；“平安”“和平”这类平常词看左右的话，看不出来的列给律师。
 */
import { chineseSegmenter } from "../segmenter.ts";
import { crossesWord } from "../word-bound.ts";
import { AFTER_NOT_NAME, LOOSE_GIVEN, PREP_SURNAMES, SURE_GIVEN } from "./evidence.ts";
import { WORDY_SURNAMES } from "./rosters.ts";
import { ALSO_GIVEN, COMMON_WORDS, GIVEN_CHARS } from "./words.ts";
import { nicknameSurname, surnameOf } from "./nicknames.ts";

/** 全名里的名（两个字的才算：单字名“青”“磊”和平常字分不开）。 */
export function givenOf(full: string): string | null {
  const v = full.trim();
  const s = surnameOf(v);
  if (!s || v.length !== s.length + 2 || nicknameSurname(v) !== null) return null;
  return v.slice(s.length);
}
/** 名字本身就是平常词（“建国”“平安”“志强”）。没有分词词典时一律当平常词，宁可不认。 */
function ordinary(given: string): boolean {
  const s = chineseSegmenter();
  return !s || COMMON_WORDS.has(given) || [...s.segment(given)].length === 1;
}
/** 句首、行首叫人，后面接冒号、逗号。 */
const calledAt = (text: string, start: number, end: number): boolean => /(?:^|[\n。！？!?：:“”"])\s*$/.test(text.slice(Math.max(0, start - 3), start)) && /^\s*[：:，,！!]/.test(text.slice(end, end + 2));

/** 有人这样叫他：“去问宛青”“宛青说”“宛青：”“收条是宛青签的”“给宛青转了三万”。 */
const ASKED = /[问找叫喊跟让替帮陪劝催骂等见怪欠]$/;
const AFTER_CALL = /^(?:$|[\s，,。；;、：:！!？?）)”"]|[说讲去来要把的了吗呢吧啊也都还就在不没他她我你拿给])/;
const TELLS = /^(?:说|讲|问|答|回|让|叫|把|给|跟|找|打电话|发微信|告诉|不肯|不愿|自己|他|她|那)/;
const WITH = /[给和跟与是让由被替帮约陪欠找问]$/;
const DID = /^(?:签[的了字]|写[的了]|转[了账钱过]|打[了钱过]|借[了的走]|收[的了到]|拿[的了走]|[让叫][我他她你]|告诉|说|讲|住|过日子|结婚|离婚|妈|爸|他?[妈爸]|家里|的(?:工资|卡|账|签|电话|微信|老[公婆]|[妈爸钱]|手机|身份证|名字|银行)|哥|姐|叔|姨|嫂|师傅|老师|[一二两三四五六七八九十百千\d][^，。；\n]{0,6}[元块万千])/;
const NOT_CALLED = new Set(["微信", "官网", "电话", "短信", "邮箱", "地址", "成立", "当庭", "载明", "应予", ..."平均 评分 截图 有利 看过 知道 后才 两份 明文 律协 催款 实为 中国 五年 进一 青年".split(" ")]);
function called(text: string, start: number, end: number): boolean {
  const left = text.slice(Math.max(0, start - 4), start);
  const right = text.slice(end, end + 5);
  if (ASKED.test(left) && AFTER_CALL.test(right)) return true;
  if (between(left, right)) return true;
  const edge = left === "" || /[\s，,。；;：:！!？?“"（(]$/.test(left);
  return edge && (/^\s?[：:]/.test(right) || TELLS.test(right) || DID.test(right));
}
/** 两边都说明是一个人：“给宛青转了”“是以宁签的”（“是以”恰好是个词，也不算拆开了词）。 */
function between(left: string, right: string): boolean {
  return WITH.test(left) && DID.test(right);
}

/**
 * 这个全名靠不靠得住。规则自己认出来的可能认错（“左对齐”“云文档”“向锐川”“于微信”）：姓平常也作别的字用的，名得像名字才算；
 * “于、向、但”这几个字几乎总是别的意思，要另外看到有人这样叫过。
 */
const SELDOM_SURNAME = new Set([...PREP_SURNAMES, "但", "由", "从", "和", "对"]);
const ALSO_WORDY = new Set([..."修付左区池温计干归过还时应单解种相项支查"]);
const likeGiven = (g: string): boolean => [...g].every((c) => GIVEN_CHARS.has(c) || ALSO_GIVEN.has(c));
const plainSurname = (s: string): boolean => s.length > 1 || (!WORDY_SURNAMES.has(s) && !ALSO_WORDY.has(s) && !SELDOM_SURNAME.has(s));
function reliable(full: string, given: string): boolean {
  const s = surnameOf(full.trim()) ?? "";
  if (SELDOM_SURNAME.has(s)) return SURE_GIVEN.has(given);
  return plainSurname(s) || likeGiven(given);
}

/** 名字嵌在单位名里（“霜原冷链仓储（云溪）有限公司”“锦瑟模具厂”“宛青公司”）：公司名照原文，不拆。中间夹着“代表、的、到”这类字的是在说人。 */
const ORG_FORM = "(?:有限|股份|集团|公司|厂|店|馆|商行|商贸行|经营部|工作室|事务所|合伙企业|合作社|诊所|医院|学校|幼儿园|银行|保险|基金会)";
const ORG_AFTER = new RegExp(`^(?:[（(][一-龥]{2,6}[）)])?([一-龥]{0,10}?)(?:[（(][一-龥]{2,6}[）)])?${ORG_FORM}`);
const NOT_IN_ORG = /[的到在说和跟把给是去来了让我你他她就也都还要代受任与诉向系为从担入离职拿收付签欠找问及或等告对该本每这那]/;
/** 紧挨着字号的店名（“志明超市”“丽华美容院”）。中间隔着字的不算：“志明开超市”“志明修电器”说的是人。 */
const SHOP_AFTER = /^(?:超市|汽修|汽配|电器|五金|建材|美容院|美容中心|美发中心|物流|快餐|餐厅|饭庄|酒楼|酒家|宾馆|旅馆|大?药房|驾校|茶楼|家具(?!体)|服饰|食品)/;
/** 路名、地名、机关名（“建平县人民法院”“志强路”“立新街道办”）。“路上、乡下、镇上、村里”说的是人在哪儿。 */
const PLACE_AFTER = /^(?:省(?!吃|钱|下|得|了|心|事)|市(?!场|民|面|价|里)|县(?!里|上)|镇(?!上|定|静|里)|乡(?![下亲里])|村(?![里口民干])|路(?![上过边径费途])|街(?![上边])|区(?![别分])|大道|大街|胡同|巷|小区|社区|花园|大厦|广场|新村|新苑|家园|大桥)/;
/** 名是平常词的，后面接着这些就还是那个词（“中华人民共和国”“建设工程”“和平解决”“平安无事”）。 */
const PHRASE_AFTER = /^(?:人民共和国|全国|民族|儿女|书局|文化|传统|工程|单位|项目|用地|施工|规划|部门|标准|资金|解决|协商|谈判|共处|分手|条约|年代|路线|方针|事业|行业|产业|市场|教育|活动|艺术|遗产|用品|传媒|传播|服务|无事|证券|普惠|夜|果|符|健康)/;
/** 后面紧跟店名、地名用字：“志强路”不是人，“若汐县城有套房”是人。看不准，问一声（隐私第十五轮 S2：原来不换也不提示）。 */
const nearPlace = (text: string, end: number): boolean => ((a) => SHOP_AFTER.test(a) || PLACE_AFTER.test(a))(text.slice(end, end + 8));
const FULL_ORG = /^[^，。；、：:\n]{0,14}?(?:有限|股份|集团|事务所|合作社|委员会|银行|医院|学校|大学)/;
const inOrg = (text: string, end: number): boolean => {
  const after = text.slice(end, end + 32);
  const m = ORG_AFTER.exec(after);
  return !!m && !NOT_IN_ORG.test(m[1]!);
};

export interface GivenHit {
  start: number;
  end: number;
  value: string;
}
/**
 * 文字里只叫名字的地方。hits：换代号的；maybe：同名、拿不准是不是这个人的，开始前请律师看一眼（隐私第十三轮 M2）。
 * sure：律师登记过的，或者表里已经有这个写法的，不用再找证据。fulls：本事项已知的全名；text 里已经换过代号的位置应已遮盖。
 * vouched：律师看过、说“是姓名”的名（“平安”）：单位名、地名、别的词里的以外都换，不再问他。
 */
export function findGivenNames(text: string, fulls: Iterable<string>, sure: ReadonlySet<string> = new Set(), vouched: ReadonlySet<string> = new Set()): { hits: GivenHit[]; maybe: (GivenHit & { full: string })[] } {
  const hits: GivenHit[] = [];
  const maybe: (GivenHit & { full: string })[] = [];
  const done = new Set<string>();
  // 同一个名有登记过的、也有规则认出来的，按登记过的那一位算
  for (const f of [...fulls].sort((a, b) => Number(sure.has(b)) - Number(sure.has(a)))) {
    const g = givenOf(f);
    if (!g || done.has(g) || !text.includes(g)) continue;
    const told = vouched.has(g);
    const listed = told || sure.has(f);
    done.add(g);
    if (!listed && NOT_CALLED.has(g)) continue;
    // 名里一个常见的名字用字都没有的，不往外派生
    const trust = listed || ([...g].some((c) => GIVEN_CHARS.has(c) || ALSO_GIVEN.has(c)) && reliable(f, g));
    // “建国、志强”几乎只作名字用；“平安、文化”这类要看左右的话
    const word = ordinary(g) && !SURE_GIVEN.has(g);
    if (word && !trust) continue;
    const nameLike = likeGiven(g) || LOOSE_GIVEN.has(g);
    // 全名多半就是认错的（“元抵销”“应开具”）：不拿去问律师
    const worth = trust || likeGiven(g) || plainSurname(surnameOf(f.trim()) ?? "") || [...g].some((c) => GIVEN_CHARS.has(c));
    const s = surnameOf(f.trim()) ?? "";
    const at: { s: number; e: number; said: boolean; cut: boolean }[] = [];
    let firm = false;
    for (let i = text.indexOf(g); i >= 0; i = text.indexOf(g, i + 2)) {
      const e = i + 2;
      if (inOrg(text, e)) {
        firm = true;
        // “若汐食品厂上班”“宛青五金店”：是人名还是字号分不清，少见的名列出来问；写着“有限公司、事务所”全称的就是单位，不问
        if (!told && worth && !ordinary(g) && !FULL_ORG.test(text.slice(e, e + 20))) maybe.push({ start: i, end: e, value: g, full: f });
      }
      // 他说过“是姓名”、又不是平常词的（“宛青”）照换；“建平县、志强路”仍照原文
      else if (nearPlace(text, e) && !(told && !ordinary(g))) {
        if (ordinary(g)) firm = true;
        if (!told && worth && !word) maybe.push({ start: i, end: e, value: g, full: f });
      }
      // “建国以后”“国庆节”“平安保险”：说的是年代、节日、单位
      else if (ordinary(g) && (AFTER_NOT_NAME.test(text.slice(e, e + 4)) || PHRASE_AFTER.test(text.slice(e, e + 5)))) continue;
      else {
        const said = called(text, i, e) || calledAt(text, i, e);
        // “问宛青去”“子公|司”：左右的字和它各成一词的，不当名字；两边都在说人的除外
        // 前面正好是他的姓：整个姓名一起换，别只换后两个字
        const from = trust && s && text.slice(i - s.length, i) === s ? i - s.length : i;
        const cut = (told || !word) && from === i && crossesWord(text, i, e, "both") && !(trust && said && between(text.slice(Math.max(0, i - 4), i), text.slice(e, e + 5)));
        at.push({ s: from, e, said, cut });
      }
    }
    // 单位也用这两个字作字号的，光写两个字分不清说谁：一处一处看
    const all = told || (!word && (listed || (!firm && (trust || at.some((x) => x.said && !x.cut && likeGiven(g))))));
    for (const x of at) {
      const hit = { start: x.s, end: x.e, value: text.slice(x.s, x.e) };
      if (!x.cut && (all || (x.said && (listed || (trust && likeGiven(g)))))) hits.push(hit);
      else if (told) continue;
      else if (x.cut ? trust : word ? listed || nameLike : worth || x.said) maybe.push({ ...hit, full: f });
    }
  }
  return { hits, maybe };
}

/** “晏家”这种：说的是一家人，不是一个人。others：本事项其余自然人的写法。 */
export function familyOf(value: string, others: Iterable<string>): string | null {
  const v = value.trim();
  if (!/^[一-龥]{1,2}家$/.test(v)) return null;
  const s = v.slice(0, -1);
  for (const o of others) if (o.trim() !== v && surnameOf(o) === s) return s;
  return null;
}
