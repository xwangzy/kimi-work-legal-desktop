/**
 * 出生日期换成代号以后，年龄由本机算好交给助手。真实裁员案：材料写着“1970 年 3 月生”，助手只看得到代号，
 * 判断不了“在本单位连续工作满十五年、且距法定退休年龄不足五年”（劳动合同法第四十二条），只能回头问律师一件材料里写着的事。
 * 只给结论，不给出生年月；日期照旧只在本机。劳动类的事只看离退休够不够五年，别的事只看满几周岁：两样一起给，
 * 合起来能倒推出是哪个月生的（V57 第七轮隐私评审 S1：154 种结论里 74 种只对应一个月）。纯函数。
 */
import { bornOf } from "./birth-dates.ts";
import { findTokens, type TokenEntry } from "./index.ts";

const at = (y: number, m: number): number => y * 12 + (m - 1);

/**
 * 法定退休月（《国务院关于渐进式延迟法定退休年龄的办法》，2025-01-01 施行）：
 * 男六十岁、女五十五岁的，每四个月延一个月、至多延三年；女五十岁的，每两个月延一个月、至多延五年。
 */
export const RETIRE_KINDS = [
  { label: "男职工", age: 60, from: at(1965, 1), step: 4, max: 36 },
  { label: "原定五十五岁退休的女职工", age: 55, from: at(1970, 1), step: 4, max: 36 },
  { label: "原定五十岁退休的女职工", age: 50, from: at(1975, 1), step: 2, max: 60 },
] as const;
export function retireMonth(born: { y: number; m: number }, k: (typeof RETIRE_KINDS)[number]): number {
  const b = at(born.y, born.m);
  const late = b < k.from ? 0 : Math.min(k.max, Math.floor((b - k.from) / k.step) + 1);
  return b + k.age * 12 + late;
}

const FIVE_YEARS = 60;
/** 离退休还有多远：分四档，不写还差几个月。 */
const FAR = ["已到或本月就到退休年龄", "不足五年", "现在还有五年以上，一年内会变成不足五年", "还有五年以上"] as const;
const farOf = (month: number, now: number): number[] =>
  RETIRE_KINDS.map((k) => { const left = retireMonth({ y: Math.floor(month / 12), m: (month % 12) + 1 }, k) - now; return left <= 0 ? 0 : left < FIVE_YEARS ? 1 : left <= FIVE_YEARS + 12 ? 2 : 3; });
/** 一句话至少对应几个出生月份。 */
const LEAST = 3;
/**
 * 三种职工的档位凑在一起，有的月份只剩一两个月的人对得上，等于写明了哪个月生的（隐私第八轮 B1：2026～2029 年逐月算有 45 次）。
 * 从早到晚排开，不够三个月的并上后面几个月，说法不同的那一栏写“正在档位交界上，请律师核”——差一两个月的，本来就该对着原件核。
 */
function toRetire(born: number, now: number): string {
  const first = at(1900, 1);
  const all = Array.from({ length: 200 * 12 }, (_, i) => first + i);
  const key = (m: number): string => farOf(m, now).join();
  let group: number[] = [];
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && (key(all[j]!) === key(all[i]!) || j - i < LEAST)) j++;
    group = all.slice(i, j);
    if (group.includes(born)) break;
    i = j;
  }
  return farLine(group, now);
}
const farLine = (months: readonly number[], now: number): string => {
  const far = months.map((m) => farOf(m, now));
  return RETIRE_KINDS.map((k, n) => {
    const seen = [...new Set(far.map((f) => f[n]!))].sort();
    return `按${k.label}${seen.length === 1 ? FAR[seen[0]!] : `正在交界上（${seen.map((x) => `“${FAR[x]}”`).join("和")}都有可能），要对原件里的出生日期核`}`;
  }).join("，");
};
/** 只写了年份的：一年一年地排，说法一样的、不够三年的并在一起再说，哪一句都对不出是哪一年生的（隐私第九轮 B3）。 */
function yearRetire(year: number, now: number): string {
  const monthsOf = (y: number): number[] => Array.from({ length: 12 }, (_, i) => at(y, i + 1));
  const key = (y: number): string => farLine(monthsOf(y), now);
  for (let y = 1900; ; ) {
    let to = y;
    while (to < 2100 && (key(to) === key(y) || to - y < LEAST)) to++;
    if (year < to || to >= 2100) return farLine(Array.from({ length: to - y }, (_, i) => monthsOf(y + i)).flat(), now);
    y = to;
  }
}
/**
 * 只写了年份的只给一段岁数：写“55 或 56 周岁”等于把出生年份说了出来（隐私第八轮 B1）。跨两段的那一年也只写一段，前面加“大约”：
 * 并成“60 到 74 周岁”的，全年份里只有一年对得上（第九轮 B3）。
 */
const BANDS = [[0, 9], [10, 17], [18, 29], [30, 39], [40, 49], [50, 59], [60, 64], [65, 74], [75, 200]] as const;
function bandOf(years: number): string {
  const [a, z] = BANDS.find(([x, y]) => years >= x && years <= y)!;
  return a === 0 ? `大约不满 ${z + 1} 周岁` : z === 200 ? `大约 ${a} 周岁以上` : `大约 ${a} 到 ${z} 周岁`;
}
/** 要看离退休多远的事：裁员、解除劳动合同、内退。人身损害、婚姻家事要的是周岁。 */
const LABOUR = /退休(?!金|工资|待遇)|劳动合同|劳动关系|劳动仲裁|裁减|裁员|工龄/;
/** 交通事故案的材料里也写着“劳动合同”“退休金”：按劳动类只给“四十到六十四周岁”，助手断不定残疾赔偿金算不算满二十年（第十六轮律师评审那件新案）。 */
const BODY = /死亡赔偿|残疾赔偿|人身损害|交通事故|交强险|被扶养人|抚养|赡养|监护|离婚|婚生|遗产|遗嘱/;

/** 【年龄】一段；这次读的材料里没有出生日期代号时是空串。 */
export function agesLine(entries: readonly TokenEntry[], texts: readonly string[], asOf: string): string {
  const today = /^(\d{4})-(\d{2})-(\d{2})$/.exec(asOf);
  if (!today) return "";
  const [Y, M, D] = [Number(today[1]), Number(today[2]), Number(today[3])];
  const present = new Set(texts.flatMap((t) => findTokens(t)));
  const labour = texts.some((t) => LABOUR.test(t)) && !texts.some((t) => BODY.test(t));
  const lines: string[] = [];
  let retire = false;
  let vague = false;
  let infant = false;
  for (const e of entries) {
    if (e.category !== "birth_date" || !present.has(e.token)) continue;
    const b = bornOf(e.value);
    if (!b) continue;
    if (b.m === null && labour && Y - b.y >= 40 && Y - b.y < 65) {
      retire = true;
      lines.push(`${e.token}：大约四十到六十四周岁，材料没有写到公历的月份；${yearRetire(b.y, at(Y, M))}`);
      continue;
    }
    if (b.m === null) {
      if (Y - b.y >= 1) lines.push(`${e.token}：${bandOf(Y - b.y)}（材料只写了年份，要用到准确周岁的得对原件核）`);
      continue;
    }
    // 只写到月的，生日正好在这个月：满没满说不准，按还没满算——单独标出来等于写明了是哪个月
    const months = at(Y, M) - at(b.y, b.m) - ((b.d === null ? true : D < b.d) ? 1 : 0);
    if (months < 0 && at(b.y, b.m) >= at(Y, M)) continue;
    const years = Math.max(0, Math.floor(months / 12));
    if (labour && years >= 40 && years < 65) {
      retire = true;
      lines.push(`${e.token}：四十到六十四周岁之间；${toRetire(at(b.y, b.m), at(Y, M))}`);
      continue;
    }
    vague ||= b.d === null;
    // 裁员、解除要看哺乳期：孩子离满一周岁还有多久，分三档，不写哪个月（第十五轮律师评审：助手只看得到代号，算不出 1 月 31 日还在不在哺乳期）
    if (labour && months < 12) {
      infant = true;
      lines.push(`${e.token}：不满一周岁，离满一周岁${12 - months <= 3 ? "不到三个月" : 12 - months <= 6 ? "三到六个月" : "半年以上"}`);
      continue;
    }
    // 残疾、死亡赔偿金满六十周岁起每大一岁少算一年：离六十还早的把结论写明，免得助手说“按二十年计算的把握不足”
    const sixty = years >= 18 && years < 58 && texts.some((t) => /残疾赔偿|死亡赔偿|伤残/.test(t));
    lines.push(`${e.token}：${months < 12 ? "不满一周岁" : `满 ${years} 周岁`}${sixty ? "，离六十周岁还有两年以上，残疾赔偿金、死亡赔偿金的年限按二十年算没有疑问" : ""}`);
  }
  if (lines.length === 0) return "";
  const notes = [retire ? "离法定退休年龄多远，已按延迟退休的办法算好，是男职工还是哪一类女职工由你按材料对" : "", vague ? "材料只写到月的，生日在本月的按还没满算" : "", lines.some((l) => l.includes("对原件")) ? "写着要对原件核的，在答复里请律师核一下，不要自己选一种" : "", infant ? "哺乳期到孩子满一周岁那天为止，文书里写“（孩子〔出生日期的代号〕出生）满一周岁之日”，不写成日期不明" : ""].filter(Boolean);
  return `【年龄】出生日期按代号交给你，年龄由系统在本机算到 ${asOf}，直接用，不要为此再问律师；要写出生日期的地方照写代号，律师下载时会还原成原文。${notes.length > 0 ? `${notes.join("；")}。` : ""}${lines.slice(0, 60).join("。")}。${lines.length > 60 ? `另有 ${lines.length - 60} 个没有列出。` : ""}`;
}
