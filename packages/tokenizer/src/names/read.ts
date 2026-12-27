/** 从某个位置往后读出一个姓名，含字间留空的写法。 */
import { surnameAt } from "../surnames.ts";
import { isPlaceName } from "../variants.ts";
import { wordAt } from "../word-bound.ts";
import { isCountyName } from "../places.ts";
import { SPEECH_VERBS, HONORIFICS, PARTY_LABELS, ORDINAL_STEM, ORDINAL_NO, CJK, COMMON_WORDS, NEVER_GIVEN, CLEAN_TERM, BOUNDARY, givenOk, NAME_END_BEFORE_PUNCT, strongGivenOk, FUNCTION_BEFORE, ROLE_FOLLOW_WORDS, ROLE_FOLLOW_PHRASES, ROLE_AFTER_FUNCTION, STOP, NOT_GIVEN, ROLE_GIVEN, NAME_DELIM, ORG_TAIL, GIVEN_CHARS } from "./words.ts";
import { OUGHT_TO, stillLooksLikeName, PURE_SURNAMES, nameish, SURE_GIVEN, LOOSE_GIVEN, isWhereWhen } from "./evidence.ts";
import { TITLES } from "./nicknames.ts";
import { ROLE_START, NOT_NAME_TAIL, JOB_TAIL } from "./headers.ts";

/** 姓名的明确右边界（除标点、空白、文末外）：言语动词、称谓、出庭类动词。 */
/** “原告方”“被告方”后面常接的动作与称谓 */
export const SIDE_DOES = /^(?:回复|答复|回函|回应|回话|回信|回称|来函|来信|发函|去函|复函|致函|提交|提供|提出|催告|催款|催要|催讨|通知|交付|交货|付款|支付|代表|代理|律师|人员|员工|同意|拒绝|承诺|签收|验收|起诉|申请|举证|质证|请求|补充|解释|当庭|庭审|庭后|反驳|抗辩|认可|自认|自行|主动|单方|负责|出庭|到庭|发送|发来|转来|寄出|寄送|垫付|退回|退还|扣留|扣款|派人|派员|报修|维修|违约|履行|解除|终止|撤回|变更|增加|放弃|保留)/;
export const RIGHT_ANCHORS = [...SPEECH_VERBS, ...HONORIFICS, "出庭", "到庭", "作证"].sort((a, b) => b.length - a.length);

/** 常紧跟在姓名后的时间、副词（头一个字不作名字末字）。 */
export const AFTER_NAME_WORDS = new Set(["当日", "当天", "当场", "当时", "当晚", "当即", "当面", "当月", "当年", "当期", "已经", "曾经", "于当",
  // 第 78 批盲评 T3：“总经理李明始终未予确认”“李明既不提出”“赵强通过 EMS 发送”“项目经理孙伟尽快履行”“赵强至今”读成三字名
  "始终", "既不", "既未", "既没", "通过", "尽快", "至今", "一直", "亲自", "多次", "仍未", "仍然",
  // 第 79 批真实尽调材料（董事会决议）：“同意原董事蔺晗辞去董事职务”读成“蔺晗辞”，送出去的是“〔自然人〕去董事职务”
  "辞去", "辞职", "担任", "主持", "兼任"]);

/** 介词“向”加机关、对象（V56 真实尽调：法条“为其职工向社会保险经办机构申请”读出“向社”，学进令牌表后法条送出去就残了）。 */
const TO_WHOM = /^向(?:社会|两[个名位被]|更|质权|保[理险]|劳动|采|用人|国家|登记|仲裁|人民|公安|公司|税务|市场|债[权务]|相关|有关|有权)/;

/** 与“行”成对作名字的字，和“行”后面组成常用词的字。 */
const XING_GIVEN = new Set([..."景知慎敬笃致天言允思守立修明德易健"]);
const XING_WORD = new Set([..."使驶政为走权业程贿径李事长号员列情"]);

/** 从 j 起读一个姓名：姓氏 + 1–2 个名字；不是姓名返回 null。 */
export function readName(text: string, j: number, strong = false): string | null {
  const s = surnameAt(text, j);
  if (s === 0) return null;
  // 姓氏字后面紧接合同当事人代称（第 76 批真实回归 L-cr1：“知识产权仍归乙方，但乙方应确保……”——角色词“乙方”跳过逗号后把“但乙”读成姓名，
  // 助手回读的修订稿第 10.1 条成了“〔自然人〕方应确保”，独立复核当成代号漏进交付件，修正段又把“但”删掉了）：那个“姓氏”是前一个词的末字
  // （连词、介词），后面的“乙方”是代称不是名字。同理“于甲方”“将乙方”“向丙方”。
  if ([...PARTY_LABELS].some((w) => text.startsWith(w, j + s))) return null;
  // 合同方内的序号（第 76 批 L 回归 L-cr4 增资协议：“丁方（原股东）：丁一　沈拂柳；丁二　杭州……；丁三　宁波……”）：“丁一”学进事项令牌表后，
  // 签字栏“丁一（签字）”、助手写的“丁一未列入股权表”都成了〔自然人〕，复核造出一个不存在的主体，修订稿把“丁一”序号删了。
  // 天干字加单个数字、后面不再接名字，且本段另有“丁方”或同一天干的其他序号（丁二、丁三）时是序号；单独出现的“丁一”仍可能是真名，照常认
  if (s === 1 && ORDINAL_STEM.has(text[j]!) && ORDINAL_NO.test(text[j + 1] ?? "") && !CJK.test(text[j + 2] ?? "")) {
    const stem = text[j]!;
    const rest = text.slice(0, j) + "\u0000\u0000" + text.slice(j + 2);
    if (rest.includes(`${stem}方`) || new RegExp(`${stem}[一二三四五六七八九十](?![\\u4e00-\\u9fa5])`).test(rest)) return null;
  }
  if (TO_WHOM.test(text.slice(j, j + 4))) return null;
  // “应继承”“应清偿”：三个字不认，退一步也不认前两个字
  if (OUGHT_TO.test(text.slice(j, j + 3))) return null;
  // “负责人：桓台项目部”“收货人：韶山路仓库”：头两个字是地名，后面接着项目部、路、厂（D-597）
  if (s === 1 && (isPlaceName(text.slice(j, j + 2)) || isCountyName(text.slice(j, j + 2))) && /^(?:项目|路|街|大道|分|工厂|厂|仓|店|站|办事处|基地|园区|工地|市|县|区|镇|乡|村)/.test(text.slice(j + 2, j + 5))) return null;
  if (COMMON_WORDS.has(text.slice(j, j + 2)) || (s === 1 && NEVER_GIVEN.has(text.slice(j + 1, j + 3))) || CLEAN_TERM.test(text.slice(j, j + 4))) return null;
  // 有明确右边界（标点、空白、文末）：名字可含常作名字用字的功能字（“原告：张明月，”）
  for (const g of [2, 1]) {
    const given = text.slice(j + s, j + s + g);
    const at = j + s + g;
    const after = text[at] ?? "";
    const hard = after === "" || BOUNDARY.test(after) || HONORIFICS.some((w) => text.startsWith(w, at));
    const anchored = hard || RIGHT_ANCHORS.some((w) => text.startsWith(w, at));
    // 介词、连词作名字末字（NAME_END_BEFORE_PUNCT）：右边是标点或文末，或直接是言语、出庭类动词（“钱季同签字”——“同”后没有宾语，不是介词）；称谓不算
    const verbAfter = RIGHT_ANCHORS.some((w) => !HONORIFICS.includes(w) && text.startsWith(w, at));
    const prepOk = after === "" || BOUNDARY.test(after) || verbAfter;
    if (given.length !== g || !anchored || !(givenOk(given, hard || (prepOk && NAME_END_BEFORE_PUNCT.has(given[1] ?? "")), prepOk) || (strong && hard && strongGivenOk(given)))) continue;
    // “姓氏”其实是前一个词的功能字（“向双方，”）：不认
    if (s === 1 && FUNCTION_BEFORE.has(text[j]!) && surnameAt(text, j + 1) > 0) continue;
    // 列明退役的误认值即使有边界也不认（第 29 批：“到达甲方时生效，”）
    if (!stillLooksLikeName(text.slice(j, j + s + g))) continue;
    return text.slice(j, j + s + g);
  }
  if (ROLE_FOLLOW_WORDS.has(text.slice(j, j + 2)) || ROLE_FOLLOW_PHRASES.test(text.slice(j, j + 8))) return null;
  if (s === 1 && FUNCTION_BEFORE.has(text[j]!) && ROLE_AFTER_FUNCTION.test(text.slice(j + 1, j + 9))) return null;
  const g1 = text[j + s];
  const g2 = text[j + s + 1];
  if (!g1 || !CJK.test(g1) || STOP.has(g1) || NOT_GIVEN.has(g1) || (g2 && ROLE_GIVEN.has(g1 + g2))) return null;
  let len = s + 1;
  // 两字名的名字与下一个字组成常用词（第 78 批盲评 T3：“向被告 付相应的费用”认出“付相”）：不是姓名
  if ((!g2 || STOP.has(g2) || NOT_GIVEN.has(g2)) && g2 && COMMON_WORDS.has(g1 + g2)) return null;
  // 名字后紧跟“当日、当天、当场、当时……”：第二字是这个词的头一个字，不是名字（V14 第 39 批 L2 劳动答辩：“部门负责人王磊当日 18:22 点击同意”
  // 认成“王磊当”，同一人有两个代号、助手当成身份记载矛盾；表里只有“王磊当”，同一份材料里“系王磊让其……”“应王磊要求”以真名发给了模型）
  if (g2 && CJK.test(g2) && !STOP.has(g2) && !NOT_GIVEN.has(g2) && !AFTER_NAME_WORDS.has(g2 + (text[j + s + 2] ?? ""))) len = s + 2;
  // “景行、知行、慎行”是成对的名字用字（V56 真实尽调：“员工郎景行酸液灼伤”截成“郎景”，报告里成了“郎景发生酸液灼伤（材料原文作‘行酸液灼伤’）”）；
  // 后面接成“行使、行驶、行政……”的照旧取短
  if (g2 === "行" && XING_GIVEN.has(g1) && !XING_WORD.has(text[j + s + 2] ?? "")) len = s + 2;
  const next = text[j + len] ?? "";
  // 姓名后紧跟标点或常见动词、介词：姓名到此为止；否则可能是机构名的开头（“张家港市……有限公司”）
  if (next !== "" && CJK.test(next) && !NAME_DELIM.has(next) && ORG_TAIL.test(text.slice(j))) return null;
  return text.slice(j, j + len);
}

export const GAP = "[ \\u00a0\\u3000]";
/**
 * 中间空着格写的姓名（V56，D-591；第七轮安全评审 M2）：签字栏、落款、花名册里两个字的名字常写成“张　伟”，跟三个字的对齐；也有写“王　建　国”“王 建国”的。
 * 原先一处都不认，也没有提示。只在写明了是姓名的地方读（冒号后、签字栏、“，男”之前、姓名列、“审判员”后），读出来去掉空格，跟连着写的是同一个人。
 */
export function readSpaced(text: string, j: number): { name: string; end: number } | null {
  const seg = /^[一-龥 \u00a0\u3000]{3,40}/.exec(text.slice(j, j + 40))?.[0];
  if (!seg) return null;
  const words = [...seg.matchAll(/[一-龥]+/g)].map((m) => ({ w: m[0], at: m.index!, end: m.index! + m[0].length }));
  const gap = (x: (typeof words)[number], y: (typeof words)[number]): number => y.at - x.end;
  // “李　电话：138……”：冒号前那个词是下一栏的名目；名目本身也隔开写的（“　　安 装 地 点：”），从冒号往回整串去掉（D-597；空白表单认出“安装地”）
  if (/^(?:[：:]|[（(](?:盖章|公章|印章))/.test(text.slice(j + seg.length, j + seg.length + 4))) {
    const last = words.pop();
    if (last?.w.length === 1) {
      let at = last;
      const step = words.length > 0 ? gap(words.at(-1)!, last) : 0;
      while (words.length > 0 && words.at(-1)!.w.length === 1 && gap(words.at(-1)!, at) <= step) at = words.pop()!;
    }
  }
  const [a, b, c, d] = words;
  if (!a || !b || a.at !== 0 || surnameAt(a.w + "某", 0) !== a.w.length) return null;
  // 一整行都是隔开写的单字（“高 级 人 民 法 院”“方 正 证 券”）是标题、名目
  if ((words.length > 4 || (words.length === 4 && gap(a, b) === gap(b, c!) && gap(b, c!) === gap(c!, d!) && surnameAt(c!.w + "某", 0) === 0)) && words.every((x) => x.w.length === 1)) return null;
  const ok = (given: string, end: number): { name: string; end: number } | null =>
    COMMON_WORDS.has(a.w + given) || COMMON_WORDS.has(given) || TITLES.includes(given) || ROLE_START.test(given) || plainJoined(a.w + given) || !strongGivenOk(given) || !stillLooksLikeName(a.w + given) ? null : { name: a.w + given, end: j + end };
  // “被告张　伟辩称”“张　伟先生”“与张　伟的聊天记录”：后面的话跟名字连着写（D-597）
  if (b.w.length >= 2 && (PURE_SURNAMES.has(a.w) || nameish(b.w.slice(0, 1))))
    for (const n of [1, 2])
      if (b.w.length > n && (RIGHT_ANCHORS.some((w) => b.w.startsWith(w, n)) || SPACED_THEN.test(b.w.slice(n)))) {
        const r = ok(b.w.slice(0, n), b.at + n);
        if (r) return r;
      }
  if (b.w.length === 2) return wordAt(b.w, 0) === b.w && !SURE_GIVEN.has(b.w) && !LOOSE_GIVEN.has(b.w) && !isWhereWhen(b.w) && ![...b.w].every((x) => GIVEN_CHARS.has(x)) ? null : ok(b.w, b.end);
  if (b.w.length !== 1) return null;
  // “张　伟　李　强”是两个人，“王　建　国”是一个人
  if (c?.w.length === 1 && !/[男女]/.test(c.w) && a.w.length === 1 && gap(a, b) === gap(b, c) && !(d?.w.length === 1 && surnameAt(c.w + "某", 0) > 0)) return ok(b.w + c.w, c.end);
  return ok(b.w, b.end);
}
const SPACED_THEN = /^(?:与|和|于|的(?:微信|聊天|通话|短信|录音|签名|签字)|身份证|户口|自愿|在场|未到|已到|收到|确认|承担|出具|签订|支付)/;
const SPACED_END = new RegExp(`(?:^|[^一-龥]|[：:，,；;。、）)\\n])([一-龥]{1,2}${GAP}{1,4}[一-龥](?:${GAP}{0,4}[一-龥])?)$`);
/** 隔开写的几个字拼起来是一个平常的词或者岗位、处所（“文 员”“门 卫 室”）。 */
const plainJoined = (v: string): boolean => surnameAt(v, 0) === 1 && (NOT_NAME_TAIL.has(v.at(-1)!) || JOB_TAIL.has(v.at(-1)!) || (!PURE_SURNAMES.has(v[0]!) && !nameish(v.slice(1)) && !SURE_GIVEN.has(v.slice(1)) && wordAt(v, 0) !== ""));
/** 位置 k 之前紧挨着的一个中间空着格的姓名。 */
export function spacedEndingAt(text: string, k: number): string | null {
  const from = Math.max(0, k - 16);
  const m = SPACED_END.exec(text.slice(from, k));
  if (!m) return null;
  const at = k - m[1]!.length;
  const r = readSpaced(text, at);
  return r && r.end === k ? r.name : null;
}
