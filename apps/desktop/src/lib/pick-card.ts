/**
 * 一句话认方法（V55 04 §3.2；V56 改走内核统一匹配 intent.route）：首页与事项里的输入框共用，不各写一套。
 * 内核按“规则先认 → 认不准才问一次模型 → 连不上按本机词面”得出去处、数据源和备选；这里只把它对到界面上的卡。
 */
import { routeIntent, type RouteResult, type RouteTarget } from "../api-home.ts";
import { learnedApi } from "../api-learned.ts";
import { nextForStance, otherSide } from "./card-layout.ts";
import { methodFor } from "./learned-page.ts";
import { SCENARIOS, suggestScenario, type BusinessLine, type ScenarioCard } from "./scenarios.ts";

export interface Picked {
  card: ScenarioCard;
  method?: { id: string; from: string };
  route?: RouteResult;
}
type LearnedMethods = Parameters<typeof methodFor>[0];
/** card：开始面板的一行确认；line：不是方法的去处（查企业、查法条、通用办公、随口问），另给一行。 */
export type Choice = { card: Picked } | { line: RouteResult };

/** 不是方法、直接照原话做的去处 */
const LINES: readonly RouteTarget["channel"][] = ["office", "lookup", "qa"];

export function choiceOf(route: RouteResult, own: LearnedMethods, lead: RouteTarget = route.lead): Choice | null {
  if (LINES.includes(lead.channel)) return { line: lead === route.lead ? route : { ...route, lead, reason: `“${lead.title}”。`, sources: [], alternatives: [], then: null, available: true, unavailable_reason: null } };
  if (lead.learned_id) {
    const m = methodFor(own, lead.learned_id);
    return m ? { card: { card: m.card, method: { id: lead.learned_id, from: m.from }, route } } : null;
  }
  const card = SCENARIOS.find((c) => c.id === lead.id);
  return card ? { card: { card, route } } : null;
}

/** 认出来的是对方才用的那一张，换成我方对应的（V56 第九轮界面评审 T11：给劳动者推荐了“用人单位一方”的方案）。没有对应的照旧，开始面板会提醒立场。纯函数。 */
export function onOurSide(c: Choice | null, stance: string | null | undefined): Choice | null {
  if (!c || !("card" in c) || c.card.method || !otherSide(c.card.card.id, stance)) return c;
  const card = SCENARIOS.find((x) => x.id === nextForStance([c.card.card.id], stance)[0]);
  return card ? { card: { ...c.card, card } } : c;
}

const LITIGANT = /^(?:plaintiff|defendant|原告|被告|申请人|被申请人|上诉人|被上诉人|第三人|劳动者|用人单位|员工)/;
/**
 * 正在打的案子里问“对方拿这个说事怎么顶回去、最多能扣多少”，认成了给客户写书面答复的那一张：换成庭审提纲（说的是证据的换成质证意见）。
 * 点明是客户问的、要书面答复的照旧（V56 第十轮界面评审 T11：诉讼案里推“合规问答 / 顾问答复”，不对口）。纯函数。
 */
export function inDispute(c: Choice | null, stance: string | null | undefined, text: string): Choice | null {
  if (!c || !("card" in c) || c.card.method || c.card.card.id !== "compliance-qa" || !LITIGANT.test(String(stance ?? "").trim())) return c;
  if (/客户(?:问|想知道|让|要)|答复|回复客户|顾问|合规|业务部门|领导问/.test(text)) return c;
  const id = /证据|质证|真实性|关联性|合法性|原件|复印件|录音|截图|聊天记录/.test(text) ? "cross-exam" : "hearing-outline";
  const card = SCENARIOS.find((x) => x.id === id);
  return card ? { card: { ...c.card, card } } : c;
}

/** 没认出技能是因为 AI 服务忙或没答上来，不是真没有对应的（V56 第十轮界面评审 U7：同一句话，两分钟前给律师函卡、限流时变成“接着起诉状往下做”，看不出差别）。 */
export const BUSY_MISS = "AI 服务现在忙，没认出该用哪个技能，先按你写的做。";
export const busyMiss = (r: Pick<RouteResult, "by" | "fallback">): boolean => r.fallback === "slow" || r.fallback === "failed";

/** null = 没有对应的做法，照律师写的做；onMiss：没认出是因为服务忙。onMatching：正在问的时候（约 1.5 秒）给界面显示。 */
export async function pickMethod(matterId: string | null, text: string, line: BusinessLine | null, onMatching: (v: boolean) => void = () => {}, stance?: string | null, onMiss: () => void = () => {}): Promise<Choice | null> {
  if ([...text].length < 2) return null;
  onMatching(true);
  try {
    const [route, own] = await Promise.all([routeIntent(matterId, text, line), learnedApi.methods().catch(() => ({ mine: [], shared: [] }))]);
    const c = choiceOf(route, own);
    if (!c && busyMiss(route)) onMiss();
    return inDispute(onOurSide(c, stance), stance, text);
  } catch {
    const card = suggestScenario(text);
    if (!card) onMiss();
    return inDispute(onOurSide(card ? { card: { card } } : null, stance), stance, text);
  } finally {
    onMatching(false);
  }
}
