/**
 * 新写的条文跟着原件的空格习惯走（V57 律师评审）：原件写“5 日内”“第 3 条”，助手写成“5日内”“第3条”，
 * 同一份合同里两种写法并存，修订痕迹也因此多出一堆只差空格的删改。只管汉字与阿拉伯数字之间的一个空格。纯函数。
 */
const HAN = "\\u4e00-\\u9fff";
/** 段首的编号（1.2、第 3 条）不参与：它后面那个空格是编号与正文的分隔。 */
const LEAD = /^\s*(?:\d+(?:\.\d+)*[.、]?|第\s*\d+\s*[条款项章])\s*/;

/** 汉字与数字相接的地方，中间有没有那个空格。 */
const SEAM = new RegExp(`(?<=[${HAN}]) ?(?=\\d)|(?<=\\d) ?(?=[${HAN}])`, "g");

/** 原件里“汉字—数字”“数字—汉字”两种接缝各是怎么写的：八成以上一个样、且至少五处才算习惯。 */
export function spacingHabit(paragraphs: readonly string[]): { before: boolean | null; after: boolean | null } {
  const text = paragraphs.map((p) => p.replace(LEAD, "")).join("\n");
  const habit = (spaced: RegExp, tight: RegExp): boolean | null => {
    const s = (text.match(spaced) ?? []).length;
    const t = (text.match(tight) ?? []).length;
    if (s + t < 5) return null;
    return s / (s + t) >= 0.8 ? true : t / (s + t) >= 0.8 ? false : null;
  };
  return {
    before: habit(new RegExp(`[${HAN}] (?=\\d)`, "g"), new RegExp(`[${HAN}](?=\\d)`, "g")),
    after: habit(new RegExp(`\\d (?=[${HAN}])`, "g"), new RegExp(`\\d(?=[${HAN}])`, "g")),
  };
}

/** 案号、文号：（2026）云01民初123号、〔2026〕118号，照抄，不加空格。 */
const DOC_NO = /[（(〔\[]\s*\d{4}\s*[）)〕\]][^\s，。；、]{1,20}号/g;

/** original：这条修改换掉的原文。原文里就这么写的片段不动——律师只改一个账号尾数，不能让整段案号多出修订痕迹（V57 架构复评 A2）。 */
export function matchSpacing(text: string, habit: { before: boolean | null; after: boolean | null }, original = ""): string {
  if (habit.before === null && habit.after === null) return text;
  return text.split("\n").map((l) => {
    const lead = LEAD.exec(l)?.[0] ?? "";
    const body = l.slice(lead.length);
    let out = "";
    let at = 0;
    for (const m of body.matchAll(DOC_NO)) {
      out += adjust(body.slice(at, m.index), habit, original) + m[0];
      at = m.index + m[0].length;
    }
    return lead + out + adjust(body.slice(at), habit, original);
  }).join("\n");
}

/** 逐个接缝看：左右各两个字连着接缝，原文里有一模一样的就照原样。 */
function adjust(text: string, habit: { before: boolean | null; after: boolean | null }, original: string): string {
  if (!original) return spaced(text, habit);
  let out = "";
  let from = 0;
  for (const m of text.matchAll(SEAM)) {
    const end = m.index + m[0].length;
    if (!original.includes(text.slice(Math.max(0, m.index - 2), end + 2))) continue;
    out += spaced(text.slice(from, m.index), habit) + m[0];
    from = end;
  }
  return out + spaced(text.slice(from), habit);
}

function spaced(text: string, habit: { before: boolean | null; after: boolean | null }): string {
  let out = text;
  if (habit.before === true) out = out.replace(new RegExp(`([${HAN}])(?=\\d)`, "g"), "$1 ");
  if (habit.before === false) out = out.replace(new RegExp(`([${HAN}]) (?=\\d)`, "g"), "$1");
  if (habit.after === true) out = out.replace(new RegExp(`(\\d)(?=[${HAN}])`, "g"), "$1 ");
  if (habit.after === false) out = out.replace(new RegExp(`(\\d) (?=[${HAN}])`, "g"), "$1");
  return out;
}
