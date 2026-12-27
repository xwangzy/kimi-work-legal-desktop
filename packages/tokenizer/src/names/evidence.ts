/** 像不像姓名的旁证：前后文、是不是别的词的一部分。 */
import { surnameAt } from "../surnames.ts";
import { isPlaceName } from "../variants.ts";
import { ROLE_WORDS_AFTER } from "../role-words.ts";
import { isCalendarWord, wordAt, spansEnd, crossesWord } from "../word-bound.ts";
import { isBrand, isCommonChar, isWellKnownPlace, isCountyName } from "../places.ts";
import { COMMON_WORDS, NEVER_GIVEN, NEW_HEAD, strongGivenOk, givenOk, ALSO_GIVEN, GIVEN_CHARS, BOUNDARY, CJK, NAME_DELIM, ROLE_GIVEN } from "./words.ts";
import { NOT_NAME_TAIL } from "./headers.ts";
import { GOV_VERB_HEAD } from "./governance.ts";
import { RIGHT_ANCHORS } from "./read.ts";
import { ROLE_END_RE } from "./nicknames.ts";

/**
 * 规则早先认出、已存进事项令牌表的值，还算不算已知姓名（v9.4 第 25 批）：旧规则把内核说明与方法正文里的“任务”“权利”“时告知”一类认成过姓名，
 * 这些条目留在表里（旧成果里的代号照常还原），但不再当作已知姓名去匹配新文字。
 * 复核 Q7-01：只退役列明的误认值，不按规则泛化判断——泛化会让以前认出的真名（音译名、含这些字的名字）此后明文发出。
 */
const KNOWN_MISREADS = new Set([
  // V57 真实材料 274 份全过一遍查出的
  "万尚", "时视", "时存款", "时存", "连聘", "任聘", "曾负责", "曾负", "方占", "方构成", "方构", "班组长", "查询", "展示", "廉政监", "党派信", "支持快", "应补足", "应回避", "应补", "应回",
  "任务", "修改", "修订", "文稿", "关键", "单列", "文风", "解除", "解除权", "权利", "权属", "权益", "公示", "高管", "董监高", "章程另", "原样使", "迟延受",
  "封闭式", "容忍简", "劳动者", "明且", "时告知", "范围须", "由只取", "项只取", "文只写", "成一项", "时问", "时询问", "容待", "由律师", "师按", "明须",
  "向律师", "向股东", "向股", "和监事", "应赔偿", "查哪些", "都写了", "涉及·不涉及·待", "材料载明·推论·待", "工具结果·区间·待", "出庭·补充反证·调查取证",
  // 第 35 批真实走查：此前登记进事项令牌表的误认（“转让方违反陈述”“违约方迟延”“股东向第三方”“转让方向受让方”）。
  // “应进”这类“应＋一字”可能是真名（“联系人：应进，”），不列入——已误登记的由律师在当事人名单里删除
  "方迟延", "方依法", "方通过", "方违反", "方转", "向第三", "向受",
  // 第 27 批真实模型走查：合同正文里的误认（“不承担任何间接损失”“卖方严重违约”等）
  // “严格”是两字值，可能是以前认对的真名（“被告：严格，女”），不退役（复核 Q8-02）
  "何间接", "严重违", "严重迟", "全面履", "连续两",
  // 第 29 批真实模型走查：股权转让协议里的误认（“甲方应缴纳的个人所得税”“任期三年”“监事任期届满”）
  "应缴纳", "任期三", "任期届", "应遵守",
  "应全额", "应负责", "应依法", "任何", "任何披", "向乙", "由双", "付款义", "付清全", "任职期", "时生效",
  // 同一形态（“乙方向甲方”“由对方承担”）：旧规则在其他事项里学进令牌表的同类值一并退役（货款纠纷事项里“向甲”仍在替换合同原文）
  "向甲", "向丙", "向双", "向对", "向一", "由甲", "由乙", "由丙", "由对", "由一",
  // 第 29 批复测：货款纠纷事项令牌表里旧规则学进的值（“被告向原告支付”“甲方向乙方采购”“对方亦确认”“法定代表人和联系方式”
  // “和实际”“双方确认的封样”，以及把句点当间隔号读出的一段）仍在替换合同原文
  "向原", "方采", "方亦", "和联", "和实", "封样", "元.保全费未发生不",
  // V13 第 38 批（W6 真实走查与历次 828 份材料复扫）：此前规则学进事项令牌表的连词、情态字开头的误认
  "应事先", "由财务", "和期限", "和完成", "和家属", "和财务", "和依赖", "和管辖", "和整改", "和候选", "和关联", "向贵", "向仲", "应法域", "和责任", "由指定", "由独立",
  // 第 76 批真实回归 L-cr1：“……仍归乙方，但乙方应确保”学进事项令牌表的“但乙”（同形的“但甲、但丙、但丁”一并退役）
  "但甲", "但乙", "但丙", "但丁",
  // 第 78 批盲评（T2 尽调、T3 诉讼全景）：此前学进事项令牌表的误认值
  "向本", "向两", "应根", "应严格", "但通过", "党组成", "国电南", "连业务", "连蓝图", "蓝图设", "方造成", "付相", "强制", "强求", "利用",
  // V57 隐私第十四轮回放：“前妻和孩子的户口”“把前妻和中介公司一起列为”
  "和孩子", "和中介", "和弟弟",
]);
/** “我和原告谈过这件事”的“谈过”、“向班长本人核实”的“向班长”。 */
const TALK_OR_POST = /^(?:谈[过判妥好成话及了起]|班长|[向于](?:班长|组长|厂长|店长|队长|院长|校长|所长|局长|处长|科长|站长|会长|家长|华侨|本人))$/;
/**
 * “应分得”“应退回”“应抚养”是“应当”的“应”（V57 真实追问：离婚起诉状写“被告应分得的 120,000 元”，“应分得”换成了另一个人的代号，
 * 复核连提三条“被告姓名写错”，助手照着改了三遍）。只收人名里不会用的字与词；“应少华、应清源、应继业”这类真名照认。
 */
export const OUGHT_TO =
  /^应(?:如[实期约]$|当庭$|[分退摊担搬腾缴拿补付取偿拆扣减免折赔追催撤]|获[得赔取准益]?$|[多少][分付得算拿]|负担?$|抚养?$|继[承份]|清[偿退缴]|结[清算]|计[算入利付收]|享[有受]?$|留[给在存]|停[止工付发]|探[望视]|更[正换改]|予以|依[民刑劳法合约照据职该其公行本]|采[取用纳]|举[证示]|休[息假]|受[理偿到让]|改[为成正]|列[明入为示]|进[一行入]|超[过出]|符合|建[立议造设]|强[制调化]|明[确示知]|平[均等分]|安[排装置]|加[强盖收]|全[额部面体]|知[道悉]|准[许予备]|开[具庭始]|登记|适用|通知|载明|纳[税入]|完[整成善]|排除|审[查核慎]|核[对实查]|提[供出交示起]|责令|视为|另[行案]|重[新视]|单独|统一|直接|按[照期时约]|由[其该]|向[其该])/;
/**
 * “应、和、但、由”平常是虚词，也是姓（V57 隐私第十四轮回放：“申请人应休10天”“原告应进一步说明”“两名证人和病历为准”里的“应休、应进一、和病历”
 * 被当成人换掉，材料交给 AI 时句子就断了）。名字那几个字全是平常字、又没有一个常作名字的，要有一处写得像在写人才认：
 * 冒号后面、名册一格、单独一行，或者后面跟着性别、括号里的说明。“应宛青、应少华、应收禾”照认。
 */
const WORDY_HEAD = /^[应和但由向修][一-龥]{1,2}$/;
/** “证人向群到庭作证”“借款人向北，男”：姓应、姓向这些没有认成姓名的，前面是身份词、后面是只有人才做的事，列出来请律师看（隐私第十六轮 S2）。 */
const WORDY_PERSON =
  /(?:证人|被告人?|原告|第三人|申请人|借款人|出借人|保证人|担保人|代理人|法定代表人|负责人|联系人|经办人|收款人|付款人|承租人|出租人|劳动者|审判长|审判员|陪审员|书记员|委托人|受托人)([应和但由向修](?![当先如及按在于予依即本法对原被其我他她您贵该甲乙丙警公人客证律仲庭检交医家老领同方承第谁])[一-龥]{1,2}?)(?=到庭|出庭|作证|陈述|辩称|诉称|述称|证明|签字|签名|签收|[，,（(][ ]?(?:[男女]|身份|公民|生于)|于(?:\d|二|〔)|之(?:父|母|妻|夫|子|女)|本人)/g;
export function wordyPersons(text: string): { index: number; value: string }[] {
  return [...text.matchAll(WORDY_PERSON)].filter((m) => stillLooksLikeName(m[1]!)).map((m) => ({ index: m.index! + m[0].length - m[1]!.length, value: m[1]! }));
}
export function wordyOnly(text: string, name: string): boolean {
  if (!WORDY_HEAD.test(name) || ![...name.slice(1)].every((c) => isCommonChar(c) && !GIVEN_CHARS.has(c) && !ALSO_GIVEN.has(c))) return false;
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + name.length)) {
    if (/(?:[：:|｜\t]|^|\n)[ \u3000]*$/.test(text.slice(Math.max(0, i - 6), i)) && /^[ \u3000]*(?:$|[\n|｜\t，,、。；;（(]|[男女])/.test(text.slice(i + name.length, i + name.length + 6))) return false;
    if (/^[，,（(][ ]?(?:[男女]|身份|公民|[一-龥]{1,3}族|生于|住|电话|系[^统列])/.test(text.slice(i + name.length, i + name.length + 8))) return false;
  }
  return true;
}
/** “紧急联系人：母亲”“经办人：施工员”：写的是称呼、岗位，不是姓名；认成姓名，整个事项里的“母亲”都会换成代号（隐私第十六轮）。 */
const CALLED = /^(?:母亲|岳父|岳母|师傅|师父|师母|战友|连襟|干部|施工员|班主任|文员)/;
export function stillLooksLikeName(value: string): boolean {
  if (CALLED.test(value)) return false;
  if (OUGHT_TO.test(value)) return false;
  if (TALK_OR_POST.test(value)) return false;
  // 整条值就是常用词的（“劳动”“付款”，第 35 批）同样退役：此前误登记进事项令牌表的条目在规则修正后不再替换
  return !KNOWN_MISREADS.has(value) && !isBrand(value) && !isCalendarWord(value) && !COMMON_WORDS.has(value) && !(value.length === 3 && (NEVER_GIVEN.has(value.slice(1)) || NEW_HEAD.has(value.slice(0, 2))));
}

// ── 第 79 批：公司治理文件、签字栏、“由某某负责”、英文签署 ─────────────────────────────

/**
 * 两套真实尽调案例 47 页人工标注（双人独立标注，κ 0.989）的召回评测：自然人提及只认出 23%，漏掉的集中在
 * 股东会 / 董事会决议（“选举柯某为董事长，免去祁某董事长职务”“同意栾某担任董事”“会议由董事长祁某先生主持”）、
 * 签字栏（“董事签字：柯某 孙某 时某”）、人员明细表与对账单（见 tableCells）、“本案秘书工作由简某负责”、英文证书“Signed by: Tan Wei”。
 * 这些写法的证据都在两边：左边是任免动词或职务，右边是“为 + 职务”“担任”“辞去”“职务”“先生 / 女士”等。两边都有才认，名字形状另按 cueNameShape 严查。
 */
export function cueNameShape(v: string, strong: boolean): boolean {
  if (!/^[一-龥]{2,4}$/.test(v)) return false;
  const s = surnameAt(v, 0);
  if (s === 0 || v.length - s < 1 || v.length - s > 2) return false;
  const given = v.slice(s);
  if (!(strong ? strongGivenOk(given) || givenOk(given, true) : givenOk(given, true))) return false;
  if (!strong && ![...given].some((c) => GIVEN_CHARS.has(c))) return false;
  if (COMMON_WORDS.has(v) || COMMON_WORDS.has(v.slice(0, 2)) || NOT_NAME_TAIL.has(v.at(-1)!) || !stillLooksLikeName(v)) return false;
  // 复核 #2：“同意任命为总经理”的“任命”以姓氏“任”开头——任免动词本身不是名字
  if (GOV_VERB_HEAD.test(v)) return false;
  return true;
}

/** 姓名后面是性别，或“辩称”“签字”一类动词、称谓：证据明确。 */
const SURE_RIGHT = /^(?:[，,、（(\s]{0,2}[男女](?![方工士])|(?:当庭|书面|口头|当场|均|也|又|则)?(?:[辩诉述]称|出庭|到庭|作证))/;
/** 几乎只作姓氏用的字。 */
export const PURE_SURNAMES = new Set([..."张王李赵刘吴郑孙朱郭宋韩冯邓沈彭吕卢蒋蔡贾魏薛潘杜戴汪姜姚谭廖邹郝崔邱秦邵孟尹龚"]);
/** 既是姓氏又是介词。 */
export const PREP_SURNAMES = new Set(["于", "於", "向"]);
/**
 * 常见的名，本身又是平常的词（V56，D-576；第六轮安全评审 M1）：D-560 把“于、向”后面是词的一律当介词，于建国、于海洋、向志明整份明文，
 * “法定代表人：于建国”也漏。姓“于”的漏认从 4% 升到 53%。这里分两档：
 *   · SURE_GIVEN 几乎不会作“于、向”的宾语，右边断不断得开都当名字；
 *   · LOOSE_GIVEN 也常作宾语（“向海洋排放”），右边断得开才当名字；右边是顿号、数字的是在列举或写日期，不当名字；
 *   · 地名、节日、节令（“被告于北京签订合同”“员工于国庆、中秋加班”）不在名单里，见 isWhereWhen（D-590）：只认冒号后、签字栏、
 *     “，男”“辩称”“先生”这几种写明了的。第七轮安全评审 M1：误认一次就记进本事项，后面的“合同签订于北京”也跟着变成代号。
 */
export const SURE_GIVEN = new Set(("建国 建华 建军 建平 建民 建伟 建新 建明 建林 建峰 国强 国华 国平 国栋 国良 国兴 国安 志强 志刚 志伟 志明 志远 志勇 志华 志军 志平 志高 文博 文静 文涛 文华 文斌 文杰 文龙 文军 "
  + "海燕 海涛 海波 海英 海军 海龙 海峰 海滨 海霞 晓明 小明 晓东 晓燕 晓红 小红 小军 小平 小龙 小燕 小兵 小刚 小华 小芳 光辉 胜利 永强 永久 永红 永刚 永生 大勇 大伟 大鹏 大明 春燕 春梅 春生 春华 春雷 秋菊 秋生 冬梅 冬生 "
  + "红梅 红旗 红军 红卫 红兵 立新 立国 立军 立平 立强 卫东 卫国 卫民 卫平 卫星 卫红 东升 东旭 向东 向阳 向前 德水 德明 德胜 德华 德才 金龙 金花 金凤 玉兰 玉梅 玉珍 玉华 玉龙 玉林 桂英 桂花 桂兰 桂芳 秀英 秀兰 秀珍 秀华 淑芬 淑珍 淑华 淑英 "
  + "俊杰 俊峰 俊英 子涵 子轩 欣怡 雨桐 浩然 天宇 天明 明亮 明哲 明辉 明月 学文 学军 学东 爱国 爱民 爱华 爱军 爱红 新民 新华 新军 振华 振兴 振国 振东 兴旺 兴国 家宝 家豪 家乐 宏伟 宏图 伟大 伟民 伟业 自强 自立 少华 少杰 云龙 云飞 云鹏 飞鸿 飞燕 飞龙 "
  + "凤英 凤霞 丽华 丽丽 丽娜 美丽 美玲 美华 雪梅 雪松 雪峰 雪莲 江涛 福生 福来 富贵 富强 如意 吉祥 宝玉 宝贵 宝华 庆祝 喜庆 利民 利华 洪涛 洪波 洪亮 正义 正平 跃进 援朝 抗美 四清 思远 高峰 高飞 高明 高远 长青 长生 青松 青山 松柏 山河 光宗 耀华 耀祖 "
  + "英俊 英杰 英豪 杰出 辉煌 明星 晨光 晨曦 朝晖 旭东 旭日 学勤 勤学 忠诚 忠厚 忠实 守义 守业 继红 建功 立功 立业 成才 成林 成龙 成材 得胜 得志 平凡 平生 安康 安宁 安然 泰然 悠然 欣然 欣荣 文雅 "
  + "佳佳 佳音 嘉宝 乐天 乐观 开心 开明 开朗 雨露 雨花 彩云 彩霞 彩虹 白雪 冰冰 冰洁 晶晶 莹莹 娟娟 婷婷 芳芳 芳华 芳菲 芬芳 兰花 梅花 牡丹 百合 玫瑰 茉莉 海棠 丁香 珍珠 翡翠 琥珀 玛瑙 金玉 ").split(" "));
export const LOOSE_GIVEN = new Set("朝阳 白云 春风 春光 春雨 国庆 文化 文学 文章 文明 开放 繁荣 安定 安心 继承 继业 诚信 诚实 守信 勤劳 勤俭 光荣 光华 海洋 光明 和平 建设 解放 前进 大海 江海 东方 中华 金山 太平 平安 安全 健康 成功 清泉 清华 天才 正确 勇敢 革命 文革 传奇 梦想 希望 理想 未来 思想 福利 黎明 世界 世纪 宇宙 太阳 月亮 星星 星辰 重庆 沈阳 长安 江山 华山 华夏 中原 中国 中正 公正 公平 公道 大同 大庆 团结 民主 民生 自由 自然 自在 平原 高原 草原 森林 山林 山川 河山 温柔 温和 温馨 善良 聪明 智慧 幸福 快乐 欢乐 欢喜 满意 顺利 胜利".split(" "));
const WHEN_WHERE = new Set("凌晨 清晨 傍晚 微信 泰国 越南 韩国 英国 法国 德国 美国 俄国 国外 境外 海外 国内 元旦 春节 除夕 中秋 端午 重阳 清明 立春 立夏 立秋 立冬 冬至 夏至 五一 五四 八一 十一 十月 春天 夏天 秋天 冬天 春季 夏季 秋季 冬季 江南 江北 江东 江西 华东 华南 华北 华中 西北 西南 东北 东南 长江 黄河 黄海 渤海 东海 南海 泰山 昆仑 长城 欧洲 美国 日本 韩国 英国 德国 法国 海外 境外 境内 国内 国外".split(" "));
/** 地名、节日、节令：姓“于、向”的人几乎不叫这个，写在“于、向”后面就是时间、地点。 */
/** 两个字都常作名字用的（“永安”“静海”）。 */
export const nameish = (given: string): boolean => [...given].every((c) => GIVEN_CHARS.has(c) || c === "安");
/**
 * V56，D-597（第八轮安全评审 M1）：区县名（萧山、海淀）、词典里的词（深夜、工地、媒体）写在“于、向”后面，就是时间、地点、对象，后面断不断开都一样。
 * 两个字又都常作名字的小地方（永安、静海）不在这里定：后面断开了的当姓名，后面还有话的当地方，见 plainWordAfterRole。
 */
const unlikeGiven = (given: string): boolean => given.length === 2 && [...given].every((c) => isCommonChar(c) && !GIVEN_CHARS.has(c));
export const isWhereWhen = (given: string): boolean =>
  WHEN_WHERE.has(given) || (!SURE_GIVEN.has(given) && (isPlaceName(given) || (!LOOSE_GIVEN.has(given) && (isWellKnownPlace(given) || (!nameish(given) && (isCountyName(given) || wordAt(given, 0) === given || unlikeGiven(given)))))));
/**
 * 已经认出来的姓名在别处要不要换，只看原来那份地名、节令名单（V56 第九轮安全评审 M2：“词典里的词”也算进来以后，
 * “原告：于天成，男”认出来了，后面的“和于天成谈过”却原样发出，代号和真名同时在一份请求里）。
 */
const isWhereWhenNarrow = (given: string): boolean => WHEN_WHERE.has(given) || (isPlaceName(given) && !SURE_GIVEN.has(given));
/** “位于香港湾仔……”“公司位于昆山，联系电话……”：后面接着地址、电话，也是地方，不是姓于的人。 */
export const isPrepPlace = (name: string): boolean => PREP_SURNAMES.has(name[0] ?? "") && isWhereWhen(name.slice(1));
/** 写明了是一个人：性别、出生、住址，“辩称”，称谓。 */
export const SAID_PERSON = /^(?:[，,、（(\s]{0,2}[男女](?![方工士])|[，,]\s?(?:身份证|公民身份|住[址所]?|[一-龥]{1,3}族|(?:19|20)\d{2}年[^，。]{0,8}(?:出生|生))|(?:当庭|书面|口头|当场|均|也|又|则)?[辩诉述]称|先生|女士|小姐|同志|本人)/;
/** 右边接这几个字的，前面是年代、节日或地名、机构（“于建国初期”“于国庆节”“向新华社”），不是名字。 */
export const AFTER_NOT_NAME = /^(?:[初后前之时内期感]|当[天日时晚年]|以[来后前]|期间|时期|节|年代|社|局|省|市|县|区|镇|乡|村|路|街|港|湾|厂|店|行|公司|集团|银行|保险|医院|大学|学院|法院|出版|书店|日报|小区|大厦|花园)/;
/** “于、向”后面的几个字能不能当名字读：返回 sure（怎么写都当）、loose（右边断得开才当）、空（不当）。 */
function givenKind(given: string): "sure" | "loose" | "" {
  return SURE_GIVEN.has(given) ? "sure" : LOOSE_GIVEN.has(given) || [...given].every((c) => GIVEN_CHARS.has(c)) ? "loose" : "";
}
/** 右边断得开：标点、空白、文末、数字字母、连接字，或“辩称、签字、先生”一类。 */
export function openRight(text: string, end: number): boolean {
  const c = text[end] ?? "";
  return c === "" || BOUNDARY.test(c) || !CJK.test(c) || NAME_DELIM.has(c) || c === "另" || SURE_RIGHT.test(text.slice(end, end + 6)) || RIGHT_ANCHORS.some((w) => text.startsWith(w, end));
}
/** 左边断得开：标点、空白、文首、代号，“与、向、由”一类连接字，或角色词。 */
function openLeft(text: string, start: number): boolean {
  const c = text[start - 1] ?? "";
  return c === "" || BOUNDARY.test(c) || !CJK.test(c) || "与和及同向对由被把给让找问跟经欠是".includes(c) || ROLE_END_RE.test(text.slice(Math.max(0, start - 12), start));
}
/**
 * 角色词后没有标点直接接的几个字是平常的词，不是姓名（V56，D-560；第五轮安全评审 M2）：
 *   · “于”“向”先当介词：右边是标点或连接字、名字部分又不是一个词时才当姓（“被告于洪涛于2024年”是，“被告于一审判决后”“原告向派出所报案”不是）；
 *     名字部分虽是一个词、又是常见的名（建国、志明、海洋），见 givenKind（D-576）；
 *   · 其余的看是不是一个词（“员工周三未到岗”“被告明白合同约定的后果”“被告强硬拒绝”）。诉讼称谓后两个字、第二个字常作名字用字、
 *     右边又断得开的仍当姓名（“被告高峰未到庭”），星期、节日除外。
 */
export function plainWordAfterRole(text: string, j: number, name: string, litigation: boolean): boolean {
  const end = j + name.length;
  if (PREP_SURNAMES.has(name[0]!) && isWhereWhen(name.slice(1))) return !SAID_PERSON.test(text.slice(end, end + 18));
  if (PREP_SURNAMES.has(name[0]!) && LOOSE_GIVEN.has(name.slice(1)) && /^(?:、|\d(?!\d{3}年))/.test(text.slice(end, end + 5))) return true;
  // 名单里没有的（“联系人于永安，”“员工于永安2021年3月入职”）：后面就断开了或者写着年份的，当姓名：真是介词的话，“于、向”加两个字之后还得有话（D-592）
  if (PREP_SURNAMES.has(name[0]!) && name.length === 3 && !/[时期间日月年天前后内中上下本该此其各每处方院庭局所部边里外旁口侧底]/.test(name.slice(1)) && !isCalendarWord(name.slice(1)) && !ROLE_GIVEN.has(name.slice(1)) && !COMMON_WORDS.has(name.slice(1)) && /^(?:[，,。；;）)\n]|$|\d{4}年)/.test(text.slice(end, end + 5))) return false;
  if (SURE_RIGHT.test(text.slice(end, end + 6)) || RIGHT_ANCHORS.some((w) => text.startsWith(w, end))) return false;
  const after = text[end] ?? "";
  const open = after === "" || BOUNDARY.test(after) || NAME_DELIM.has(after) || after === "另";
  if (PREP_SURNAMES.has(name[0]!)) {
    if (isCountyName(name.slice(1)) && !SURE_GIVEN.has(name.slice(1)) && !LOOSE_GIVEN.has(name.slice(1))) return true;
    const kind = givenKind(name.slice(1));
    if (kind === "sure") return AFTER_NOT_NAME.test(text.slice(end, end + 3)) || (!openRight(text, end) && spansEnd(text, j + 1, end));
    if (kind === "loose" && LOOSE_GIVEN.has(name.slice(1))) return !openRight(text, end) || AFTER_NOT_NAME.test(text.slice(end, end + 3)) || spansEnd(text, j + 1, end);
    return !openRight(text, end) || wordAt(text, j + 1) !== "" || (!open && crossesWord(text, j, end, "both"));
  }
  // 分词的词表里也有“张三”“张三丰”这样的人名：头一个字几乎只作姓氏用的不查词
  const w = PURE_SURNAMES.has(name[0]!) ? "" : wordAt(text, j);
  if (w === "" || !(name.startsWith(w) || w.startsWith(name))) return isCalendarWord(name.slice(0, 2)) && !open;
  if (isCalendarWord(w)) return true;
  // “联系人周文涛另行核实”：词表里有“周文”，后面的“涛”是作名字用的字——名字比那个词长、末字又常作名字的，右边断不断得开都当姓名（宁可多遮）
  if (name.length > w.length) return !GIVEN_CHARS.has(name.at(-1)!);
  if (!open && !/\d/.test(after)) return true;
  // “员工高峰2021年3月入职”：右边直接是数字，末字又常作名字，也当姓名
  if (/\d/.test(after)) return !(w === name && GIVEN_CHARS.has(name.at(-1)!) && !ROLE_WORDS_AFTER.has(name));
  return !(litigation && w === name && GIVEN_CHARS.has(name.at(-1)!) && !ROLE_WORDS_AFTER.has(name));
}

/** 规则认出来的短名字，头一个字又常是别的词的一部分：替换别处文字时先看是不是跨在两个词之间（“每周三”“由于入职”“向法院”）。 */
const WEAK_BOTH = new Set([..."于向由和应但时都连国元明"]);
const WEAK_LEFT = new Set([..."周方任全"]);
/** 这份文字里有没有一处写明了他是一个人：“于长江，男”“法定代表人：于长江”“（签字）：向立春”。 */
const PERSON_LABEL = /(?:原告|被告|上诉人|申请人|第三人|法定代表人|负责人|代理人|联系人|经办人|证人|签字|签名|签章|姓名|本人)[^，。；：:\n]{0,8}[：:]\s?$/;
function saidPerson(text: string, value: string): boolean {
  for (let i = text.indexOf(value), n = 0; i >= 0 && n < 40; i = text.indexOf(value, i + value.length), n++) {
    if (SAID_PERSON.test(text.slice(i + value.length, i + value.length + 18)) || PERSON_LABEL.test(text.slice(Math.max(0, i - 16), i))) return true;
  }
  return false;
}
export function insideOtherWords(text: string, start: number, end: number, value: string, other = false): boolean {
  const head = value[0] ?? "";
  // 别的事项的名字本身就是平常的词（“高峰”“安宁”“平安”）：全所每个事项都要过一遍，只在左右都断得开时换（“用电高峰期”“侵害他人生活安宁的”不动，D-576）
  if (other && value.length <= 4 && wordAt(value, 0) === value) {
    if (/^(?:公司|集团|银行|保险|财产|财险|人寿|证券|信托|科技|股份)/.test(text.slice(end, end + 2))) return false;
    return !(openLeft(text, start) && openRight(text, end));
  }
  if (value.length > 3 || !(WEAK_BOTH.has(head) || WEAK_LEFT.has(head))) return false;
  if (PREP_SURNAMES.has(head)) {
    // 已经认出来的“于建国”“于春风”：只看这一处断不断得开，不再看名字本身像不像词（D-576、D-590）。“由于国庆放假”“面向海洋经济”左边成词、右边又断不开，不动
    const given = value.slice(1);
    const right = openRight(text, end);
    // 这一份里写明了是一个人的（“于长江，男”）：别处都是他
    if (saidPerson(text, value)) return false;
    // 地名、节令：左右都断得开、右边又不是顿号、数字和“签订、签收、出具”才换（“合同签订于北京”“请于国庆、中秋前交货”不动）
    if (isWhereWhenNarrow(given)) return !(openLeft(text, start) && right && !/^(?:[、\d另]|签|出具|到庭|出庭|设|交)/.test(text.slice(end, end + 2)));
    if (other && wordAt(value, 1) !== "" && givenKind(given) !== "sure") return !(openLeft(text, start) && right);
    if (AFTER_NOT_NAME.test(text.slice(end, end + 3))) return true;
    // “请于国庆、中秋前交货”：右边是在列举，左边又接不上
    if (LOOSE_GIVEN.has(given) && /[、\d]/.test(text[end] ?? "") && !openLeft(text, start)) return true;
    return !right && (spansEnd(text, start + 1, end) || crossesWord(text, start, start + 1, "left"));
  }
  if (openLeft(text, start) && (openRight(text, end) || text[end] === "的")) return false;
  return crossesWord(text, start, end, WEAK_BOTH.has(head) ? "both" : "left");
}
