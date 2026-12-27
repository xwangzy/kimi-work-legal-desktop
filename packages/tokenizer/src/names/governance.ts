/** 公司治理文件（任免、出资、签字栏）与外文签名。 */
import { surnameAt } from "../surnames.ts";
import { cueNameShape } from "./evidence.ts";
import { FUNCTION_BEFORE, FUNCTION_SURNAMES } from "./words.ts";
import { readSpaced } from "./read.ts";
import { readLatinAt } from "./translit.ts";

export const GOV_VERB_HEAD = /^(?:任命|任免|任职|任期|任何|聘任|选举|委派|提名|免去|罢免|解聘|增补|补选)/;

const GOV_TITLE = "(?:副?董事长|执行董事|独立董事|董事|监事会主席|职工监事|监事|副?总经理|总裁|经理|财务负责人|财务总监|董事会秘书|法定代表人)(?![单位会处部机构成员])";
const GOV_LEFT_RE = new RegExp(`(?:选举|选聘|聘任|聘请|聘用|任命|委派|推选|推举|免去|免除|解聘|罢免|同意|批准|提名|增补|补选|原${GOV_TITLE}|${GOV_TITLE})`, "g");
const GOV_RIGHT_RE = new RegExp(
  `^(?:为(?:公司|本公司|新一届|第[一二三四五六七八九十]+届)*${GOV_TITLE}|担任|辞去|辞职|先生|女士|同志|的?${GOV_TITLE}(?:职务|一职))`,
);
/** 左边是“同意 / 批准 / 提名”这类泛用词时，右边只认“担任 / 辞去 / 辞职 / 先生 / 女士”（复核 #2：“同意华润为监事单位”“同意罗马为董事”）。 */
const GOV_WEAK_LEFT = new Set(["同意", "批准", "提名"]);
const GOV_STRONG_RIGHT_RE = /^(?:担任|辞去|辞职|先生|女士|同志)/;
/** “由某某负责 / 主持 / 签收”：右边的动词是负责类，名字形状按一般证据查（名字里须有常见名字用字）。 */
const BY_RIGHT_RE = /^(?:负责|主持|签收|经办|代收|记录|代为|担任|出任)/;
/** 章程、股东名册的出资列举：“张宏伟，认缴出资600万元，占60%；李慧敏，认缴……”（V55 评测材料重扫） */
const CAPITAL_RE = /(?:^|[：:；;，,、。\n\s])([一-龥]{2,3})[，,\s]{1,2}(?=(?:认缴|实缴|出资|持股|持有))/g;

/** “邬听松不再担任公司董事”：一句话开头到“不再担任”之间整段就是一个姓名。 */
const NO_LONGER_RE = /(?:^|[，。；;、:：\n\s])([一-龥]{2,4})(?=不再(?:担任|兼任|任|履行)[^，。；\n]{0,16}(?:董事|监事|经理|职务|法定代表人|负责人|主席|总裁|委员))/g;

export function governanceNames(text: string, out: Set<string>): void {
  for (const m of text.matchAll(NO_LONGER_RE)) if (cueNameShape(m[1]!, true)) out.add(m[1]!);
  GOV_LEFT_RE.lastIndex = 0;
  for (const m of text.matchAll(GOV_LEFT_RE)) {
    const j0 = m.index! + m[0].length;
    for (const j of [j0, j0 + 1]) {
      // 左边词后多一个功能字（“同意由张三担任”）：从下一个字读；“由”本身也是姓氏，姓氏后又是姓氏时不从“由”读
      if (j === j0 + 1 && !FUNCTION_BEFORE.has(text[j0] ?? "")) continue;
      if (j === j0 && FUNCTION_SURNAMES.has(text[j] ?? "") && surnameAt(text, j + 1) > 0) continue;
      let hit: string | null = null;
      for (const len of [3, 2, 4]) {
        const v = text.slice(j, j + len);
        const right = text.slice(j + len, j + len + 16);
        if (GOV_RIGHT_RE.test(right) && (!GOV_WEAK_LEFT.has(m[0]) || GOV_STRONG_RIGHT_RE.test(right)) && cueNameShape(v, true)) {
          hit = v;
          break;
        }
      }
      if (hit) {
        out.add(hit);
        break;
      }
    }
  }
  for (const m of text.matchAll(CAPITAL_RE)) if (cueNameShape(m[1]!, false)) out.add(m[1]!);
  // 由某某负责
  for (const m of text.matchAll(/由/g)) {
    const j = m.index! + 1;
    for (const len of [3, 2]) {
      const v = text.slice(j, j + len);
      if (BY_RIGHT_RE.test(text.slice(j + len, j + len + 4)) && cueNameShape(v, false)) {
        out.add(v);
        break;
      }
    }
  }
}

/** 签字栏：“董事签字：柯某 孙某 时某”（空白、换行分隔的一串姓名）。遇到不像姓名的一段即停。 */
const SIGN_LIST_RE = /(?:签字|签名|签章|签署人?)\s*[）)]?\s*[：:]\s*/g;
export function signatureListNames(text: string, out: Set<string>): void {
  SIGN_LIST_RE.lastIndex = 0;
  for (const m of text.matchAll(SIGN_LIST_RE)) {
    let k = m.index! + m[0].length;
    for (let n = 0; n < 12; n++) {
      const spaced = readSpaced(text, k);
      const tok = /^[一-龥]{2,4}(?=[ \t\u3000\n]|$)/.exec(text.slice(k, k + 6))?.[0];
      if (spaced) out.add(spaced.name);
      else if (tok && cueNameShape(tok, true)) out.add(tok);
      else break;
      k = spaced ? spaced.end : k + tok!.length;
      while (/[ \t\u3000\n]/.test(text[k] ?? "")) k++;
    }
  }
}

/** 英文签署：“Signed by: Tan Wei”“Authorized by: …”。 */
const LATIN_TITLE_WORDS = /\b(?:authori[sz]ed|signatory|representative|manager|director|officer|executive|chairman|chairwoman|secretary|partner|president|attorney|agent|witness|company|seal|stamp|name|title|date)\b/i;
const LATIN_SIGN_RE = /(?:Signed by|Authori[sz]ed by|Approved by|Signature)\s*[:：]\s*/g;
export function latinSignedNames(text: string, out: Set<string>): void {
  LATIN_SIGN_RE.lastIndex = 0;
  for (const m of text.matchAll(LATIN_SIGN_RE)) {
    const v = readLatinAt(text, m.index! + m[0].length);
    // 复核 #5：双语签字栏里的职务套话（“Signature: Authorized Signatory”）不是名字
    if (v && !LATIN_TITLE_WORDS.test(v)) out.add(v);
  }
}
