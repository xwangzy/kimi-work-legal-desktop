/**
 * 风险卡的建议性质与谈判梯度（v9.3 P2 / Astra M-1，评审 Z3 §6.2）。纯函数，供工作台与用例共用。
 * 给律师和客户看的只有这一套分级（V57 D-705）：必须改（无效或违法、碰到底线、不改会丢主要投入）/ 尽量争 / 可以让；卡片标题行给级别胶囊，正文按“首选 → 可退让 → 底线”三行。
 */
export type RiskNature = "must" | "should" | "negotiable";

export const NATURE_LABEL: Readonly<Record<RiskNature, string>> = { must: "必须改", should: "尽量争", negotiable: "可以让" };
/** 胶囊配色：必须改红、尽量争橙、可以让蓝。 */
export const NATURE_PILL: Readonly<Record<RiskNature, string>> = { must: "pill-red", should: "pill-orange", negotiable: "pill-blue" };

/** 卡的类型（v9.4 第 19 批 C-02，评审 C1 §2.2）：风险卡不另标胶囊，其余三类在标题行标出。 */
export type RiskKind = "risk" | "missing" | "deviation" | "consistency";
export const KIND_LABEL: Readonly<Record<RiskKind, string>> = { risk: "风险", missing: "缺失", deviation: "偏离规则", consistency: "前后不一致" };
/** 跨文件审查（v9.4 第 21 批）：另一份文件的原文与本条的关系。 */
export const RELATION_LABEL: Readonly<Record<string, string>> = { amends: "变更本条的", conflicts: "与本条不一致的", refers: "本条援引的" };
/** 判断依据来源（三分，C1 §2.2 第 3 条）：律师据此分清哪些能和对方硬谈、哪些只是商业偏好。 */
export const RULE_SOURCE_LABEL: Readonly<Record<"law" | "firm_rule" | "general", string>> = { law: "法律强制", firm_rule: "本所或客户规则", general: "通用建议，须你判断" };

export const kindOf = (c: { kind?: RiskKind | null }): RiskKind => (c.kind === "missing" || c.kind === "deviation" || c.kind === "consistency" ? c.kind : "risk");

/** 接受时写进修订稿的那一级（与内核 acceptedText 一致）：选了可退让且有可退让就用它，否则首选。 */
export function adoptedText(c: { suggestion: string | null; fallback: string | null; chosen_level?: "suggestion" | "fallback" | null }): string {
  return (c.chosen_level === "fallback" && c.fallback?.trim() ? c.fallback : c.suggestion) ?? "";
}

const DONE_WORD = { accepted: "接受了", modified: "改写过", rejected: "拒绝了" } as const;
/** 两句话差在哪几个字：去掉一样的头和尾。差得多、说不清的返回空串。文字是代号形态，不把代号切开。 */
export function apart(was: string, now: string): string {
  const cut = (t: string): string[] => t.trim().match(/〔[^〕]*〕|[\s\S]/gu) ?? [];
  const [a, b] = [cut(was), cut(now)];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [x, y] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  if (i + j === 0 || x.length > 40 || y.length > 40 || x.length + y.length === 0) return "";
  if (x.length === 0) return `多了“${y.join("")}”`;
  return y.length === 0 ? `少了“${x.join("")}”` : `“${x.join("")}”写成了“${y.join("")}”`;
}
/**
 * 这一条和修订稿的关系里，要先跟律师说清楚的那一句（V57 架构第二十六轮）：没写进去、另改过、要重看，都不能只显示一个“已接受”。
 * card：这张卡现在定的是什么、你接受的是哪一句。
 */
export function revisionNote(m: { state: string; now?: string | null; unwritten?: true; turned?: "accepted" | "modified" | "rejected"; before?: { status: "accepted" | "modified" | "rejected"; text: string | null }; along?: string[] } | undefined, card?: { took: string | null }): string | null {
  if (!m) return null;
  if (m.turned) return `你后来${{ modified: "改了写法", accepted: "改成了接受", rejected: "改成了拒绝" }[m.turned]}，修订稿里还是原来定的：要改就到修订稿里改；点“撤回”就照原来定的`;
  if (m.unwritten) return "你接受了，修订稿里还没有这一条";
  if (m.state === "changed") return "这一句在修订稿里后来另改过，和当初那处修改对不上了，请到修订稿里看";
  if (m.before) {
    // 助手复核时又动了几个字：写明是哪几个，不用律师自己逐字对（V57 产品负责人第三轮）
    const took = m.before.text ?? card?.took ?? "";
    const why = m.before.status !== "rejected" && m.now && took ? apart(took, m.now) : "";
    return `你先前${DONE_WORD[m.before.status]}这一条，这一稿里还没有照着定${why ? `：和你定的比，修订稿里${why}` : ""}`;
  }
  return m.along?.length ? `和“${m.along.join("”“")}”说的是同一处修改，定这一条，那${m.along.length > 1 ? "几" : "一"}条一起定` : null;
}
type Written = { kind?: RiskKind | null; fallback: string | null; in_revision?: { state: string; now?: string | null } | undefined };
/** 助手写进修订稿的和首选不是同一句。 */
export const writtenOther = (c: Pick<Written, "in_revision">): boolean => c.in_revision?.state === "open" && !!c.in_revision.now;
/**
 * “接受”按钮上的字：收下的是哪一句就写哪一句（V57 产品负责人第四轮必须改：首选写十五日付款，点“接受首选”，稿子里定下的是修订稿写的三十日）。
 */
export const acceptWord = (c: Written): string => (writtenOther(c) ? "接受修订稿里写的" : c.fallback?.trim() ? "接受首选" : kindOf(c) === "missing" ? "接受（补上这一条）" : "接受修改");
/** 先前定过的照进修订稿以后，说一声照了几条、哪几条没照、为什么。 */
export function carriedText(done: number, left: readonly { name: string; why: string }[] = [], here = "已照进修订稿"): string {
  const a = done > 0 ? `你先前定过的 ${done} 条，${here}` : "";
  const b = left.length > 0 ? `${a ? "；另有" : "你先前定过的"} ${left.length} 条没有照进去：${left.slice(0, 3).map((x) => `${x.name}（${x.why}）`).join("、")}${left.length > 3 ? "等" : ""}，请再定一次` : "";
  return a + b ? `${a}${b}。` : "";
}

/** 内核已按类别推定好（nature_inferred 标明）；旧版本内核没给性质时按同一口径推定（没有建议文本的不推定为“必须改”）。 */
export function natureOf(c: { nature?: RiskNature | null; category: string; severity: string; suggestion?: string | null }): RiskNature {
  if (c.nature === "must" || c.nature === "should" || c.nature === "negotiable") return c.nature;
  if (c.category === "commercial") return "negotiable";
  return c.category === "legal" && c.severity === "high" && !!(c.suggestion ?? "").trim() ? "must" : "should";
}

/** 性质胶囊的文字：推定的加“（推定）”，律师一眼分得清是谁判断的（复核 RB16B-03）。 */
export function natureText(c: { nature?: RiskNature | null; nature_inferred?: boolean; category: string; severity: string; suggestion?: string | null }): string {
  return `${NATURE_LABEL[natureOf(c)]}${c.nature_inferred || !c.nature ? "（推定）" : ""}`;
}

/**
 * 正文的梯度行：律师改写过的显示“你的修改”替代首选；只有一级时仍叫“建议改为”（不硬造梯度）；
 * 有可退让或底线时首行叫“首选”。
 */
export function ladderRows(c: {
  status: string;
  suggestion: string | null;
  final_text: string | null;
  fallback: string | null;
  bottom_line?: string | null;
  kind?: RiskKind | null;
  chosen_level?: "suggestion" | "fallback" | null;
}): { key: "mine" | "first" | "fallback" | "bottom"; label: string; text: string; chosen?: boolean }[] {
  const rows: { key: "mine" | "first" | "fallback" | "bottom"; label: string; text: string; chosen?: boolean }[] = [];
  const graded = !!(c.fallback?.trim() || c.bottom_line?.trim());
  // 已接受时标出写进修订稿的那一级（C-05）
  const fallbackChosen = c.status === "accepted" && c.chosen_level === "fallback" && !!c.fallback?.trim();
  if (c.status === "modified" && c.final_text) rows.push({ key: "mine", label: "你的修改", text: c.final_text });
  else if (c.suggestion?.trim())
    rows.push({ key: "first", label: kindOf(c) === "missing" ? "建议补充" : graded ? "首选" : "建议改为", text: c.suggestion, ...(c.status === "accepted" && !fallbackChosen && graded ? { chosen: true } : {}) });
  if (c.fallback?.trim()) rows.push({ key: "fallback", label: "可退让", text: c.fallback, ...(fallbackChosen ? { chosen: true } : {}) });
  // 底线是给律师与客户商定的参考，最终由客户决定（复核 RB16B-01）
  if (c.bottom_line?.trim()) rows.push({ key: "bottom", label: "建议底线（待客户定）", text: c.bottom_line });
  return rows;
}
