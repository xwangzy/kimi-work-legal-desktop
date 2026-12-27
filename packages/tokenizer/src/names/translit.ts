/** 音译名（含间隔点）与拉丁字母姓名。 */
import { SPEECH_VERBS, HONORIFICS, CJK, ORG_AFTER, FUNCTION_BEFORE } from "./words.ts";
import { ROLE_END_RE } from "./nicknames.ts";

// ── 音译名（含“·”）──────────────────────────────────────────────

/** 音译名的分隔点（识别在 foldWidth 视图上进行：全角句点已折成“.”）。 */
const DOT_CLASS = "[·•‧・･∙⋅⸱᛫.\u0387]";
const DOTTED_AT = new RegExp(`^[一-龥]{1,8}(?:${DOT_CLASS}[一-龥]{1,8}){1,3}`);
const DOTTED_RUN = new RegExp(`[一-龥]+(?:${DOT_CLASS}[一-龥]+){1,3}`, "g");
const DOT_SPLIT = new RegExp(DOT_CLASS);
/** 音译名最后一段在这些词或字处截断（“买买提诉称”→“买买提”）；不含音译常用字（提、买、尔、都、不……）。 */
const DOTTED_CUT_WORDS = ["出庭", "到庭", "作证", "陈述", ...SPEECH_VERBS, ...HONORIFICS].sort((a, b) => b.length - a.length);
const DOTTED_CUT_CHARS = new Set([..."向于在与和及等的为系是已将对被把从自同因就也均诉辩签称说男女现住"]);
const ORG_WORD_IN = /(?:有限责任公司|股份有限公司|有限公司|公司|集团|事务所|银行|支行|分行|医院|学校|大学|学院|研究院|研究所|委员会|政府|法院|检察院|公安局|派出所|中心|合作社|工作室|商行|商店|超市|酒店|宾馆|饭店|门市部|经营部)/;

/** 音译名不用的字：以间隔号分隔的清单（“涉及·不涉及·待确认”“材料载明·推论·待确认”“出庭·补充反证·调查取证”）不是音译名（v9.4 第 25 批）。 */
// 复核 Q7-01：“不、理、查、由、提……”是维吾尔族名与西文音译名的常用字（阿不都热依木、理查德、查尔斯），不能放进来；只收音译名不用的字
const NOT_TRANSLIT = new Set([..."及涉料载论待区间补反证庭调具"]);

function cutDottedTail(last: string): string {
  for (let p = 1; p < last.length; p++) {
    if (DOTTED_CUT_CHARS.has(last[p]!)) return last.slice(0, p);
    if (DOTTED_CUT_WORDS.some((w) => last.startsWith(w, p))) return last.slice(0, p);
  }
  return last;
}

/** 从 j 起读一个音译名（角色词之后用）；不是返回 null。 */
export function readDottedAt(text: string, j: number): string | null {
  const m = DOTTED_AT.exec(text.slice(j, j + 64));
  if (!m) return null;
  return finishDotted(text, j, m[0]);
}

/** 截断最后一段、排除机构名；返回姓名或 null。 */
function finishDotted(text: string, start: number, raw: string): string | null {
  const segs = raw.split(DOT_SPLIT);
  const full = segs[segs.length - 1]!;
  const last = cutDottedTail(full);
  if (last.length === 0) return null;
  // 最后一段没有在动词、称谓处截断，而其后还连着汉字（被 8 字上限截断，如“史密斯贸易有限公司”）：不是姓名
  if (last === full && CJK.test(text[start + raw.length] ?? "")) return null;
  const name = raw.slice(0, raw.length - segs[segs.length - 1]!.length) + last;
  // “第五部分．非创始股东”“一.产品名称”：编号与标题（V57）
  if (/^(?:第|部分|附件|[一二三四五六七八九十]{1,3}[.．])/.test(name)) return null;
  if (name.length > 24 || ORG_WORD_IN.test(name) || ORG_AFTER.test(text.slice(start + name.length))) return null;
  if ([...name].some((c) => NOT_TRANSLIT.has(c))) return null;
  return name;
}

/** 无角色词锚定的音译名：其后紧跟称谓或言语动词时识别；第一段从句首、标点或功能字之后起算。 */
export function dottedByContext(text: string, out: Set<string>): void {
  DOTTED_RUN.lastIndex = 0;
  for (const m of text.matchAll(DOTTED_RUN)) {
    const raw = m[0];
    const segs = raw.split(DOT_SPLIT);
    let first = segs[0]!;
    let start = m.index!;
    // 第一段内含角色词（“证人约翰·史密斯先生”）：从角色词之后起算（取最长的角色词前缀）
    for (let p = first.length - 1; p >= 1; p--) {
      if (ROLE_END_RE.test(first.slice(0, p))) {
        start += p;
        first = first.slice(p);
        break;
      }
    }
    // 去掉前导功能字（“据约翰·史密斯回忆”）
    while (first.length > 2 && FUNCTION_BEFORE.has(first[0]!)) {
      first = first.slice(1);
      start += 1;
    }
    if (first.length > 4) {
      // 第一段过长：取最后一个功能字之后的部分（“庭审中据约翰”→“约翰”）；没有功能字就放弃（宁可漏识别）
      let k = -1;
      for (let i = first.length - 2; i >= 1; i--) if (FUNCTION_BEFORE.has(first[i]!)) { k = i; break; }
      if (k < 0) continue;
      start += k + 1;
      first = first.slice(k + 1);
    }
    const name = finishDotted(text, start, first + raw.slice(segs[0]!.length));
    if (!name) continue;
    const after = text.slice(start + name.length);
    if (HONORIFICS.some((h) => after.startsWith(h)) || SPEECH_VERBS.some((v) => after.startsWith(v))) out.add(name);
  }
}

// ── 拉丁字母姓名（只在角色词之后）──────────────────────────────────

const LATIN_WORD = "(?:[A-Z][a-z]+(?:-[A-Z][a-z]+)?|[A-Z]'[A-Z][a-z]+|[A-Z]{2,}(?:-[A-Z]{2,})?|[A-Z]\\.)";
const LATIN_NAME_AT = new RegExp(`^${LATIN_WORD}(?: ${LATIN_WORD}){1,3}(?![A-Za-z])`);
const LATIN_ORG_WORDS = new Set(
  (
    "inc ltd llc llp lp plc gmbh ag sa nv bv pte corp corporation co company companies limited group holding holdings bank trust fund capital " +
    "partners partnership law firm office department committee court government school college university institute hospital center centre " +
    "association foundation studio store shop hotel restaurant club team agency service services technology technologies tech trading " +
    "international industries industry enterprise enterprises investment investments management consulting systems solutions media logistics " +
    "pharma pharmaceutical labs lab network networks software electronics motors airlines insurance securities branch china asia pacific global " +
    "the and of for party seller buyer lessor lessee plaintiff defendant appellant appellee applicant respondent " +
    "name full first last given family date birth address phone tel mobile email gender sex nationality passport number no signature sign " +
    "title position contact account"
  ).split(" "),
);

export function readLatinAt(text: string, j: number): string | null {
  const m = LATIN_NAME_AT.exec(text.slice(j, j + 80));
  if (!m) return null;
  const name = m[0].replace(/\s+$/, "");
  const words = name.split(" ");
  if (words.some((w) => LATIN_ORG_WORDS.has(w.replace(/\.$/, "").toLowerCase()))) return null;
  // 紧随其后的词是机构词（“John Smith Ltd.”）
  const next = /^[\s,]*([A-Za-z]+)/.exec(text.slice(j + name.length, j + name.length + 24))?.[1];
  if (next && LATIN_ORG_WORDS.has(next.toLowerCase())) return null;
  // 全是单字母缩写不算
  if (words.every((w) => /^[A-Z]\.?$/.test(w))) return null;
  return name;
}
