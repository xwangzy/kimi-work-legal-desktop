/**
 * 方法目录（V56 改按律师做的事分类）：首页的分类入口、方法页、输入框的“/”菜单同用这一份。
 * 原来按“诉讼 / 非诉 / 企业法务 / 通用”分，同一件事（审合同、写律师函、答劳动仲裁）在两条线各有一张卡，律师要先想自己算哪条线。
 * 现在按办什么事分六类，类下再按先后分步；同一张卡可以出现在两类里（起诉状既在“诉讼仲裁”也在“文书起草”）。
 * 分类只管展示，不改卡片本身（lib/scenarios.ts）；没列进任何一类的卡由用例拦下。纯函数，无界面依赖。
 */
import { stanceMismatchText } from "./card-layout.ts";
import { cardGets, cardGives, SCENARIOS, type BusinessLine, type ScenarioCard } from "./scenarios.ts";

export type Area = "contract" | "dispute" | "research" | "diligence" | "corporate" | "drafting";
export const AREAS: readonly Area[] = ["contract", "dispute", "research", "diligence", "corporate", "drafting"];
export const AREA_LABELS: Record<Area, string> = {
  contract: "合同",
  dispute: "诉讼仲裁",
  research: "法律研究",
  diligence: "尽职调查",
  corporate: "公司合规",
  drafting: "文书起草",
};

/** 每类一个图标（components/Icons.tsx 的键）：首页标签、技能目录同用。 */
export const AREA_ICONS: Record<Area, "fileCheck" | "scale" | "book" | "telescope" | "building" | "pen"> = {
  contract: "fileCheck",
  dispute: "scale",
  research: "book",
  diligence: "telescope",
  corporate: "building",
  drafting: "pen",
};

/** 每类下的步骤与卡片顺序（卡片编号）；每类的 top 是首页先列出来的几张。 */
const PLAN: Record<Area, { top: readonly string[]; steps: readonly { step: string; ids: readonly string[] }[] }> = {
  contract: {
    top: ["contract-review", "contract-draft", "redraft", "redline-notes", "performance", "rules-from-template"],
    steps: [
      { step: "起草", ids: ["contract-draft"] },
      { step: "审查与谈判", ids: ["contract-review", "redraft", "redraft-local", "redline-notes"] },
      { step: "签约之后", ids: ["contract-history", "performance"] },
      { step: "审查标准", ids: ["rules-from-template"] },
    ],
  },
  dispute: {
    top: ["case-analysis", "casefile-deep", "pleading", "defense", "hearing-outline", "labor-arb-defense-lit"],
    steps: [
      { step: "接案与案情", ids: ["intake-lit", "suit-received", "letter-reply", "procedure", "casefile", "casefile-deep", "case-visuals", "issues", "case-analysis", "amount", "litigation-budget"] },
      { step: "起诉与应诉", ids: ["pleading", "defense", "arbitration-app", "preservation"] },
      { step: "庭审", ids: ["cross-exam", "hearing-outline", "agency"] },
      { step: "裁判之后", ids: ["ruling-digest", "appeal", "enforcement", "case-report-lit"] },
      { step: "劳动争议", ids: ["labor-apply", "labor-response", "labor-arb-application", "labor-arb-defense-lit"] },
    ],
  },
  research: {
    top: ["research-lit", "case-law", "citation-audit", "research-deal", "legal-opinion", "compliance-qa"],
    steps: [
      { step: "检索与核验", ids: ["case-law", "citation-audit"] },
      { step: "研究", ids: ["research-lit", "research-deal"] },
      { step: "出具意见", ids: ["legal-opinion", "compliance-qa"] },
    ],
  },
  diligence: {
    top: ["dd-list", "dd-findings", "dd-disclosure", "intake", "closing-checklist"],
    steps: [
      { step: "开始之前", ids: ["intake", "dd-list"] },
      { step: "查阅与报告", ids: ["dd-findings"] },
      { step: "我方是卖方", ids: ["dd-disclosure"] },
      { step: "交割", ids: ["closing-checklist"] },
    ],
  },
  corporate: {
    top: ["corporate-resolutions", "privacy", "policy-review", "labor-termination", "compliance-qa"],
    steps: [
      { step: "公司治理", ids: ["corporate-resolutions"] },
      { step: "合规", ids: ["compliance-qa", "privacy", "policy-review", "policy-diff", "regulatory-letter"] },
      { step: "用工", ids: ["labor-termination", "labor-response"] },
    ],
  },
  drafting: {
    top: ["demand-lit", "legal-opinion", "doc-revise", "pleading", "case-report-lit", "audience-pack"],
    steps: [
      { step: "函件与意见", ids: ["demand-lit", "letter-reply", "legal-opinion", "case-report-lit"] },
      { step: "诉讼文书", ids: ["pleading", "defense", "appeal", "agency", "cross-exam", "arbitration-app", "labor-arb-application", "preservation", "enforcement"] },
      { step: "改稿与定稿", ids: ["doc-revise", "citation-audit", "audience-pack"] },
    ],
  },
};

/**
 * 同一个方法给律所和给企业法务各有一张卡（措辞与交付对象不同）：目录里只列一张，开始时按事项所在的业务线换成对应那张。
 * [律所用的, 企业法务用的]
 */
export const TWINS: readonly (readonly [string, string])[] = [
  ["contract-review", "contract-review-inhouse"],
  ["rules-from-template", "rules-from-template-inhouse"],
  ["case-report-lit", "case-report"],
  ["labor-arb-defense-lit", "labor-arb-defense"],
  ["demand-lit", "demand-inhouse"],
];
/**
 * 交出的东西相同、只是归类不同的卡（接案访谈在诉讼里叫“新案受理与访谈”，在尽调里叫“访谈纪要与材料清单”）：
 * 看全部、搜索时只列前一张，各自的分类里照旧。
 */
export const SAME_WORK: readonly (readonly [string, string])[] = [["intake-lit", "intake"]];
const INHOUSE_TWIN = new Set(TWINS.map(([, inhouse]) => inhouse));
/** 按事项的业务线换成对应那张卡；没有另一张时原样返回。 */
export function cardForLine<T extends { id: string }>(card: T, line: BusinessLine | null | undefined, all: readonly T[]): T {
  if (!line) return card;
  const pair = TWINS.find((t) => t.includes(card.id));
  if (!pair) return card;
  return all.find((c) => c.id === (line === "inhouse" ? pair[1] : pair[0])) ?? card;
}

export interface CatalogGroup {
  step: string;
  cards: ScenarioCard[];
}
export interface CatalogSection {
  area: Area;
  label: string;
  groups: CatalogGroup[];
  count: number;
}

/** 哪些技能办事时会去查外部专业数据库（V57）：与方法正文的工具清单一致，由用例比对；每次查询前仍由律师在确认卡上点头。 */
export type LegalSource = "tianyancha" | "yuandian_law";
const COMPANY = ["contract-draft", "contract-review", "closing-checklist", "due-diligence", "enforcement-application", "preservation-application", "performance-check", "pleading-draft"];
const LAW = ["legal-research-memo", "due-diligence", "agency-statement", "appeal-draft", "case-analysis", "client-advice", "policy-review", "privacy-compliance"];
export const SOURCE_NAMES: Record<LegalSource, string> = { tianyancha: "天眼查", yuandian_law: "华宇元典" };
export function sourcesOfSkill(skill: string | null | undefined): LegalSource[] {
  return skill ? [...(COMPANY.includes(skill) ? (["tianyancha"] as const) : []), ...(LAW.includes(skill) ? (["yuandian_law"] as const) : [])] : [];
}

/** 搜索用的文字：标题、交付件、需要的材料、常用说法、会查的数据库，连同另一张同类卡的；全部小写、去空白。 */
function haystack(c: ScenarioCard, cards: readonly ScenarioCard[]): string {
  const twin = cards.find((x) => x.id === [...TWINS, ...SAME_WORK].find((t) => t[0] === c.id)?.[1]);
  return [c, ...(twin ? [twin] : [])].flatMap((x) => [x.title, cardGets(x), cardGives(x), ...x.intents.flat(), ...sourcesOfSkill(x.skill).map((s) => SOURCE_NAMES[s])]).join(" ").toLowerCase().replace(/\s+/g, "");
}

/** 搜索词按空白拆开，每个词都要命中（“起诉 金额”= 同时含两者）。空词 = 不筛。 */
export function matchesQuery(c: ScenarioCard, query: string, cards: readonly ScenarioCard[] = SCENARIOS): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const h = haystack(c, cards);
  return words.every((w) => h.includes(w));
}

/** 目录：按分类、步骤排好；可按分类与搜索词筛。看全部时每张卡只出现一次（在它最先归入的那类）。 */
export function buildCatalog(opts: { area?: Area | "all"; query?: string } = {}, cards: readonly ScenarioCard[] = SCENARIOS): CatalogSection[] {
  const want = opts.area ?? "all";
  const seen = new Set<string>(want === "all" ? SAME_WORK.map(([, other]) => other) : []);
  const out: CatalogSection[] = [];
  for (const area of AREAS) {
    if (want !== "all" && want !== area) continue;
    const groups: CatalogGroup[] = [];
    for (const g of PLAN[area].steps) {
      const list = g.ids.flatMap((id) => cards.filter((c) => c.id === id)).filter((c) => !seen.has(c.id) && matchesQuery(c, opts.query ?? "", cards));
      for (const c of list) seen.add(c.id);
      if (list.length > 0) groups.push({ step: g.step, cards: list });
    }
    const count = groups.reduce((n, g) => n + g.cards.length, 0);
    if (count > 0) out.push({ area, label: AREA_LABELS[area], groups, count });
  }
  return out;
}

/** 首页某一类先列的几张。 */
export function topCards(area: Area, cards: readonly ScenarioCard[] = SCENARIOS, stance?: string | null): ScenarioCard[] {
  const all = PLAN[area].top.flatMap((id) => cards.filter((c) => c.id === id));
  // 选了事项时，与我方地位相反的文书（被告事项上的“起草起诉状”）排到最后（V56 产品评审 P2-6）
  return stance ? [...all.filter((c) => !stanceMismatchText(c.id, stance)), ...all.filter((c) => !!stanceMismatchText(c.id, stance))] : all;
}

/** 首页缺省停在哪一类：先看律师最近做过的事，再看所选事项的业务线。 */
export function defaultArea(recentSkills: readonly (string | null | undefined)[], line: BusinessLine | null, cards: readonly ScenarioCard[] = SCENARIOS, stance?: string | null): Area {
  for (const s of recentSkills) {
    const ids = new Set(s ? cards.filter((c) => c.skill === s).map((c) => c.id) : []);
    const hit = AREAS.find((a) => PLAN[a].steps.some((g) => g.ids.some((id) => ids.has(id))));
    if (hit) return hit;
  }
  // 劳动争议两边都归诉讼仲裁（用人单位的事项业务线算企业法务，但它的卡在诉讼仲裁里）
  if (/^(用人单位|劳动者)/.test(String(stance ?? ""))) return "dispute";
  return line === "litigation" ? "dispute" : line === "inhouse" ? "corporate" : "contract";
}

/** 每类有几张卡（筛选按钮上的数字）；all = 不重复的总数。 */
export function catalogCounts(cards: readonly ScenarioCard[] = SCENARIOS): Record<Area | "all", number> {
  const n = { all: buildCatalog({}, cards).reduce((s, x) => s + x.count, 0) } as Record<Area | "all", number>;
  for (const a of AREAS) n[a] = buildCatalog({ area: a }, cards)[0]?.count ?? 0;
  return n;
}

/** 没有列进任何一类的卡（用例据此提醒：新加卡片要排进目录）；给企业法务的同类卡不单列。 */
export function unplacedCards(cards: readonly ScenarioCard[] = SCENARIOS): string[] {
  const ids = new Set(AREAS.flatMap((a) => PLAN[a].steps.flatMap((g) => g.ids)));
  return cards.filter((c) => !ids.has(c.id) && !INHOUSE_TWIN.has(c.id)).map((c) => c.id);
}
