/**
 * 这类事情必查的规定（V57 律师评审，D-821）：按委托与材料认出是哪几类事，从本机法规库取条文原文，连同常错的算法一起交给起草与复核。
 *
 * 与开工推演里的【可能该引的条文】（argument-brief.ts）互补：那一份是模型当场想要查什么，想不到的就没有；这一份是固定知识，
 * 不调模型、不等，任何文书都给（催告函、回函、听证、新规比对、合同审查原先一份都没有）。数据见 must-check-topics.ts。纯函数。
 */
import { MUST_CHECK_TOPICS, type MustCheckTopic } from "./must-check-topics.ts";

/** 一次最多认几类：再多就把助手的注意力分散了。 */
const TOPICS_MAX = 4;
/** 四类事情的必给条文合起来约三十条（破产两件最多），留几个名额给轮流取的。 */
export const ARTICLES_MAX = 36;
const PER_MATERIAL = 60_000;

const terms = (re: RegExp, t: string): string[] => [...t.matchAll(re)].map((m) => m[0].toLowerCase());

/** 委托里点到一个词就算（日常用词要两个）；只在材料里的，要有两个不同的词、一共出现三次以上（词本身就专属这类事情的，出现三次、或者两个不同的词就算）。 */
export function topicsOf(goal: string, materials: readonly { filename: string; text: string }[]): MustCheckTopic[] {
  const body = materials.map((m) => `${m.filename}\n${m.text.slice(0, PER_MATERIAL)}`).join("\n");
  return MUST_CHECK_TOPICS.map((t) => {
    const asked = new Set(terms(t.when, goal));
    const found = terms(t.when, body);
    const all = new Set([...asked, ...found]);
    const has = (re: RegExp): boolean => re.test(goal) || re.test(body);
    const firm = (x: string): boolean => !t.loose?.test(x);
    const askedFor = [...asked].some(firm) || (asked.size > 0 && all.size >= 2);
    if ((t.with && !has(t.with)) || (t.never && has(t.never)) || (t.without && (t.without.test(goal) || (!askedFor && t.without.test(body))))) return { t, score: 0 };
    const enough = !t.loose || [...all].some(firm) || all.size >= 3;
    const hit = askedFor || (enough && ((found.length >= 3 && (t.narrow === true || all.size >= 2)) || (t.narrow === true && all.size >= 2) || (t.once === true && found.length > 0)));
    return { t, score: hit ? asked.size * 3 + Math.min(all.size, 6) : 0 };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOPICS_MAX)
    .map((x) => x.t);
}

export interface LawPoint {
  law: string;
  article: number;
  why: string;
}
/**
 * 先给每一类标明必给的那几条，剩下的名额再轮流取：每一类轮流，同一类里各部法也轮流，要紧的在前（V57 第十一轮、架构第十二轮 H7）。
 * 只轮流不标必给，每收一部新法就挤掉别的法里要紧的几条；只按部排，又会把整整一部挤到最后。
 */
export function lawPoints(topics: readonly MustCheckTopic[], max = ARTICLES_MAX): LawPoint[] {
  const all = topics.map((t) => t.laws.flatMap(([law, articles, why, core = 1]) => articles.map((article, i) => ({ law, article, why, i, core: i < core }))));
  const out: LawPoint[] = [];
  const take = (queues: readonly (readonly LawPoint[])[]): void => {
    for (let i = 0; out.length < max && queues.some((q) => q.length > i); i++)
      for (const q of queues) {
        const p = q[i];
        if (p && out.length < max && !out.some((x) => x.law === p.law && x.article === p.article)) out.push({ law: p.law, article: p.article, why: p.why });
      }
  };
  const inTurn = (q: (typeof all)[number]) => [...q].sort((a, b) => a.i - b.i);
  take(all.map((q) => inTurn(q.filter((x) => x.core))));
  take(all.map((q) => inTurn(q.filter((x) => !x.core))));
  return out;
}

/** 库里取不出原文的（当时还没施行、已经废止）不给：给了反而让人去引一条用不了的。 */
const usable = (line: string): boolean => !/没有有效版本|未收录这部法规|提供不了这一条|没有这一条/.test(line.split("\n")[0]!);

export interface MustCheck {
  topics: string[];
  /** 常错的地方与库里没有的，按类分节 */
  notes: string;
  /** 条文原文，一条一项 */
  laws: string[];
}
/** 没认出来的返回 null。lawLines 由法规库按分析截止日给出（reviewLawLines），与 points 一一对应。 */
export function mustCheckOf(goal: string, materials: readonly { filename: string; text: string }[], lawLines: (points: readonly LawPoint[]) => readonly string[]): MustCheck | null {
  const topics = topicsOf(goal, materials);
  if (topics.length === 0) return null;
  const notes = topics
    .map((t) => [`〖${t.title}〗`, ...t.notes.map((n, i) => `${i + 1}. ${n}`), ...(t.absent ?? []).map((a) => `本机法规库里没有、要另行核对的：${a}。没有核的，在给律师的清单里照实写。`)].join("\n"))
    .join("\n");
  return { topics: topics.map((t) => t.title), notes, laws: lawLines(lawPoints(topics)).filter(usable) };
}

export const MUST_CHECK_HEAD = "【这类事情必查】";
/** 交给起草人的一节，接在委托后面。 */
export function mustCheckForDraft(m: MustCheck | null): string {
  if (!m) return "";
  return [
    `${MUST_CHECK_HEAD}系统按案情认出这是：${m.topics.join("、")}。下面是这类事情常错、常漏的地方，和从本机法规库取出的条文原文。这不是律师的要求，也不是材料；认错了类的，整类不管。`,
    "用法：逐条问本案有没有这个问题。有的，把它写进对应的结论、金额、期限；对我方不利的、还没定的，写进给律师的清单，不写进对外文件。条文引用之前照旧核验。用不上的不写，也不用说明。",
    m.notes,
    m.laws.length > 0 ? `条文原文：\n${m.laws.join("\n")}` : "",
  ].filter(Boolean).join("\n");
}
/** 交给复核人的一节：cited 是文书里引过的条（法名去掉“中华人民共和国”）；没引过的由程序点出来。 */
export function mustCheckForReview(m: MustCheck | null, docs: readonly string[], cited?: ReadonlySet<string>): string[] {
  if (!m) return [];
  const label = (l: string): string => /^【(《[^》]*(?:《[^》]*》[^》]*)?》第[^】]+条)】/.exec(l)?.[1] ?? "";
  const flat = docs.join("\n").replace(/\s/g, "");
  const missing = m.laws.map(label).filter((x) => {
    // 只看条号会把别的法的同一条当成引过：重疾险案引了保单第七条，保险法解释（二）第七条就没有点出来（V57 第十三轮律师评审）
    if (cited) return x !== "" && !cited.has(x);
    const no = /第([^第条]+)条$/.exec(x)?.[1];
    return no ? !flat.includes(`第${no}条`) : false;
  });
  return [
    `${MUST_CHECK_HEAD}（系统按案情认出的类别：${m.topics.join("、")}；起草人也拿到了。认错了类的整类不管）\n${m.notes}${m.laws.length > 0 ? `\n条文原文：\n${m.laws.join("\n")}` : ""}`,
    `【先做这一步】逐条对照【这类事情必查】：本案有这个问题、而文书的结论、金额、期限没有写到或者写反了的，列必须改，写出材料原话、对的结论和重算后的数、应放的位置；算法与上面说的不一样的，重算一遍。${missing.length > 0 ? `程序比对过，下面这些条文书里一次没有引到，逐条看该不该引：${missing.join("、")}。直接决定一个结论的列必须改，只能加强理由的列建议改，用不上的不提。` : ""}对外文件不必样样写：对我方不利的、没定的，只要求写进给律师的清单。`,
  ];
}
