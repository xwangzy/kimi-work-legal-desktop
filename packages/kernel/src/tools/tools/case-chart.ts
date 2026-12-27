/**
 * 案件图示（V57 D-699）：viz.case_chart——时间轴、法律关系图、证据关系图，存成可以直接拖改的演示稿。
 *
 * 助手只交“谁和谁、什么关系、依据哪句话”，这里核对：来源是本事项的材料，引文逐字找得到，主体在材料里出现过，
 * 写在图上的金额和比例在那份材料里有。有一处不对整份不画，逐条说明——图比文字更容易让人信，画错的代价更大。
 * 时间轴和证据关系图缺省用事项里已经整理好的事实、要件与证据，不必再抄一遍；还没列要件的，助手按材料交 claims，
 * 图上写明“AI 列的，还没确认”——图先画出来给律师看，不要求先去确认提纲（真实任务里律师要图，等来的是一道确认题）。
 */
import { createPptx, type Scene, type Tone } from "@zr-legal/docx-engine";
import { DomainError } from "@zr-legal/domain";
import type { InvokeCtx } from "../registry.ts";
import { ahead, bare, COURT_NODES, courtTimeline, forCourt, PAGE, proofScenes, relationScenes, timelineScenes, type ChartEvent, type ChartParty, type ChartRelation } from "../../services/case-chart.ts";
import { ledgerEvents, TIMELINE_LANES, TIMELINE_NOTES } from "../../services/chart-ledger.ts";
import { ELEMENT_LABEL, factAttrs, type AnalysisDeps, type ElementState } from "../../services/analysis.ts";
import { buildCaseIndex, materialCaseIndex, normalizeQuoteText, quoteInMaterials } from "../../services/case-provenance.ts";
import { localToday } from "../../services/local-date.ts";
import { cnAmountToNumber } from "../../services/deliverable-check.ts";
import { proofMap, type ProofClaim, type ProofElement, type ProofFact, type ProofSource } from "../../services/proof-map.ts";
import { matchMaterial, parseBoardSpan } from "./case-board.ts";
import { registerToolArtifact } from "./review.ts";

interface Source {
  document: string;
  page?: string | number;
  quote: string;
  /** 证据目录里的编号与名称：庭审用的图上写它，不写材料文件名 */
  exhibit?: string;
}
export interface CaseChartInput {
  chart: "timeline" | "relations" | "proof";
  title: string;
  as_of?: string;
  events?: { date: string; event: string; disputed?: boolean; reckoned?: boolean; court?: string; inside?: boolean; source: Source }[];
  /** 庭审用的时间轴标题下面那一行：应付多少、已付多少、还欠多少 */
  headline?: string;
  parties?: { id: string; name: string; role?: string; side: "ours" | "theirs" | "third" }[];
  relations?: { from: string; to: string; label: string; state?: "active" | "ended" | "disputed" | "claimed"; source: Source }[];
  claims?: ClaimInput[];
  /** 给合议庭或对方看的：证据关系图去掉缺口与反证；时间轴另出一张庭审用的 */
  for_court?: boolean;
  /** 证据关系图：都画在一页上 */
  one_page?: boolean;
}
interface ClaimInput {
  side: "ours" | "theirs";
  text: string;
  doubt?: string;
  /** 换个写法就能站住的：该改写成什么请求 */
  rewrite?: string;
  elements: { text: string; burden?: "us" | "them"; facts?: { text: string; date?: string; source: Source }[]; evidence?: Source[]; counter?: Source[]; gap?: string; rebut?: string }[];
}
/** 本事项材料：名字（含代号形态）、某句话在不在、某个数在不在、某个名字出现过没有。 */
export interface ChartFacts {
  materials: readonly string[];
  hasQuote: (material: string, quote: string) => boolean;
  hasFigure: (material: string, figure: string) => boolean;
  hasName: (name: string) => boolean;
}
const MAX = { parties: 14, relations: 20, events: 42, claims: 10, elements: 8 };

const FIGURE = /\d[\d,]*(?:\.\d+)?\s*(?:万元|亿元|元|万|亿|%)/g;
const CN_AMOUNT = /[零〇壹贰叁肆伍陆柒捌玖拾佰仟萬万亿一二三四五六七八九十百千]{2,}(?=[元圆])/g;
/** 元或百分数；同一个数的几种写法归成一个值。 */
export function figureValue(s: string): string | null {
  const m = /^([\d,]+(?:\.\d+)?)\s*(万元|亿元|元|万|亿|%)?$/.exec(s.trim());
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ""));
  return m[2] === "%" ? `${n}%` : String(Math.round(n * (m[2]?.startsWith("万") ? 1e4 : m[2]?.startsWith("亿") ? 1e8 : 1) * 100) / 100);
}
export function figuresIn(text: string): Set<string> {
  const flat = text.replace(/(\d)[,，](?=\d{3})/g, "$1");
  const out = new Set<string>();
  for (const m of flat.matchAll(/\d+(?:\.\d+)?\s*(?:万元|亿元|元|万|亿|%)?/g)) out.add(figureValue(m[0])!);
  // 表头写“万元”的，格子里只有数：按万元也认
  if (/万元/.test(flat)) for (const m of flat.matchAll(/\d+(?:\.\d+)?/g)) out.add(figureValue(`${m[0]}万元`)!);
  for (const m of text.matchAll(CN_AMOUNT)) ((n) => n !== null && out.add(String(n)))(cnAmountToNumber(m[0]) ?? cnAmountToNumber(`${m[0]}元`));
  for (const m of text.matchAll(/百分之([零一二三四五六七八九十点]+)/g)) ((n) => n !== null && out.add(`${n}%`))(smallCn(m[1]!));
  return out;
}
function smallCn(s: string): number | null {
  const D = "零一二三四五六七八九";
  const [a, b] = s.split("点");
  const whole = a!.includes("十") ? ((x) => (x[0] ? D.indexOf(x[0]) : 1) * 10 + (x[1] ? D.indexOf(x[1]) : 0))(a!.split("十")) : D.indexOf(a!);
  if (whole < 0) return null;
  return b ? Number(`${whole}.${[...b].map((c) => D.indexOf(c)).join("")}`) : whole;
}

export function chartProblems(p: CaseChartInput, f: ChartFacts): string[] {
  const out: string[] = [];
  const source = (at: string, s: Source | undefined, said: string): void => {
    const doc = String(s?.document ?? "").trim();
    const found = doc ? matchMaterial(doc, f.materials) : null;
    const quote = String(s?.quote ?? "").trim();
    if (!doc) return void out.push(`${at}：source.document 写来源材料的文件名`);
    if (!found) return void out.push(`${at}：来源“${doc.slice(0, 40)}”不是本事项的材料，照材料清单里的文件名写`);
    if (!quote) return void out.push(`${at}：source.quote 写材料里的原话（20～120 字），能看出这条关系或这件事`);
    if (quote.length > 200) return void out.push(`${at}：source.quote 至多 200 字`);
    if (!f.hasQuote(found, quote)) return void out.push(`${at}：“${quote.slice(0, 30)}…”在《${found}》里逐字找不到`);
    for (const m of said.match(FIGURE) ?? []) if (!f.hasFigure(found, m)) out.push(`${at}：图上写了 ${m}，《${found}》里没有这个数；换成写着这个数的材料，或去掉`);
  };
  if (!["timeline", "relations", "proof"].includes(p.chart)) return ["chart 写 timeline（时间轴）、relations（法律关系图）或 proof（证据关系图）"];
  if (!String(p.title ?? "").trim()) out.push("title 不能为空");
  if (p.as_of !== undefined && parseBoardSpan(p.as_of) === null) out.push("as_of 写成 YYYY-MM-DD");
  if (p.chart === "timeline") {
    const es = p.events ?? [];
    if (es.length > MAX.events) out.push(`一张时间轴至多 ${MAX.events} 个节点（现有 ${es.length} 个）：只留能说明争点的`);
    es.forEach((e, i) => {
      const at = `第 ${i + 1} 个节点`;
      if (parseBoardSpan(e.date) === null) out.push(`${at}：date 写成 YYYY-MM-DD，只知道年月写 YYYY-MM`);
      if (!String(e.event ?? "").trim()) out.push(`${at}：event 不能为空`);
      source(at, e.source, `${String(e.event ?? "")} ${e.court ?? ""}`);
    });
    if (p.for_court) out.push(...courtProblems(p, f));
  }
  if (p.chart === "relations") {
    const ps = p.parties ?? [], rs = p.relations ?? [];
    if (ps.length < 2 || rs.length < 1) out.push("法律关系图至少要两个主体、一条关系");
    if (ps.length > MAX.parties) out.push(`主体至多 ${MAX.parties} 个（现有 ${ps.length} 个）：与争点无关的不画，或分成两张`);
    if (rs.length > MAX.relations) out.push(`关系至多 ${MAX.relations} 条（现有 ${rs.length} 条）：同一对主体的几份合同并成一条`);
    const ids = new Set<string>();
    ps.forEach((x, i) => {
      const at = `第 ${i + 1} 个主体`;
      if (!x.id || ids.has(x.id)) out.push(`${at}：id 不能空、不能重复`);
      ids.add(x.id);
      if (!String(x.name ?? "").trim()) out.push(`${at}：name 不能为空`);
      else if (!f.hasName(x.name)) out.push(`${at}：“${x.name}”在本事项材料里没有出现过，名称照材料写全`);
      if (!["ours", "theirs", "third"].includes(x.side)) out.push(`${at}：side 写 ours（我方）、theirs（对方）或 third（第三方）`);
    });
    rs.forEach((r, i) => {
      const at = `第 ${i + 1} 条关系`;
      if (!ids.has(r.from) || !ids.has(r.to)) out.push(`${at}：from、to 写主体的 id`);
      else if (r.from === r.to) out.push(`${at}：from 和 to 是同一个主体`);
      if (!String(r.label ?? "").trim()) out.push(`${at}：label 不能为空`);
      else if ([...r.label].length > 60) out.push(`${at}：label 至多 60 字，写关系、金额、日期就够`);
      source(at, r.source, String(r.label ?? ""));
    });
    const used = new Set(rs.flatMap((r) => [r.from, r.to]));
    for (const x of ps) if (x.id && !used.has(x.id)) out.push(`“${x.name}”没有和任何人连上：补上关系，或不画`);
  }
  if (p.chart === "proof") {
    const cs = p.claims ?? [];
    if (cs.length > MAX.claims) out.push(`请求与抗辩至多 ${MAX.claims} 项（现有 ${cs.length} 项）：只留有争议的`);
    cs.forEach((c, i) => {
      const at = `第 ${i + 1} 项请求`;
      if (!String(c.text ?? "").trim()) out.push(`${at}：text 不能为空`);
      if (c.doubt && c.rewrite) out.push(`${at}：doubt 和 rewrite 只写一个：换个写法能站住的写 rewrite，怎么写都站不住的才写 doubt`);
      if (!["ours", "theirs"].includes(c.side)) out.push(`${at}：side 写 ours（我方）或 theirs（对方）`);
      if (!c.elements?.length) out.push(`${at}：至少列一个要证明的要件`);
      else if (c.elements.length > MAX.elements) out.push(`${at}：要件至多 ${MAX.elements} 个（现有 ${c.elements.length} 个）`);
      c.elements?.forEach((e, j) => {
        const el = `${at}的第 ${j + 1} 个要件`;
        if (!String(e.text ?? "").trim()) out.push(`${el}：text 不能为空`);
        e.facts?.forEach((x, k) => {
          if (x.date !== undefined && parseBoardSpan(x.date) === null) out.push(`${el}第 ${k + 1} 条事实：date 写成 YYYY-MM-DD，只知道年月写 YYYY-MM`);
          source(`${el}第 ${k + 1} 条事实`, x.source, String(x.text ?? ""));
        });
        e.evidence?.forEach((s, k) => source(`${el}第 ${k + 1} 份证据`, s, ""));
        e.counter?.forEach((s, k) => source(`${el}第 ${k + 1} 份反证`, s, ""));
      });
    });
    out.push(...unevenGaps(cs));
  }
  return out;
}

/** 哪几格上庭：推算的届满日不上；有争议的要另写一句庭上怎么说，没写的不上。 */
const atCourt = (e: NonNullable<CaseChartInput["events"]>[number]): string | null => (e.inside || e.reckoned ? null : e.court?.trim() ? e.court.trim() : e.disputed ? null : e.event);
/**
 * 庭审用的那几格里，引号里的字眼对方在答辩里也拿来说事的（V57 股权代持真实任务：我方的庭审图上写着配偶付的一百万元“附言‘借款’”，而对方正主张那是借款）。
 * 只提醒：事实要不要摆、怎么写由律师定。
 */
export function courtWatch(cells: readonly { date: string; text: string }[], materials: readonly string[]): string[] {
  const inside = cells.filter((c) => OFFICE.test(c.text)).map((c) => `${c.date} ${c.text}（“${OFFICE.exec(c.text)![0]}”是自己人的说法，法官看的图上直接写事实和当事人的名字）`);
  const said = materials.map((m) => ((i) => (i < 0 ? "" : m.slice(i)))(m.search(/答辩|辩称|异议函|抗辩/))).join("\n");
  return [...inside, ...cells.flatMap((c) => {
    const words = [...c.text.matchAll(/[“"「]([^”"」]{2,16})[”"」]/g)].map((m) => m[1]!).filter((x) => said.includes(normalizeQuoteText(x)));
    return words.length > 0 ? [`${c.date} ${c.text}（对方答辩里也说“${words.join("”“")}”）`] : [];
  })];
}
const OFFICE = /材料(?:记载|显示|载明)|我方|对方|待核|经核对/;
function courtProblems(p: CaseChartInput, f: ChartFacts): string[] {
  const es = p.events ?? [];
  if (es.length === 0) return ["for_court：给法官看的时间轴要自己列 events，不直接用事项里整理好的事实（里面有律师内部看的）"];
  const n = es.filter((e) => atCourt(e) !== null).length;
  const out: string[] = [];
  if (n < 2) out.push(`for_court：能摆上庭的只有 ${n} 格，至少要两格：有争议的节点在 court 里写一句庭上怎么说（只写我方证据载明的）`);
  if (n > COURT_NODES) out.push(`for_court：庭审用的那张至多 ${COURT_NODES} 格（现在 ${n} 格），法官才看得清：不说明争点的、对我方不利的写 inside: true（内部那张照样画）`);
  for (const m of String(p.headline ?? "").match(FIGURE) ?? []) if (!f.materials.some((x) => f.hasFigure(x, m))) out.push(`headline 写了 ${m}，材料里没有这个数：换成材料里写着的，或去掉`);
  return out;
}

/** 同一件事（同一句原话）在几个要件里都用到：一处写了缺口、别处没写的，图上会一处标“偏弱”、一处标“在手”（V57 律师评审）。 */
function unevenGaps(claims: readonly ClaimInput[]): string[] {
  const seen = new Map<string, { at: string; gap: boolean }>();
  const out: string[] = [];
  claims.forEach((c, i) => c.elements?.forEach((e, j) => {
    const at = `第 ${i + 1} 项请求的第 ${j + 1} 个要件`;
    const all = [...(e.facts ?? []).map((x) => x.source), ...(e.evidence ?? [])].map((s) => `${bare(String(s?.document ?? ""))}|${normalizeQuoteText(String(s?.quote ?? ""))}`);
    // 只有一份依据的才比：依据不止一份的，强弱可以不一样
    if (new Set(all).size !== 1) return;
    const was = seen.get(all[0]!);
    if (!was) seen.set(all[0]!, { at, gap: !!e.gap });
    else if (was.gap !== !!e.gap) out.push(`${was.at}和${at}靠的是同一句材料，一处写了缺口、一处没写：强弱要一致，都写或都不写`);
  }));
  return out;
}

const cite = (s: Source): string => `${bare(s.document)}${s.page ? ` 第 ${String(s.page).replace(/^第?\s*|\s*页?$/g, "")} 页` : ""}`;
/** 助手按材料列的请求与要件 → 与分析台同一种形状：证据够不够只看列了什么，没有替律师判断。 */
function drafted(claims: readonly ClaimInput[], idOf: (document: string) => string, text: (t: string) => string): ProofClaim[] {
  const no = { ours: 0, theirs: 0 };
  let facts = 0;
  const src = (s: Source): ProofSource => ({ no: "", document_version_id: idOf(s.document), filename: s.exhibit?.trim() ? text(s.exhibit) : text(bare(s.document)), party: "unset", page: Number(/\d+/.exec(String(s.page ?? ""))?.[0]) || null, at: null, quote: text(s.quote) });
  return claims.map((c): ProofClaim => {
    const name = `${c.side === "ours" ? "我方" : "对方"} ${(no[c.side] += 1)}`;
    return {
      ...(c.doubt ? { doubt: text(c.doubt) } : {}),
      ...(c.rewrite ? { rewrite: text(c.rewrite) } : {}),
      no: name, issue_id: name, type: c.side === "ours" ? "ours" : "opponent", text: text(c.text), source: null,
      elements: c.elements.map((e, i): ProofElement => {
        const list = (e.facts ?? []).map((x): ProofFact => ({ no: `事实 ${(facts += 1)}`, fact_id: `${name}-${facts}`, statement: text(x.text), on: x.date ?? null, confirmed: false, stance: null, source: src(x.source) }));
        const evidence = (e.evidence ?? []).map(src), counter = (e.counter ?? []).map(src);
        const state: ElementState = list.length + evidence.length === 0 ? "none" : e.gap ? "weak" : counter.length > 0 ? "contested" : "in_hand";
        return { no: `${name}-${i + 1}`, element_id: `${name}-${i + 1}`, text: text(e.text), burden: e.burden ?? "us", basis: null, state, state_label: ELEMENT_LABEL[state], gap: e.gap ? text(e.gap) : null, rebut: e.rebut ? text(e.rebut) : null, facts: list, evidence, counter };
      }),
    };
  });
}
const dots = (s: string): string => s.replace(/(\d{4})-(\d{2})(?:-(\d{2}))?/g, (_, y, m, d) => (d ? `${y}.${m}.${d}` : `${y}.${m}`));

const coded = (s: Scene, code: (t: string) => string): Scene => ({ ...s, title: code(s.title), items: s.items.map((i) => (i.kind === "box" ? { ...i, blocks: i.blocks.map((b) => ({ ...b, text: code(b.text) })) } : i)) });

/** 写“到期、逾期、应付”的格子：哪一天到期要在引的那句原话里读得出来（V57 律师评审：补充协议没写补偿款哪天付，图上却标了到期日）。 */
function dueCheck(p: CaseChartInput): Record<string, unknown> {
  const due = (p.chart === "timeline" ? p.events ?? [] : []).filter((e) => !e.reckoned && /到期|届满|逾期|应付|应当?支付|期限/.test(e.event));
  if (due.length === 0) return {};
  return {
    due_dates: due.slice(0, 12).map((e) => ({ date: e.date, event: e.event, quote: e.source.quote })),
    due_dates_note: "这几格写了到期或逾期：逐格对一遍，这一天、这笔钱是不是都在引的那句原话里。一句话里有两笔钱、只有一笔写了付款日的，另一笔不能跟着标到期；合同没写哪天付的，按催告定，写进答复。不对的用同一个 title 重画。",
  };
}

export function vizCaseChartTool(ctx: InvokeCtx, p: CaseChartInput) {
  const mid = ctx.claims.mid;
  if (!mid) throw new DomainError("forbidden", "令牌未绑定事项", 403);
  const plain = ctx.db.all<{ filename: string }>(`SELECT DISTINCT filename FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL`, [mid]).map((r) => r.filename);
  const tok = ctx.tokens ? ctx.tokens.tokenizer(mid) : null;
  const real = (t: string): string => (ctx.tokens ? ctx.tokens.restore(mid, t).text : t);
  const plainOf = new Map<string, string>([...(tok ? plain.map((f) => [tok.tokenize(f).text, f] as const) : []), ...plain.map((f) => [f, f] as const)]);
  const texts = materialCaseIndex(ctx.db, mid).texts;
  const of = (m: string): typeof texts => texts.filter((t) => t.filename === (plainOf.get(m) ?? m));
  const figures = new Map<string, Set<string>>();
  const all = texts.map((t) => t.norm).join("\n");
  const facts: ChartFacts = {
    materials: [...new Set([...plain, ...plainOf.keys()])],
    hasQuote: (m, quote) => {
      const q = normalizeQuoteText(quote);
      const hit = of(m);
      return hit.length > 0 && (q.length < 8 ? hit.some((t) => t.norm.includes(q)) : quoteInMaterials(quote, { ...buildCaseIndex([]), texts: hit }));
    },
    hasFigure: (m, figure) => {
      if (!figures.has(m)) figures.set(m, figuresIn(of(m).map((t) => t.norm).join("\n")));
      return figures.get(m)!.has(figureValue(figure) ?? "");
    },
    hasName: (n) => all.includes(normalizeQuoteText(real(n))),
  };
  const problems = chartProblems(p, facts);
  if (problems.length > 0) throw new DomainError("validation", `图没有画，请改正后重新提交：${problems.slice(0, 10).join("；")}${problems.length > 10 ? `；另有 ${problems.length - 10} 处` : ""}`, 422, { problems });
  const tenant = ctx.db.get<{ tenant_id: string }>(`SELECT tenant_id FROM matters WHERE matter_id = ?`, [mid])!.tenant_id;
  const deps = (): AnalysisDeps => {
    if (!ctx.work) throw new DomainError("provider_unavailable", "事项里整理好的事实与要件在这台电脑上读不到，请在参数里直接给数据", 503);
    return { ...ctx.work(tenant), blobs: ctx.blobs, tokens: ctx.tokens };
  };
  const asOf = p.as_of ? `截至 ${dots(p.as_of)}` : "";
  const title = String(p.title).trim();
  // 按真名量方块的大小，写进文件时再换回代号（成果库里只存代号，下载、打开时还原）
  const shown = (t: string): string => dots(real(t.trim()));
  let scenes: Scene[] | null = null;
  let count = 0;
  let left_out: string[] = [];
  /** 庭审用的那一张，另存一份 */
  let court: Scene | null = null;
  let watchCourt: string[] = [];
  if (p.chart === "timeline") {
    const events: ChartEvent[] = ahead(p.events?.length
      ? p.events.map((e): ChartEvent => ({ on: e.date.trim(), text: shown(e.event), lane: e.disputed ? 1 : 0, tone: (e.disputed ? "bad" : e.reckoned ? "warn" : "plain") as Tone, ...(e.reckoned ? { reckoned: true, dashed: !e.disputed } : {}), source: real(cite(e.source)) }))
      : ledgerEvents(ctx.db, mid, factAttrs(deps(), mid), real, { max: MAX.events }), p.as_of ?? localToday());
    if (events.length === 0) throw new DomainError("validation", "还没有带日期的事实：先读材料，在 events 里逐个写日期、事件和来源", 422);
    count = events.length;
    scenes = timelineScenes(real(title), asOf, TIMELINE_LANES, events, TIMELINE_NOTES(events), p.as_of ?? localToday());
    if (p.for_court) {
      const plainName = (s: Source): string => s.exhibit?.trim() ? shown(s.exhibit) : real(bare(s.document)).replace(/^\s*\d{1,3}\s*[-_.、－—]\s*/, "") + cite(s).slice(bare(s.document).length);
      const up = p.events!.flatMap((e) => ((t) => (t === null ? [] : [{ on: e.date.trim(), text: shown(t), lane: 0 as const, tone: "plain" as Tone, source: plainName(e.source) }]))(atCourt(e)));
      watchCourt = courtWatch(p.events!.flatMap((e) => ((t) => (t === null ? [] : [{ date: e.date, text: t }]))(atCourt(e))), texts.map((t) => t.norm));
      court = courtTimeline(real(title), p.headline ? shown(p.headline) : "", up);
      left_out = p.events!.filter((e) => atCourt(e) === null).map((e) => `${e.date} ${e.event}${e.reckoned ? "（推算的届满日）" : e.disputed && !e.inside ? "（有争议，没写庭上怎么说）" : ""}`);
    }
  } else if (p.chart === "relations") {
    const parties = p.parties!.map((x): ChartParty => ({ id: x.id, name: real(x.name.trim()), role: x.role ? shown(x.role) : null, side: x.side }));
    const relations = p.relations!.map((r): ChartRelation => ({ from: r.from, to: r.to, text: shown(r.label), state: r.state ?? "active", basis: real(`${cite(r.source)}：“${r.source.quote.trim()}”`) }));
    count = relations.length;
    scenes = relationScenes(real(title), asOf, parties, relations);
    if (!scenes) throw new DomainError("validation", "主体和关系太多，一页放不下还看得清的图：按争点或按合同拆成两张，各调用一次", 422);
  } else {
    const listed = proofMap(deps(), mid);
    const has = listed.claims.some((c) => c.elements.length > 0);
    if (!has && !p.claims?.length) throw new DomainError("validation", "事项里还没有列要件：读过材料后在 claims 里逐项写请求或抗辩、每项要证明什么、对应的事实与证据（各带来源原话），直接画，图上会写明还没有经律师确认", 422);
    if (has && p.claims?.length) throw new DomainError("validation", "律师已经在分析台列过要件：去掉 claims 重新调用，按列好的画；要补的在答复里提醒律师", 422);
    const idOf = (document: string): string => {
      const file = matchMaterial(document, facts.materials)!;
      return ctx.db.get<{ id: string }>(`SELECT document_version_id AS id FROM document_versions WHERE matter_id = ? AND filename = ? AND quarantined_at IS NULL ORDER BY created_at DESC`, [mid, plainOf.get(file) ?? file])!.id;
    };
    let claims = has ? listed.claims : drafted(p.claims!, idOf, shown);
    if (p.for_court) ({ claims, left_out } = forCourt(claims));
    if (!claims.some((c) => c.elements.length > 0)) throw new DomainError("validation", "给合议庭看的这一份只画有材料的要件，现在一个都没有：先补材料，或去掉 for_court 画给律师自己看", 422);
    scenes = proofScenes({ claims }, { title: shown(title), onePage: p.one_page === true, overview: !p.for_court, note: has || p.for_court ? "" : "请求与要件由 AI 按材料列出，还没有经律师确认" });
    if (!scenes) throw new DomainError("validation", "内容太多，一页放不下还看得清的图：把说同一件事的要件并成一个（每项请求 2～3 个），或去掉 one_page 分几页画", 422);
    count = claims.reduce((n, c) => n + c.elements.length, 0);
  }
  const file = (name: string, list: Scene[]) => ctx.blobs.put(createPptx(name, tok ? list.map((s) => coded(s, (t) => tok.tokenize(t).text)) : list), mid);
  const r = file(title, scenes);
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 60) || "案件图示";
  const how_to_use = "图已画好，存成演示稿：律师在成果页能直接拖方块、改字。要改内容就用同一个 title 重新调用，成为新版本。答复里说清楚这张图要说明什么，不要逐个复述图上的字。";
  // 一格写不下会截掉末尾，画的人看不见（V57 律师评审：交给律师的图上有“……本案请求范围…”）：告诉他哪几处，改短了重画
  const cut = [...new Set([...scenes, ...(court ? [court] : [])].flatMap((s) => s.items.flatMap((i) => (i.kind === "box" ? i.blocks.map((b) => b.text).filter((t) => t.endsWith("…")) : []))))];
  const clipped = cut.length > 0 ? { clipped: cut.slice(0, 12).map((t) => (tok ? tok.tokenize(t).text : t)), clipped_note: "这几处一格写不下，末尾截掉了：把这几条改短（缺口、事件三十来字），用同一个 title 重画一次" } : {};
  const reckoned = (p.chart === "timeline" ? p.events ?? [] : []).filter((e) => e.reckoned).map((e) => `${e.date} ${e.event}`);
  const watch = reckoned.length > 0 && !court ? { reckoned, reckoned_note: "图上有推算的届满日。这张图要拿到庭上或给对方看的：哪一格对委托人不利（保证期间已过、我方请求的时效可能已过），在答复开头点明，建议律师演示前删掉那一格" } : {};
  const doubted = (p.claims ?? []).filter((c) => c.doubt && c.side === "ours").map((c) => c.text);
  const doubts = doubted.length > 0 ? { doubted, doubted_note: "这几项写了基本站不住：交出去之前确认两件事。一，这类纠纷的专门司法解释查过了（用 law.search 按纠纷名查），写明查了哪几条；二，换一个写法是不是就能站住（“确认协议无效”换成“确认处分行为无效、恢复登记”）。能换的去掉 doubt、改写 rewrite，用同一个 title 重画：写错了，律师会把本来能赢的一项放掉" } : {};
  const extra = { ...clipped, ...watch, ...doubts, ...(watchCourt.length > 0 ? { court_watch: watchCourt, court_watch_note: "庭审用的这几格写着对方正在用的字眼或者自己人的说法：对委托人不利的，写 inside: true，或者在 court 里换成不带这几个字的说法，用同一个 title 重画；事实本身不能改，要留着的在答复里告诉律师为什么" } : {}), ...(left_out.length > 0 ? { left_out: left_out.map((t) => (tok ? tok.tokenize(t).text : t)), left_out_note: "这几条没有画给合议庭看；在答复里告诉律师少了哪几条、为什么" } : {}), ...dueCheck(p) };
  const manifest = { tool: "viz.case_chart", chart: p.chart, pages: scenes.length, size: PAGE };
  const save = (label: string, x: typeof r, pages: number) => registerToolArtifact(ctx, { kind: "a1_workspace_file", filename: `${name}${label}.pptx`, sha256: x.sha256, storage_uri: x.storage_uri, manifest: { ...manifest, pages } });
  if (court && typeof ctx.claims.rid === "string") {
    const forCourtFile = save("（庭审用）", file(title, [court]), 1);
    return { ...save("（内部）", r, scenes.length), pages: scenes.length, count, court: { ...forCourtFile, pages: 1, count: count - left_out.length }, ...extra, how_to_use: `画了两张：《${name}（庭审用）》给法官看，字放大、不标争议；《${name}（内部）》给律师看，有争议的、推算的届满日都在。答复里写清哪张给谁看。${how_to_use}` };
  }
  if (typeof ctx.claims.rid !== "string") return { ...r, pages: scenes.length, count, ...extra, how_to_use };
  return { ...save("", r, scenes.length), pages: scenes.length, count, ...extra, how_to_use };
}
