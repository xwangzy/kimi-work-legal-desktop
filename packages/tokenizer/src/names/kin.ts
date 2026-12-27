/** 亲属称谓后面的姓名。 */
import { surnameAt } from "../surnames.ts";
import { CJK, NOT_GIVEN, STOP, NAME_OK, COMMON_WORDS, ROLE_CUES, PARTY_LABELS, GIVEN_CHARS, ALSO_GIVEN } from "./words.ts";
import { spansEnd, wordAt } from "../word-bound.ts";
import { ROLE_WORDS_AFTER } from "../role-words.ts";
import { NOT_NAME_TAIL, JOB_TAIL } from "./headers.ts";
import { TITLES } from "./nicknames.ts";
import { nameish, PURE_SURNAMES, stillLooksLikeName } from "./evidence.ts";
import { readSpaced } from "./read.ts";
import { WORDY_SURNAMES } from "./rosters.ts";

/** 亲属、夫妻、同学这类关系称呼（“李岚是李烨的姐姐”“我爱人王敏”）。 */
const KIN =
  "(?:姐姐|大姐|二姐|姐夫|哥哥|大哥|二哥|弟弟|弟媳|妹妹|妹夫|父亲|母亲|爸爸|妈妈|妻子|太太|爱人|老婆|丈夫|老公|配偶|前妻|前夫|未婚妻|未婚夫|男友|女友|男朋友|女朋友|儿子|女儿|儿媳|女婿|孙子|孙女|外孙女?|爷爷|奶奶|外公|外婆|(?:外祖|祖|岳|继|养)父(?!母)|(?:外祖|祖|岳|继|养)母|姥姥|姥爷|公公|婆婆|舅舅|舅妈|叔叔|伯父|伯母|姑姑|姑父|姨妈|姨父|侄子|侄女|外甥女?|堂兄|堂弟|堂姐|堂妹|表兄|表哥|表弟|表姐|表妹|小舅子|妻弟|妻兄|妻妹|连襟|妯娌|战友|老乡)";
const KIN_PAIR = "(?:夫妻|夫妇|兄弟|姐妹|兄妹|姐弟|父子|父女|母子|母女|叔侄|翁婿|婆媳|亲戚|同学|战友|男女朋友|恋人)";
/** 关系称呼前后的一个姓名：姓氏打头、两到四个字、不是平常的词。 */
function kinName(v: string, sure = false): string | null {
  const n = surnameAt(v, 0);
  const given = v.slice(n);
  if (n === 0 || given.length < 1 || given.length > 2 || v.length < 2) return null;
  if (![...given].every((c) => CJK.test(c) && !NOT_GIVEN.has(c)) || NOT_NAME_TAIL.has(given.at(-1)!) || JOB_TAIL.has(given.at(-1)!)) return null;
  if ([...given].some((c) => STOP.has(c) && !NAME_OK.has(c) && !(sure && /[可以]/.test(c) && given.length === 2)) || COMMON_WORDS.has(v.slice(0, 2)) || COMMON_WORDS.has(given)) return null;
  // “原股东配偶”是职务，“郎总儿子”是称呼（称呼另有一条规则）
  if (ROLE_CUES.includes(given) || TITLES.includes(given) || /[总董工哥姐]$/.test(v)) return null;
  return stillLooksLikeName(v) && !PARTY_LABELS.has(v) ? v : null;
}
/**
 * 关系写法里的姓名（V56 新案 p2 顺带查出）：介绍家属、熟人时常常没有职务、也没有称谓，“（李岚是李烨的姐姐，现任采购部经理。）”整句两个真名都没换。
 * 只在关系称呼写明的地方读：谁是谁的某某、谁的某某、某某某人、两个人是夫妻。
 */
export function kinNames(text: string, out: Set<string>): void {
  const add = (v: string | undefined): void => void (v && ((n) => n && out.add(n))(kinName(v)));
  const LEFT = "(?<![一-龥〔·])(?:其中|而且|但是|由于|因为|而|但|因|查明)?";
  // “李岚是李烨的姐姐”“孙立系被告吴强之兄”“许佳与被告系夫妻关系”
  for (const m of text.matchAll(new RegExp(`${LEFT}([一-龥]{2,4}?)(?:也|就)?(?:是|系|为)(?=[^，。；：:\\n]{0,24}?(?:${KIN}|[的之](?:兄|弟|姐|妹|父|母|夫|妻|子|女)(?![一-龥])))`, "g"))) add(m[1]);
  for (const m of text.matchAll(new RegExp(`${LEFT}([一-龥]{2,4}?)(?:与|和|跟|、|及)([^，。；、：:\\n]{1,12}?)(?:二人|两人|双方)?(?:是|系|为)(?:亲|表|堂|大学|高中|初中|小学|多年)?${KIN_PAIR}`, "g"))) (add(m[1]), add(m[2]));
  // “李烨的姐姐”“章程妻弟”：称呼前面那一个
  for (const m of text.matchAll(new RegExp(`(?:(?<![一-龥〔·])|(?<=是|系|为|由|与|和|跟|找|给|向|及|让))([一-龥]{2,4}?)的?(?=${KIN})`, "g"))) add(m[1]);
  // “我爱人王敏”“章程妻弟胡博”“他儿子何亮”：称呼后面那一个，右边要收得住
  for (const m of text.matchAll(new RegExp(`${KIN}(?:名叫|叫|姓名)?([一-龥]{2,5})`, "g"))) {
    const at = m.index! + m[0].length - m[1]!.length;
    const n = surnameAt(text, at);
    if (n === 0) continue;
    for (const g of [2, 1]) {
      const v = text.slice(at, at + n + g);
      const after = text.slice(at + n + g, at + n + g + 3);
      if (kinName(v) && (after === "" || !CJK.test(after[0]!) || KIN_THEN.test(after))) {
        out.add(v);
        break;
      }
    }
  }
}
/**
 * 离婚、抚养、继承案里孩子和被扶养人的姓名（隐私第九轮 P1：“生育一子某某”“婚生女某某随被告生活”“被扶养人某某”都是真名原样发出）。
 * 称呼后面紧跟着的两到四个字形如姓名、右边收得住才认；“孩子、儿子、抚养、探望”后面也常接别的话，姓氏要是平常不作别的字用的，或者名字像名字。
 */
const CHILD_SURE = /(?:非?婚生(?:之)?(?:子|女|儿子|女儿)|(?:生育|育有|生有|生下|产下|诞下|收养|领养|(?<![先学医发产新人])生)了?(?:有)?(?:[一两二三1-3]|长|次)?[个名位]?(?:儿子|女儿|男孩|女孩|男婴|女婴|孩子|子|女)|(?:取|起)名[为叫]?|名[叫为]|独生?[子女]|继[子女父母]|养[子女父母]|被(?:扶养|抚养|赡养|监护|继承)人|(?<!被)(?:继承|监护)人|[长次三四幼小][子女]|[其之](?:[子女妻夫]|父(?!母)|母(?!亲)))(?:姓名)?(?:[：:、，]\s?(?:取|起)?名?[为叫]?|叫)?\s?(?:[一二两三]人[：:]?)?/g;
const CHILD_LOOSE = /(?:孩子|小孩|子女|儿子|女儿|探望(?!权)|抚养(?!费|权|义务|关系|责任|人|教育|照顾|至|到|期)|照顾|支付|给付)(?:[：:]\s?|名?叫)?/g;
const CHILD_THEN = /^(?:$|[^一-龥]|由|随|归|现|的|今年|出生|生于|系|是|为|于|在|跟|与|和|及|自|判|年|健在|生前|患|没有|无|不|同意|已|未|至|到|就读|上|每|一直|目前|仍|共同|直接|一起|死亡|去世|名下|所有|应|需|必须|享有|继承|放弃|之)/;
/** 姓氏同时是平常虚字的：后面两个字得都像名字。 */
const LIKE_WORD = /^[于和向从时常应随单明由归现万成都关候权费支付计经安平能利益终有其无任双均全方各所农户母家]/;
export function childNames(text: string, out: Set<string>): void {
  for (const [re, sure] of [[CHILD_SURE, true], [CHILD_LOOSE, false]] as const)
    for (const m of text.matchAll(re)) {
      let at = m.index! + m[0].length;
      // “婚生子某某、婚生女某某”“子女某某、某某”：并列的接着读
      for (let k = 0; k < 4; k++) {
        const n = surnameAt(text, at);
        if (n === 0) break;
        const v = [2, 1].map((g) => text.slice(at, at + n + g)).find((x, i) => {
          const g = 2 - i;
          const given = x.slice(n);
          const then = text.slice(at + n + g, at + n + g + 4);
          if (x.length !== n + g || /[费款额率]$/.test(x) || !kinName(x, sure || PURE_SURNAMES.has(x[0]!)) || !CHILD_THEN.test(then)) return false;
          // “抚养”“支付”后面的要接着“的抚养费”“至十八周岁”这类话
          if (/^(?:支付|给付)/.test(m[0]) && !/^的(?:抚养|生活|教育|医疗|被扶|学)/.test(text.slice(at + n + g, at + n + g + 4))) return false;
          return LIKE_WORD.test(x) || (!sure && WORDY_SURNAMES.has(x[0]!)) ? nameish(given) : true;
        });
        if (!v) break;
        out.add(v);
        at += v.length;
        if (!/^[、和与及]/.test(text.slice(at, at + 1))) break;
        at += 1;
      }
    }
  for (const m of text.matchAll(CHILD_OF)) {
    const n = surnameAt(m[1]!, 0);
    if (kinName(m[1]!) && ((!WORDY_SURNAMES.has(m[1]![0]!) && !LIKE_WORD.test(m[1]!)) || nameish(m[1]!.slice(n)))) out.add(m[1]!);
  }
}
/** “某某的抚养权归原告”“某某的抚养费每月 3,000 元”：一句的开头就是名字。 */
const CHILD_OF = /(?:(?<![一-龥〔·])(?!判令|判决|确认|请求|要求|变更|改变|支付|关于)|(?<=判令|判决|确认|支付|变更|改变|关于|就)|(?<=请求|要求)(?!判令|判决|确认|变更))([一-龥]{2,4})(?=的(?:直接)?抚养(?:费|权|问题|人|关系)|的?出生后|(?:现|目前)?就读|[由随归][^，。；\n]{1,8}(?:抚养|生活))/g;
const KIN_THEN = /^(?:的|在|于|到|去|来|说|称|讲|问|签|代|已|也|是|系|为|和|与|及|向|从|将|把|被|给|替|同|就|没|不|有|任|陪|认|出|收|付|转|当|负责|参加|经手|联系|开|住|先|又|都|健在|年|患|去世|生活|共同|接送|照看|照顾|照料|协助|带着|作证|借|抚养|名下|一起|同住|帮|带|均|受伤|死亡|代|持有|处|家|随|赶|看|见|打|要|坚持|表示|同意|反对|知道|管|做|无业|务农|待业|拒)/;

/**
 * 前面写明了是谁的（隐私第十轮 M1：“同住人：某某”“调查对象：某某”“律师事务所律师某某”“父母某某、某某”，两个字的名字十个漏十个）。
 * WHO 后面要有冒号、“为、是、叫”、空格，或者直接接着名字而名字后面收得住；BY 是“由某某代书、代某某持有”，姓氏平常也作别的字用的，名字得像名字。
 */
const WHO =
  /(?:同住人|共同居住人|(?:被)?调查(?:对象|人员?)|(?:询问|谈话|访谈|汇报)对象|(?:乘坐|搭乘|乘车|同乘|同行|陪同|陪护|护理|代书|执笔|经手|知情|目击|报案|报警|搬运|转交|介绍)人|(?:直属|直接|部门|分管|主管)(?:领导|上级|主管|经理)|婚姻登记员|登记员|班长|组长|店长|领班|制表(?!符)|填表|制单|交易对方|(?:律师)?事务所律师|(?<![祖岳公])父母(?!官|双))(?:姓名)?([：:]\s?|[为是叫]|[ \t\u3000]{1,4})?/g;
const WHO_THEN = /^(?:$|[^一-龥]|[和与及跟等的]|受伤|死亡|到场|在场|签|陪|代|转|介绍|证明|陈述|称|说|系|先于|均|已|于|负责|要求|安排|通知|告知|批准|同意|出具|提供|推荐)/;
/** 身份证、户口簿扫描出来的“姓 名　某某”，或者“姓”“名”各占一行。 */
const ID_NAME = /(?<![一-龥])姓[ \t\u3000\n]{1,6}名[ \t\u3000\n：:|｜]{1,8}/g;
const BY = /(?:(?<![理自缘])由|(?<![一-龥])代|(?<=[系是为])代|替)([一-龥]{2,4}?)(?=代书|代笔|执笔|签(?=[）)，。、\s]|$)|见证|转交|转付|代付|代收|代管|代持|代为|代理|制作|安排|经手|保管|陪同|送达|签收|持有|持股|垫付|签字|签名|出面|负责|办理|照料|照顾|照看)/g;
/** “某某（乙方之女）”“某某（原告的姐姐）”：括号里写着是谁的什么人。 */
const WHOSE = /([一-龥]{2,4})[（(](?:[甲乙丙]方|原告|被告|申请人|被申请人|承租人|出租人|死者|被继承人|伤者|本人)[之的]?(?:夫|妻|子|女|父|母|兄|弟|姐|妹|哥|丈夫|妻子|儿子|女儿|父亲|母亲|配偶|姐姐|妹妹|哥哥|弟弟|同事|朋友|邻居)[）)]/g;
/**
 * 身份词按收尾的字认，不逐词补（隐私第十一轮 N2：辩护人、鉴定人、同案犯、租客、勘验人、院长后面的姓名，两个字三个字都整片漏掉）：
 * “……人、……员、……者、……长、民警、保姆、小叔”后面紧跟着像姓名的两三个字、右边又收得住的就认。
 */
const KIND = new RegExp(
  [
    // 收尾的字就说明了身份：辩护人、材料员、伤者、同案犯、租客、院长、修理工、牌友、店主、库管
    "(?:(?<=[一-龥])(?:人|员|者)",
    "(?<![一-龥])[甲乙丙丁]方(?=[一-龥]{2,4}[与和、及][甲乙丙丁]方)",
    "(?<=[案主从罪逃共要累惯])犯",
    "(?<=[租房顾乘旅宾访侠掮])客",
    "(?<=[院校园科村局处所队站厂店室镇乡区县市社会行部署课庭组班船机车楼师]|审判)长",
    "(?<=[一-龥])(?<![施分开停罢完竣手加人化用务打动返误旷窝怠复招职员轻重])工(?![程商信厂地作资伤会期艺序业时龄具种单人费钱件装匠])",
    "(?<=[牌朋战工室校网酒好球棋病驴舍男女])友",
    "(?<=[店车房户机货船债雇失事场园群])主(?![要体张管])",
    "(?<=[楼库物网仓])管(?!理|道|辖|线)",
    // 职业、职务
    "(?<=[副正班系室车间])主任",
    "(?<!事务所)律师(?![费函证所楼法界圈])|医师|药师|技师|厨师|法医|医生|护士|月嫂|保姆|阿姨|保洁|保安|门卫|司机|会计(?!师|[准科处])|出纳|文员|教练|教授|支书|书记(?!员)|干事|干部|助理|秘书|实习生|学徒|徒弟|师傅|工头|老板娘?|民警|辅警|协警|交警|警官|狱警|法官|检察官",
    // 熟人
    "房东|邻居|同事(?!项)|同学|同乡|同伙|发小|闺蜜|哥们|伙计|熟人",
    // 亲属：小叔、二女儿、外孙、其妻、我妹
    `(?:[大二三四五小堂表]|老)(?:叔|伯|舅|姨|姑|婶|嫂|哥|弟|姐|妹)|弟媳|嫂子|舅妈|姨夫|姑父|干[爹妈]|继[父母子女]|外孙|侄孙|${KIN}`,
    "(?:[其我他她]|(?<![一-龥]))(?:父(?![母亲])|母(?!亲)|夫(?![妻妇])|妻(?!子)|兄(?!弟)|弟(?!弟)|姐(?!姐|妹)|妹(?!妹)|哥(?!哥)|爸(?!爸)|妈(?!妈)|子(?!女)|女(?!儿|方))",
    "(?<![一-龥])[男女]方",
    // 单据、笔录里的话
    "[今兹现](?:因[^，。；\\n]{0,8})?[借收欠]到?|(?:(?:现|共|并)?(?:生|养)?育有|[留遗]有)(?:[一二两三四][子女儿]){0,2}|[，、。；：:\\s](?:[一二两三四][子女儿]){1,2}|(?<=[一-龥]{2})(?<![全内局外东西南北中上下头腹胸背腰面颈根底顶])部(?=[ \\t]|[一-龥]{2,3}(?:[，。、；：:（(\\s]|$))|(?<![一-龥])致(?=[：:])|(?:过户|转让|赠与|登记|变更)给|伙同|纠集|(?<![A-Za-z])Name",
  ].join("|") + ")([：:][ \\t\\u3000]?|[为是叫]|[ \\t\\u3000|｜]{1,4})?",
  "g",
);
/** “个人、他人、每人”“全员、动员”“或者”：不是在说一个写明了身份的人。 */
const NOT_KIND = /(?:[他别旁众每无某何几多个]|(?<![共所占持])有|(?<![一-龥])[两二三四五六七八九十]|各|全体|行为)人$|[全动复满]员$|(?:或|再|前|后|两|三)者$/;
/** 单据、笔录末尾“拍照 某某”“制图：某某”：动作两个字，隔着空格或冒号，后面就是名字。 */
const DID = /(?<![一-龥])(?:拍照|摄影|拍摄|录像|制图|绘图|制作|校对|审核|复核|批准|核准|记录|询问|讯问|勘验|见证|翻译|陪同|领取|交接|移交|接收|统计|填报|报送)([ \t\u3000]{1,4}|[：:][ \t\u3000]?)/g;
/** “付至某某的银行卡”“转到某某农行卡”：右边写着是谁的卡、谁的户头。 */
const PAID_TO = /(?:[付转汇打存划]至|[付转汇打存划]到|打入|转入|存入|汇入|付入|划入)/g;
const CARD_NEXT = /^(?:个人|本人)?(?:名下)?的?(?:尾号|(?:[农工建中招交邮民信光浦兴]行|(?:农业|工商|建设|中国|招商|交通|邮储|邮政|民生|中信|光大|浦发|兴业|平安)(?:银行)?)?(?:银行)?(?:储蓄|借记)?(?:卡|账户|账号|户头|存折)|微信|支付宝)/;
/** 接在姓名后面、分词又容易和名字末字拼错的动词（“冯刚出具意见”拆成“刚出 / 具”）。 */
const DOES_NEXT = /^(?:拒不|拒绝|无业|务农|待业|在读|看到|看见|出具|出庭|到庭|到场|在场|作证|交来|交付|另案|另行|人民币|现金|当庭|当场|陈述|证实|证明|签字|签名|签收|已(?:会见|签|到|阅)|会见|上[楼门岗]|送达|之[父母子女妻夫兄弟姐妹])/;
const MIDDLE = new Set([..."以之亦予若乃为不向于与其得自"]);
/** 写明了身份的后面那个人：两三个字像姓名，自己不是平常的词，右边收得住（标点、文末、下一个词另起）。 */
function kindName(text: string, at: number, then: RegExp = DOES_NEXT): string | null {
  const n = surnameAt(text, at);
  if (n === 0) return null;
  const word = wordAt(text, at);
  for (const g of [2, 1]) {
    const v = text.slice(at, at + n + g);
    const given = v.slice(n), end = at + v.length;
    // “子涵、少华”：头一个字平常不作名字用，两个字连着是。“顾以宁、苏为民、闫之行”：中间那个字是虚词，姓只作姓用、末一个字像名字或者后面断开了的，也是
    const odd = g === 2 && n === 1 && !WORDY_SURNAMES.has(v[0]!) && !SELDOM_SURNAMES.has(v[0]!) && !/^(?:[何尤关从许]|董得|卓为|费不)/.test(v) && MIDDLE.has(given[0]!) && !STOP.has(given[1]!) && !NOT_NAME_TAIL.has(given[1]!) && (GIVEN_CHARS.has(given[1]!) || !CJK.test(text[end] ?? "，")) && stillLooksLikeName(v);
    const like = odd || nameish(given) || (g === 2 && /^[子少小一]/.test(given) && GIVEN_CHARS.has(given[1]!));
    if (v.length !== n + g || ROLE_WORDS_AFTER.has(v) || (kinName(v) === null && !(like && g === 2 && stillLooksLikeName(v))) || NOT_KIND_NAME.test(v)) continue;
    // “代理人应当”“债权人申报”“被告人高度配合”：这几个字自己就是一个词
    if (word.length >= v.length && !(word === v && (like || PURE_SURNAMES.has(v[0]!)))) continue;
    if (n === 1 && word.length === 2 && g === 2 && !like && !PURE_SURNAMES.has(v[0]!)) continue;
    if ((LIKE_WORD.test(v) || WORDY_SURNAMES.has(v[0]!) || SELDOM_SURNAMES.has(v[0]!)) && !like) continue;
    const next = text[end] ?? "";
    const hard = next === "" || !CJK.test(next);
    // 平常很少作姓氏的字、自己就是个词的（“律师来读”“律师张口就来”“公立医院”），后面断开了才认
    if (!hard && (SELDOM_SURNAMES.has(v[0]!) || word === v)) continue;
    if (ORG_RIGHT.test(text.slice(end, end + 14))) continue;
    // 三个字的名字右边是“和、的”，分词常把末字和它拼在一起（“刘桂英和”拆成“英和”）
    const does = then.test(text.slice(end, end + 14)) || (g === 2 && [...given].some((c) => GIVEN_CHARS.has(c)) && /^[和与及跟的]/.test(next));
    if (!hard && !does && spansEnd(text, at + n, end)) continue;
    // “何苗陪着”“何苗送其复诊”：末一个字平常不作名字用，是下一句的动词
    if (!hard && g === 2 && !GIVEN_CHARS.has(given[1]!) && !ALSO_GIVEN.has(given[1]!)) continue;
    if (!hard && !(n === 2 || PURE_SURNAMES.has(v[0]!) || like || [...given].every((c) => GIVEN_CHARS.has(c) || ALSO_GIVEN.has(c)) || (g === 2 && [...given].some((c) => GIVEN_CHARS.has(c))))) continue;
    if (hard || does || WHO_THEN.test(text.slice(end, end + 4)) || KIN_THEN.test(text.slice(end, end + 4)) || wordAt(text, end) !== "") return v;
  }
  return null;
}
/** “负责人方某”以外，“工作人员方可”“当事人各”一类。 */
/** 随手记的账：“收某某房租 2600”“退某某押金”“借给某某 5000”，右边写的是钱。 */
const LEDGER = /(?<![一-龥])(?:收到?|退还?|返还|付给?|预支|垫付|补发|支付|借给|借|还给?|欠|转给?|给)(?=[一-龥]{2})/g;
const MONEY_NEXT = /^(?:的?(?:房租|租金|押金|工钱|工资|货款|定金|订金|借款|欠款|现金|运费|利息|材料款|药费|学费|饭钱|礼金|红包|尾款|首付|还款|彩礼|聘礼|嫁妆|三金|五金|[一-龥]{1,3}费|劳务|工程款|提成|奖金|补贴)|[ \t\u3000]*[¥￥]?\d|的?[ \t\u3000]*\d|人民币|[一二两三四五六七八九十]+[百千万])/;
/** 微信账单里的“微信红包-来自某某”“转账-转给某某”。 */
const WECHAT_FROM = /(?:红包|转账|收款|付款|退款)[-－—]{1,2}(?:来自|发给|转给|给)[ \t]?(?=[一-龥]{2,4}(?:[\s|｜,，。；;）)]|$))/g;
/** “某某（在逃）”“某某（已判刑）”“某某（另案处理）”。 */
const FATE_AFTER = /([一-龥]{2,4})(?=[（(](?:在逃|另案|已判|已死|已故|已殁|未到案|未满|取保|刑拘|批捕|不起诉|因[^（）()]{1,10}(?:死亡|去世)|身份不明|(?:签字|签名|签章|盖章|捺印|按印|手印)[）)]))/g;
/** 群聊里“3栋502 某某：”。 */
const ROOM_SPEAKER = /(?<=^|\n|[\]］\t ])(?:\d{1,3}[-－栋幢号楼座](?:\d{1,2}单元)?)[-－]?\d{2,4}(?:室|房|号)?[ \t\u3000]*(?=[一-龥]{2,4}[：:（( \t])/g;
/** 平常当动词、量词、代词用，作姓氏少见的字。 */
const SELDOM_SURNAMES = new Set([..."那来方盘修查勾公闭封段项门和都费时单支展居干留由原"]);
/** 右边接成一个单位的名字：“债权人华嘉银行”“许可人蔚澄数据有限公司”。 */
const ORG_RIGHT = /^(?:(?![与和及在向对是系为代于被把将因的])[一-龥]){0,8}?(?:有限|股份|集团|公司|银行|事务所|合伙|工作室|经营部|商行|支行|医院|学校|委员会|协会|学会|政府|法院|检察院)/;
const NOT_KIND_NAME = /[方第一着]$|^周[分加活均里]/;
export function cuedNames(text: string, out: Set<string>): void {
  const listed = (from: number): void => {
    for (let at = from, k = 0; k < 4; k++) {
      const v = kindName(text, at);
      if (!v) break;
      out.add(v);
      at += v.length;
      if (!/^[、和与及]/.test(text.slice(at, at + 1))) break;
      at += 1;
    }
  };
  for (const m of text.matchAll(KIND)) if (!NOT_KIND.test(text.slice(Math.max(0, m.index! - 4), m.index! + m[0].length - (m[1]?.length ?? 0)))) listed(m.index! + m[0].length);
  for (const m of text.matchAll(DID)) {
    const at = m.index! + m[0].length;
    if (/^(?:[一-龥]{2,3})(?=[ \t\u3000]*(?:[\n、，,|｜（(]|$))/.test(text.slice(at, at + 12))) listed(at);
  }
  for (const m of text.matchAll(WECHAT_FROM)) {
    const v = kindName(text, m.index! + m[0].length);
    if (v && !CJK.test(text[m.index! + m[0].length + v.length] ?? "")) out.add(v);
  }
  for (const m of text.matchAll(LEDGER)) {
    const at = m.index! + m[0].length, v = kindName(text, at, MONEY_NEXT);
    if (v && MONEY_NEXT.test(text.slice(at + v.length, at + v.length + 12))) out.add(v);
  }
  for (const m of text.matchAll(ROOM_SPEAKER)) {
    const v = kindName(text, m.index! + m[0].length);
    if (v && !CJK.test(text[m.index! + m[0].length + v.length] ?? "")) out.add(v);
  }
  for (const m of text.matchAll(FATE_AFTER)) {
    const v = [m[1]!.slice(-3), m[1]!.slice(-2)].find((x) => kindName(x, 0) === x);
    if (v) out.add(v);
  }
  for (const m of text.matchAll(PAID_TO)) {
    const v = kindName(text, m.index! + m[0].length, CARD_NEXT);
    if (v && CARD_NEXT.test(text.slice(m.index! + m[0].length + v.length))) out.add(v);
  }
  const named = (v: string): boolean => kinName(v) !== null && ((!LIKE_WORD.test(v) && !WORDY_SURNAMES.has(v[0]!)) || nameish(v.slice(surnameAt(v, 0))));
  for (const m of text.matchAll(WHO)) {
    let at = m.index! + m[0].length;
    for (let k = 0; k < 3; k++) {
      const n = surnameAt(text, at);
      if (n === 0) break;
      const v = [2, 1].map((g) => text.slice(at, at + n + g)).find((x, i) => x.length === n + 2 - i && (m[1] && /[：:]/.test(m[1]) ? kinName(x, true) !== null : named(x)) && WHO_THEN.test(text.slice(at + x.length, at + x.length + 4)));
      if (!v) break;
      out.add(v);
      at += v.length;
      if (!/^[、和与及]/.test(text.slice(at, at + 1))) break;
      at += 1;
    }
  }
  for (const m of text.matchAll(BY)) if (named(m[1]!)) out.add(m[1]!);
  for (const m of text.matchAll(WHOSE)) {
    const v = [m[1]!, m[1]!.slice(-3), m[1]!.slice(-2)].find((x) => x.length <= 3 && kinName(x, true) !== null && surnameAt(x, 0) > 0);
    if (v) out.add(v);
  }
  for (const m of text.matchAll(ID_NAME)) {
    const at = m.index! + m[0].length;
    const v = /^[一-龥]{2,4}(?=\s|$|[，。；|｜])/.exec(text.slice(at, at + 5))?.[0] ?? readSpaced(text, at)?.name;
    if (v && kinName(v.replace(/[ \t\u3000]/g, ""), true)) out.add(v);
  }
}
/** 姓名后面粘上了下一个词的头一个字：“被告李娜离婚纠纷”认成“李娜离”，和前面的“李娜”成了两个人（隐私第十轮）。每一处后面都接成那个词的才收回来。 */
const NEXT_WORD: Record<string, RegExp> = { 离: /^[婚职开异]/, 负: /^[责担全主次同]/, 抚: /^养/, 你: /^/, 认: /^[识为可定]/, 死: /^亡/, 受: /^[伤理让]/, 起: /^[诉草]/, 反: /^[诉对映]/, 照: /^[料看顾]/, 口: /^头/, 没: /^[有来去到还给见说]/, 驾: /^[驶车]/, 随: /^[母父后即]/, 于: /^[\d二]/ };

/**
 * 姓名后面的“是、系、致”接着一个已经换了代号的人，被当成名字的末字（V56 新案 p2：“澹台榆是澹台烨的姐姐”认出“澹台榆是”，意见书里凭空多出一个人，
 * 还写“两者是否同一人不能证明”；落款“澹台烨致章程先生”同样）。遮盖过的代号在这里是一段空白，看着像句子到此为止。
 * “是、系”不作名字末字；“致”后面还接着汉字或代号的按动词算，后面是标点的照留（“李文致，男”）。
 */
export function withoutVerbTail(text: string, names: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const n0 of names) {
    let n = n0;
    const word = NEXT_WORD[n.at(-1)!];
    if (word && n.length > surnameAt(n, 0) + 1 && text.split(n).slice(1).every((rest) => word.test(rest))) n = n.slice(0, -1);
    // “授权费是你本人的收入”：“费是”不是人
    if (n.length === 2 && /[是系]/.test(n[1]!)) continue;
    const base = n.slice(0, -1);
    const last = n.at(-1)!;
    if (!/[是系致]/.test(last) || base.length <= surnameAt(base, 0)) {
      out.add(n);
      continue;
    }
    const verb = last !== "致" || names.has(base) || [...text.matchAll(new RegExp(n, "g"))].every((m) => /^(?:[一-龥〔\u3000]|[ ]{4,})/.test(text.slice(m.index! + n.length)));
    out.add(verb ? base : n);
  }
  return out;
}
