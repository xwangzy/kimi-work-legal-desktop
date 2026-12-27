/**
 * 发送前二次检测：疑似未替换的自然人姓名（v9.2 R7；调研 Y5 §4.3 ②③，P1-11）。
 *
 * 对象是**已令牌化**的出站文字：规则识别（names.ts）漏掉的姓名在这里按上下文再找一遍，只提名、不替换。
 * 只报中、高两档（低档噪声太大，不打扰律师）；识别依据是规则识别**没有用到**的上下文：
 * - 高：表头写法——姓名后紧跟“，男/女”“（男/女”或身份证号说明（“王明，男，汉族”“王明（身份证号……）”）；
 * - 高：姓名后隔着标点与说明词直接是证件号、电话、账号或地址的代号（“王明，电话〔电话·…〕”）；
 * - 中：与已替换的自然人代号并列（“〔自然人·…〕与王明”“王明、〔自然人·…〕”）；
 * - 中：后接言语动词、前面紧跟单字动词（“经查王明表示”；规则识别要求前面是句首、标点或功能字，这种写法不认）；
 * - 中：职务、岗位、部门称谓之后（“司机刘晓峰驾车”；规则识别只认右边界清楚的，第 74 批 FX6）；
 * 中档候选还须“像名字”（名里至少一个常见名字用字），名词并列与技术文字里的“姓氏字 + 普通字”由此排除。
 * 结果只在本机使用：闸门的去向记录只存计数；具体值只回给本机界面供律师核对（加入当事人词典后，后续发送即被替换）。
 * 召回与误报在独立评测集上报告（S8），不在此宣称。
 */
import { GIVEN_CHARS, isPrepPlace, jobCueStarts, jobNameAt, NAME_RULES, readName } from "./names.ts";
import { OUGHT_TO, wordyPersons } from "./names/evidence.ts";
import { likelyPerson } from "./names/rosters.ts";
import { surnameAt } from "./surnames.ts";
import { namesInSaying } from "./unworded-names.ts";

export type SuspectConfidence = "high" | "medium";
export type SuspectCue = "given_name" | "said" | "gender_header" | "id_header" | "contact_token" | "beside_person_token" | "paired_names" | "speech_verb" | "job_title";

export interface SuspectedName {
  value: string;
  confidence: SuspectConfidence;
  cue: SuspectCue;
  /** 第一次出现的位置（出站文字内）。 */
  index: number;
}

const { STOP, COMMON_WORDS, FUNCTION_BEFORE, ORG_AFTER, CJK } = NAME_RULES;
const PERSON_TOKEN = /〔自然人·[0-9A-HJKMNP-TV-Z]{6,10}〕/g;
const ANY_TOKEN = /〔[^〔〕]{1,8}·[0-9A-HJKMNP-TV-Z]{6,10}〕/g;
const CONTACT_TOKEN_AFTER = /^[\s，,：:（(]{0,2}(?:电话|手机|联系电话|手机号|身份证号?|公民身份号码|证件号码?|账号|账户|卡号|住址|地址|住所)?[\s：:，,]{0,2}〔(?:证件号|电话|账号|地址)·/;
const GENDER_AFTER = /^(?:[，,]\s?[男女](?:[，,。；;、]|$)|[（(][男女][，,、）)])/;
const ID_AFTER = /^[，,（(]\s?(?:身份证号?|公民身份号码|身份证件号码)/;
const CONJ_BEFORE = /(?:与|和|及|同|、|，|,)\s?$/;
/** 常直接接人名的单字动词（规则识别的功能字表之外）。 */
const VERB_PREFIX = new Set([..."查问告令派约陪带送催称知"]);
/** 言语动词（只取“说了什么”一类；签署、确认、收到、要求等常接名词，不作依据）。 */
const SPEAK = ["辩称", "诉称", "述称", "声称", "表示", "回忆", "陈述", "证实", "承认", "否认", "认为", "主张", "反映", "介绍", "告知", "称", "说"];
const CONJ_AFTER = /^\s?(?:与|和|及|同|、)\s?〔自然人·/;
const BOUND = /[\s，。；：、“”"‘’（）()！？!?,.;:]/;
/** 并列姓名之后常见的字词（“……在餐厅见面”“……共同签署”“……于某日”）。 */
const PAIR_AFTER = /^(?:在|于|共同|一起|双方|二人|两人|均|都|分别|签|见|到|约|是|为|系|已|曾|向|对|将|把|被|作|出)/;

/** 在 k 处结束的姓名（姓氏 + 1–2 字，复姓各加 1）；不像姓名返回 null。 */
function nameEndingAt(text: string, k: number): { start: number; value: string } | null {
  for (const len of [4, 3, 2]) {
    const j = k - len;
    if (j < 0) continue;
    const s = surnameAt(text, j);
    if (s === 0 || len - s < 1 || len - s > 2) continue;
    // 较长候选的“姓氏”其实是前一个词的功能字或动词（“和王明”“经查王明”的“查”）：放弃较长候选
    if (s === 1 && (FUNCTION_BEFORE.has(text[j]!) || VERB_PREFIX.has(text[j]!)) && surnameAt(text, j + 1) > 0) continue;
    const given = text.slice(j + s, k);
    // “车工、管工”是工种，不是姓车、姓管的人；“李工”一类称呼另有识别
    if (given === "工" || ![...given].every((c) => CJK.test(c) && !STOP.has(c))) continue;
    if (COMMON_WORDS.has(text.slice(j, j + 2)) || COMMON_WORDS.has(text.slice(j + s, j + s + 2))) continue;
    return { start: j, value: text.slice(j, k) };
  }
  return null;
}

/** 代号所占的区间（候选不得与之重叠）。 */
function tokenSpans(text: string): [number, number][] {
  const out: [number, number][] = [];
  ANY_TOKEN.lastIndex = 0;
  for (const m of text.matchAll(ANY_TOKEN)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/** 中档候选须像名字：名（去掉姓氏）至少含一个常见名字用字。 */
function nameLike(value: string): boolean {
  const s = surnameAt(value, 0);
  return [...value.slice(s)].some((c) => GIVEN_CHARS.has(c));
}

/** said：这段是律师自己写的话（任务说明、提问、填写的内容），不是材料：另加一层“像人名”的提示。 */
export function suspectedNames(text: string, o: { said?: boolean } = {}): SuspectedName[] {
  if (!text || !/[一-龥]/.test(text)) return [];
  const spans = tokenSpans(text);
  const inToken = (a: number, b: number) => spans.some(([s, e]) => a < e && b > s);
  const found = new Map<string, SuspectedName>();
  const add = (start: number, value: string, confidence: SuspectConfidence, cue: SuspectCue) => {
    const end = start + value.length;
    if (inToken(start, end)) return;
    // “位于昆山，联系电话 〔电话〕”“争议提交位于香港的仲裁机构”
    if (cue !== "gender_header" && cue !== "id_header" && isPrepPlace(value)) return;
    if (ORG_AFTER.test(text.slice(end))) return;
    if (confidence === "medium" && !nameLike(value)) return;
    const prev = found.get(value);
    if (!prev || (prev.confidence === "medium" && confidence === "high")) found.set(value, { value, confidence, cue, index: prev ? Math.min(prev.index, start) : start });
  };

  // 高：表头写法（姓名后紧跟性别或身份证号说明）——在每个“，男/（女/，身份证”之前找姓名
  for (const re of [/[，,（(]\s?[男女](?=[，,。；;、）)]|$)/g, /[，,（(]\s?(?:身份证号?|公民身份号码|身份证件号码)/g]) {
    for (const m of text.matchAll(re)) {
      const n = nameEndingAt(text, m.index!);
      if (!n) continue;
      const after = text.slice(m.index!);
      if (GENDER_AFTER.test(after)) add(n.start, n.value, "high", "gender_header");
      else if (ID_AFTER.test(after)) add(n.start, n.value, "high", "id_header");
    }
  }

  // 高：姓名后直接是证件号、电话、账号、地址的代号
  for (const m of text.matchAll(/〔(?:证件号|电话|账号|地址)·/g)) {
    // 往前退过说明词与标点，找到姓名的结尾
    const head = text.slice(Math.max(0, m.index! - 16), m.index!);
    const stripped = head.replace(/[\s，,：:（(]{0,2}(?:电话|手机|联系电话|手机号|身份证号?|公民身份号码|证件号码?|账号|账户|卡号|住址|地址|住所)?[\s：:，,]{0,2}$/, "");
    // 姓名与代号之间可以什么都没有（“王明〔电话·…〕”）
    const k = m.index! - (head.length - stripped.length);
    const n = nameEndingAt(text, k);
    // 折到下一行的，姓名前面不能还连着汉字（“叉车工”下一行是折下来的号码，不是姓车的人）；“2024-01-10 廖凯”下一行是卡号的照认
    if (n && CONTACT_TOKEN_AFTER.test(text.slice(k)) && !(text.slice(k, m.index!).includes("\n") && n.start > 0 && /[一-龥]/.test(text[n.start - 1]!))) add(n.start, n.value, "high", "contact_token");
  }
  // 高：表格里姓名一格，下一格就是证件号、电话、账号（“3 廖凯 | 〔证件号·…〕”；没有性别那一列、没有表头，V56 第九轮、第十轮安全评审）
  for (const m of text.matchAll(/(?<=^|[\s|])[一-龥]{2,4}(?=[ \t]*\|[ \t]*〔(?:证件号|电话|账号)·)/gm)) {
    const n = nameEndingAt(text, m.index! + m[0].length);
    if (n && n.start === m.index! && nameLike(n.value)) add(n.start, n.value, "high", "contact_token");
  }

  // 中：与已替换的自然人代号并列
  PERSON_TOKEN.lastIndex = 0;
  for (const m of text.matchAll(PERSON_TOKEN)) {
    const end = m.index! + m[0].length;
    const tail = /^\s?(?:与|和|及|同|、)\s?/.exec(text.slice(end));
    if (tail) {
      const j = end + tail[0].length;
      const v = surnameAt(text, j) > 0 && !COMMON_WORDS.has(text.slice(j, j + 2)) ? readName(text, j) : null;
      if (v) add(j, v, "medium", "beside_person_token");
    }
    const k = m.index!;
    const before = text.slice(Math.max(0, k - 3), k);
    const conj = CONJ_BEFORE.exec(before);
    if (conj) {
      const n = nameEndingAt(text, k - conj[0].length);
      if (n && CONJ_AFTER.test(text.slice(n.start + n.value.length))) add(n.start, n.value, "medium", "beside_person_token");
    }
  }

  // 中：两个像名字的词并列，且前后都是边界或常见后接词（“尚文琳和汪英波在餐厅见面”——规则识别的已知盲区）
  for (const m of text.matchAll(/(?:与|和|及|同|、)/g)) {
    const left = nameEndingAt(text, m.index!);
    const j = m.index! + m[0].length;
    if (!left || surnameAt(text, j) === 0) continue;
    const before = left.start === 0 ? "" : text[left.start - 1]!;
    if (before !== "" && !BOUND.test(before) && !FUNCTION_BEFORE.has(before)) continue;
    const right = readName(text, j);
    if (!right) continue;
    const after = text.slice(j + right.length, j + right.length + 2);
    if (after !== "" && !BOUND.test(after[0]!) && !PAIR_AFTER.test(after)) continue;
    if (!nameLike(left.value) || !nameLike(right)) continue;
    add(left.start, left.value, "medium", "paired_names");
    add(j, right, "medium", "paired_names");
  }

  // 中：言语动词之前、紧跟在单字动词之后（“经查王明表示”“据告李华称”）——规则识别要求前面是句首、标点或功能字，这种写法不认
  for (const m of text.matchAll(new RegExp(SPEAK.join("|"), "g"))) {
    const n = nameEndingAt(text, m.index!);
    if (!n || n.start === 0 || !VERB_PREFIX.has(text[n.start - 1]!)) continue;
    add(n.start, n.value, "medium", "speech_verb");
  }

  // 中：职务、岗位、部门称谓之后像名字的词（“司机刘晓峰驾车”“业务员孙浩然……”）——规则识别要求右边界清楚，其余在这里提示（第 74 批 FX6）
  for (const { at, colon } of jobCueStarts(text)) {
    const v = jobNameAt(text, at, colon, "suspect");
    if (v) add(at, v, "medium", "job_title");
  }

  if (o.said) for (const w of wordyPersons(text)) add(w.index, w.value, "high", "job_title");

  if (o.said) {
    const already = [...found.values()];
    for (const { value, index } of namesInSaying(text)) {
      const end = index + value.length;
      if (inToken(index, end) || already.some((x) => x.index < end && x.index + x.value.length > index)) continue;
      if (!found.has(value)) found.set(value, { value, confidence: "medium", cue: "said", index });
    }
  }

  return [...found.values()].sort((a, b) => a.index - b.index);
}

/**
 * 要请律师看一眼的“像人名、又没换成代号”的（发起前的核对、数据去向里的清单与计数都用这一套，隐私第十轮 M2）：
 * 律师自己写的话、敏感事项，像的都提；材料里没有称呼、没有职务可凭的，出现两次以上才提；只出现一次的，明显像人名才提——
 * 漏掉的姓名里能提示出来的从两成多到七成多，真实材料十份里多提示一处左右。
 */
export function doubtfulNames(text: string, o: { said?: boolean; sensitive?: boolean } = {}): SuspectedName[] {
  return suspectedNames(text, { said: true }).filter((s) => !OUGHT_TO.test(s.value)).filter((s) => o.said || o.sensitive || s.cue !== "said" || likelyPerson(s.value) || text.split(s.value).length > 2);
}

/** 只要意思、不要人名的场合（认出律师想用哪个方法）：像人名的一律写成“某人”。 */
export function withoutLikelyNames(text: string): string {
  let out = text;
  for (const s of suspectedNames(text, { said: true }).sort((a, b) => b.value.length - a.value.length)) out = out.split(s.value).join("某人");
  return out;
}

/** 只要计数（闸门的去向记录用）。 */
export function suspectCounts(text: string): { high: number; medium: number } {
  const out = { high: 0, medium: 0 };
  for (const s of suspectedNames(text)) out[s.confidence] += 1;
  return out;
}
