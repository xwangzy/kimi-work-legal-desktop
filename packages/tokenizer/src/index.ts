/**
 * @zr-legal/tokenizer —— 令牌化工作区的核心（v9 第 02 篇 §8.3–§8.4；第 04 篇 §5.1、§11 P6）。
 *
 * 一条统一规则：**令牌只在两个地方还原——界面渲染层与可信文书引擎的导出；Agent、工作区、代码与模型上下文一律只见令牌。**
 *
 * - 范围：证件、账户与联系方式类标识符（身份证/护照号、手机号与座机、银行卡与账号、统一社会信用代码、详细住址、车牌、邮箱）
 *   与**自然人姓名**默认替换；**机构名称默认保留**（L3a 或事项开启“全部化名”时也替换）；
 * - 覆盖扩展（审计 P1-3，2026-10-13）：出生日期（只认有上下文的写法）、带提示词的个人编号（社保/医保号、病历号、住院号、
 *   门诊号、工号、学号、档案号 → 证件号；微信号、QQ 号 → 账号）、无门牌的村组地址与“小区名 + 楼栋”、音译名（含“·”）、
 *   角色词后的拉丁字母姓名、昵称与职务称呼（只在姓氏属于已知自然人时）——默认开启，律师无感；
 * - 案号（〔案号·……〕）：**L3a 或全部化名时开启**（选项 `caseNumbers`，缺省 false）——审计 P1-3：案号可在裁判文书网反查当事人；
 *   L2 默认保留以免损害法律研究（检索类案、引用判例需要案号原文）。内核与闸门按“全部化名”同一条件传入；
 * - 确定性：代号 = 类别 + HMAC-SHA256(事项令牌密钥, 类别 ‖ 规范化值) 的短编号（Crockford base32 6 位），跨轮、
 *   跨会话稳定——保证 reasoning_content 原样回传与前缀缓存命中；同一值的不同写法（空格、+86、全角）得到同一代号；
 * - 冲突：不同值得到同一短编号时，后出现的值改用 10 位编号并记入事项令牌表（表随事项持久化后，冲突处理也稳定）；
 * - 幂等：已有的代号不再识别；对已令牌化的文本再做一次令牌化不改变内容；
 * - 自然人姓名靠当事人词典 + 规则识别（names.ts），**漏识别的姓名仍会出站**——漏识别率在合成测试集上如实报告；
 * - 只替换已知名单（`tokenize(text, { knownOnly: true })`，v9.4 第 30 批 D-157）：标识符与词典、令牌表照常，不做规则识别、
 *   不产生新的自然人条目——出站闸门对模型自己写的内容用这一档（模型只见过令牌化后的输入，它写的常用词不应被学成姓名）；
 * - 令牌化降低风险，但不构成匿名化（第 02 篇 §8.3 末段）。
 */
import { createHmac, hkdfSync } from "node:crypto";
import { fileNameNames, findNicknames, idHolderNames, matchDictionary, matcherFor, nicknameSurname, recognizeNames, splitByWrap, orgNameElsewhere, stillLooksLikeName, surnameOf } from "./names.ts";
import { deriveOrgAliases, isGenericAlias, softenBreaks } from "./variants.ts";
import { findIdentifiers, foldWidth, normalizeValue, type Hit, type IdentifierOptions } from "./patterns.ts";

export { surnameAt } from "./surnames.ts";
export { agesLine, retireMonth, RETIRE_KINDS } from "./ages.ts";
export { idCardValid, luhnValid, findIdentifiers, foldWidth, normalizeValue, type IdentifierOptions } from "./patterns.ts";
export { findNicknames, firmGoesOn, idHolderNames, nicknameSurname, recognizeNames, stillLooksLikeName } from "./names.ts";
import { familyOf, findGivenNames, givenOf } from "./names/given.ts";
import { addressLegend, findKnownAddresses } from "./address-short.ts";
export { addressStems } from "./address-short.ts";
import { suspectedNames } from "./candidates.ts";
export { doubtfulNames, suspectCounts, suspectedNames, withoutLikelyNames, type SuspectConfidence, type SuspectCue, type SuspectedName } from "./candidates.ts";
export { crossesWord } from "./word-bound.ts";
export { givenOf } from "./names/given.ts";
export { deriveOrgAliases, extractDefinedAliases, foldText, foldWithMap, FOLD_VERSION, isGenericAlias, shapeFold, tellingForms, VariantMatcher } from "./variants.ts";

export type TokenCategory = "person" | "org" | "id_number" | "phone" | "account" | "uscc" | "address" | "plate" | "email" | "case_no" | "birth_date";

export const CATEGORY_LABEL: Readonly<Record<TokenCategory, string>> = Object.freeze({
  person: "自然人",
  org: "机构",
  id_number: "证件号",
  phone: "电话",
  account: "账号",
  uscc: "信用代码",
  address: "地址",
  plate: "车牌",
  email: "邮箱",
  case_no: "案号",
  birth_date: "出生日期",
});

const LABEL_TO_CATEGORY = new Map(Object.entries(CATEGORY_LABEL).map(([k, v]) => [v, k as TokenCategory]));

/** 代号的形态：〔自然人·K7Q2MX〕（6 位）或冲突时的 10 位。 */
export const TOKEN_RE = /〔(自然人|机构|证件号|电话|账号|信用代码|地址|车牌|邮箱|案号|出生日期)·([0-9A-HJKMNP-TV-Z]{6}|[0-9A-HJKMNP-TV-Z]{10})〕/g;

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function base32(bytes: Buffer, chars: number): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < chars) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length >= chars) break;
    value &= (1 << bits) - 1;
  }
  return out;
}

/** 当事人词典条目（事项头：当事人与关联方；自然人默认令牌化，机构只在全部化名时令牌化）。 */
export interface PartyEntry {
  name: string;
  kind: "person" | "org";
  aliases?: readonly string[];
  /** 律师停用的自动派生字号别名（复核 S4-20：常用词形态的字号由律师在词典中停用）。 */
  exclude?: readonly string[];
}

export interface TokenEntry {
  token: string;
  category: TokenCategory;
  /** 首次出现时的原文写法（还原用）。 */
  value: string;
  normalized: string;
  source: Hit["source"];
}

export interface TokenizeResult {
  text: string;
  /** 本次替换涉及的条目（去重）。 */
  entries: TokenEntry[];
  /** 按类别的替换次数。 */
  counts: Partial<Record<TokenCategory, number>>;
  replaced: number;
  /** 本次替换的原文区间（输入坐标；评测按区间判定已替换、部分替换与过度替换，复核 B4-R02）。 */
  spans: { start: number; end: number; category: TokenCategory; token: string }[];
  /** 可能是在叫本事项里某个人（“平安”与“樊平安”），拿不准、没有换的。index 是在换过代号的文字里的位置。 */
  given?: { value: string; full: string; index: number }[];
}

export interface MatterTokenizerOptions {
  /** 事项密钥材料（≥ 16 字节）；经 HKDF 派生令牌密钥，原密钥不直接参与 HMAC。 */
  matterKey: Uint8Array;
  parties?: readonly PartyEntry[];
  /** 全部化名（L3a 强制；L2 可由律所或事项负责人开启）：机构名称也替换。 */
  fullPseudonym?: boolean;
  /** 规则识别自然人姓名（默认开）。 */
  recognizeNames?: boolean;
  /** 事项令牌表（持久化后传回：保证冲突处理与识别出的姓名跨文本稳定）。 */
  table?: readonly TokenEntry[];
  /**
   * 案号令牌化（缺省 false）。L3a 或全部化名时开启（审计 P1-3：案号可在裁判文书网反查当事人；L2 默认保留以免损害法律研究）。
   * 接线：内核 `MatterTokenStore.tokenizer()` 与闸门 `tokenizerFor()` 均按 `fullPseudonym` 传入。
   */
  caseNumbers?: boolean;
  /**
   * 别的事项的当事人里必须换成代号的（V56，D-561）：客户要求不上云或全部化名的，公司名与姓名都算；其余事项只算自然人。
   * 不论写在哪里、谁写的都换——律师写字的入口一处一处核对总有漏的，这里是真正发出前的最后一道。
   */
  others?: readonly { value: string; category: "person" | "org" }[];
}

export interface TokenizeOptions {
  /**
   * 只替换已知名单（v9.4 第 30 批，D-157）：标识符照常；当事人词典与令牌表里未退役的自然人（全部化名时含机构）照常；
   * 昵称只认词典与令牌表里已有的写法本身，不按已知姓氏派生新写法。不做规则识别，不产生新的自然人条目。
   * 出站闸门对 assistant 消息（正文、思考、工具调用参数）用这一档：第 29 批真实走查里，助手意见中的“应全额、任何、向乙”
   * 被认成姓名、学进令牌表，回过头把合同原文换成代号。
   */
  knownOnly?: boolean;
}

export class MatterTokenizer {
  private readonly key: Buffer;
  private readonly fullPseudonym: boolean;
  private readonly recognize: boolean;
  private readonly caseNumbers: boolean;
  private readonly parties: { value: string; category: "person" | "org" }[] = [];
  private readonly others: { value: string; category: "person" | "org" }[] = [];
  /** 律师说过“是姓名”的名（樊平安的“平安”）：照“只叫名字”的办法认，不当成另一个人——否则“樊平安”会被拆成“樊〔代号〕”（隐私第十四轮 M3） */
  private readonly calls = new Set<string>();
  /** 类别 ‖ 规范化值 → 条目。 */
  private readonly byValue = new Map<string, TokenEntry>();
  /** 代号 → 条目（冲突检测与还原）。 */
  private readonly byToken = new Map<string, TokenEntry>();

  constructor(o: MatterTokenizerOptions) {
    if (!o.matterKey || o.matterKey.byteLength < 16) throw new Error("事项令牌密钥至少 16 字节");
    this.key = Buffer.from(hkdfSync("sha256", o.matterKey, Buffer.from("kwl-tokenizer"), Buffer.from("kwl-tokenizer-v1"), 32));
    this.fullPseudonym = o.fullPseudonym ?? false;
    this.recognize = o.recognizeNames ?? true;
    this.caseNumbers = o.caseNumbers ?? false;
    for (const p of o.parties ?? []) {
      // 机构名称自动派生字号别名（审查 S4-02：Agent 与律师常用简称写检索式与 URL）
      const excluded = new Set((p.exclude ?? []).map((x) => x.trim()));
      const derived = p.kind === "org" ? deriveOrgAliases(p.name).filter((d) => !excluded.has(d)) : [];
      // 常用词形态的别名（“本人”“张某”“明天”）一律不用（复核 S4-20；含此前学得、已存入词典的）
      const given = p.kind === "person" ? givenOf(p.name) : null;
      if (given && p.aliases?.some((a) => a.trim() === given)) this.calls.add(given);
      const aliases = (p.aliases ?? []).filter((a) => a.trim() !== given && !isGenericAlias(a));
      for (const n of [p.name, ...aliases, ...derived]) {
        const v = n.trim();
        if (v.length >= 2 && !this.parties.some((x) => x.value === v)) this.parties.push({ value: v, category: p.kind });
      }
    }
    // 本事项自己的当事人不算别人（同一客户的几个案子、同一个对方）；是本事项某个名称一部分的也不算，免得把自己的名称拆坏
    for (const x of o.others ?? []) if (x.value.length >= 2 && !this.parties.some((p) => p.value.includes(x.value))) this.others.push({ value: x.value, category: x.category });
    for (const e of o.table ?? []) this.remember(e);
  }

  /**
   * 释放（闸门逐出空闲令牌化器时调用；Y5 P1-12）：派生的令牌密钥清零，当事人词典与令牌表清空。之后不得再用于令牌化。
   */
  dispose(): void {
    this.key.fill(0);
    this.parties.length = 0;
    this.others.length = 0;
    this.calls.clear();
    this.byValue.clear();
    this.byToken.clear();
    this.disposed = true;
  }
  private disposed = false;

  private remember(e: TokenEntry): void {
    // 只按**现行规则**的规范值建索引（终核 S4-26）：旧规则（FOLD_VERSION 2，含繁转简）存下的条目不再以旧规范值命中——
    // 否则“于明”会拿到“於明”的旧代号、还原成另一个人。同一值的代号跨版本不变（按现行规范值仍指向既有条目）。
    const current = `${e.category}\u0000${normalizeValue(e.category, e.value)}`;
    if (!this.byValue.has(current)) this.byValue.set(current, e);
    this.byToken.set(e.token, e);
  }

  /** 某个值的代号（确定性；首次出现时登记）。 */
  tokenFor(category: TokenCategory, value: string, source: Hit["source"] = "pattern"): TokenEntry {
    const normalized = normalizeValue(category, value);
    const k = `${category}\u0000${normalized}`;
    const known = this.byValue.get(k);
    if (known && known.source === "file_name" && source !== "file_name") {
      // 原先只在文件名里见过，现在材料、当事人里也认出来了：以后全案都换
      const e: TokenEntry = { ...known, source };
      this.byValue.set(k, e);
      this.byToken.set(e.token, e);
      return e;
    }
    if (known) return known;
    const mac = createHmac("sha256", this.key).update(k).digest();
    let token = `〔${CATEGORY_LABEL[category]}·${base32(mac, 6)}〕`;
    // 冲突按现行规范值判定（终核 S4-26：旧规则条目的存储规范值可能与另一个字形的现行规范值相同）
    const clash = this.byToken.get(token);
    if (clash && normalizeValue(clash.category, clash.value) !== normalized) token = `〔${CATEGORY_LABEL[category]}·${base32(mac, 10)}〕`;
    const e: TokenEntry = { token, category, value, normalized, source };
    this.remember(e);
    return e;
  }

  /**
   * 第 74 批（D-326）：按本令牌化器的密钥核一条外来的代号行——代号须是该值在这把密钥下的两种形态之一（6 位，或短编号冲突时的 10 位），
   * 且存的规范值就是该值按现行规则的规范值。不登记、不看令牌表。同事电脑同步来的代号行据此核过才收（对不上的拒收：不会把一个代号还原成另一个值）。
   */
  verifies(e: { token: string; category: string; value: string; normalized: string }): boolean {
    if (this.disposed) return false;
    if (!Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, e.category)) return false;
    const category = e.category as TokenCategory;
    const label = CATEGORY_LABEL[category];
    if (typeof e.value !== "string" || typeof e.token !== "string" || e.value.length === 0) return false;
    const normalized = normalizeValue(category, e.value);
    if (normalized !== e.normalized) return false;
    const mac = createHmac("sha256", this.key).update(`${category}\u0000${normalized}`).digest();
    return e.token === `〔${label}·${base32(mac, 6)}〕` || e.token === `〔${label}·${base32(mac, 10)}〕`;
  }

  /** 事项令牌表（持久化用；含值，只能存在律所侧并以事项密钥加密）。 */
  /** 这个代号是不是真换出来的（工作说明里举例用的代号不是）。 */
  knows(token: string): boolean {
    return this.byToken.has(token);
  }

  table(): TokenEntry[] {
    return [...this.byToken.values()];
  }

  /** 当事人词典中的全部名称与别名（自然人与机构，含机构字号别名；检索与 URL 的实体检查用）。 */
  partyNames(): string[] {
    return [...new Set(this.parties.map((p) => p.value))];
  }

  /**
   * 文本中的当事人（容忍写法变体：全角、繁体、插入空白与零宽字符、机构字号别名；审查 S4-02）。
   * 返回不重叠的命中（长者优先），value 为词典写法。检索与 URL 的实体检查用（与是否全部化名无关）。
   */
  findParties(text: string): { start: number; end: number; value: string; category: "person" | "org" }[] {
    const cat = new Map(this.parties.map((p) => [p.value, p.category] as const));
    // 筛查：换行与制表在这里也算插入字符（位置不变；终核 S4-23 只对材料令牌化设硬边界）
    return matcherFor(this.parties.map((p) => p.value))
      .find(softenBreaks(text))
      .map((m) => ({ ...m, category: cat.get(m.value) ?? "org" }));
  }

  /** 已知的自然人姓名（词典 + 历次识别）。 */
  knownPersons(): string[] {
    const s = new Set(this.parties.filter((p) => p.category === "person").map((p) => p.value));
    for (const e of this.byValue.values()) if (e.category === "person") s.add(e.value);
    return [...s];
  }

  /** 令牌表里的证件号、电话、账号（9 位以上）：同一个号码在别的段落里没有表头、没有“账号”两个字，也照换（第十轮安全评审 M1）。 */
  private knownNumbers(): ReadonlyMap<string, "id_number" | "phone" | "account"> {
    const out = new Map<string, "id_number" | "phone" | "account">();
    for (const e of this.byValue.values()) if ((e.category === "id_number" || e.category === "phone" || e.category === "account") && e.normalized.length >= 5 && /^\d+X?$/.test(e.normalized)) out.set(e.normalized, e.category);
    return out;
  }

  tokenize(text: string, o: TokenizeOptions = {}): TokenizeResult {
    // 已释放的令牌化器密钥已清零：继续使用会产生错误的代号（失败关闭）
    if (this.disposed) throw new Error("令牌化器已释放");
    if (typeof text !== "string" || text.length === 0) return { text: text ?? "", entries: [], counts: {}, replaced: 0, spans: [] };
    // 已有代号的区间不再识别（幂等）
    const skip: { start: number; end: number }[] = [];
    TOKEN_RE.lastIndex = 0;
    for (const m of text.matchAll(TOKEN_RE)) skip.push({ start: m.index!, end: m.index! + m[0].length });

    const taken = [...skip];
    const hits: Hit[] = [];
    // 1) 标识符（结构化，优先）
    for (const h of findIdentifiers(text, skip, { caseNumbers: this.caseNumbers, known: this.knownNumbers() })) {
      hits.push(h);
      taken.push({ start: h.start, end: h.end });
    }
    // 1b) 事项里认出过的地址，这里没写省市、只写了路名或小区名的（D-941）
    const places = [...new Set([...[...this.byValue.values()].filter((e) => e.category === "address").map((e) => e.value), ...hits.filter((h) => h.category === "address").map((h) => h.value)])];
    const seen = places.length > 0 ? findKnownAddresses(foldWidth(text), places, taken) : [];
    if (seen.length > 0) {
      const own = this.findParties(text); // “柳荫里餐饮管理有限公司”是公司名，不拆
      for (const h of seen) {
        if (own.some((p) => p.start < h.end && h.start < p.end)) continue;
        hits.push({ category: "address", start: h.start, end: h.end, value: text.slice(h.start, h.end), source: "pattern" });
        taken.push({ start: h.start, end: h.end });
      }
    }
    // 2) 词典：当事人 + 令牌表中已知的自然人（与机构，全部化名时）
    const dict: { value: string; category: "person" | "org" }[] = [];
    // 令牌表里昵称形态的条目（“王总”“老王”）不做全文词典匹配——否则“王总”会命中“王总监”的前两字；它们由第 4 步按边界规则重新识别，
    // 代号按值确定，与表中既有条目一致。律师在词典里明确登记的别名（如“孙总”）仍按词典匹配。
    const surnames = new Set<string>();
    const nickAllowed = new Set<string>();
    const fulls = new Set<string>();
    for (const p of this.parties) if (p.category === "person") fulls.add(p.value);
    for (const e of this.byValue.values()) if (e.category === "person" && e.source !== "file_name" && stillLooksLikeName(e.value)) fulls.add(e.value);
    const givens = new Set([...fulls].map(givenOf).filter((g) => g !== null));
    for (const p of this.parties) if (p.category === "person" || this.fullPseudonym) dict.push(p);
    // 规则早先认出、现行规则不再认作姓名的表条目（“任务”“权利”；v9.4 第 25 批）：留在表里供还原，不再匹配新文字
    const retired = (e: TokenEntry) => e.category === "person" && e.source === "recognizer" && !stillLooksLikeName(e.value);
    for (const e of this.byValue.values()) {
      if (e.category === "person" && nicknameSurname(e.value) !== null) continue;
      // 只叫名字的写法（“宛青”）同样只按第 4b 步的边界认
      if (e.category === "person" && e.source === "recognizer" && givens.has(e.value)) continue;
      if (retired(e) || e.source === "file_name") continue;
      if (e.category === "person" || (e.category === "org" && (this.fullPseudonym || e.source === "other_matter"))) dict.push({ value: e.value, category: e.category });
    }
    for (const p of this.parties) if (p.category === "person") addSurname(surnames, nickAllowed, p.value);
    for (const e of this.byValue.values()) if (e.category === "person" && !retired(e) && e.source !== "file_name") addSurname(surnames, nickAllowed, e.value);
    const registered = new Set(this.parties.map((p) => p.value));
    const weak = new Set([...this.byValue.values()].filter((e) => e.category === "person" && e.source === "recognizer" && !registered.has(e.value)).map((e) => e.value));
    // 别的事项的当事人先换（全称先于表里早先记下的简称）。落在本事项更长的名称里的不动（“霁野铸造（苏州）有限公司”里的“霁野铸造”）
    if (this.others.length > 0) {
      const found = matchDictionary(text, this.others, [...taken], "other_matter", new Set(this.others.map((x) => x.value)));
      const own = found.length > 0 ? this.findParties(text) : [];
      for (const h of found) {
        if (own.some((p) => p.start < h.end && h.start < p.end && p.end - p.start >= h.end - h.start)) continue;
        hits.push(h);
        taken.push({ start: h.start, end: h.end });
      }
    }
    const dictHits = matchDictionary(text, dict, taken, "dictionary", weak);
    hits.push(...dictHits);
    // 3) 规则识别的自然人姓名（本段识别出的姓名全文再匹配；昵称形态的交给第 4 步）。只替换已知名单时不做（D-157）
    const knownOnly = o.knownOnly === true;
    if (this.recognize && !knownOnly) {
      // 单位公章里的字（OCR 写成“【印章：……】”）只有单位名和用途，不从里面认人名；私章字少，照认
      const seals = [...text.matchAll(/【印章：[^】\n]{7,60}】/g)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
      const masked = maskRanges(foldWidth(text), [...taken, ...seals]);
      // 词典与令牌表里的自然人在本段的位置作并列锚点（第 75 批 S-7：“〔张伟〕、李娜在场”——张伟已遮盖，李娜靠它认出）
      const anchors = dictHits.filter((h) => h.category === "person");
      // 证件持有人（“李慧敏：340202…”）要看遮盖前的证件号，单独在原文上找（第 57 批，D-232）
      // 第 79 批：扫描件与 PDF 文字层按版面折行，姓名常被折在两行（“时任法定代表人邰\n听松”），只在这一处有强上下文时整份漏认。
      // 再在“折行接回”的视图上认一遍（只接回段落里的折行：上一行至少 12 字、折行两边都是汉字），认出的姓名照常按全文匹配（匹配本身容忍单个折行）
      const joined = joinWrappedLines(masked);
      const across = joined === masked ? new Set<string>() : recognizeNames(joined);
      // 反过来，折行也会把一个词拆成像姓名的样子（V57：“由被告云禾⏎重工集团有限公司负担”“在双⏎方正式签署”）：接回之后不再像姓名的不要
      const direct = [...recognizeNames(masked, { anchors })].filter((n) => joined === masked || across.has(n) || !splitByWrap(masked, joined, n));
      const found = [...new Set([...direct, ...across, ...idHolderNames(foldWidth(text))])].filter((n) => !dict.some((d) => d.value === n));
      for (const n of found) addSurname(surnames, nickAllowed, n);
      const names = found.filter((n) => nicknameSurname(n) === null);
      for (const n of names) fulls.add(n);
      hits.push(...matchDictionary(text, names.map((value) => ({ value, category: "person" as const })), taken, "recognizer", new Set(names)));
      // 只有文件名这一处证据、又可能是平常词的（D-597）：只换文件名里这一处
      for (const f of fileNameNames(masked)) {
        if (f.sure || !stillLooksLikeName(f.value) || taken.some((t) => f.start < t.end && f.end > t.start)) continue;
        hits.push({ category: "person", start: f.start, end: f.end, value: text.slice(f.start, f.end), source: "file_name" });
        taken.push({ start: f.start, end: f.end });
      }
      // 3b) 二次检测判为高置信的（姓名后直接是性别、身份证号说明，或者证件号、电话、账号）直接换代号，不再只计数后照发（V55 K 测试 9N）
      const high = suspectedNames(withTokens(foldWidth(text), hits, skip)).filter((x) => x.confidence === "high" && !orgNameElsewhere(text, x.value)).map((x) => x.value);
      if (high.length > 0) hits.push(...matchDictionary(text, high.map((value) => ({ value, category: "person" as const })), taken, "recognizer"));
    }
    // 4) 昵称与职务称呼（老王、小李、王总、李工、陈经理……）：只在姓氏属于已知自然人（词典、令牌表、本段识别）时识别；
    //    只替换已知名单时只认词典与令牌表里已有的写法本身（“王总”在表里才换），不按已知姓氏派生新写法
    if (this.recognize || knownOnly) {
      const bySurname = knownOnly ? new Set<string>() : surnames;
      if (bySurname.size > 0 || nickAllowed.size > 0) {
        const masked2 = maskRanges(foldWidth(text), taken);
        for (const n of findNicknames(masked2, bySurname, nickAllowed)) {
          if (taken.some((t) => n.start < t.end && n.end > t.start)) continue;
          hits.push({ category: "person", start: n.start, end: n.end, value: text.slice(n.start, n.end), source: "recognizer" });
          taken.push({ start: n.start, end: n.end });
        }
      }
    }
    let unsure: ReturnType<typeof findGivenNames>["maybe"] = [];
    // 4b) 只叫名字的（“宛青，你回来吧”）：本事项已知全名的人才认。只替换已知名单时，也只认表里已经有的写法
    if (this.recognize || knownOnly) {
      const seen = [...fulls].filter((f) => ((g) => g !== null && (this.calls.has(g) || this.byValue.has(`person\u0000${normalizeValue("person", g)}`)))(givenOf(f)));
      const given = findGivenNames(maskRanges(foldWidth(text), taken), knownOnly ? seen : fulls, new Set([...this.parties.map((p) => p.value), ...seen]), this.calls);
      if (this.recognize && !knownOnly) unsure = given.maybe;
      for (const n of given.hits) {
        if (taken.some((t) => n.start < t.end && n.end > t.start)) continue;
        hits.push({ category: "person", start: n.start, end: n.end, value: text.slice(n.start, n.end), source: "recognizer" });
        taken.push({ start: n.start, end: n.end });
      }
    }
    const doubts = (spans: TokenizeResult["spans"]): Pick<TokenizeResult, "given"> => {
      const left = unsure.filter((u) => !taken.some((t) => u.start < t.end && u.end > t.start));
      // 位置换算到换过代号的文字里
      return left.length === 0 ? {} : { given: left.map((u) => ({ value: text.slice(u.start, u.end), full: u.full, index: u.start + spans.reduce((n, x) => (x.end <= u.start ? n + x.token.length - (x.end - x.start) : n), 0) })) };
    };
    if (hits.length === 0) return { text, entries: [], counts: {}, replaced: 0, spans: [], ...doubts([]) };

    hits.sort((a, b) => a.start - b.start);
    const counts: Partial<Record<TokenCategory, number>> = {};
    const used = new Map<string, TokenEntry>();
    const spans: TokenizeResult["spans"] = [];
    let out = "";
    let at = 0;
    for (const h of hits) {
      if (h.start < at) continue; // 防御：不重叠由各步保证
      const e = this.tokenFor(h.category, h.value, h.source);
      out += text.slice(at, h.start) + e.token;
      spans.push({ start: h.start, end: h.end, category: h.category, token: e.token });
      at = h.end;
      counts[h.category] = (counts[h.category] ?? 0) + 1;
      used.set(e.token, e);
    }
    out += text.slice(at);
    const replaced = Object.values(counts).reduce((n, c) => n + (c ?? 0), 0);
    return { text: out, entries: [...used.values()], counts, replaced, spans, ...doubts(spans) };
  }

  /** 已认识的人，全名和只叫名字的两种写法。 */
  personForms(): Set<string> {
    return new Set(this.knownPersons().flatMap((v) => [v, givenOf(v) ?? v]));
  }
}

/** 已命中的标识符换成形似代号的占位（长度会变，只供二次检测看上下文；已有代号原样保留）。 */
function withTokens(text: string, hits: readonly Hit[], skip: readonly { start: number; end: number }[]): string {
  let out = "";
  let at = 0;
  for (const h of [...hits].sort((a, b) => a.start - b.start)) {
    if (h.start < at || skip.some((k) => h.start < k.end && h.end > k.start)) continue;
    out += `${text.slice(at, h.start)}〔${CATEGORY_LABEL[h.category]}·000000〕`;
    at = h.end;
  }
  return out + text.slice(at);
}

/**
 * 已知自然人的姓氏（昵称识别用）：中文全名取姓氏（须有名）；音译名与拉丁字母姓名不取。
 * 昵称形态的值（“王总”）不提供姓氏——只允许这个写法本身按边界规则再识别（避免“王总”一个昵称带出“老王/王总经理”）。
 */
function addSurname(out: Set<string>, nicknames: Set<string>, value: string): void {
  if (nicknameSurname(value) !== null) {
    nicknames.add(value.trim());
    return;
  }
  const s = surnameOf(value);
  if (s) out.add(s);
}

/** 段落折行接回（第 79 批）：上一行至少 12 字、折行前后都是汉字时去掉这个换行；表格行、短行、空行不动。只用于识别，不改原文。 */
export function joinWrappedLines(text: string): string {
  if (!text.includes("\n")) return text;
  const lines = text.split("\n");
  let out = lines[0]!;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]!;
    const cur = lines[i]!;
    const p = prev.replace(/\r$/, ""); // CRLF（复核 #8）
    const wrap = p.length >= 12 && !p.includes(" | ") && !p.includes("\t") && /[一-龥]$/.test(p) && /^[一-龥]/.test(cur);
    out = wrap ? out.replace(/\r$/, "") + cur : out + "\n" + cur;
  }
  return out;
}

/** 把已占用的区间换成等长的全角空格（下标不变），供姓名识别在剩余文本上运行。 */
function maskRanges(text: string, ranges: readonly { start: number; end: number }[]): string {
  const out: string[] = [];
  let at = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.end <= at) continue;
    const from = Math.max(at, r.start);
    out.push(text.slice(at, from), "　".repeat(r.end - from));
    at = r.end;
  }
  return out.join("") + text.slice(at);
}

/**
 * 称呼代号说明（V13 第 38 批）：称呼形态的值（“周总”“老周”“周经理”）按设计与全名各有代号（不能断定是同一人，用例 coverage 锁定），
 * 模型因此看不出“周总的指示”就是邮件署名的“周启明”——真实走查 W1 的起草说明里写出了“指示人代号不一致”这一行，评分律师列为必删。
 * 这里只在文本里同时出现两者、且本事项令牌表里与该称呼同姓的全名只有一位时，给出“这两个代号可能是同一人”的说明；
 * 说明里只有代号，不出现姓氏或姓名。同姓全名有两位以上的列出来、请按职务与亲属关系判断（V56 真实意见书：董事长与他儿子同姓，此前不作说明，
 * “郎总”与董事长全名被写成“材料记载差异”，进了给董事会的定稿；尽调里财务说钱转给了“某总”，拿不准就整句改成“一名个人（身份待核）”，D-582）。纯函数。
 */
export function nicknameLegend(entries: readonly TokenEntry[], texts: readonly string[]): string {
  const present = new Set(texts.flatMap((t) => findTokens(t)));
  const persons = entries.filter((e) => e.category === "person");
  const values = persons.map((e) => e.value);
  const lines: string[] = [];
  for (const e of persons) {
    if (!present.has(e.token)) continue;
    // 只叫名字的：就是全名里带这个名的那一位
    const called = persons.filter((f) => givenOf(f.value) === e.value.trim());
    if (called.length > 0) {
      const at = [...new Set(called.map((f) => f.token))];
      lines.push(at.length === 1 ? `${e.token}是只叫名字的写法，就是${at[0]!}，同一个人` : `${e.token}是只叫名字的写法，${at.join("、")}都叫这个名，看上下文是哪一位`);
      continue;
    }
    // “某家”：说的是一家人
    const kin = familyOf(e.value, values);
    if (kin) {
      const at = [...new Set(persons.filter((f) => f !== e && nicknameSurname(f.value) === null && surnameOf(f.value) === kin && familyOf(f.value, values) === null).map((f) => f.token))].slice(0, 4);
      if (at.length > 0) lines.push(`${e.token}是“某家”的说法，指${at.join("、")}${at.length > 1 ? "他们" : ""}一家，不是另外一个人`);
      continue;
    }
    const s = nicknameSurname(e.value);
    if (!s) continue;
    const full = [...new Map(persons.filter((f) => nicknameSurname(f.value) === null && surnameOf(f.value) === s && familyOf(f.value, values) === null).map((f) => [f.token, f])).values()];
    // 切多了一个字的（“祁向洲因”）与全名是同一个人：短的那个在就不另算
    const same = full.filter((f) => !full.some((g) => g !== f && f.value.trim().startsWith(g.value.trim())));
    const named = same.filter((f) => present.has(f.token));
    const label = `${e.token}是称呼（${/总$/.test(e.value.trim()) ? "“某总”，多指公司负责人一类职务的那位" : "“某总”“老某”一类"}）`;
    if (same.length === 1 && named.length === 1) lines.push(`${label}，本事项与它同姓的自然人只有${named[0]!.token}，通常指同一人（上下文明显不是同一人的除外）`);
    else if (same.length <= 4 && named.length > 0) lines.push(`${label}，与它同姓的有${named.map((f) => f.token).join("、")}${same.length > named.length ? "，另外还有这里没出现的" : ""}：按上下文里的职务、持股、亲属关系看是哪一位（说“${e.token}的儿子”的，就不是儿子本人），看得出来的直接用全名的代号`);
  }
  return lines.length > 0 ? `【代号说明】${lines.join("；")}。不要把这类称呼与全名代号写成“代号不一致”“材料记载有差异”“须核对是否同一人”：那是遮盖姓名造成的，原文里没有这个问题；成果里直接用全名的代号，不写这个称呼，也不解释“某称呼即某人”；真拿不准是哪一位的，这件事照样写，照抄材料里的原话和这个代号，写明当时在场的同姓人是谁、怎么回应的，再在答复里请律师确认是哪一位；不写成“一名个人”“身份不明”，那等于把材料里有的话删掉。\n` : "";
}

/**
 * 改法只是把同一个人的称呼换成全名、或者反过来（“将‘蒙某某’改为‘蒙总’”）。真实任务里，小核对低强度时不听上面那段说明，
 * 把“写给蒙总的说明，抬头写了全名”判成收件人写错，助手不照改，整单就落成“部分完成”。同姓全名只有一位的才算同一个人。纯函数。
 */
export function onlyRenames(fix: string, entries: readonly TokenEntry[]): boolean {
  const persons = entries.filter((e) => e.category === "person");
  let said = fix;
  for (const e of persons) {
    if (!said.includes(e.token)) continue;
    const called = [...new Set(persons.filter((f) => givenOf(f.value) === e.value.trim()).map((f) => f.token))];
    if (called.length === 1) {
      said = said.replaceAll(e.token, called[0]!);
      continue;
    }
    const s = nicknameSurname(e.value);
    if (!s) continue;
    const full = [...new Set(persons.filter((f) => nicknameSurname(f.value) === null && surnameOf(f.value) === s).map((f) => f.token))];
    if (full.length === 1) said = said.replaceAll(e.token, full[0]!);
  }
  if (said === fix) return false;
  const swap = /[“"「『]?(〔自然人·[^〕]+〕)[”"」』]?(?:均|都|一律|统一)?(?:改为|改成|写成|写为|换成|更正为|更改为)[“"「『]?\1[”"」』]?/g;
  const rest = said.replace(swap, "");
  // 换称呼以外还说了别的（“本金改为 320 万元”“并由其在每一页签字”）：不是只换称呼，照列（架构第十轮 F2、第十一轮 S3）。
  // 列举“别的动作”永远列不全，反过来：去掉说位置、说要统一的话，什么都不剩才算
  const PLACE = /第\s*[\d零一二三四五六七八九十百]+\s*[条款项段页处行]|《[^》]{1,60}》|正文|全文|文中|文内|标题|抬头|落款|称呼|称谓|姓名|名字|全名|收件人|出借人|借款人|写错(?:了)?|有误|统一|一律|一致|保持|前后|各处|其他|其余|相应|同样|相同|此处|这里|以免混淆|避免歧义|[将把的为在里中和与及均都并也由应请改用使写]|[\s，。；、：:,.“”"「」『』（）()]/g;
  return rest !== said && rest.replace(PLACE, "") === "";
}

/**
 * 关联线索说明（第 58 批 D-241）：本机按明文比对、只写代号的一句提示——同姓且名字只差一字的两位自然人（“沈立群 / 沈立芳”）。
 * 根因复盘：庭审提纲、质证意见两卡漏掉“受托方法定代表人与原告法定代表人疑为亲属”，两人在发给模型的文字里是两个毫不相干的代号，
 * 模型与复核都不可能看出“同姓近名”。这里只说“可能相关、待核”，不下结论；只列这次发出的文字里出现的代号，最多 6 条。
 * 透露的只有“这两个代号同姓、名差一字”这一结构信息，不含任何一个字的原文。纯函数。
 */
export function relationLegend(entries: readonly TokenEntry[], texts: readonly string[]): string {
  const present = new Set(texts.flatMap((t) => findTokens(t)));
  const places = addressLegend(entries, present);
  const persons = [...new Map(entries.filter((e) => e.category === "person" && present.has(e.token) && nicknameSurname(e.value) === null).map((e) => [e.token, e])).values()];
  const lines: string[] = [];
  for (let i = 0; i < persons.length && lines.length < 6; i++) {
    for (let j = i + 1; j < persons.length && lines.length < 6; j++) {
      const a = persons[i]!.value.trim();
      const b = persons[j]!.value.trim();
      const s = surnameOf(a);
      if (!s || s !== surnameOf(b) || a.length !== b.length || a.length < 3 || a === b) continue;
      let diff = 0;
      for (let k = s.length; k < a.length; k++) if (a[k] !== b[k]) diff++;
      if (diff === 1) lines.push(`${persons[i]!.token}与${persons[j]!.token}同姓、名字只差一字`);
    }
  }
  return lines.length > 0 ? `【关联线索】${lines.join("；")}（本机比对原文得出，可能是亲属或关联人，也可能只是巧合：涉及关联关系、利益冲突或证据真实性时作为待核线索写出，不作结论）。\n${places}` : places;
}

/** 文本中的全部代号（去重，按出现顺序）。 */
export function findTokens(text: string): string[] {
  const seen = new Set<string>();
  TOKEN_RE.lastIndex = 0;
  for (const m of text.matchAll(TOKEN_RE)) seen.add(m[0]);
  return [...seen];
}

/** 文本中代号出现的次数（不去重；还原限量按它计，复核 B3-A16）。 */
export function countTokens(text: string): number {
  TOKEN_RE.lastIndex = 0;
  let n = 0;
  for (const _ of text.matchAll(TOKEN_RE)) n++;
  return n;
}

/** 代号的类别（不是代号返回 null）。 */
export function tokenCategory(token: string): TokenCategory | null {
  TOKEN_RE.lastIndex = 0;
  const m = TOKEN_RE.exec(token);
  TOKEN_RE.lastIndex = 0;
  return m && m[0] === token ? (LABEL_TO_CATEGORY.get(m[1]!) ?? null) : null;
}

/**
 * 还原（只给可信界面渲染与文书引擎导出）：代号 → 首次出现时的原文写法；未知代号保留原样并计数。
 */
export function restoreTokens(text: string, table: readonly TokenEntry[] | ReadonlyMap<string, string>): { text: string; restored: number; unknown: string[] } {
  const map: ReadonlyMap<string, string> = table instanceof Map ? table : new Map((table as readonly TokenEntry[]).map((e) => [e.token, e.value]));
  let restored = 0;
  const unknown = new Set<string>();
  TOKEN_RE.lastIndex = 0;
  const out = text.replace(TOKEN_RE, (tok) => {
    const v = map.get(tok);
    if (v === undefined) {
      unknown.add(tok);
      return tok;
    }
    restored += 1;
    return v;
  });
  return { text: out, restored, unknown: [...unknown] };
}

/** 用得到外框的类别才补：机构、自然人之外的代号模型几乎不会单写。 */
const SHORT_COMMON = /^(?:[1-9][DGKCSABHPN]|[1-9]\d?[DGKMS]|24H)$/;

/**
 * 模型写稿时把代号写掉了外框（“〔自然人·H0VZQ5〕”写成“H0VZQ5”“〔H0VZQ5〕”“自然人H0VZQ5”），导出时就换不回真名
 * （V56 真实任务：尽调报告 91 处、发现表 97 处）。整串与本事项代号完全相同的补回完整写法；
 * 截短了的（“9X”）不猜是谁，列在 short 里由调用方让模型写完整。纯数字的编号可能就是金额或证号，不补。
 */
/** 劳动争议里“N”“2N”“N+1”是经济补偿的通行写法，不是把哪个代号写短了（V56 真实任务：仲裁申请的论点提纲整份被退回）。 */
const SEVERANCE = /经济补偿|赔偿金|代通知金|N\s*[+＋]\s*1/;
/** 单个字母后面接这些是编号（A 轮、B 座、C 公司），不是把代号写短了。 */
const LETTER_NO = /^(?:[端超轮座类级股栋区型方款号楼档组班仓线厂库口项标包段层室排梯柱轴桩证照股值列行地级分段]|公司|标段|选项)/;
/**
 * 用代号头一个字母代替人名的（V56 真实尽调：“W个人被执行1,150万元”“70%股东W签字”，Word 34 处、Excel 33 处，导出时换不回真名）。
 * 返回每个字母出现几次、是哪几个自然人代号的开头、连着后两个字的写法（调用方拿它对材料，材料里本来就这么写的不算）。
 */
export function tokenInitials(text: string, table: readonly Pick<TokenEntry, "token">[]): { written: string; tokens: string[]; count: number; sample: string }[] {
  const by = new Map<string, string[]>();
  for (const { token } of table) if (token.startsWith("〔自然人·") && /[A-Z]/.test(token[5]!)) by.set(token[5]!, [...(by.get(token[5]!) ?? []), token]);
  if (by.size === 0) return [];
  const out = new Map<string, { written: string; tokens: string[]; count: number; sample: string }>();
  TOKEN_RE.lastIndex = 0;
  const bare = text.replace(TOKEN_RE, "　");
  for (const m of bare.matchAll(/(?<![0-9A-Za-z_./\-+“"'‘（(])([A-Z])(?=[一-龥])/g)) {
    const tokens = by.get(m[1]!);
    const at = m.index!;
    if (!tokens || (m[1] === "N" && SEVERANCE.test(text)) || LETTER_NO.test(bare.slice(at + 1, at + 3)) || /(?:方案|附件|附表|附图|图|表|选项|类型|公司|项目|编号|第|栋|座|口)$/.test(bare.slice(Math.max(0, at - 2), at))) continue;
    const had = out.get(m[1]!);
    if (had) had.count += 1;
    else out.set(m[1]!, { written: m[1]!, tokens, count: 1, sample: bare.slice(at, at + 3) });
  }
  return [...out.values()];
}

export function reframeTokens(text: string, table: readonly Pick<TokenEntry, "token">[]): { text: string; fixed: number; short: { written: string; token: string }[] } {
  if (table.length === 0 || !/[0-9A-Z]{2}/.test(text)) return { text, fixed: 0, short: [] };
  const byCode = new Map<string, string | null>();
  for (const { token } of table) {
    const code = token.slice(token.indexOf("·") + 1, -1);
    if (/^\d+$/.test(code)) continue;
    byCode.set(code, byCode.has(code) && byCode.get(code) !== token ? null : token);
  }
  if (byCode.size === 0) return { text, fixed: 0, short: [] };
  let fixed = 0;
  const short = new Map<string, string>();
  const labels = [...LABEL_TO_CATEGORY.keys()].join("|");
  const loose = new RegExp(`〔?(?:(?:${labels})\\s*[·・•:：]?\\s*)?(?<![0-9A-Za-z_./\\-])([0-9A-HJKMNP-TV-Z]{2,10})(?![0-9A-Za-z_./\\-])〕?`, "g");
  const plain = (part: string): string =>
    part.replace(loose, (raw: string, code: string) => {
      const whole = byCode.get(code);
      if (whole) {
        fixed += 1;
        // 括号只在成对时算外框：“（见〔9X797K”这类缺一半的也补成完整写法
        return whole;
      }
      if (code.length < 6 && (/^\d+[A-Z]/.test(code) || code.length >= 4) && !/^\d+$/.test(code) && !SHORT_COMMON.test(code)) {
        const like = [...byCode].filter(([c, t]) => t && c.startsWith(code));
        if (like.length === 1) short.set(code, like[0]![1]!);
      }
      return raw;
    });
  // 写对了的代号原样跳过
  let out = "";
  let at = 0;
  TOKEN_RE.lastIndex = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    out += plain(text.slice(at, m.index!)) + m[0];
    at = m.index! + m[0].length;
  }
  out += plain(text.slice(at));
  return { text: fixed > 0 ? out : text, fixed, short: [...short].map(([written, token]) => ({ written, token })) };
}

/** 出站前的残留检查（闸门第二道）：文本中仍未令牌化的标识符（不含姓名识别）。 */
export function residualIdentifiers(text: string, options: IdentifierOptions = {}): Hit[] {
  const skip: { start: number; end: number }[] = [];
  TOKEN_RE.lastIndex = 0;
  for (const m of text.matchAll(TOKEN_RE)) skip.push({ start: m.index!, end: m.index! + m[0].length });
  return findIdentifiers(text, skip, options);
}
