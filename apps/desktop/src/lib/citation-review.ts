/**
 * 复核页的引用核对（第 13 批复核 B13-U01/U02/U03）：内核按成果文字核验后的结果 → 分组列给律师、算出要勾哪几项、能不能签发。
 * 与内核 services/artifact-citations.ts 的签发门禁同一判定（勾选键相同）。
 */
import { FACT_BADGE, type FactState } from "./marks.ts";
export interface CitationItem {
  raw: string;
  kind: "wrong" | "case" | "outside" | "ok";
  reason: string | null;
  /** 案号出自本事项的哪份材料；材料里没有为 null。 */
  source?: string | null;
  partial?: boolean;
  /** 按事件时点或地域须核对的一句话（v9.4 S-08）。 */
  timing?: string;
  /** 论断—依据（v9.4 C-03）：本处引用的稳定编号、论断原句（令牌形态）、法规名、版本施行日、条文原文、律师的逐条决定。 */
  key?: string;
  claim?: string;
  law_name?: string | null;
  effective?: string | null;
  article_text?: string | null;
  /** 在文书的哪一节（小标题）；旧内核、非 Word 没有 */
  section?: string;
  decision?: "supported" | "unsupported" | "acknowledged" | null;
  /** 可以拿去华宇元典核的：本机没有收录的法条、来历不明的案号 */
  ask?: { law: string; article: string } | { case_no: string };
  /** 去专业数据库核过、没有查到 */
  missing?: boolean;
  /** 沿用自第几版的确认：条文与这一段都没变（D-622） */
  carried?: number;
}

const bare = (s: string): string => s.replace(/(?:中华人民共和国|本法|该法|《[^》]{1,40}》|[\s，。；：、“”"‘’（）()〈〉《》])/g, "");
/**
 * 这句话是不是只在复述条文（V55 走查：一份上诉状 13 处引用，多数是照抄条文，逐条点要点十几次）：
 * “规定”之后的每一小段都能在条文原文里逐字找到，且没有别的论断。判定只用来让律师一次确认这几条，不代替确认。
 */
export function verbatimCitation(i: CitationItem): boolean {
  if (i.kind !== "ok" || !i.claim || !i.article_text || i.timing || i.claim.endsWith("…")) return false;
  const at = i.claim.search(/规定(?:的是)?[，：,:“]/);
  if (at < 0) return false;
  // 前半句只能是法规名与条款号；还写了别的（“因此对方应当……”）就不是复述
  const head = bare(i.claim.slice(0, at)).replace(/(?:最高人民法院关于|若干问题的解释|若干规定|规定|解释|根据|依据|按照|依照|分别|明确|第[一二三四五六七八九十百千零]+[条款项]|之[一二三四五六七八九十]|和|及|与)/g, "");
  if (head.length > 4) return false;
  const body = bare(i.article_text);
  const parts = i.claim.slice(at).replace(/^规定(?:的是)?/, "").split(/[，。；：、]/).map(bare).filter((x) => x.length > 0);
  return parts.length > 0 && parts.join("").length >= 8 && parts.every((x) => body.includes(x));
}

export interface ArtifactCitations {
  checked: boolean;
  unchecked_reason?: "format" | "error";
  wrong: number;
  unverified_offline: number;
  outside_registry: number;
  partial?: number;
  unrecognized?: number;
  /** 没写明是哪部法规的是哪几处（旧内核没有） */
  unrecognized_refs?: { raw: string; nth: number }[];
  timing?: number;
  event_date?: string | null;
  support_pending?: number;
  unsupported?: number;
  total?: number;
  items: CitationItem[];
}

export interface CitationNeeds {
  wrong: CitationItem[];
  cases: CitationItem[];
  outside: CitationItem[];
  /** 按事件时点或地域须核对的引用（v9.4 S-08）。 */
  timing: CitationItem[];
  /** 各类条数按内核计数（复核 A-13：条目列表最多 200 条，判断要不要勾选不能只看截断后的列表）。 */
  counts: { wrong: number; cases: number; outside: number; timing: number; supportPending: number; unsupported: number };
  eventDate: string | null;
  /** 系统没有核对这份文件（格式不认识、读取出错）。 */
  unchecked: boolean;
  /** 只核到条号的条数、没认出是哪部法的“第X条”处数（只提示，复核 R15B-02/05）。 */
  partial: number;
  unrecognized: number;
}

export interface CitationTicks {
  cases: boolean;
  outside: boolean;
  unchecked: boolean;
  timing?: boolean;
}

/** runCases：本次运行在材料里核到的离线案号（与成果里的案号同一个勾选，复核 R2B-27）。 */
export function citationNeeds(ac: ArtifactCitations | null | undefined, runCases = 0): CitationNeeds {
  const rc = Number.isFinite(runCases) && runCases > 0 ? runCases : 0;
  const none = { wrong: 0, cases: rc, outside: 0, timing: 0, supportPending: 0, unsupported: 0 };
  if (!ac) return { wrong: [], cases: [], outside: [], timing: [], counts: none, eventDate: null, unchecked: false, partial: 0, unrecognized: 0 };
  if (!ac.checked) return { wrong: [], cases: [], outside: [], timing: [], counts: none, eventDate: null, unchecked: true, partial: 0, unrecognized: 0 };
  const items = Array.isArray(ac.items) ? ac.items : [];
  const wrong = items.filter((i) => i.kind === "wrong");
  const cases = items.filter((i) => i.kind === "case");
  const outside = items.filter((i) => i.kind === "outside");
  const timing = items.filter((i) => typeof i.timing === "string" && i.timing !== "");
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    wrong,
    cases,
    outside,
    timing,
    counts: { wrong: Math.max(n(ac.wrong), wrong.length), cases: Math.max(n(ac.unverified_offline), cases.length) + rc, outside: Math.max(n(ac.outside_registry), outside.length), timing: Math.max(n(ac.timing), timing.length), supportPending: n(ac.support_pending), unsupported: n(ac.unsupported) },
    eventDate: typeof ac.event_date === "string" ? ac.event_date : null,
    unchecked: false,
    partial: n(ac.partial),
    unrecognized: n(ac.unrecognized),
  };
}

/** 交给内核的勾选键（只放需要的；与内核门禁同名）。 */
export function citationChecklist(n: CitationNeeds, t: CitationTicks): Record<string, boolean> {
  return {
    ...(n.counts.cases > 0 ? { citations_cases_checked: t.cases } : {}),
    ...(n.counts.outside > 0 ? { citations_outside_registry_checked: t.outside } : {}),
    ...(n.unchecked ? { citations_unverifiable_checked: t.unchecked } : {}),
    ...(n.counts.timing > 0 ? { citations_event_time_checked: t.timing === true } : {}),
  };
}

/** 引用这一项是否允许签发：有核对不通过的不行；其余各类都须勾选。 */
export function citationsAllowSign(n: CitationNeeds, t: CitationTicks): boolean {
  if (n.counts.wrong > 0) return false;
  // 支持性（C-03）：标为不合用的须改正；系统核到的每条都要逐条决定（内核同一判定）
  if (n.counts.unsupported > 0 || n.counts.supportPending > 0) return false;
  return (n.counts.cases === 0 || t.cases) && (n.counts.outside === 0 || t.outside) && (!n.unchecked || t.unchecked) && (n.counts.timing === 0 || t.timing === true);
}

/** 页级读不清的一句话：“2 份共 5 页（合同.pdf 第 3、4 页；…）”。页号连成区间，最多列 3 份。 */
export function partialPagesText(all: { filename: string; pages: number[]; total: number }[]): string {
  // 只数识别不清、读不出的页（几乎没有文字的页另写一句，余项续复核 RC-B-04）
  const list = all.filter((x) => x.total > 0);
  const total = list.reduce((n, x) => n + x.total, 0);
  const span = (ps: number[]) => {
    const out: string[] = [];
    for (let i = 0; i < ps.length; ) {
      let j = i;
      while (j + 1 < ps.length && ps[j + 1] === ps[j]! + 1) j++;
      out.push(i === j ? `${ps[i]}` : `${ps[i]}–${ps[j]}`);
      i = j + 1;
    }
    return out.join("、");
  };
  const shown = list.slice(0, 3).map((x) => `${x.filename} 第 ${span(x.pages)} 页${x.total > x.pages.length ? " 等" : ""}`);
  return `${list.length} 份共 ${total} 页（${shown.join("；")}${list.length > 3 ? "；另有 " + (list.length - 3) + " 份" : ""}）`;
}

/** 几乎没有文字的页（空白页、印章页、签署页）：只写总数，不算“读不清”（余项续复核 RC-B-04）；没有返回空串。 */
export function blankPagesText(list: { blank?: number }[]): string {
  const n = list.reduce((k, x) => k + (x.blank ?? 0), 0);
  return n > 0 ? `另有 ${n} 页几乎没有文字（多为空白页、印章页或签署页），没有算作读不清` : "";
}

/**
 * 论断—依据对照（v9.4 第 20 批 C-03；评审 C1 §4）：每处引用的三层状态（来源 / 版本 / 支持）与颜色。
 * 颜色取三层里最弱的一层：红 = 核对不通过或律师标为不合用；灰 = 系统没法核对（库外、案号离线、读不出）；橙 = 支持待判；
 * 紫 = 律师定了合用（沿用“律师已确认”的颜色）；“只作已知悉”用细边（律师看过但没有合用，不显示成认可的绿色）。
 */
export type CiteTone = "red" | "gray" | "orange" | "confirmed" | "ack";
export function citeTone(i: CitationItem): CiteTone {
  if (i.kind === "wrong" || i.decision === "unsupported") return "red";
  if (i.kind !== "ok") return "gray";
  if (i.decision === "supported") return "confirmed";
  if (i.decision === "acknowledged") return "ack";
  return "orange";
}

export function citeLayers(i: CitationItem): { source: string; version: string; support: string } {
  if (i.kind === "case") return { source: "未核（案号要到官网核对）", version: "—", support: "待判" };
  if (i.kind === "outside") return { source: "未核（法规库没有）", version: "—", support: "待判" };
  if (i.kind === "wrong") return { source: "对不上", version: "对不上", support: "—" };
  return {
    source: "已核",
    version: i.timing ? "须按事件时点核对" : i.effective ? `已核（${i.effective} 施行版）` : "已核",
    support: i.carried ? `第 ${i.carried} 版${i.decision === "acknowledged" ? "看过" : "确认过"}，这段没改` : i.decision === "supported" ? "律师定了合用" : i.decision === "unsupported" ? "律师标为不合用" : i.decision === "acknowledged" ? "律师已知悉" : "待判",
  };
}

const TONE_RANK: Record<CiteTone, number> = { red: 0, orange: 1, gray: 2, ack: 3, confirmed: 4 };
/** 排序：已拦截与不支持 → 支持待判 → 系统没法核对 → 已知悉 → 合用（C1 §4.2 ③）。 */
export function sortClaims(items: CitationItem[]): CitationItem[] {
  return items.map((x, i) => [x, i] as const).sort((a, b) => TONE_RANK[citeTone(a[0])] - TONE_RANK[citeTone(b[0])] || a[1] - b[1]).map(([x]) => x);
}

/** 引的是哪一条：“第四十条第一项”与“第四十条”算同一条（条文原文是同一段）。 */
const articleOf = (i: CitationItem): string => /第[一二三四五六七八九十百千零〇\d]+条(?:之[一二三四五六七八九十])?/.exec(i.raw)?.[0] ?? i.raw;

/** 要律师定一次的一处用法：正文里的一句话；同一句重复写的、依据表里只是列出来的，跟着它一起定。 */
export interface CitedUse {
  item: CitationItem;
  also: CitationItem[];
}
/** 一条法条，和稿子里用到它的几处。 */
export interface CitedArticle {
  title: string;
  effective: string | null;
  text: string | null;
  items: CitationItem[];
  uses: CitedUse[];
}

const NO = "[一二三四五六七八九十百千零〇两\\d]+";
const LISTED_RE = new RegExp(`^(?:《[^》]{2,80}》(?:[（(][^（）()]{1,24}[）)])?)?\\s*(?:第${NO}条(?:之${NO})?(?:第${NO}款)?(?:第${NO}项)?(?:、|，|及|和|与|至|到|以及)?)+(?=$|\\s)`);
/**
 * 只是把条号列出来（依据表里的一行、“原引旧条号，现对应第一百零三条”的说明），没有拿它说这个案子的什么。
 * 这样的跟着正文里用它的那一句定，不单独再问一遍（V57 第六轮界面评审该改 7：一份答复要定 47 次）。
 */
export function listedOnly(claim: string | null | undefined): boolean {
  const t = (claim ?? "").trim();
  // 条号后面说到了双方的，是拿它说这个案子：“第五百八十五条 违约金过高的可以请求减少，对方会用这一条”（架构第十四轮 S5）
  if (/对方|我方|我们|原告|被告|申请人|被申请人|本案/.test(t.replace(LISTED_RE, ""))) return false;
  return LISTED_RE.test(t) || (t.length <= 60 && /(?:旧|原)条号|原引/.test(t));
}
function usesOf(items: readonly CitationItem[]): CitedUse[] {
  const out: CitedUse[] = [];
  for (const i of items.filter((x) => !listedOnly(x.claim))) {
    const same = i.claim ? out.find((u) => u.item.claim === i.claim) : undefined;
    if (same) same.also.push(i);
    else out.push({ item: i, also: [] });
  }
  const listed = items.filter((x) => listedOnly(x.claim));
  if (out.length > 0) out[0]!.also.push(...listed);
  else if (listed.length > 0) out.push({ item: listed[0]!, also: listed.slice(1) });
  return out;
}
/** 还要律师定几次：一条法条的几处用法合并以后的数。 */
export function decisionsLeft(items: readonly CitationItem[]): number {
  const { groups, rest } = lawGroups(items);
  return groups.reduce((n, g) => n + g.articles.reduce((m, a) => m + a.uses.length, 0), 0) + rest.filter((i) => citeTone(i) === "orange").length;
}

/**
 * 待确认的按法规、法条归拢（V56 产品评审第 7 条：同一条法条在签发页反复出现）：条文只列一遍，下面是用到它的每一句。
 * 已经定过的、核不了的、不通过的、要按事件时点另核的不进组，照原来的次序排在前后。纯函数。
 */
export function lawGroups(items: readonly CitationItem[]): { groups: { law: string; articles: CitedArticle[] }[]; rest: CitationItem[] } {
  const laws = new Map<string, Map<string, CitedArticle>>();
  for (const i of items) {
    if (!i.key || !i.law_name || citeTone(i) !== "orange" || i.timing) continue;
    const arts = laws.get(i.law_name) ?? new Map<string, CitedArticle>();
    const k = `${articleOf(i)}|${i.effective ?? ""}`;
    const a = arts.get(k) ?? { title: articleOf(i), effective: i.effective ?? null, text: i.article_text ?? null, items: [], uses: [] };
    a.items.push(i);
    laws.set(i.law_name, arts.set(k, a));
  }
  const groups = [...laws].map(([law, arts]) => ({ law: law.replace(/^中华人民共和国/, ""), articles: [...arts.values()].map((a) => ({ ...a, uses: usesOf(a.items) })) }));
  const inGroup = new Set(groups.flatMap((g) => g.articles.flatMap((a) => a.items)));
  return { groups, rest: sortClaims(items.filter((i) => !inGroup.has(i))) };
}

/** 顶部汇总：“5 处引用：律师已确认 1 · 支持待判 2 · 系统没法核对 1 · 不通过 1”。只写不为 0 的。 */
export function claimsSummary(items: CitationItem[]): string {
  const c: Record<CiteTone, number> = { red: 0, orange: 0, gray: 0, ack: 0, confirmed: 0 };
  for (const i of items) c[citeTone(i)] += 1;
  const parts = [
    c.confirmed ? `合用 ${c.confirmed}` : "",
    c.ack ? `律师已知悉 ${c.ack}` : "",
    c.orange ? `合不合用待你定 ${c.orange}${((n) => (n < c.orange ? `（合起来定 ${n} 次）` : ""))(decisionsLeft(items))}` : "",
    c.gray ? `系统没法核对 ${c.gray}` : "",
    c.red ? `不合用 ${c.red}` : "",
  ].filter(Boolean);
  const old = items.filter((i) => i.carried).length;
  return `${items.length} 处引用${parts.length ? "：" + parts.join(" · ") : ""}${old ? `。其中 ${old} 处沿用前一版的确认：条文和所在那段都没变` : ""}`;
}

/** 角标序号 ①②③…㊿（字库里圈码到 50；再多用数字）。 */
export function markOf(n: number): string {
  if (n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
  if (n >= 21 && n <= 35) return String.fromCharCode(0x3251 + n - 21);
  if (n >= 36 && n <= 50) return String.fromCharCode(0x32b1 + n - 36);
  return `[${n}]`;
}

/** 预览角标：按条目顺序（成果里出现的先后）编号；悬停写三层状态与条文原文开头。 */
export function previewCites(items: CitationItem[], plain: (t: string) => string = (t) => t): import("./marks.ts").PreviewCite[] {
  return items
    .map((i, idx) => ({ i, idx }))
    .filter(({ i }) => !!i.key)
    .map(({ i, idx }) => {
      const l = citeLayers(i);
      const nth = Number(/#(\d+)$/.exec(i.key!)?.[1] ?? 1);
      const head = `${i.law_name ?? i.raw}${i.effective ? ` · ${i.effective} 施行` : ""}`;
      const body = i.article_text ? `\n原文：${i.article_text.replace(/\s+/g, " ").slice(0, 80)}…` : "";
      return { raw: i.raw, nth, mark: markOf(idx + 1), tone: citeTone(i), label: citeLabel(i.raw, i.law_name), title: plain(`${head}\n来源 ${l.source} · 版本 ${l.version} · 支持 ${l.support}${body}`) };
    });
}

/** 写了“第几条”、没写明是哪部法规的：系统没核，单独列一句，不算进“引用几处”，也不算“原文都核到了”。 */
export function lostCites(c: Pick<ArtifactCitations, "unrecognized_refs">): import("./marks.ts").PreviewCite[] {
  return (c.unrecognized_refs ?? []).map((r) => ({ ...r, lost: true as const, mark: "？", tone: "gray" as const, label: `${r.raw}（没写明是哪部法规）`, title: "没写明是哪部法规，系统没法核：请补上法规名，或自己对照原文。" }));
}

/** 只写了“第七百一十三条”的，补上法名；已经写了法名的照原样。 */
export const citeLabel = (raw: string, law: string | null | undefined): string => (law && /^第[〇零一二三四五六七八九十百千\d]+条/.test(raw.trim()) ? `《${law}》${raw.trim()}` : raw);

/** 成果里的事实角标（v9.4 第 21 批，C1 §4.3）：内核按日期对到事项的事实行。 */
export interface FactMarkView {
  raw: string;
  nth: number;
  status: "confirmed" | "proposed";
  /** decided_by_name / decided_by_me：第 74 批（D9）——团队事项里事实的确认人（同事在他的电脑上确认、随同步过来的，写“某某确认”）。 */
  facts: { fact_id: string; statement: string; status: "confirmed" | "proposed"; filename: string | null; quote: string | null; decided_by_name?: string | null; decided_by_me?: boolean }[];
  /** 第 75 批复评 P0：这一句写了、已确认的事实里却没有的具体内容（推算的日期、金额等）；有则这一句“未确认事实”。 */
  unmatched?: string[];
  /** 其中材料原件里写着的，和写着它的那一份（V57 第六轮界面评审必改 2） */
  sourced?: { value: string; filename: string }[];
  /** 事实清单里也写着它，只是没认出说的是不是同一件事（D-662） */
  elsewhere?: string[];
  /** 清单里没有的、清单里也写着的那几处，在稿子里第几次出现 */
  spots?: { value: string; nth: number }[];
  /** 段内由计算工具算出来的金额、日期：不用去“事实”里确认（D-623） */
  computed?: string[];
  /** 事实对上了，这一句还写了确认过的事实里没有的内容：悬停里提醒（V56，D-658） */
  other?: true;
  /** 第 75 批第二轮评审 N3：所在段落序号（旧内核没有）。预览每段一枚角标，汇总按段数。 */
  para?: number;
}

/**
 * 事实上标计数（第 77 批）：预览里每处事实各有一枚上标，汇总按处数，与律师看到的上标枚数一致。纯函数。
 * （第 75 批曾按段计数、每段一枚角标；用户要求恢复逐处上标后改回按处。）
 */
export function factParaCounts(marks: readonly FactMarkView[] | null | undefined): { total: number; confirmed: number; proposed: number; unlisted: number; wider: number } {
  // 第 77 批（恢复事实上标）：每处事实各有一枚上标——按处数（与预览里的上标枚数一致），不再按段合并
  const all = (marks ?? []).map(factStateOf);
  const n = (s: FactState): number => all.filter((x) => x === s).length;
  return { total: all.length, confirmed: n("confirmed"), proposed: n("proposed"), unlisted: n("unlisted"), wider: n("wider") };
}

/** 还没确认的有几条：同一条写在几处的算一条，和点开列的行数一样（V57 第五轮界面评审该改 5：写着 68 处，点开是 23 条）。纯函数。 */
export const openFactCount = (marks: readonly FactMarkView[] | null | undefined): number => new Set((marks ?? []).filter((m) => factStateOf(m) === "proposed").flatMap(openLabels)).size;
/** 这一处里还没确认的是哪几条：第一条已经确认、第二条没确认的，数第二条（架构第十一轮 S4）。 */
const openLabels = (m: FactMarkView): string[] => {
  const open = m.facts.filter((f) => f.status !== "confirmed").map((f) => f.statement);
  return open.length > 0 ? open : [m.raw];
};

/** 这一处还差什么：有没确认的事实 → 未确认；写了清单里没有的日期、金额 → 清单里没有；事实都确认过、只是这一句写得更多 → 和清单不全一样。纯函数。 */
export const factStateOf = (m: Pick<FactMarkView, "status" | "facts" | "unmatched" | "elsewhere" | "other">): FactState =>
  m.status === "confirmed" ? "confirmed" : m.facts.some((f) => f.status !== "confirmed") ? "proposed" : !m.unmatched?.length && (m.elsewhere?.length || m.other) ? "wider" : "unlisted";
/** 这一处对上好几条事实时，写和这几个字最像的那一条：写第一条，点过去标的常是另一条的字（V57 第七轮界面评审该改 3）。 */
const closest = (m: FactMarkView): string => {
  const two = (s: string): string[] => [...s].slice(1).map((c, i) => [...s][i]! + c);
  const like = (s: string): number => (s.includes(m.raw) ? Infinity : two(m.raw).filter((x) => s.includes(x)).length);
  return m.facts.reduce<{ s: string; n: number } | null>((b, f) => ((n) => (b && b.n >= n ? b : { s: f.statement, n }))(like(f.statement)), null)?.s ?? m.raw;
};
/** 点这一行停在哪几个字上：清单里没有的停在那个日期、金额上。 */
const spotOfMark = (m: FactMarkView): { raw: string; nth: number } | null => {
  const want = factStateOf(m) === "unlisted" ? m.unmatched?.[0] : factStateOf(m) === "wider" ? m.elsewhere?.[0] : undefined;
  const at = want ? m.spots?.find((s) => s.value === want) : undefined;
  return at ? { raw: at.value, nth: at.nth } : null;
};
/** 下拉里这一行写什么：没确认的写是哪一条；清单里没有的，写是哪几个数、材料里有没有，不再把已确认的整句又列一遍。 */
const markLabel = (m: FactMarkView): string => {
  const state = factStateOf(m);
  if (state === "proposed") return openLabels(m)[0]!;
  if (state === "wider" && m.elsewhere?.length) return `${m.elsewhere.map((x) => `“${x}”`).join("、")}清单里也有，说的可能是另一件事`;
  if (state === "wider") return `清单里写的是：${closest(m)}`;
  if (state !== "unlisted" || !m.unmatched?.length) return closest(m);
  const files = [...new Set((m.sourced ?? []).map((s) => s.filename))];
  const all = m.unmatched.every((u) => m.sourced?.some((s) => s.value === u));
  return m.unmatched.map((x) => `“${x}”`).join("、") + (all && files.length === 1 ? `，${files[0]!.replace(/\.[a-z]{2,5}$/i, "")}里写着` : "");
};
/** 清单里没有的日期、金额写成一句：材料里有的先说。没有时为空。 */
export function unlistedText(marks: readonly FactMarkView[] | null | undefined): string {
  const all = (marks ?? []).filter((m) => factStateOf(m) === "unlisted");
  const found = all.filter((m) => m.unmatched?.length && m.unmatched.every((u) => m.sourced?.some((s) => s.value === u))).length;
  if (all.length === 0) return "";
  return `${all.length} 处写了事实清单里没有的日期或金额，${found === all.length ? "材料里都写着" : `${found > 0 ? `${found} 处材料里写着，其余` : ""}多是算出来的`}，对照原件或计算明细看一眼。`;
}

/** 一条事实在角标悬停里的确认情况：未确认 →“（未确认）”；同事确认的 →“（某某确认）”；本人确认的或不知道是谁不另写。纯函数。 */
export function factConfirmNote(f: Pick<FactMarkView["facts"][number], "status" | "decided_by_name" | "decided_by_me">): string {
  if (f.status !== "confirmed") return "（未确认）";
  return f.decided_by_name && !f.decided_by_me ? `（${f.decided_by_name}确认）` : "";
}

/**
 * 事实角标：对上律师已确认的事实为“已确认事实”（律师已确认色），只对上 AI 提交、还没确认的为“未确认事实”（待判色）。
 * 第 77 批：每处事实紧跟一枚彩色上标“已确认 / 未确认”（lib/marks.ts、components/Markdown.tsx）；
 * 这里的 title 只是“这一处写的事实”一行（原句、谁确认、出处），含义说明由上标（factSupOf）加在最前面。
 */
export function previewFactMarks(marks: readonly FactMarkView[] | null | undefined, plain: (t: string) => string = (t) => t): import("./marks.ts").PreviewCite[] {
  return (marks ?? []).map((m) => ({
    raw: m.raw,
    nth: m.nth,
    mark: FACT_BADGE[factStateOf(m)].label,
    // 橙色只给要律师去确认的；清单里没有的、写得更多的是提一句
    tone: m.status === "confirmed" ? ("confirmed" as const) : factStateOf(m) === "proposed" ? ("orange" as const) : ("gray" as const),
    fact: factStateOf(m),
    // 命中的往往是半句或一个数：下拉里写对上的那条事实整句
    label: plain(markLabel(m)),
    ...((at) => (at ? { go: at } : {}))(spotOfMark(m)),
    ...(factStateOf(m) === "unlisted" && m.unmatched?.length && !m.sourced?.length ? { unsourced: true as const } : {}),
    ...(factStateOf(m) === "proposed" && openLabels(m).length > 1 ? { labels: openLabels(m).map(plain) } : {}),
    title: plain(
      [
        ...m.facts.map((f) => `· ${f.statement}${factConfirmNote(f)}${f.filename ? `\n  出处《${f.filename}》${f.quote ? `：“${f.quote.slice(0, 60)}${f.quote.length > 60 ? "…" : ""}”` : ""}` : ""}`),
        ...unmatchedLines(m.unmatched, m.sourced),
        ...(m.elsewhere?.length ? [`· ${m.elsewhere.map((x) => `“${x}”`).join("、")}在事实清单里也写着，但没有对上这句话说的是哪一条，请自己看一眼`] : []),
        ...(m.other ? ["· 这一句还写了确认过的事实里没有的内容，请对照原件"] : []),
        ...(m.computed?.length ? [`· ${m.computed.map((c) => `“${c}”`).join("、")}由计算得出，口径在计算明细里`] : []),
      ].join("\n"),
    ),
  }));
}

/**
 * 这一句写了、已确认的事实里却没有的具体内容（第 75 批复评 P0）：每处一行，说明为什么是“未确认事实”、律师该怎么处理。纯函数。
 */
export function unmatchedLines(unmatched: readonly string[] | null | undefined, sourced: FactMarkView["sourced"] = []): string[] {
  return (unmatched ?? []).map((u) => {
    const at = sourced.find((s) => s.value === u)?.filename;
    return at ? `· “${u}”《${at}》里写着，没进事实清单` : `· 这一句写的“${u}”不在事实清单里（常是算出来的）：对照原件或计算明细看一眼`;
  });
}

/** 事实上标的一行汇总：“文中 4 处写到事项事实：已确认 3 · 未确认 1”（按处数，与预览里的上标枚数一致）；没有时为空。 */
export function factMarksSummary(marks: readonly FactMarkView[] | null | undefined): string {
  const { total, confirmed: ok, unlisted, wider } = factParaCounts(marks);
  const proposed = openFactCount(marks);
  if (total === 0) return "";
  return `文中 ${total} 处写到事项事实：${[ok ? `已确认 ${ok} 处` : "", proposed ? `未确认 ${proposed} 条` : "", unlisted ? `清单里没有 ${unlisted} 处` : "", wider ? `和清单不全一样 ${wider} 处` : ""].filter(Boolean).join(" · ")}`;
}

const CN = "一二三四五六七八九";
/** 一～九十九；写成数字的照收。 */
function ordinal(t: string): number | null {
  if (/^\d{1,2}$/.test(t)) return Number(t);
  const m = /^([一二三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(t);
  if (!m || !t) return null;
  const n = (c: string | undefined): number => (c ? CN.indexOf(c) + 1 : 0);
  return m[2] ? (n(m[1]) || 1) * 10 + n(m[3]) : m[3] ? null : n(m[1]);
}

/**
 * 引的是哪一款、哪一项：把条文按行切开，标出引到的那几行（V56 产品评审 S7）。条文里一行一款，“（一）”开头的行是上一款的项。
 * 没写到款、项的，或条文里对不上的，返回 null（整条照常显示）。纯函数。
 */
export function citedLines(articleText: string | null | undefined, raw: string): { text: string; hit: boolean }[] | null {
  const paraNo = ordinal(/第([一二三四五六七八九十\d]+)款/.exec(raw)?.[1] ?? "");
  const itemNo = ordinal(/第[（(]?([一二三四五六七八九十\d]+)[）)]?项/.exec(raw)?.[1] ?? "");
  if (!articleText || (paraNo === null && itemNo === null)) return null;
  let para = 0;
  const rows = articleText.split("\n").filter((l) => l.trim()).map((text) => {
    const item = ordinal(/^\s*[（(]([一二三四五六七八九十]+)[）)]/.exec(text)?.[1] ?? "");
    if (item === null || para === 0) para += 1;
    return { text, para, item };
  });
  const inPara = rows.filter((r) => paraNo === null || r.para === paraNo);
  // 只写了项、没写款的：只在带这一项的款唯一时才标
  const hits = itemNo === null ? inPara : inPara.filter((r) => r.item === itemNo);
  if (hits.length === 0 || (itemNo !== null && hits.length > 1) || hits.length === rows.length) return null;
  return rows.map((r) => ({ text: r.text, hit: hits.includes(r) }));
}
