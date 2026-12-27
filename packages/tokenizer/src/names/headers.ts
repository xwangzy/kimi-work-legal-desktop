/** 表头、身份证号持有人、并列名单里的姓名。 */
import { surnameAt } from "../surnames.ts";
import { idCardValid } from "../patterns.ts";
import { BOUNDARY, FUNCTION_BEFORE, givenOk, strongGivenOk, COMMON_WORDS, ROLE_CUES } from "./words.ts";
import { stillLooksLikeName } from "./evidence.ts";
import { spacedEndingAt, readName } from "./read.ts";

/** 跳过角色词后的冒号、空白与括注（“原告（反诉被告）：张三”）。 */
export function skipSeparators(text: string, i: number): number {
  let k = i;
  for (let guard = 0; guard < 4; guard++) {
    while (k < text.length && /[\s：:，,、]/.test(text[k]!)) k++;
    if (text[k] === "（" || text[k] === "(") {
      const close = text.slice(k, k + 16).search(/[）)]/);
      if (close > 0) {
        k += close + 1;
        continue;
      }
    }
    break;
  }
  return k;
}

/**
 * 8. 表头写法（v9.2 R7；二次检测发现的高置信写法并入规则，直接替换）：姓名后紧跟性别或身份、联系方式说明——
 * “王明，男，汉族”“王明（女，1985 年生）”“王明，身份证号……”“王明，电话……”。只认起点在句首、标点、空白或功能字之后的候选
 * （“其中李明，男”这种起点不清的不认，宁可交给二次检测提示）。
 */
const HEADER_CUE = /[，,（(]\s?(?:[男女](?=[，,。；;、）)]|$)|身份证号?|公民身份号码|身份证件号码|联系电话|手机号?|电话)/g;
/** 位置 k 之前紧挨着的一个姓名（姓氏 + 1–2 字名，起点在句首、标点、空白或功能字之后）；没有返回 null。 */
export function nameEndingAt(text: string, k: number, strong = false): string | null {
  for (const len of [4, 3, 2]) {
    const j = k - len;
    if (j < 0) continue;
    const before = j === 0 ? "" : text[j - 1]!;
    if (before !== "" && !BOUNDARY.test(before) && !FUNCTION_BEFORE.has(before)) continue;
    const s = surnameAt(text, j);
    if (s === 0 || len - s < 1 || len - s > 2) continue;
    if (s === 1 && FUNCTION_BEFORE.has(text[j]!) && surnameAt(text, j + 1) > 0) continue;
    const given = text.slice(j + s, k);
    if (!(givenOk(given) || (strong && strongGivenOk(given)))) continue;
    if (COMMON_WORDS.has(text.slice(j, j + 2)) || (strong && !stillLooksLikeName(text.slice(j, k)))) continue;
    return text.slice(j, k);
  }
  return spacedEndingAt(text, k);
}
export function headerNames(text: string, out: Set<string>): void {
  HEADER_CUE.lastIndex = 0;
  for (const m of text.matchAll(HEADER_CUE)) {
    const name = nameEndingAt(text, m.index!);
    if (name) out.add(name);
  }
}

/**
 * 证件持有人（第 57 批全量验收，法律意见书卡，D-232）：工商登记摘录“张宏伟：340202…　李慧敏：340202…”——冒号后直接跟一个校验位正确的
 * 18 位身份证号，冒号前的就是自然人。原先只认“姓名，身份证号”，“李慧敏”在整份材料里没有别的强上下文，以真名发给了模型。
 * 令牌化时证件号先被遮盖，所以这一条要在遮盖前的原文上找（MatterTokenizer.tokenize 调用）；只返回姓名，不改原文。
 */
const ID_HOLDER_CUE = /[：:]\s?(?=[1-9]\d{16}[\dXx](?![\dXx]))/g;
export function idHolderNames(text: string): Set<string> {
  const out = new Set<string>();
  ID_HOLDER_CUE.lastIndex = 0;
  for (const m of text.matchAll(ID_HOLDER_CUE)) {
    const at = m.index! + m[0].length;
    if (!idCardValid(text.slice(at, at + 18))) continue;
    const name = nameEndingAt(text, m.index!, true);
    if (name) out.add(name);
  }
  return out;
}

/** 以角色词或表头词开头（顿号列举到下一个角色时停下，由角色词那一支处理）。 */
export const ROLE_START = new RegExp(`^(?:${ROLE_CUES.slice().sort((a, b) => b.length - a.length).join("|")})`);

/**
 * 顿号列举（V14 第 39 批）：角色词或表头词后的姓名之后，跳过括注（职务、性别），遇“、”继续读下一个姓名——
 * “参会：周以宁（销售总监）、韩策（财务经理）、顾言（质量负责人）”“被告：张三、李四”。下一段以角色词开头的停下。
 */
export function listNames(text: string, at: number, out: Set<string>, strong = false): void {
  let k = at;
  for (let n = 0; n < 12; n++) {
    if (text[k] === "（" || text[k] === "(") {
      const close = text.slice(k, k + 40).search(/[）)]/);
      if (close < 0) return;
      k += close + 1;
    }
    if (text[k] !== "、") return;
    if (ROLE_START.test(text.slice(k + 1))) return;
    const next = readName(text, k + 1, strong);
    if (!next) return;
    out.add(next);
    k += 1 + next.length;
  }
}

/**
 * 姓名后紧跟括注职务（V14 第 39 批）：“钟启衡（苏州檀屿医疗器械有限公司 董事长）”“韩策（财务经理）”。
 * 括注以职务词收尾才算；候选前须是句首、标点、空白或功能字，候选不以部门、机构用字收尾（“董事会（董事长……）”）。
 */
export const TITLE_PAREN_CUE =
  /[（(][^（）()\n]{0,24}?(?:副?董事长|副?总经理|副?总裁|总监|经理|负责人|主管|专员|助理|主任|秘书|会计|出纳|法务|工程师|厂长|部长|处长|科长|院长|行长|店长|组长|队长|董事|监事|实际控制人|法定代表人|联系人|业务员|销售代表|驻场代表)[^（）()\n]{0,6}[）)]/g;
/** 岗位、批次、货品名的末字，不作名字的末字（“文员”“应届”“童装”）。 */
export const JOB_TAIL = new Set([..."员届装鞋裤帽"]);
export const NOT_NAME_TAIL = new Set([..."会部处科司厂院局组室所行队方"]);
