/**
 * 当事人名称不能在成果里走样（V57 第七轮律师评审，D-899）。
 *
 * 采购合同的真实任务：原件首部“云溪和济门诊管理有限公司”，姓名识别把“云溪”当成了人，助手看见一个人名代号接着公司名，就当成错误划掉了；
 * 修订稿、对照表、意见书、清单八处都写成“和济门诊管理有限公司”，独立复核没看出来，最终答复也没提。照这份签，合同主体、发票、盖章都对不上。
 *
 * 两道：写修订稿时，某一方的名称少了字、多了字就不写入，换成另一个名称的照写、但要说清依据（nameEdits）；成果里的公司名比材料里的少了前面几个字，当场报（checkPartyNames）。
 * 只比对写着“某方：名称”的地方与公司全称，拿不准的不报。纯函数。
 */
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";

const LABEL = /(?<![一-龥])((?:甲|乙|丙|丁|戊)方|[一-龥]{1,5}(?:方|人))(?:\s*[（(][^）)\n]{1,16}[）)])?\s*[：:]\s*/g;
const FORM = /(?:有限责任公司|股份有限公司|有限公司|公司|集团|合伙企业[）)]?|事务所|研究院|设计院|银行|支行|分行|医院|大学|学院|学校|委员会|协会|中心|厂|店|合作社)/;
/** 从 at 起的一段是谁的名称：到标点、空白为止；带组织形式的取到组织形式，不带的只认整段都是字的（自然人、代号）。 */
function nameAt(text: string, at: number): string | null {
  const run = /^[一-龥A-Za-z0-9·〔〕（）()&]{2,60}/.exec(text.slice(at))?.[0] ?? "";
  const clean = run.replace(/[（(](?:以下|简称|下称|盖章|公章|签字|签章)[\s\S]*$/, "");
  const m = [...clean.matchAll(new RegExp(FORM.source, "g"))].at(-1);
  if (m) return clean.slice(0, m.index! + m[0].length);
  return /^(?:〔[^〕]+〕|[一-龥·]{2,8})$/.test(clean) ? clean : null;
}
/** 一段话里“某方：名称”写着的各方。空着的、下划线、【】占位不算。 */
export function labelledNames(text: string): { label: string; name: string }[] {
  return [...text.matchAll(LABEL)].flatMap((m) => {
    const name = nameAt(text, m.index! + m[0].length);
    return name ? [{ label: m[1]!, name }] : [];
  });
}

/** 这个写法有没有单独出现过：“和济门诊管理有限公司”只出现在“云溪和济门诊管理有限公司”里面的，不算出现过。 */
function standsAlone(texts: readonly string[], name: string, inside: string): boolean {
  return texts.some((t) => t.split(inside).join("\u0000").includes(name));
}

export interface NameEdit {
  /** 第几条修改（从 1 起） */
  index: number;
  label: string;
  was: string;
  now: string;
}
/** 一个名称是另一个去掉几个字的样子：几乎都是写漏、抄错，不是更名。简称后面补成“……有限公司”的是补全，照写、提醒一句。 */
export const nameCut = (e: Pick<NameEdit, "was" | "now">): boolean => (e.was.includes(e.now) || e.now.includes(e.was)) && !(e.now.startsWith(e.was) && !/公司$/.test(e.was) && /公司$/.test(e.now));
/** “验收方：甲方”“保密义务人：乙方”：写的是谁来做，不是名称。 */
const ROLE = /^(?:[甲乙丙丁戊]方|双方|各方|我方|对方)/;
/**
 * 修改清单里哪几条动了当事人的名称。paras 是原件各段（真名），edits 是逐条的原文与新文字（真名，不含插入的）；
 * known 是可以据以更名的文字：律师的话、本案当事人登记、原件别处写着的同一方的名称。
 */
export function nameEdits(paras: readonly string[], edits: readonly { index: number; anchor: string; proposed: string }[], known: readonly string[]): NameEdit[] {
  const others = paras.flatMap(labelledNames);
  const out: NameEdit[] = [];
  for (const e of edits) {
    if (!e.anchor || e.anchor === e.proposed) continue;
    for (const p of paras) {
      if (!p.includes(e.anchor)) continue;
      const next = p.split(e.anchor).join(e.proposed);
      const before = labelledNames(p);
      const after = labelledNames(next);
      // 名称写在表格一格里、正文句子里的：同一家公司的全称少了或多了开头几个字
      const nowNames = fullNames(next);
      for (const was of fullNames(p)) {
        if (before.some((b) => b.name === was) || nowNames.includes(was)) continue;
        const now = nowNames.find((n) => n !== was && (was.endsWith(n) || n.endsWith(was)) && !fullNames(p).includes(n));
        if (now && !paras.some((x) => standsAlone([x], now, was)) && !standsAlone(known, now, was) && !out.some((x) => x.index === e.index && x.was === was)) out.push({ index: e.index, label: "这家公司", was, now });
      }
      for (const b of before) {
        const now = after.find((x) => x.label === b.label);
        // 整行删掉、换成另一套称呼的不归这里管；名称没变的放行
        if (!now || now.name === b.name || ROLE.test(b.name)) continue;
        // 原件里同一方另有一处就是这么写的（首部与盖章处不一致，统一成其中一个），或律师、事项登记里就是这么写的
        if (others.some((x) => x.name === now.name) || standsAlone(known, now.name, b.name)) continue;
        if (!out.some((x) => x.index === e.index && x.label === b.label)) out.push({ index: e.index, label: b.label, was: b.name, now: now.name });
      }
    }
  }
  return out;
}

const FULL = /[一-龥（）()A-Za-z0-9·]{2,40}?(?:有限责任公司|股份有限公司|有限公司)/g;
/** 名称左边断得开：行首、标点、空白、冒号、引号。 */
const OPEN = /[\s，,。；;：:、“”"'（(【〔｜|\u0000]/;
/** 断得开的公司全称（左边不接别的字）；接着别的字的可能多带了字，不要。 */
function fullNames(text: string): string[] {
  return [...text.matchAll(FULL)].filter((m) => m.index === 0 || OPEN.test(text[m.index! - 1]!)).map((m) => m[0]);
}

/** 独占一行、一格的公司全称。句子里从标点取到“公司”会把动词带进来（“转让方持有××有限公司”），不当全称用（架构第六轮 C2）。 */
const wholeNames = (text: string): string[] => text.split(/[\n\t｜|]+/).map((x) => x.trim().replace(/[（(](?:以下|简称|下称|盖章|公章|签字|签章)[^）)]*[）)]$/, "")).filter((x) => /^[一-龥（）()A-Za-z0-9·]{4,40}公司$/.test(x) && fullNames(x)[0] === x && !VERBS.test(x));
const FULL_FORM = /(?:有限责任公司|股份有限公司|有限公司)$/;
const shortFor = (text: string, name: string): boolean => new RegExp(`(?:下称|简称|以下称)[：:]?\\s*[“"‘「『]?${name.replace(/[()]/g, "\\$&")}`).test(text);
const VERBS = /持有|承包|采购|委托|鉴于|欠款|收购|受让|转让|拟向|作为/;

/**
 * 成果里写的公司，是材料里某一家去掉开头几个字的样子，材料里又从没单独这样写过。
 * 材料里的全称只取“某方：”后面的和独占一行一格的；said 是律师的话与事项登记，里面这样写过的也算有依据。
 */
export function checkPartyNames(docs: readonly AmountDoc[], sources: readonly string[], said: readonly string[] = []): CrossIssue[] {
  const known = [...new Set(sources.flatMap((s) => [...labelledNames(s).map((x) => x.name), ...wholeNames(s)]))].filter((n) => /公司$/.test(n) && n.length >= 8 && !VERBS.test(n));
  if (known.length === 0) return [];
  const out: CrossIssue[] = [];
  for (const d of docs) {
    const blocks = [...(d.paragraphs ?? []), ...(d.rows ?? []).map((r) => ({ where: r.where, text: r.cells.join("｜") }))];
    for (const b of blocks) {
      for (const name of new Set(fullNames(b.text))) {
        // “企业类型：股份有限公司”写的是类型，不是名称；“下称‘数控装备股份有限公司’”是简称（架构第七轮 D4）
        if (known.includes(name) || name.replace(FULL_FORM, "").length < 2 || shortFor(b.text, name)) continue;
        const whole = known.find((k) => k !== name && k.endsWith(name) && name.length >= 6 && !standsAlone(sources, name, k) && !standsAlone(said, name, k));
        const key = `party-name|${d.filename}|${name}`;
        if (!whole || out.some((x) => x.key === key)) continue;
        const at = b.text.indexOf(name);
        out.push({
          key,
          filename: d.filename,
          where: b.where,
          text: b.text.slice(Math.max(0, at - 20), at + name.length + 20),
          problem: `当事人名称少了字：材料里写的是“${whole}”，这里写成了“${name}”。`,
          fix: `改回“${whole}”，这份文件和其他文件里每一处都改；修订稿、对照表里也查一遍，首部与盖章处照原件写。`,
          must: true,
        });
      }
    }
  }
  return out;
}
