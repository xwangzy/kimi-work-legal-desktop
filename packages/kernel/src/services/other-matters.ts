/**
 * 律师写的话里说的是不是别的事项（V56，D-524）。
 *
 * 每个事项只认得自己的当事人：甲案的自然人姓名写进乙案，乙案的代号表认不出来，会照原文发给模型；甲案的客户不许上云的，更不该发。
 * 问答、一句话匹配、发起与追问、按意见修改、任务中途的回答都走这一处核对：
 *   · 命中“客户要求不上云”的事项：不发，请律师去掉；
 *   · 命中本人其他事项的当事人：发起时先问一句；其余地方把名字登记进本事项的代号表，换成代号再发；
 *   · 普通客户的公司名按原文发（与本事项的公司名同一口径）；要求全部化名或敏感的客户，公司名也换。
 * 律师写下来、之后每次任务都会带上的话（本案指示、争点的理由、依据、审查要点、自己的方法、写作偏好等，见 prompt-words.ts）：
 * 写的时候核一遍，发起、重新运行与真正发出之前再核一遍（那边后来才改成不上云的也拦得住）。
 * 本事项名单里也有的（同一客户的几个案子、同一个对方）不算别的事项；两家公司简称相同的，按前后的字分。只看本人是成员的事项。
 */
import { DomainError } from "@zr-legal/domain";
import { crossesWord, tellingForms } from "@zr-legal/tokenizer";
import type { KernelDb } from "../db.ts";
import { dataLevelOf } from "../egress/gate-host.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import type { Said } from "./prompt-words.ts";

export type PartyHit = { value: string; category: "person" | "org" };
export interface OtherMatter {
  matter_id: string;
  title: string;
  /** 客户要求不上云（L3b）。 */
  no_cloud: boolean;
  /** 客户要求全部化名，或是敏感事项（L3a）：公司名也不能按原文发。 */
  alias: boolean;
  names: PartyHit[];
}
type Who = { tenantId: string; userId: string };

/** 本人是成员的事项里，哪些事项的当事人出现在这段文字里。 */
export function mattersNamedIn(db: KernelDb, find: (matterId: string, text: string) => PartyHit[], text: string, who: Who, except: string | null = null): OtherMatter[] {
  if (!text.trim()) return [];
  return db
    .all<{ matter_id: string; title: string; confidentiality: string; consent_status: string; full_pseudonym: number }>(
      `SELECT m.matter_id, m.title, m.confidentiality, m.consent_status, m.full_pseudonym FROM matters m
         JOIN open_matter_members mm ON mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL
        WHERE m.tenant_id = ? AND m.matter_id <> ?`,
      [who.userId, who.tenantId, except ?? ""],
    )
    .flatMap((m) => {
      const names = find(m.matter_id, text);
      if (names.length === 0) return [];
      const level = dataLevelOf(m.confidentiality, m.consent_status);
      return [{ matter_id: m.matter_id, title: m.title, no_cloud: level === "L3b", alias: level === "L3a" || m.full_pseudonym === 1, names }];
    });
}

export interface OtherMatterGuard {
  /** 界面先问一句用：ask 为真时不要把原话交给模型。 */
  look(matterId: string, text: string, who: Who): { hits: OtherMatter[]; ask: boolean };
  /** 发起与追问：不上云的拒绝；其余要律师确认过（confirmed）才放行，并把名字登记进本事项的代号表。返回这次是否靠确认放行。 */
  start(matterId: string, texts: readonly unknown[], who: Who, confirmed: boolean): boolean;
  /** 不便再问的地方（按意见修改、回答提问、退回意见）：不上云的拒绝，其余登记后照发（发出去的是代号）。 */
  send(matterId: string, texts: readonly unknown[], who: Who): void;
  /** 写下来以后每次任务都会带上的话：写的时候核一遍。 */
  save(matterId: string, texts: readonly unknown[], who: Who): void;
  /** 要拼进提示词的话（services/prompt-words.ts）：发起、重新运行、真正发出之前各核一遍。不上云的拒绝并写明在哪里，其余登记成代号。 */
  prompt(matterId: string, said: readonly Said[], who: Who): void;
}

const COMPANY = /^[\p{Script=Han}（）()]{2,40}?(?:公司|集团|事务所|合作社|分行|支行)/u;
/**
 * 两家毫不相干的公司名字开头一样（“云州禾味餐饮”“云州蓝汀酒店”，前两个字是地名而地名表里没有）时，只有那两个字对上不算提到了对方：
 *   · 原话里每一处都是另一家公司全名的开头；或
 *   · 几个案子的当事人里就有两家都这样开头、后面各是各的（V57 界面评审：两家都不在〈景行诉禾味〉里，却被说在，还拦了两次）。
 * 只用于要不要先问一句；该换代号的照换。
 */
export function sharedStart(value: string, full: string, text: string, others: readonly string[]): boolean {
  if (value.length !== 2 || !full.startsWith(value)) return false;
  const next = (s: string, at = 0): string => s.slice(at + value.length, at + value.length + 2);
  if (others.some((o) => o.startsWith(value) && o.length >= 4 && next(o) !== next(full))) return true;
  const at: number[] = [];
  for (let i = text.indexOf(value); i >= 0; i = text.indexOf(value, i + 1)) at.push(i);
  return at.length > 0 && at.every((i) => next(text, i) !== next(full) && COMPANY.test(text.slice(i, i + 44)));
}

const dedupe = (xs: readonly PartyHit[]): PartyHit[] => [...new Map(xs.map((h) => [h.value, { value: h.value, category: h.category }] as const)).values()];
const title = (m: OtherMatter): string => `〈${m.title}〉`;
const NOT_SENT = {
  said: (t: string) => `你写的话里提到了${t}的当事人，那个客户要求不用云端 AI。这段话没有发出，请去掉相关的名字再试`,
  save: (t: string) => `这里提到了${t}的当事人，那个客户要求不用云端 AI。写在事项记录里的话每次任务都会发给 AI，所以没有保存，请去掉相关的名字`,
  run: (t: string, where: string) => `${where}里提到了${t}的当事人，那个客户要求不用云端 AI。任务没有开始，请先把那里的名字去掉`,
};
const refuse = (hits: readonly OtherMatter[], kind: keyof typeof NOT_SENT = "said", where = ""): DomainError =>
  new DomainError("validation", NOT_SENT[kind](title(hits[0]!), where), 422, {
    reason: "other_matter_no_cloud",
    other_matters: hits.map(({ matter_id, title: t }) => ({ matter_id, title: t })),
  });

export function createOtherMatterGuard(db: KernelDb, tokens: MatterTokenStore): OtherMatterGuard {
  const look: OtherMatterGuard["look"] = (matterId, text, who) => {
    // 本事项名单盖住的那几个字不算；律师确认过、或从本事项材料里认出来过的也不再问（不上云的事项只认名单）
    const mine = tokens.spansIn(matterId, text);
    const own = tokens.ownNames(matterId);
    const theirs = (mid: string, h: { start: number; end: number; value: string; category: string }): boolean => {
      const ours = mine.some((o) => o.start < h.end && h.start < o.end);
      if (h.category !== "org") return !ours;
      if (!ours && !own.some((o) => o.includes(h.value))) return !(h.value.length === 2 && crossesWord(text, h.start, h.end, "both")); // “现金|和|转账”不是“金和”
      // 两家公司简称相同：前后的字写到了另一家的全称才算另一家，只写简称的按本案的客户或对方算
      return tellingForms(h.value, tokens.spellingsOf(mid, h.value)[0]?.value ?? h.value, own).some((x) => ((i) => i >= 0 && i <= h.start && i + x.length >= h.end)(text.indexOf(x, Math.max(0, h.start - 2))));
    };
    const all = mattersNamedIn(db, (mid, t) => dedupe(tokens.spansIn(mid, t).filter((h) => theirs(mid, h))), text, who, matterId);
    if (all.length === 0) return { hits: [], ask: false };
    // 普通客户的公司名本来就按原文发，只有前两个字对上的不打断（要化名、不上云的客户照旧从严）
    const loose = (m: OtherMatter, n: PartyHit): boolean => {
      if (m.no_cloud || m.alias || n.category !== "org") return false;
      const same = tokens.spellingsOf(m.matter_id, n.value).map((x) => x.value);
      const full = same.reduce((a, b) => (b.length > a.length ? b : a), n.value);
      return sharedStart(n.value, full, text, [...tokens.ownNames(m.matter_id).filter((x) => !same.includes(x)), ...own]);
    };
    const known = tokens.table(matterId).filter((e) => e.category === "person" || e.category === "org");
    const seen = new Set(known.map((e) => e.value));
    // 要求化名的客户：公司名要登记成“必须换”才算处理过，早先按普通公司名登记的不算
    const covered = tokens.fullPseudonym(matterId) ? seen : new Set(known.filter((e) => e.category === "person" || e.source === "other_matter").map((e) => e.value));
    const hits = all.map((m) => ({ ...m, names: m.names.filter((n) => !loose(m, n) && (m.no_cloud || !(m.alias ? covered : seen).has(n.value))) })).filter((m) => m.names.length > 0);
    // 同时说到本事项的当事人、别处命中的又只是普通客户的公司名（本来就按原文发）：不打断
    return { hits, ask: hits.some((m) => m.no_cloud || m.alias || mine.length === 0 || m.names.some((n) => n.category === "person")) };
  };
  const join = (texts: readonly unknown[]): string => texts.filter((x): x is string => typeof x === "string").join("\n");
  const learn = (matterId: string, hits: readonly OtherMatter[]): void => {
    const tz = tokens.tokenizer(matterId);
    tokens.persist(matterId, hits.filter((m) => !m.alias).flatMap((m) => m.names).map((n) => tz.tokenFor(n.category, n.value, "dictionary")));
    // 全称、简称、别名一起登记：这次写的是全称，AI 或律师下一句可能就用简称
    const must = hits.filter((m) => m.alias).flatMap((m) => m.names.flatMap((n) => [n, ...tokens.spellingsOf(m.matter_id, n.value)]));
    if (must.length > 0) tokens.mustReplace(matterId, dedupe(must));
  };
  return {
    look,
    start(matterId, texts, who, confirmed) {
      const { hits, ask } = look(matterId, join(texts), who);
      const cloudless = hits.filter((m) => m.no_cloud);
      if (cloudless.length > 0) throw refuse(cloudless);
      if (!ask) return false;
      if (!confirmed) {
        const here = db.get<{ title: string }>(`SELECT title FROM matters WHERE matter_id = ?`, [matterId])?.title ?? "";
        const orgToo = tokens.fullPseudonym(matterId);
        throw new DomainError("conflict", `你提到的当事人在${title(hits[0]!)}里，不在〈${here}〉里。请确认这件事放在哪个事项`, 409, {
          reason: "other_matter",
          other_matters: hits.map(({ matter_id, title: t, alias }) => ({ matter_id, title: t, ...(alias || orgToo ? { alias: true } : {}) })),
        });
      }
      learn(matterId, hits);
      return true;
    },
    send(matterId, texts, who) {
      const { hits } = look(matterId, join(texts), who);
      const cloudless = hits.filter((m) => m.no_cloud);
      if (cloudless.length > 0) throw refuse(cloudless);
      if (hits.length > 0) learn(matterId, hits);
    },
    save(matterId, texts, who) {
      const { hits } = look(matterId, join(texts), who);
      const cloudless = hits.filter((m) => m.no_cloud);
      if (cloudless.length > 0) throw refuse(cloudless, "save");
      if (hits.length > 0) learn(matterId, hits);
    },
    prompt(matterId, said, who) {
      const { hits } = look(matterId, join(said.map((x) => x.text)), who);
      if (hits.some((m) => m.no_cloud)) {
        // 逐条再看一遍，说清是哪一处
        for (const x of said) {
          const at = look(matterId, x.text, who).hits.filter((m) => m.no_cloud);
          if (at.length > 0) throw refuse(at, "run", x.where);
        }
        throw refuse(hits.filter((m) => m.no_cloud), "run", "任务说明");
      }
      if (hits.length > 0) learn(matterId, hits);
    },
  };
}
