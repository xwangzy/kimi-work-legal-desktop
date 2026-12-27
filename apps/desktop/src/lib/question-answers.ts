/**
 * 提问卡的作答（第 03 篇 §8.2）：选项和“补充说明”可以一起交——选了哪项、补了什么话，一并给助手（V57；此前写了字就把选项清掉，
 * 而选项下面常写着“请在补充说明中写明”）。纯函数，可单测。
 */
import type { QuestionAnswer, QuestionCard } from "../api.ts";

type Q = QuestionCard["questions"][number];
export interface AnswerDraft {
  sel: Record<string, string[]>;
  other: Record<string, string>;
}

/** 点选一个选项：单选替换、多选切换；补充的话留着。 */
export function pickOption(d: AnswerDraft, q: Q, optionId: string): AnswerDraft {
  const cur = d.sel[q.id] ?? [];
  const on = cur.includes(optionId);
  const next = q.multi_select ? (on ? cur.filter((x) => x !== optionId) : [...cur, optionId]) : [optionId];
  return { sel: { ...d.sel, [q.id]: next }, other: d.other };
}

/** 写补充说明；已选的选项不动。 */
export const typeOther = (d: AnswerDraft, q: Q, text: string): AnswerDraft => ({ sel: d.sel, other: { ...d.other, [q.id]: text } });

/** 这一题答了什么：收起来的那一行用。 */
export function answerText(q: Q, d: AnswerDraft): string {
  const picked = (d.sel[q.id] ?? []).flatMap((id) => q.options.filter((o) => o.id === id).map((o) => optionLabelText(o.label).replace(/（推荐）$/, "")));
  return [picked.join("；"), (d.other[q.id] ?? "").trim()].filter(Boolean).join("；");
}

/** 每一题都选了选项或写了话。 */
export function isAnswered(questions: readonly Q[], d: AnswerDraft): boolean {
  return questions.every((q) => (d.sel[q.id] ?? []).length > 0 || (d.other[q.id] ?? "").trim().length > 0);
}

/** 还没作答的题数（界面写明“还有 N 题未选”，不只放在按钮的悬停提示里）。 */
export function unansweredCount(questions: readonly Q[], d: AnswerDraft): number {
  return questions.filter((q) => (d.sel[q.id] ?? []).length === 0 && !(d.other[q.id] ?? "").trim()).length;
}

/** 交给内核的答复：写了话 → other（选了哪几项一并带上）；否则按选项；都没有 → skipped。 */
export function buildAnswers(questions: readonly Q[], d: AnswerDraft): Record<string, QuestionAnswer> {
  return Object.fromEntries(
    questions.map((q): [string, QuestionAnswer] => {
      const o = (d.other[q.id] ?? "").trim();
      const s = d.sel[q.id] ?? [];
      if (o) return [q.id, { kind: "other", text: o, ...(s.length > 0 ? { option_ids: s } : {}) }];
      if (q.multi_select) return [q.id, s.length ? { kind: "multi", option_ids: s } : { kind: "skipped" }];
      return [q.id, s[0] ? { kind: "single", option_id: s[0] } : { kind: "skipped" }];
    }),
  );
}

const BRING = /带上|带进|补勾|勾上|补充勾选|加上|补上|一并读|一起读/;
const NOT_BRING = /不(?:带|用带|补勾|勾|加|读)|先不|仅(?:凭|按)|只(?:凭|按|读)现有|按现有/;
/** 两段话里有没有同一串四个字。 */
const sameFour = (a: string, b: string): boolean => {
  const han = (t: string): string => t.replace(/[^一-龥A-Za-z0-9]/g, "");
  const [x, y] = [han(a), han(b)];
  for (let i = 0; i + 4 <= x.length; i++) if (y.includes(x.slice(i, i + 4))) return true;
  return false;
};
/**
 * 律师选的那几项里，说要带上的是哪几份材料（V57 产品负责人评审：三道题都推荐“补勾沟通记录后再定”，选了却没有地方补）。
 * left 是事项里还没带给助手的；选项没写是哪一份、又只剩一份的，就是那一份；对得上好几份、说不准的放进 unsure。plain 把代号还原成真名。
 */
export function bringsIn(questions: readonly Q[], answers: Readonly<Record<string, QuestionAnswer>>, left: readonly { document_version_id: string; filename: string }[], plain: (t: string) => string = (t) => t): { ids: string[]; unsure: string[] } {
  const out = new Set<string>();
  const unsure = new Set<string>();
  for (const q of questions) {
    const a = answers[q.id];
    const ids = !a ? [] : a.kind === "single" ? [a.option_id] : a.kind === "multi" ? a.option_ids : a.kind === "other" ? (a.option_ids ?? []) : [];
    for (const o of q.options.filter((x) => ids.includes(x.id))) {
      const label = plain(o.label);
      if (!BRING.test(label) || NOT_BRING.test(label)) continue;
      const stem = (n: string): string => n.replace(/\.[A-Za-z0-9]{2,5}$/, "");
      const named = [...label.matchAll(/《([^》]+)》/g)].map((m) => stem(m[1]!));
      // 名字完全对得上的，只带那一份（“采购合同”不把“采购合同补充协议”也带进去，隐私第十二轮 S4）
      const same = named.map((n) => left.filter((d) => stem(d.filename) === n));
      if (named.length > 0 && same.every((x) => x.length === 1)) {
        for (const [d] of same) out.add(d!.document_version_id);
        continue;
      }
      const hit = left.filter((d) => (named.length > 0 ? named.some((n) => stem(d.filename) === n || (n.length >= 4 && (stem(d.filename).includes(n) || n.includes(stem(d.filename))))) : sameFour(label, stem(d.filename))));
      const got = hit.length > 0 ? hit : named.length === 0 && left.length === 1 && /材料|记录|文件|附件|那份|这份/.test(label) ? left : [];
      // 对得上的比说的多，说不准是哪一份：不替律师带，列出来让他勾
      const to = got.length > Math.max(1, named.length) ? unsure : out;
      for (const d of got) to.add(d.document_version_id);
    }
  }
  return { ids: [...out], unsure: [...unsure].filter((x) => !out.has(x)) };
}

/** 选了这一项还得自己写点什么的（“我来补充数值”“另外提供”“请在‘其他’中写明”）：停在这一题，光标进输入框（V57 第六轮界面评审该改 1）。 */
export const needsWords = (o: { label: string; description?: string | null }): boolean =>
  /我(?:来|自己|另)[^，。]{0,4}(?:补充|填|写|提供|说明|给)|另(?:行|外)?(?:提供|说明|填写|指定)|自(?:己|行)(?:填|写|指定)|^其他/.test(o.label) || /补充说明|写明(?:数|金额|日期|名称|你|您)|注明|[“‘「]其他[”’」]|在其他(?:中|里|栏)|请(?:填写|写出|写明|提供|补充)/.test(o.description ?? "");
/** 引擎的工具说明把自由填写叫“其他”，卡上那一格叫“补充说明”：题目和选项里也改成这个叫法。另有一个选项就叫“其他”的不动。 */
export const boxName = (text: string): string => text.replace(/[“‘「"']其他[”’」"'](?=中|里|栏|一栏|写|填)|(?<=在|于)其他(?=中|里|栏)/g, "“补充说明”");

/** 选项文字的律师写法（第 28 批）：引擎的提问工具要求推荐项后缀英文“(Recommended)”，界面改写成“（推荐）”。纯函数。 */
export function optionLabelText(label: string): string {
  return label.replace(/\s*[（(]\s*recommended\s*[)）]\s*$/i, "（推荐）");
}

/** 按句断开；引号、括号里的句号不断。 */
function sentences(t: string): string[] {
  const out: string[] = [];
  let [cur, depth] = ["", 0];
  for (const c of t) {
    cur += c;
    if ("“‘（(《".includes(c)) depth++;
    else if ("”’）)》".includes(c)) depth = Math.max(0, depth - 1);
    // “……一起要。”后面接着问的，到后引号为止算一句；单独的括注自成一句
    if (depth === 0 && (/[。；！？?\n]/.test(c) || (c === "”" && /[。！？?]”$/.test(cur)) || (/[）)]/.test(c) && /^\s*[（(]/.test(cur)))) {
      out.push(cur.trim());
      cur = "";
    }
  }
  return [...out, cur.trim()].filter(Boolean);
}
/** 离开前一句读不懂的问句：“没有时如何选择？”“是否立即补正？” */
const LEANS = /^(?:没有|若|如(?!何)|否则|那么|此时|请|这|该|其|上述|以上)|^[^“《]*(?:这一(?!项)|这(?:笔|件|份)|该(?:项|笔|事实|情况))/;
/**
 * 题目写得长的，只把问句放大，前面交代的情况放在下面用小字（V57 第四轮界面评审：四行加粗，收起后只剩半句）。
 * 问句单独拿出来读不懂的，连它前面那一句一起放大（V57 第六轮界面评审必改 5：题目只剩“没有时如何选择？”）。纯函数。
 */
export function splitQuestion(text: string): { ask: string; lead: string } {
  const t = text.trim();
  if ([...t].length <= 44) return { ask: t, lead: "" };
  const parts = sentences(t);
  const at = parts.map((x) => /[？?]$/.test(x)).lastIndexOf(true);
  if (at < 0 || parts.length < 2) return { ask: t, lead: "" };
  const own = parts[at]!;
  // 短问句没写问的是什么（“是否立即补正？”“怎么选？”）；写了的（“验收是哪一天？”）单独读得懂
  const short = [...own].length <= 10 && /^(?:是否|是不是|要不要|需不需要|需要|可否|可以|能否|能不能|如何|怎么|怎样|哪|选|按|写|用|以|采用|确认|同意|还是|多少|几|正文)/.test(own);
  let from = at;
  if (short || LEANS.test(own)) while (from > 0 && /^[（(]/.test(parts[--from]!)) /* 括注不算前一句 */;
  if (from < at && /^[（(]/.test(parts[from]!)) from = at;
  const ask = parts.slice(from, at + 1).filter((x, k) => k === 0 || !/^[（(]/.test(x)).join("");
  if (from === at ? LEANS.test(own) && !parts.every((x, i) => i === at || /^[（(]/.test(x)) : [...ask].length > 90) return { ask: t, lead: "" };
  return { ask, lead: parts.filter((x) => !ask.includes(x)).join("") };
}
/** 答完以后留在过程里的那一句：只留问的那句，前面交代的情况、给复核人看的括注都不留（V57 第五轮界面评审小项）。 */
export const askedLine = (q: string): string => splitQuestion(q.replace(/（题目下面另列给律师看过[\s\S]*$|（“[^）]*”是题目里顺带写的[\s\S]*$/, "")).ask;

/** 材料里还有这道题没说到的情况：推荐是没看到它时给的，“（推荐）”先拿掉，由律师自己选（同上，该改 2）。 */
export const plainOption = (label: string): string => optionLabelText(label).replace(/\s*（推荐）\s*$/, "");

/** 这道题要律师先去争点页定（题面或选项里提到争点页）。 */
export const asksIssuesPage = (q: { question: string; options: readonly { label: string; description?: string | null }[] }): boolean =>
  [q.question, ...q.options.flatMap((o) => [o.label, o.description ?? ""])].some((x) => x.includes("争点页"));
