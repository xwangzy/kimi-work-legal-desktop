/**
 * 两三个字是不是一个平常的词（V56，D-560）：“员工周三未到岗”“原告向派出所报案”“被告于一审判决后”——周、于、向、国、元、明都是姓氏，
 * 角色词后面直接接这些词会被读成姓名；误认的值登记进事项之后，“每周三例会”“由于入职”“向法院提交”又被逐处换坏。
 * 此前靠补词表，补不完。这里用运行时自带的中文分词判断，只在证据弱的地方用（角色词后没有标点直接接、规则认出的短名字替换别处文字）：
 * 律师登记的当事人、有标点性别等明确写法的姓名都不经过这里。分词不可用时返回“不是词”，照旧遮盖。
 */
import { chineseSegmenter } from "./segmenter.ts";

/** 分词不认、诉讼文书里常见的词。 */
const LEGAL_WORDS = /^(?:[一二再初原终]审|庭[前后审上下]|诉[前后中]|[当次翌同即昨今本][日年月天晚]|事发|案发|期[内满前]|年[初底末中]|月[初底末中]|[上下]周|举证|答辩|[上下本去今]年|近[期日年])/;
/** 星期、节日、月份：单独出现时也不是姓名。 */
const CALENDAR = /^(?:周[一二三四五六日天末]|国庆[节期假]?|元旦[节假]?|元月|元宵|明[天日年晚早])$/;
export const isCalendarWord = (v: string): boolean => CALENDAR.test(v);

/** 从 at 起的第一个词（两个字以上）；不是词返回空。 */
export function wordAt(text: string, at: number): string {
  const legal = LEGAL_WORDS.exec(text.slice(at, at + 4))?.[0];
  if (legal) return legal;
  const s = chineseSegmenter();
  if (!s) return "";
  for (const x of s.segment(text.slice(at, at + 10))) return x.isWordLike && x.segment.length >= 2 ? x.segment : "";
  return "";
}

/** 这几个字是不是与左右的字各自成词（“每周|三”“由|于”“向|法院”）：有一个词跨过它的边界就算。 */
export function crossesWord(text: string, start: number, end: number, sides: "left" | "both"): boolean {
  const s = chineseSegmenter();
  if (!s) return false;
  let from = start;
  while (from > 0 && start - from < 6 && /[一-龥]/.test(text[from - 1]!)) from -= 1;
  let to = end;
  while (to < text.length && to - end < 6 && /[一-龥]/.test(text[to]!)) to += 1;
  for (const x of s.segment(text.slice(from, to))) {
    const a = from + x.index;
    const b = a + x.segment.length;
    if (x.segment.length < 2) continue;
    if (a < start && b > start) return true;
    if (sides === "both" && a >= start && a < end && b > end) return true;
  }
  return sides === "both" && LEGAL_WORDS.test(text.slice(end - 1, end + 1));
}

/** 从 from 起分词，有没有一个词跨过 end（“于国庆|节”的“国庆节”）。 */
export function spansEnd(text: string, from: number, end: number): boolean {
  const s = chineseSegmenter();
  if (!s) return false;
  for (const x of s.segment(text.slice(from, end + 6))) {
    const a = from + x.index;
    if (a >= end) return false;
    if (a + x.segment.length > end) return true;
  }
  return false;
}
