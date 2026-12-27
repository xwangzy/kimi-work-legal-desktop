/**
 * 核对意见里有两种读者：改稿的模型要知道怎么改（用哪个工具、改完在哪里交代），律师只要知道改什么。
 * 新的意见把两样分开存：fix 给律师看，how 只给模型。旧数据、以及还没拆开的文字，给律师看之前都过一遍 forLawyer，把写给模型的那几句拿掉。
 */

/** 只写给模型的说法：工具名、修改轮怎么做、写在答复的哪里、要不要整份重出。 */
const TOOL = "(?:mcp__\\w+|\\b(?:docx|xlsx|calc|materials|facts|riskcards|outline|citations|law|table|issues|research|prodb|evidence|redact|rules)[._][a-z_]+(?:[._][a-z_]+)*)";
const TOOL_RE = new RegExp(TOOL);
const MODEL_ONLY = new RegExp(`${TOOL}|\\b(?:dry_run|refresh_facts|anchor|lookups)\\b|修改轮|(?:最终|给律师的)答复|在答复(?:里|末尾)|(?:不|别)整份重(?:出|写)|重新(?:调用|提交)工具|工具(?:参数|调用|说明)|先看这句话说的是|补完读上下|相抵的不补|逐处补上|只写律师交代`);

/** 成对括号取最外层；里面有写给模型的话，整个括号拿掉。 */
function dropParens(t: string): string {
  let out = "";
  let depth = 0;
  let from = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === "（") {
      if (depth++ === 0) from = i;
    } else if (c === "）" && depth > 0) {
      if (--depth === 0) {
        const seg = t.slice(from, i + 1);
        if (!MODEL_ONLY.test(seg)) out += seg;
      }
    } else if (depth === 0) out += c;
  }
  return depth > 0 && !MODEL_ONLY.test(t.slice(from)) ? out + t.slice(from) : out;
}

/** 给律师看的文字：拿掉写给模型的那几句，其余一字不动。全拿掉了就返回空串，由调用处决定怎么说。 */
export function forLawyer(text: string): string {
  if (!MODEL_ONLY.test(text)) return text;
  return dropParens(text)
    .split("\n")
    .map((line) =>
      (line.match(/[^。；]*[。；]?/g) ?? [])
        .map((s) => {
          if (!MODEL_ONLY.test(s)) return s;
          // 句子里只有一小截是工具怎么用的：拿掉那一截，“届满日改为某日”这样的结论留着
          if (!TOOL_RE.test(s)) return "";
          const kept = (s.match(/[^，：。；]*[，：。；]?/g) ?? []).filter((x) => x && !MODEL_ONLY.test(x)).join("");
          return /[\p{L}\p{N}]{4}/u.test(kept) ? kept.replace(/[，：]$/, "。") : "";
        })
        .join(""),
    )
    .filter((line, i, all) => line.trim() !== "" || (all.length > 1 && i > 0 && text.includes("\n\n")))
    .join("\n")
    .replace(/[；，：]+(?=$|\n)/g, "。")
    .replace(/(^|\n)((?:建议|改法)[：:])\s*(?=$|\n)/g, "$1")
    .trim();
}

/** 只有工具名、修改轮怎么做这几样才算写给模型的；“最终答复里没有写……”说的就是问题本身，不拿掉（律师第九轮：两条意见只剩标题，三条没了前半句）。 */
const FOR_MODEL = new RegExp(`${TOOL}|\\b(?:dry_run|refresh_facts|anchor|lookups)\\b|修改轮|(?:不|别)整份重(?:出|写)|重新(?:调用|提交)工具|工具(?:参数|调用|说明)`);
/** 核对是怎么做的，律师不用知道：换成一句直接说问题的话（V57 产品负责人评审：“不看成稿、对着材料单独想到的一件要紧事，这里没有”读不动）。 */
const LEADS: readonly (readonly [RegExp, string])[] = [
  [/^不看成稿、对着材料单独想到的一件要紧事，这里没有：/, "漏了一件要紧的事："],
  [/^不看成稿、对着材料单独想了一遍，和这里不一样：/, "和材料对不上："],
  [/^对着材料单独想了一遍，和这里不一样，材料定不了，要律师定：/, "两种说法，材料定不了，要你定："],
  [/^起草前已经想到、成稿没有写：/, "想到了、没有写进去："],
  [/^起草前算的和成稿对不上：/, "起草前算的数和这里对不上："],
  [/^该当面答律师和当事人的一件事，最终答复里没有：/, "答复里漏答了："],
  [/^最可能让主要请求或抗辩不成立的一处，最终答复里没有说（[^）]*）：/, "最大的风险答复里没说："],
  [/^有一件事影响结论，成稿没有写成前提，也没有列出来请人确认：/, "影响结论、要请人确认，稿子里没写："],
  [/^一个前提没有处理，结论可能因此不对：/, "前提没有核过，结论可能因此不对："],
];
/** 《独立复核意见》里点名的文件和位置：复核看的“修订后全文”，律师手里那一份叫“修订稿”；“《最终答复》最终答复”只写一遍。 */
export const placeForLawyer = (t: string): string => t.replace(/（修订后全文）/g, "（修订稿）").replace(/《([^》]+)》\s*\1/g, "《$1》").replace(/(《[^》]+》)正文(?=$|[：:｜])/g, "$1");
const plainLead = (t: string): string => LEADS.reduce((s, [re, to]) => s.replace(re, to), t);
/** 意见的依据：只留能让他自己判断的（原句、条文、算法）；写这道核对怎么做的整句拿掉，全拿掉了返回空串。 */
const HOW_CHECKED = /^(?:拿委托原话当验收单逐条对成品|换到读的人那一头把成稿通读了一遍|起草的同时，另请 AI[^（]*|概括的几句话逐句对材料|修改时新写进去的句子单独核一遍|开工前系统把材料和请求逐项对过一遍，当时记下的提醒)$/;
export const basisForLawyer = (text: string): string =>
  text
    .replace(/（[^（）]*(?:由 AI 判断|是 AI 看的|由 AI 回材料裁定|不是律师的决定|不适用的写明理由|不同意的写明理由)[^（）]*）/g, "")
    .split("；")
    .filter((s) => !HOW_CHECKED.test(s.trim()))
    .join("；")
    .trim();
/** 依据只是把问题里那段话又抄了一遍的，不再写（V57 产品负责人第四轮：同一段话在问题、改法、依据里各写一遍）。 */
const letters = (t: string): string => t.replace(/[^\p{L}\p{N}]/gu, "");
export const repeats = (basis: string, problem: string): boolean => {
  const b = letters(basis.replace(/^(?:开工前|起草前)记下的是[：:]/, ""));
  return b.length > 0 && letters(problem).includes(b);
};
/** 问题是什么：拿光了的照原文给，不能只剩一条“改法”、看不出哪里有问题（架构第七轮 D2）。 */
export const problemForLawyer = (text: string): string => plainLead(FOR_MODEL.test(text) ? forLawyer(text) || text : text);

/** 太长时截到一句话的末尾；整句都放不下的截到逗号，写明没有写完。不在数字中间断开（律师第十轮：“余款2,400,00。”）。 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let head = text.slice(0, max);
  // 代号不切成半截：切开了还原不回真名，律师看到的是“〔自然人·EVB……”（律师第十八轮）
  const token = head.lastIndexOf("〔");
  if (token > head.lastIndexOf("〕") && token > 0) head = head.slice(0, token);
  const end = Math.max(...["。", "；", "！", "？", "\n"].map((c) => head.lastIndexOf(c)));
  if (end >= max * 0.5) return head.slice(0, end + 1);
  const comma = Math.max(...["，", "、", "："].map((c) => head.lastIndexOf(c)));
  return `${head.slice(0, comma > 0 ? comma : head.length)}……`;
}

/** 给模型的完整改法：律师看的那句加上怎么做。 */
export const fixForModel = (f: { fix: string; how?: string | undefined }): string => (f.how ? `${f.fix}${f.fix ? "（" : ""}${f.how}${f.fix ? "）" : ""}` : f.fix);

/** 任务页逐条显示的复核意见：第 56 批之前存下的里面还夹着写给模型的话，读出来时拿掉。 */
export const itemsForLawyer = (items: unknown): unknown =>
  Array.isArray(items) ? items.map((x) => (x && typeof x === "object" ? { ...x, problem: problemForLawyer(String((x as any).problem ?? "")), fix: forLawyer(String((x as any).fix ?? "")), ...(typeof (x as any).why === "string" ? { why: basisForLawyer((x as any).why) } : {}) } : x)) : items;
