/** 昵称与职务称呼（老王、王总）。 */
import { surnameAt } from "../surnames.ts";
import { FUNCTION_BEFORE, ROLE_CUES, BOUNDARY, CJK } from "./words.ts";

// ── 昵称与职务称呼 ───────────────────────────────────────────────

/** 称呼表（最长匹配优先）。“总监”不在表中：“王总监”不识别，也不会被截成“王总”。 */
export const TITLES = [
  "副总经理", "总经理", "副董事长", "董事长", "副总裁", "总裁", "副总", "经理", "主任", "局长", "处长", "科长", "厂长", "行长", "院长",
  "所长", "部长", "校长", "书记", "队长", "主管", "顾问", "老师", "师傅", "总", "董", "工", "律", "姐", "哥",
].sort((a, b) => b.length - a.length);
/** 称呼之后允许紧跟的字（动词、介词、助词的首字）；“是/会/则/之/共/计/监/裁/经/程/师”等会改变词义的字不在其中。 */
const NICK_FOLLOW = new Set([..."说称表在和与跟及等让给已也都又还就对向于为被把从提要请不没认签打找来去告问讲答回介吗呢啊吧了的曾当亲本所再确承拒负主参通核审查看知希建指强坚否陈补借欠交付购租住同带"]);
/** 单字称呼与“老/小 + 姓”前面允许的字（句首、标点之外）：功能字与“联系/致电/拜访/通知……”的尾字。 */
const NICK_LEFT = new Set([...FUNCTION_BEFORE, ..."系电访见约陪称说告知诉问"]);
/** 形似昵称的常用词（“小区”“小于”“小时”“法律”“员工”“古董”“空姐”……）。 */
export const NICK_EXCLUDE = new Set([
  "老师", "老庄", "小区", "小于", "小时", "小白", "小康", "小米", "小麦", "小车", "小童", "小孔", "小商", "小程", "小龙", "小牛", "小毛",
  "法律", "纪律", "规律", "定律", "旋律", "韵律", "格律", "戒律", "一律", "自律", "金律", "音律", "刑律",
  "员工", "职工", "人工", "加工", "施工", "化工", "电工", "木工", "车工", "农工", "劳工", "民工", "技工", "分工", "开工", "停工", "完工", "竣工",
  "复工", "用工", "务工", "打工", "怠工", "罢工", "美工", "手工", "义工", "童工", "女工", "包工", "监工", "军工", "石工", "金工", "钳工", "焊工",
  "瓦工", "漆工", "矿工", "船工", "帮工", "散工", "零工", "长工", "短工", "雇工", "招工", "做工", "上工", "下工", "收工", "赶工", "旷工",
  "汇总", "古董", "校董", "副董", "执董", "空姐", "表姐", "堂姐", "师姐", "学姐", "大姐", "阿姐", "大哥", "表哥", "堂哥", "师哥", "学哥", "帅哥",
  "阿哥", "老哥", "八哥", "高工",
]);
/** 姓氏“信”前面紧跟这些字时，是“微信、短信、来信”的后一字（V56 真实任务：“申请人微信催要离职证明”里的“信催要”被换成代号，律师还得去事实页改）。 */
// 司：“公司林律师”“聘任或者解聘公司总经理”里的“司林、司总经理”；时：“临时存款账户”（V57 真实章程、对账单）
const WORD_TAIL: Readonly<Record<string, string>> = { 信: "微短电来回通书致发收去私音手亲确相自诚守失征资授", 司: "公上", 时: "临同及按准届平随小" };
/** 这一处的姓氏字其实是前一个词的末字（跳过中间的空格）。 */
const tailOfWord = (text: string, at: number, surname: string): boolean => (WORD_TAIL[surname] ?? "").includes(text.slice(Math.max(0, at - 3), at).trimEnd().at(-1) ?? "\u0000");
export function onlyInsideWord(text: string, name: string): boolean {
  if (!WORD_TAIL[name[0] ?? ""]) return false;
  let at = text.indexOf(name);
  if (at < 0) return false;
  for (; at >= 0; at = text.indexOf(name, at + 1)) if (!tailOfWord(text, at, name[0]!)) return false;
  return true;
}

export const ROLE_END_RE = new RegExp(`(?:领导|老板|高管|客户|东家|${ROLE_CUES.join("|")})(?:[一二三四五六七八九十]|\\d{1,2})?[\\s：:，,、]*$`);

function leftOk(text: string, i: number, roleOk: boolean): boolean {
  if (i === 0) return true;
  const c = text[i - 1]!;
  if (BOUNDARY.test(c) || c === "〕" || !CJK.test(c) || NICK_LEFT.has(c)) return !/[0-9A-Za-z]/.test(c);
  return roleOk && ROLE_END_RE.test(text.slice(Math.max(0, i - 12), i));
}

/**
 * 左边界清楚、姓氏又是本案已知的人时，右边只排除会把称呼变成另一个词的字（V56 真实访谈纪要：“鲍总那 30% 里头”“挂在鲍总名下”以真名发了出去）。
 * 原先只收一张“后面可以跟哪些字”的表，口语里跟在称呼后面的说法补不完：七千句试下来漏三分之一。
 */
const TITLE_BREAK: Readonly<Record<string, string>> = {
  工: "程作资人业艺时期地商伤会具厂序种龄匠牌贸信装棚",
  董: "事监",
  律: "师所",
  姐: "妹夫",
  哥: "们",
  长: "期达远久江沙度短",
  理: "部室层人",
  任: "医护委务",
  管: "部机单人员",
  记: "员录载",
};
/** “总”和后面的字组成“总监、总额、总结”一类词。 */
const TOTAL_WORDS = /^(?:[监则之裁额量价体部局署]|共(?!同)|计(?!划)|经[理济销]|数(?!次)|公(?!开)|承[包揽接]|包(?![括了])|结[算构余果论了]|账(?!户)|会[计议员场])/;
/** “老/小 + 姓”后面再接一个字就成了普通词的。 */
const SMALL_WORDS = /^(?:[老小].子|小(?:方[块面桌]|高[层峰考中]|金[额库属]|包[装间干裹]|成本|单[元位间]|花[园费]|水[电泵]|段[落]|路[口段]|石[子块]|池[塘]|房[间子]|年夜|白[条板菜]|万元|平[米方]|任务|计划|明显|安全|白鼠|黄[车鱼金])|老(?:房[子屋]|城[区]|年[人]|成员|白[姓]|黄[历牛]|路[线]|单[位子]|司机|管[道线]|相[识好]))/;

function rightLoose(text: string, i: number, e: number): boolean {
  const c = text[e];
  if (c === undefined) return true;
  if (/[A-Za-z]/.test(c)) return false;
  if (text[i] === "老" || text[i] === "小") return !SMALL_WORDS.test(text.slice(i, e + 1));
  if (/[0-9]/.test(c)) return text[e - 1] !== "工";
  if (text[e - 1] === "总") return !TOTAL_WORDS.test(text.slice(e, e + 2));
  return !(TITLE_BREAK[text[e - 1]!] ?? "").includes(c);
}

function rightOk(text: string, e: number): boolean {
  const c = text[e];
  if (c === undefined) return true;
  if (/[0-9A-Za-z]/.test(c)) return false;
  return !CJK.test(c) || NICK_FOLLOW.has(c);
}

/** 昵称形态（“老王”“小欧阳”“王总”“陈经理”）的姓氏；不是昵称形态返回 null。 */
export function nicknameSurname(value: string): string | null {
  const v = value.trim();
  if (NICK_EXCLUDE.has(v)) return null;
  if ((v[0] === "老" || v[0] === "小") && v.length >= 2) {
    const s = surnameAt(v, 1);
    if (s > 0 && v.length === 1 + s) return v.slice(1);
  }
  const s = surnameAt(v, 0);
  if (s > 0 && TITLES.includes(v.slice(s))) return v.slice(0, s);
  return null;
}

/** 中文姓名的姓氏（须有 1–3 字的名；音译名、拉丁字母姓名返回 null）。 */
export function surnameOf(value: string): string | null {
  const v = value.trim();
  if (!/^[一-龥]{2,5}$/.test(v)) return null;
  const s = surnameAt(v, 0);
  return s > 0 && v.length > s ? v.slice(0, s) : null;
}

/**
 * 昵称与职务称呼的位置（只认 `surnames` 中的姓氏）。规则：
 * - “老/小 + 姓”：前面是句首、标点、功能字（和、跟、请、找、联系……）；后面是标点或动词、介词、助词；
 * - “姓 + 称呼”：称呼取最长匹配（“王总经理”整体）；单字称呼（总/董/工/律/姐/哥）前面的要求同上（角色词之后也可）；
 * - 后面紧跟会改变词义的字（“王总监”“李工程”）或字母：整段不识别；形似昵称的常用词（小区、小时、法律、员工……）不识别。
 */
export function findNicknames(
  text: string,
  surnames: ReadonlySet<string>,
  /** 已作为自然人识别过的昵称写法（本段上下文识别或令牌表）：姓氏不在 `surnames` 中也按同一边界规则识别这个写法本身。 */
  allowed: ReadonlySet<string> = new Set(),
): { start: number; end: number; value: string }[] {
  const out: { start: number; end: number; value: string }[] = [];
  if (surnames.size === 0 && allowed.size === 0) return out;
  const allowedSurnames = new Set([...allowed].map((v) => nicknameSurname(v)).filter((x): x is string => x !== null));
  const known = (i: number): number => {
    const s = surnameAt(text, i);
    const has = (x: string) => surnames.has(x) || allowedSurnames.has(x);
    if (s === 2 && has(text.slice(i, i + 2))) return 2;
    if (s >= 1 && has(text[i]!)) return 1;
    return 0;
  };
  const ok = (v: string, surname: string): boolean => surnames.has(surname) || allowed.has(v);
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    // 老王 / 小李
    if ((c === "老" || c === "小") && leftOk(text, i, false)) {
      const s = known(i + 1);
      if (s > 0) {
        const v = text.slice(i, i + 1 + s);
        if (ok(v, v.slice(1)) && !NICK_EXCLUDE.has(v) && rightLoose(text, i, i + 1 + s)) {
          out.push({ start: i, end: i + 1 + s, value: v });
          i += 1 + s;
          continue;
        }
      }
    }
    // 王总 / 陈经理 / 王总经理
    const s = known(i);
    if (s > 0) {
      const title = TITLES.find((t) => text.startsWith(t, i + s));
      if (title && !tailOfWord(text, i, text[i]!)) {
        const v = text.slice(i, i + s + title.length);
        const single = title.length === 1;
        // 已识别过的这个写法本身（allowed）不再要求左边界：它已在某处有过自然人上下文；右边界与常用词排除照旧（“王总监”仍不识别）
        if (ok(v, text.slice(i, i + s)) && !NICK_EXCLUDE.has(v) && (!single || leftOk(text, i, true) ? rightLoose(text, i, i + s + title.length) : allowed.has(v) && rightOk(text, i + s + title.length))) {
          out.push({ start: i, end: i + s + title.length, value: v });
          i += s + title.length;
          continue;
        }
      }
    }
    i += 1;
  }
  return out;
}
