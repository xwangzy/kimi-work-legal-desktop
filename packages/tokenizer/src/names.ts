/**
 * 自然人姓名识别（第 02 篇 §8.3：“自然人姓名的识别靠当事人词典 + 实体识别，漏识别的姓名仍会出站，L3a 事项须人工核对词典”）。
 *
 * G0 实现（规则，不依赖模型）：
 * 1. 当事人词典与事项令牌表中已有的自然人姓名：全文精确匹配（长者优先）；
 * 2. 角色词之后的姓名：原告/被告/申请人/甲方/法定代表人/委托代理人/证人/联系人/户名……（可跳过冒号与括注）+ 姓氏 + 1–2 字；
 * 3. 称谓之前的姓名：……先生/女士/律师/法官/经理……；
 * 4. 本段识别出的姓名在全文再匹配一遍（同一份材料里无上下文的出现也替换）。
 * 覆盖扩展（审计 P1-3，2026-10-13）：
 * 5. 音译名（含“·”及其变体“•‧・･∙⋅”与全角句点）：角色词之后，或其后紧跟称谓/言语动词时识别；词典命中照常（分隔符不计）；
 * 6. 拉丁字母姓名（“John Smith”“Zhang San”，2–4 个首字母大写或全大写的词）：**只在角色词之后**识别，含机构词（Inc/Ltd/Group……）的不算；
 * 8. 表头写法（姓名后紧跟性别、身份证号或联系电话说明，见 headerNames）。
 * 7. 昵称与职务称呼（老王、小李、王总、李工、张律、刘董、陈经理、赵主任……）：**只在该姓氏属于已知自然人**（词典、令牌表、本段识别）时识别，
 *    作为独立的值获得代号；称呼取称呼表中的最长匹配（“王总经理”整体识别），其后若紧跟会改变词义的字（“王总监”“王总是”“李工程”）则整段不识别。
 * 9. 职务、岗位、部门称谓之后的姓名（仓库管理员赵丽娟、业务员孙浩然、采购部 王晓雯；第 74 批，见 jobNameAt）：比角色词收得严，不确定的交二次检测；
 * 10. “全名（以下简称“赵姐 / 老周”）”：简称是同姓的昵称形态时，括号前的是自然人全名（见 definedNicknameNames）。
 * 11. 已识别姓名之后用“、 / 和 / 及 / 与”并列的姓名；“与 / 和 / 同 / 跟 + 姓名 + 共同行为（签约、协商、见面……）”里的姓名（第 75 批 S-7，见 enumeratedNames、pairedActionNames）：
 *     读名同职务那一支（jobNameAt）一样严，同一段文字里有它是机构、地名的写法时不认。
 * 偏向召回：误把普通词替换为代号只影响可读性（界面与交付件会还原），漏识别则姓名出站——漏识别率在合成测试集上如实报告。
 */
import { COMPOUND_SURNAMES, surnameAt } from "./surnames.ts";
import { toSimplified } from "./variants.ts";
import { contextNames } from "./context-names.ts";
import { ROLE_WORDS_AFTER } from "./role-words.ts";
import { unwordedNames } from "./unworded-names.ts";
import { pointsAt, CJK, STOP, NAME_DELIM, FUNCTION_BEFORE, ROLE_RE, CONTRACT_ROLES, LITIGATION_ROLES, PARTY_LABELS, CONJ_AFTER_ROLE, ROLE_FOLLOW_WORDS, labelOnly, HEADER_LABELS, partyFangAt, FUNCTION_SURNAMES, BOUNDARY, GIVEN_CHARS, HONORIFIC_RE, givenOk, COMMON_WORDS, SPEECH_RE, partyLabelEndsAt } from "./names/words.ts";
import { skipSeparators, listNames, headerNames } from "./names/headers.ts";
import { RIGHT_ANCHORS, SIDE_DOES, readName, GAP, readSpaced, spacedEndingAt } from "./names/read.ts";
import { readDottedAt, readLatinAt, dottedByContext } from "./names/translit.ts";
import { PURE_SURNAMES, nameish, openRight, PREP_SURNAMES, LOOSE_GIVEN, AFTER_NOT_NAME, isWhereWhen, SAID_PERSON, plainWordAfterRole, stillLooksLikeName, wordyOnly } from "./names/evidence.ts";
import { tableColumnNames, chatNames, moneyNames, rosterNames, plainRosterNames } from "./names/rosters.ts";
import { fileNameNames, chatWithNames, spreadRoleNames, signOffNames, bareSignatures, signedNames, titleParenNames, namesListedBefore } from "./names/signatures.ts";
import { jobTitleNames, definedNicknameNames } from "./names/jobs.ts";
import { governanceNames, signatureListNames, latinSignedNames } from "./names/governance.ts";
import { TITLES, onlyInsideWord } from "./names/nicknames.ts";
import { orgDefinedAliases, pairedActionNames, enumeratedNames } from "./names/pairs.ts";
import { orgNameElsewhere } from "./names/match.ts";
import { childNames, cuedNames, kinNames, withoutVerbTail } from "./names/kin.ts";
export { GIVEN_CHARS, NAME_RULES } from "./names/words.ts";
export { nicknameSurname, surnameOf, findNicknames } from "./names/nicknames.ts";
export { idHolderNames } from "./names/headers.ts";
export { plainNoun, fileNameNames } from "./names/signatures.ts";
export { jobNameAt, jobCueStarts } from "./names/jobs.ts";
export { stillLooksLikeName, isPrepPlace, insideOtherWords } from "./names/evidence.ts";
export { firmGoesOn, orgNameElsewhere, splitByWrap, matchDictionary, matcherFor } from "./names/match.ts";
export { readName } from "./names/read.ts";

/**
 * 规则识别出的候选姓名（去重；不含位置）。
 * `anchors`（第 75 批 S-7）：当事人词典、令牌表里的自然人在本段的位置（令牌化时这些位置已遮盖）——只作并列的锚点（“〔张伟〕、李娜在场”的李娜），本身不进结果。
 */
export function recognizeNames(text: string, o: { anchors?: readonly { start: number; end: number }[] } = {}): Set<string> {
  // 繁体材料（V56，D-597；识别引擎也常把“吴”读成“吳”）：换成简体认，结果按原文的字形给回去
  const simple = toSimplified(text);
  if (simple === text) return recognizeSimplified(text, o);
  const out = new Set<string>();
  for (const n of recognizeSimplified(simple, o)) {
    let seen = false;
    for (let i = simple.indexOf(n); i >= 0; i = simple.indexOf(n, i + n.length)) (out.add(text.slice(i, i + n.length)), (seen = true));
    if (!seen) out.add(n);
  }
  return out;
}
/** 复姓后面一个字就断的虚词与说法：不是名字的一部分（“钟离彧在微信里说过”，V56 新案 M：认成“钟离彧在”，清单里多出一个人）。 */
const AFTER_COMPOUND = /^(?:在|说|称|已|将|于|向|被|把|曾|未|是|与|和|也|又|还|均|不|没|就|对|从|经|的|（|\(|[，。；、：:,;]|$)/;
/** “长孙已成年”“东方已亮”里的不是姓；其余复姓很少作别的词用。 */
const COMPOUND_SURE = COMPOUND_SURNAMES.filter((x) => !["东方", "西门", "百里", "太史", "濮阳", "闻人", "南宫", "申屠", "长孙", "公孙", "宇文"].includes(x));
const COMPOUND_RE = new RegExp(`(${COMPOUND_SURE.join("|")})([一-龥])(?=([\\s\\S]{0,1}))`, "g");
/**
 * “沈岚在收到通知书后”“协助沈岚建立队伍”：两字的公司简称后面粘上一个字，恰好像三字名。
 * 前两个字在别处出现多次、后面接的字各不相同，而且接的多是“的、应、向、在”这类虚词，就不是姓名的前两个字。
 */
function shortFirmName(text: string, name: string): boolean {
  if (name.length !== 3 || !/^[在如建要由应向将需须可能会对给让请同与和及]$/.test(name[2]!)) return false;
  const head = name.slice(0, 2), next: string[] = [];
  for (let i = text.indexOf(head); i >= 0 && next.length < 60; i = text.indexOf(head, i + 2)) if (text[i + 2] !== name[2]) next.push(text[i + 2] ?? "");
  const loose = next.filter((c) => !CJK.test(c) || STOP.has(c) || NAME_DELIM.has(c)).length;
  return next.length >= 4 && new Set(next).size >= 3 && loose * 2 >= next.length;
}
function compoundNames(text: string, out: Set<string>): void {
  // 认多了一个字的先收回来：后面接着正文、末一字是虚词的，去掉末一字
  for (const n of [...out]) {
    if ([...n].length !== 4 || !COMPOUND_SURE.some((c) => n.startsWith(c)) || !/^[在说称已将于向被把曾未是与和也又还均不没就对从经的]$/.test(n[3]!)) continue;
    const goesOn = [...text.matchAll(new RegExp(n, "g"))].some((m) => CJK.test(text[m.index! + n.length] ?? ""));
    if (goesOn) {
      out.delete(n);
      out.add(n.slice(0, 3));
    }
  }
  for (const m of text.matchAll(COMPOUND_RE)) {
    const name = m[1]! + m[2]!;
    if (STOP.has(m[2]!) || FUNCTION_BEFORE.has(m[2]!) || [...out].some((n) => n.startsWith(name))) continue;
    if (AFTER_COMPOUND.test(m[3] ?? "")) out.add(name);
  }
}
function recognizeSimplified(text: string, o: { anchors?: readonly { start: number; end: number }[] }): Set<string> {
  const out = new Set<string>();
  ROLE_RE.lastIndex = 0;
  for (const m of text.matchAll(ROLE_RE)) {
    // “担任”其实是“承担”的后一字加下一词的首字（“不承担任何间接损失”）：不是角色词（第 27 批真实模型走查：
    // “何间接”被认成姓名，模型收到“不承担任〔自然人·1〕损失”，一条责任限制条款被改坏）
    if (m[0].startsWith("担任") && text[m.index! - 1] === "承") continue;
    const j = skipSeparators(text, m.index! + m[0].length);
    // 角色词后直接接“应”（中间没有冒号、空白、括注）是“应当”，不是姓“应”（第 35 批真实走查 R2：“甲方应进行验收”送给模型的是
    // “甲方〔自然人〕行验收”，审查意见据此误判“表述不完整”；短语表逐个补不完——表外 852 个常见“××方应＋动词”组合里 456 个被认成姓名）。
    // 只对合同当事人角色词这样处理：诉讼文书里“被告应晓明于 2025 年 3 月借款”没有标点也是姓名（第 29 批用例），有分隔的“甲方：应保国，”照常识别
    if (j === m.index! + m[0].length && text[j] === "应" && CONTRACT_ROLES.has(m[0])) continue;
    // 第 78 批盲评 T2（公司章程与助手写的尽调意见）：“经理应严格依法行使职权”“负责人应严格……”认出“应严格”，尽调报告里多出一个虚构的控股股东。
    // 职务、身份角色词（非诉讼文书的当事人称谓）后直接接“应”同样是“应当”；诉讼文书仍按第 29 批口径（“被告应晓明于……”）只排除常用短语
    if (j === m.index! + m[0].length && text[j] === "应" && !LITIGATION_ROLES.has(m[0])) continue;
    // 合同当事人代称（甲方、乙方、买方……）后没有分隔就直接接的两个字，是合同用语不是姓名（第 35 批真实走查 R3：竞业限制协议
    // “标准为乙方劳动合同解除或终止前……”把“劳动”登记成人名，此后材料与检索词里的“劳动合同法”“劳动争议”都被换成代号；
    // 同法造句，“乙方付款、乙方计算、乙方利息、乙方时限”等 330 组被误认）。代称后的真名在合同里写作“乙方：张三”“乙方（劳动者）：张三”，照常识别
    if (j === m.index! + m[0].length && PARTY_LABELS.has(m[0])) continue;
    // 非诉讼角色词后直接接连词、介词（V13 第 38 批）：“负责人和期限”“财务负责人由锦漪委派”“员工和家属”不是姓名
    if (j === m.index! + m[0].length && CONJ_AFTER_ROLE.has(text[j] ?? "") && !LITIGATION_ROLES.has(m[0])) continue;
    // 角色词后跟括注、括注后没有冒号就接连词（第 58 批真实复测：“站在受让方（目标公司）和投资方一边写”把“和投资”认成姓名，
    // 起草说明里多出一个虚构的当事人“和投资、方一边”）：是并列，不是“角色（身份）姓名”。写明冒号的（“受让方（目标公司）：和平”）照常识别
    if (j > m.index! + m[0].length && CONJ_AFTER_ROLE.has(text[j] ?? "") && !/[：:]/.test(text.slice(m.index! + m[0].length, j))) continue;
    // 非诉讼角色词后直接接“都＋动词”是副词（V14 第 39 批访谈纪要：“其他股东都缴齐了”把“都缴齐”列成自然人；法条“当事人都违反合同”）。
    // 有分隔的“证人：都明，”与诉讼文书“被告都晓峰辩称”照常识别
    if (j === m.index! + m[0].length && text[j] === "都" && CJK.test(text[j + 1] ?? "") && CJK.test(text[j + 2] ?? "") && !LITIGATION_ROLES.has(m[0])) continue;
    // 同样只在没有分隔、非诉讼角色词时：角色词后直接接常用词（“被监护人利益。”“股东查阅，”）不读姓名；“股东：利益民”照常
    if (j === m.index! + m[0].length && ROLE_FOLLOW_WORDS.has(text.slice(j, j + 2)) && !LITIGATION_ROLES.has(m[0])) continue;
    // 诉讼角色词后直接接这些常用词（第 78 批盲评 T3：“对被告强制执行”“被上诉人强求上诉人”“原告利用 Email 发送”“上诉人严格……”）：
    // 后面不是言语、出庭类动词或称谓（“被告全面辩称”“证人严格律师”仍是姓名）时不读姓名
    if (j === m.index! + m[0].length && LITIGATION_ROLES.has(m[0]) && ROLE_FOLLOW_WORDS.has(text.slice(j, j + 2)) && !RIGHT_ANCHORS.some((w) => text.startsWith(w, j + 2) || text.startsWith(w, j + 3))) continue;
    // “被告连业务蓝图设计都没有完成”（第 78 批盲评 T3）：“连……都 / 也”是让步结构，不是姓“连”
    if (j === m.index! + m[0].length && text[j] === "连" && /^连[^，。；：,;:\s]{1,10}?[都也]/.test(text.slice(j, j + 14))) continue;
    // “原告方 / 被告方”（第 78 批盲评 T3：“给被告方造成巨大损失”“被告方某某科技（北京）……辩称”认出“方造成”“方某某”）：诉讼角色词后直接接的“方”
    // 多是称谓的一部分。只在姓名之后紧跟标点或言语、出庭类动词时当姓“方”读（“原告方亦农诉称”）；空白、换行不算（OCR 断行）
    const fangLabel = j === m.index! + m[0].length && text[j] === "方" && LITIGATION_ROLES.has(m[0]);
    // “原告方回复‘好的’”“被告方答复称”：接的是这一方做的事，不是姓方的人（V56 第十轮界面评审 U8：事实里的“原告方回复”送出去成了“原告〔自然人〕”，助手说材料误写了“方回复”）
    if (fangLabel && SIDE_DOES.test(text.slice(j + 1, j + 3))) continue;
    // 角色词与姓名之间只有逗号、顿号（“……的股东，但通过投资关系”“副总经理、党组成员”“副总经理，国电南方……”，第 78 批盲评 T2 管理层简介与章程）：
    // 非诉讼角色词（职务、身份）后的逗号不是“角色：姓名”的分隔，姓名之后须有明确边界（标点、空白、称谓、言语动词）
    const commaOnly = j > m.index! + m[0].length && /^[，,、]+$/.test(text.slice(m.index! + m[0].length, j)) && !LITIGATION_ROLES.has(m[0]);
    // 音译名与拉丁字母姓名优先（否则“阿卜杜拉·买买提”会被截成“阿卜杜”）
    // “原告和房东的通话录音”“原告与单位的聊天记录”：是“和”某人，不是姓和（D-597）
    if (j === m.index! + m[0].length && /^[和与同跟及](?:(?:房东|单位|公司|客户|对方|家属|同事|领导|老板|房客|租客|邻居|朋友|父母|配偶|亲属)|[一-龥]{1,8}的(?:微信|聊天|通话|短信|录音|对话|往来|沟通|邮件|谈话))/.test(text.slice(j, j + 12))) continue;
    const special = readDottedAt(text, j) ?? readLatinAt(text, j);
    if (special) {
      out.add(special);
      continue;
    }
    // 函件与纪要表头只在冒号或空白之后读姓名（“记录显示”“主持召开”不是）
    if (labelOnly(m[0].replace(/[一二三四五六七八九十\d]+$/, "")) && !/[：:\s]/.test(text[m.index! + m[0].length] ?? "")) continue;
    // 角色词与姓名之间写明了冒号（“法定代表人：顾承远，董事长”“委托代理人：许蔓，”）同样是强证据：名字里可以有一个常作名字用字的功能字。
    // 第 57 批全量验收（D-232）：客户法定代表人“顾承远”的“承”在 STOP 里，18 张诉讼卡的材料只有“法定代表人：顾承远”这一种写法，一次都没认出，
    // 以真名发给了模型。仍要求姓名右边是标点、空白或文末（readName 的 hard），“法定代表人：承担……”这类不受影响。
    const strong = HEADER_LABELS.has(m[0].replace(/[一二三四五六七八九十\d]+$/, "")) || /[：:]/.test(text.slice(m.index! + m[0].length, j));
    // “当事人一方明确表示”（民法典第五百六十三条）：角色词后的“一”被当成序号（“证人一”），“方明”被认成姓名，学进事项令牌表后
    // 法条原文成了“当事人一〔自然人〕确表示”，助手起草的“卖方明知”在回读里也被换成代号、改不掉（V14 第 39 批真实走查 A）。
    // “一方、双方、对方……”里的“方”不作姓氏读，与称谓分支同一口径
    if (partyFangAt(text, j)) continue;
    let name = readName(text, j, strong);
    // 中间空着格写的：冒号后面，或者“审判员　张　伟”这样角色词与名字之间也空着格、名字后面就断开了的
    if (!name && surnameAt(text, j) >= 0 && new RegExp(`^[一-龥]{1,2}${GAP}`).test(text.slice(j, j + 3))) {
      const r = readSpaced(text, j);
      const spacedSep = new RegExp(`^${GAP}+$`).test(text.slice(m.index! + m[0].length, j));
      // “被告张　伟，男”“证人张　伟到庭”：紧接在称呼后面写的，名字后面断得开或者是“辩称、到庭”才认（D-597）
      const close = j === m.index! + m[0].length && r !== null && !FUNCTION_SURNAMES.has(r.name[0]!) && (PURE_SURNAMES.has(r.name[0]!) || nameish(r.name.slice(1))) && (openRight(text, r.end) || RIGHT_ANCHORS.some((w) => text.startsWith(w, r.end)));
      if (r && (strong || close || (spacedSep && (BOUNDARY.test(text[r.end] ?? "\n"))))) {
        out.add(r.name);
        continue;
      }
    }
    // “于和平”“向和平”：“和”平常当连接字，读名读不到这里（D-576）
    if (PREP_SURNAMES.has(text[j] ?? "") && LOOSE_GIVEN.has(text.slice(j + 1, j + 3)) && openRight(text, j + 3) && !AFTER_NOT_NAME.test(text.slice(j + 3, j + 6))) name = text.slice(j, j + 3);
    // “被告周敏当庭认可”：末字“当”是“当庭、当场、当日”的头一个字
    if (name && name.length === 3 && name.endsWith("当") && /^[庭场天日即面时]/.test(text.slice(j + 3, j + 4))) name = name.slice(0, 2);
    if (name) {
      const after = text[j + name.length] ?? "";
      const anchoredAfter = RIGHT_ANCHORS.some((w) => text.startsWith(w, j + name.length));
      if (fangLabel && !(after === "" || (BOUNDARY.test(after) && !/\s/.test(after)) || anchoredAfter)) continue;
      if (commaOnly && !(after === "" || BOUNDARY.test(after) || anchoredAfter)) continue;
      if (!strong && PREP_SURNAMES.has(name[0]!) && isWhereWhen(name.slice(1)) && !SAID_PERSON.test(text.slice(j + name.length, j + name.length + 18))) continue;
      if (j === m.index! + m[0].length && plainWordAfterRole(text, j, name, LITIGATION_ROLES.has(m[0]))) continue;
      // 直接接常用词的不是姓名；三字的，第三字也是名字用字、右边又有标点或“辩称、签字”一类动词的照认（“被告付清泉辩称”）
      if (!strong && ROLE_WORDS_AFTER.has(text.slice(j, j + 2)) && !(name.length === 3 && GIVEN_CHARS.has(name[2]!) && (after === "" || BOUNDARY.test(after) || NAME_DELIM.has(after) || anchoredAfter)) && !/^(?:[辩诉述]称|出庭|到庭|作证)/.test(text.slice(j + name.length))) continue;
      out.add(name);
      listNames(text, j + name.length, out, strong);
    }
  }
  dottedByContext(text, out);
  headerNames(text, out);
  const firms: string[] = [];
  tableColumnNames(text, out, firms);
  chatNames(text, out);
  moneyNames(text, out);
  rosterNames(text, out);
  plainRosterNames(text, out);
  for (const f of fileNameNames(text)) if (f.sure) out.add(f.value);
  chatWithNames(text, out);
  spreadRoleNames(text, out);
  signOffNames(text, out);
  bareSignatures(text, out);
  signedNames(text, out);
  titleParenNames(text, out);
  jobTitleNames(text, out);
  definedNicknameNames(text, out);
  governanceNames(text, out);
  signatureListNames(text, out);
  latinSignedNames(text, out);
  HONORIFIC_RE.lastIndex = 0;
  for (const m of text.matchAll(HONORIFIC_RE)) {
    const k = m.index!;
    // “北京东岳律师事务所”“广东智远律师事务所”（第 78 批盲评 T3：裁判文书首部的代理律所字号被认成姓名，如“东岳、智远、公明、宁创新、南凌云”一类）
    if (m[0] === "律师" && text.startsWith("事务所", k + 2)) continue;
    // 候选：姓氏 + 2 字 / 姓氏 + 1 字（复姓各加 1）
    const tries: string[] = [];
    for (const len of [4, 3, 2]) {
      const j = k - len;
      if (j < 0) continue;
      const s = surnameAt(text, j);
      if (s === 0 || len - s < 1 || len - s > 2) continue;
      const given = text.slice(j + s, k);
      if (!givenOk(given)) continue;
      if (COMMON_WORDS.has(text.slice(j, j + 2)) || COMMON_WORDS.has(text.slice(j + 1, j + 3))) continue;
      // “那封律师函”“第三笔9,600元仅有律师口述”“剩下的钱有律师费一项”：指那一份、说钱的，不是姓那、姓元、姓钱（V57 第十轮界面评审该改 5）
      if (s === 1 && pointsAt(text.slice(j, k), text[j - 1] ?? "")) continue;
      // 较长候选的“姓氏”若其实是前一个词的功能字（“和王明律师”的“和”），放弃较长候选
      if (s === 1 && FUNCTION_BEFORE.has(text[j]!) && surnameAt(text, j + 1) > 0) continue;
      if (partyFangAt(text, j)) continue;
      // 连词、情态字其实是前一个词的末字或词中连词（“向相应法域律师”“上传人和责任律师”）：前面紧挨着普通汉字时不认（V13 第 38 批）
      if (s === 1 && FUNCTION_SURNAMES.has(text[j]!) && j > 0 && CJK.test(text[j - 1]!) && !FUNCTION_BEFORE.has(text[j - 1]!)) continue;
      // “麻烦沈律师”（V14 第 39 批真实走查 A）：称谓前一个字本身是姓（“沈律师”是称呼），名字部分又没有常见名字用字——是“麻烦”+“沈律师”，不是三字名
      if (s === 1 && given.length === 2 && surnameAt(text, k - 1) > 0 && ![...given].some((c) => GIVEN_CHARS.has(c))) continue;
      tries.push(text.slice(j, k));
    }
    if (tries.length > 0) out.add(tries[0]!);
    else {
      const spaced = spacedEndingAt(text, k);
      if (spaced) out.add(spaced);
    }
  }
  SPEECH_RE.lastIndex = 0;
  for (const m of text.matchAll(SPEECH_RE)) {
    const k = m.index!;
    for (const len of [4, 3, 2]) {
      const j = k - len;
      if (j < 0) continue;
      const before = j === 0 ? "" : text[j - 1]!;
      // 当事方称谓之后直接写姓名再接言语动词（“转让方方明表示同意”“受让方方晓东签字确认”）：称谓等同边界（第 58 批 D-236）
      if (before !== "" && !BOUNDARY.test(before) && !FUNCTION_BEFORE.has(before) && !partyLabelEndsAt(text, j)) continue;
      const s = surnameAt(text, j);
      if (s === 0 || len - s < 1 || len - s > 2) continue;
      if (FUNCTION_BEFORE.has(text[j]!) && surnameAt(text, j + 1) > 0 && s === 1) continue;
      // 言语动词前的“应事先（说明）”“由财务（确认）”“向贵方（确认）”：姓氏位置是连词、介词或情态词，只有这一条弱证据时不认（V13 第 38 批）
      if (s === 1 && FUNCTION_SURNAMES.has(text[j]!)) continue;
      if (partyFangAt(text, j)) continue;
      const given = text.slice(j + s, k);
      if (!givenOk(given, false)) continue;
      if (COMMON_WORDS.has(text.slice(j, j + 2))) continue;
      // 只有“后面跟言语动词”这一条弱证据：名字须含常见名字用字（V13 第 38 批 W4：“现有证据支持主张”认出“支持”，
      // 学进事项令牌表后意见书里的“裁判支持数额”“能否同时支持”全被换成自然人代号；历次材料里还有“区分×31、权限×22、利益×20、危险×19”）
      // 称呼形态（“王总表示”“李工称”）是昵称，照常认出
      if (!TITLES.includes(given) && ![...given].some((c) => GIVEN_CHARS.has(c))) continue;
      out.add(text.slice(j, k));
      break;
    }
  }
  contextNames(text, out);
  unwordedNames(text, out);
  // 并列与“与某某签约”（第 75 批 S-7）：放在各支之后，前面认出的姓名都可作并列的锚点
  const orgAliases = orgDefinedAliases(text);
  pairedActionNames(text, out, orgAliases);
  enumeratedNames(text, out, o.anchors ?? [], orgAliases);
  namesListedBefore(text, out);
  // 列明退役的误认值任何一支都不出（第 29 批真实走查：“甲方向乙方采购”里“方采”先被令牌表换掉，“向乙”后面看不到“方”，
  // 没有边界的那一支又把“向乙”认了出来，合同第 3.1、4.2、6.1 条的“向乙方”跟着被换成代号）
  // “仲裁员司徒屹独任审理”“王敏独自前往”：末字“独”每一处都接着“任、自、立”的，是后一个词的头一个字
  for (const n of [...out]) if (n.length >= 3 && n.endsWith("独") && text.split(n).slice(1).every((rest) => /^[任自立]/.test(rest))) out.delete(n), out.add(n.slice(0, -1));
  // 股东那一列里像公司简称的（“施耐德”“平安信”）：别处没再出现，就不凭单独一格当人名
  for (const f of new Set(firms)) if (text.split(f).length - 1 <= firms.filter((x) => x === f).length) out.delete(f);
  for (const n of out) if (!stillLooksLikeName(n) || orgNameElsewhere(text, n) || onlyInsideWord(text, n)) out.delete(n);
  for (const n of [...out]) if (shortFirmName(text, n)) out.delete(n);
  // “其父母均健在”：“母均健”不是人名
  for (const n of out) if (n.startsWith("母") && text.split(n).slice(0, -1).every((left) => left.endsWith("父"))) out.delete(n);
  compoundNames(text, out);
  kinNames(text, out);
  childNames(text, out);
  // 按身份词认的这一支放在最后：别处写着“康佳集团”的不当人名，已经认出更长的（“艾力·阿不力孜”）不再单拆一截，多带了下一个词头一个字的也不要
  const cued = new Set<string>();
  cuedNames(text, cued);
  for (const n of cued) if (!orgNameElsewhere(text, n) && ![...out].some((x) => x !== n && ((x.length > n.length && x.startsWith(n) && /[·•]/.test(x)) || (n.startsWith(x) && surnameAt(n, 0) === 2 && n.length === x.length + 1)))) out.add(n);
  for (const n of out) if (wordyOnly(text, n)) out.delete(n);
  return withoutVerbTail(text, out);
}
