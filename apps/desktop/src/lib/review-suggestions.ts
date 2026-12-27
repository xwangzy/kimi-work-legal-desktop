/**
 * 复核建议（偏离 D-223）：独立复核只有建议、没有“必须改”时不再自动交回修改，意见呈律师；
 * 有必须改而没落实（回看判未落实、修改轮没做完、找不到原会话）的，同样列给律师。律师勾选后，
 * 复用追问链路发出一段“按勾选的意见修改”的指示（追问带 review_apply，内核这一轮不再复核与自动修改）。
 * 意见来自“复核完成”事件里的逐条载荷（代号形态，界面还原）。纯函数。
 */
import type { RunEvent } from "../api.ts";

export type ReviewLevel = "must" | "should" | "recheck" | "risk";
export const REVIEW_LEVEL_LABEL: Record<ReviewLevel, string> = { must: "必须改", should: "建议改", recheck: "建议复算", risk: "风险提示" };

/** 复核人认为必须改、因为你说了别的不动没有替你改的：标签不能写“建议改”（V57 第十一轮界面评审该改 3）。 */
const HELD = /^（复核人认为必须改；/;
/** 系统照清单查出来、对不对要人看的：不说成必须改（V57 第十二轮界面评审该改 1：九条里错了五条）。 */
const HINTED = /^（系统照清单查到的，对不对请你看一眼；/;
/** 没有替律师改、要他自己看的：说了别的不动的，系统查出来拿不准的，和他的决定不一致的。内核 services/review-items.ts 的 shownAtEnd 同一套规则。 */
const notDone = (x: ReviewSuggestion): boolean => x.level !== "must" && (HELD.test(x.problem) || HINTED.test(x.problem) || /^【与律师(?:的决定|已确认的论点)冲突/.test(x.problem));
export const isHeldBack = (x: Pick<ReviewSuggestion, "problem">): boolean => HELD.test(x.problem);
export const levelLabel = (x: Pick<ReviewSuggestion, "level" | "problem">): string => (HELD.test(x.problem) ? "必须改，等你定" : HINTED.test(x.problem) ? "请看一眼" : REVIEW_LEVEL_LABEL[x.level]);
/** 标签上写过的，正文里不再说一遍。 */
export const problemText = (x: Pick<ReviewSuggestion, "problem">): string => x.problem.replace(HELD, "（").replace(HINTED, "（");

export interface ReviewSuggestion {
  no: number;
  level: ReviewLevel;
  where: string;
  problem: string;
  /** 依据哪条规定、哪份材料；早先的记录没有 */
  why?: string;
  fix: string;
}

/** left：按勾选的意见改完这一轮，上一轮没勾的几条接着列；held：与律师的决定不一致、没有自动修改；suggestions：只有建议、未自动修改；open：必须改回看判未落实；unfinished：交回修改没做完或没能交回。 */
export type PendingReviewMode = "suggestions" | "open" | "unfinished" | "held" | "left";

const LEVELS = new Set<string>(["must", "should", "recheck", "risk"]);

function itemsOf(payload: any, key: "items" | "open_items" = "items"): ReviewSuggestion[] {
  const raw = Array.isArray(payload?.[key]) ? (payload[key] as any[]) : [];
  return raw
    .filter((x) => x && Number.isFinite(Number(x.no)))
    .slice(0, 15)
    .map((x) => ({ no: Number(x.no), level: (LEVELS.has(String(x.level)) ? String(x.level) : "should") as ReviewLevel, where: String(x.where ?? ""), problem: String(x.problem ?? ""), ...(x.why ? { why: String(x.why) } : {}), fix: String(x.fix ?? "") }));
}

/** 任务结束后仍待律师处理的复核意见；没有就返回 null。只看最后一次复核（重新运行会再复核一次）。 */
export function pendingReviewSuggestions(events: readonly RunEvent[]): { mode: PendingReviewMode; items: ReviewSuggestion[] } | null {
  let at = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    // 按勾选的意见改的那一轮不再复核：没勾的几条接着列（V57 第十二轮界面评审必改 1）
    if (e.type === "review.skipped" && e.payload?.reason === "review_apply") {
      const left = itemsOf(e.payload);
      return left.length > 0 ? { mode: "left", items: left } : null;
    }
    if (e.type === "review.completed") {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const items = itemsOf(events[at]!.payload);
  if (items.length === 0) return null;
  const after = events.slice(at + 1);
  if (after.some((e) => e.type === "review.skipped" && e.payload?.reason === "suggestions_only")) return { mode: "suggestions", items };
  if (after.some((e) => e.type === "review.skipped" && e.payload?.reason === "no_session")) return { mode: "unfinished", items };
  // 以最后一次做成的回看为准：补改超时但回看全部落实的，不再算没处理完
  const followUp = [...after].reverse().find((e) => e.type === "review.followup" && !e.payload?.failed);
  const open = Array.isArray(followUp?.payload?.open) ? (followUp!.payload.open as unknown[]).map(Number) : [];
  if (open.length > 0) {
    const left = items.filter((x) => open.includes(x.no));
    // 修改时新带进来、后来才编号的几处，意见清单里没有：回看的记录带着原话；以前的记录没带的，仍要告诉律师还有没落实的
    const late = open.filter((no) => !items.some((x) => x.no === no));
    const said = itemsOf(followUp!.payload, "open_items");
    // 同一轮里没有替他改的那几条也一起列：改好了几条、还有几条没落实的，原来就只列没落实的（架构第二十二轮 M2）
    return { mode: "open", items: [...items.filter((x) => left.includes(x) || notDone(x)), ...late.map((no) => said.find((x) => x.no === no) ?? ({ no, level: "must" as ReviewLevel, where: "", problem: "修改时新出现的一处没有改好，原文见《独立复核意见》末尾", fix: "" }))] };
  }
  if (followUp) {
    // 必须改的都落实了，剩下和你的决定不一致的几条：助手没有动文件，列出来由你定（第十一轮界面评审 V2）
    const held = items.filter(notDone);
    return held.length > 0 ? { mode: "held", items: held } : null;
  }
  const outcome = [...after].reverse().find((e) => e.type === "review.fix_outcome");
  if (outcome && outcome.payload?.status !== "succeeded") return { mode: "unfinished", items };
  return null;
}

/** 发出的修改指示以这句开头；追问框里的文字还以它开头时，追问才带 review_apply。 */
export const REVIEW_APPLY_HEAD = "按独立复核意见修改";

/** 把勾选的意见拼成一段修改指示（作为追问发出；restore 把代号还原成律师看得懂的原文，发出时内核照常换回代号）。纯函数。 */
export function reviewApplyText(items: readonly ReviewSuggestion[], restore: (t: string) => string = (t) => t): string {
  const lines = items.map((x) => {
    const parts = [x.where ? `位置：${restore(x.where)}` : "", `问题：${restore(problemText(x))}`, x.fix ? `改法：${restore(x.fix)}` : ""].filter(Boolean);
    return `【${x.no}】（${levelLabel(x)}）${parts.join("；")}`;
  });
  return [
    `${REVIEW_APPLY_HEAD}（以下是我勾选要采纳的 ${items.length} 条）：`,
    ...lines,
    "请逐条处理：先回到材料与文书核对这条意见是否成立；成立的在最新版文件上直接改（登记为同名文件的新版本，不另起一份），不成立的不改并写明理由；只改涉及的地方。改完在答复末尾写“复核意见处理情况”，逐条写“序号｜已改（改在哪里）／未改（理由）”。",
  ].join("\n");
}
