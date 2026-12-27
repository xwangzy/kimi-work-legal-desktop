/**
 * 争点页与对方文书对照的纯函数（V55 06 §4.2、§4.2b，04 §3.4）：数数、排序、按键、提示语。
 * AI 只列依据和建议，怎么回应由律师逐项定；这里没有任何“一次全部按建议”的路径。
 */
import type { IssueRow, OppPara } from "../api-casework.ts";
import { daysUntil } from "./reminders.ts";

/** 选项的说法（界面用短词）。 */
export const CHOICE_TEXT: Readonly<Record<string, string>> = { lead: "主打", backup: "备用", drop: "不打", admit: "承认", deny: "否认", partial: "部分承认", unknown: "不知情", raise: "提", waive: "不提", later: "开庭前再定", undecided: "待定" };
/** 要先补一句话才能定的，按钮后面带省略号。 */
export const NEEDS_TEXT: ReadonlySet<string> = new Set(["partial", "drop", "waive"]);
/** 承认、否认、不知情一按就定；定完可以再写明怎么答、哪些不写。 */
export const canExplain = (i: IssueRow): boolean => i.type === "opponent" && ["admit", "deny", "unknown"].includes(i.choice);
export const choiceButton = (c: string): string => `${CHOICE_TEXT[c] ?? c}${NEEDS_TEXT.has(c) ? "…" : ""}`;

/** 对方主张的四种回应，顺序就是按键 1～4。 */
export const OPPONENT_KEYS = ["admit", "deny", "partial", "unknown"] as const;
export const UNKNOWN_HINT = "法庭说明并询问后仍不明确表态的，有被视为承认的风险。";
export const ADMIT_HINT = "书状里承认对己方不利的事实就构成自认，之后撤回要对方同意或证明重大误解。";

export const decided = (i: Pick<IssueRow, "choice">): boolean => i.choice !== "undecided";

export interface IssueCounts {
  total: number;
  decided: number;
  advised: number;
  need: number;
}
export function countOpponent(issues: readonly IssueRow[]): IssueCounts {
  const o = issues.filter((i) => i.type === "opponent");
  const done = o.filter(decided).length;
  const advised = o.filter((i) => !decided(i) && i.advice !== null).length;
  return { total: o.length, decided: done, advised, need: o.length - done - advised };
}
export function countLine(c: IssueCounts): string {
  if (c.total === 0) return "还没有列出对方的主张";
  return `对方主张 ${c.total} 项：已定 ${c.decided} · AI 有建议 ${c.advised} · 需要你定 ${c.need}`;
}

/** 开始写之前的一句（06 §9）。 */
export function undecidedLine(c: IssueCounts): string | null {
  const n = c.total - c.decided;
  return n > 0 ? `对方主张里还有 ${n} 项没定怎么回应。` : null;
}

/** 三项以上、一半以上没定：现在起草，回应对方的那一大块是空的——确认卡上把“去争点页定”放成主按钮。只剩一两项的不吓人（U6：一共 1 项没定，就说“稿子大半是空的”）。
 * 我方提请求的（原告、申请人）不算：对方的主张没定，自己的请求照样写得出来。 */
const SUING = /^(?:原告|(?:仲裁)?申请人|上诉人|再审申请人)/;
/** 写的是自己提请求的文书：不管立场栏写的是原告还是“转让方”（第十一轮界面评审 V6）。劳动仲裁的两种文书共用一个技能，看任务怎么说。 */
const ASKING_SKILLS = new Set(["pleading-draft", "arbitration-application", "preservation-application", "enforcement-application", "appeal-draft", "demand-letter", "client-advice"]);
const ASKING_WORDS = /起诉状|仲裁申请书|反诉状|上诉状|律师函|催告函|催款函/;
const ANSWERING_WORDS = /答辩|质证|代理词/;
export function asksForUs(o: { stance?: string | null; skill?: string | null; goal?: string | null }): boolean {
  // 收到来函写回函：是在回应对方（V57）
  if (o.skill === "demand-letter" && /来函|回函/.test(o.goal ?? "")) return false;
  if (o.skill && ASKING_SKILLS.has(o.skill)) return true;
  if (o.skill === "defense-draft" || o.skill === "cross-exam-opinion") return false;
  const goal = (o.goal ?? "").slice(0, 200);
  const [ask, answer] = [goal.search(ASKING_WORDS), goal.search(ANSWERING_WORDS)];
  if (ask >= 0 && (answer < 0 || ask < answer)) return true;
  return answer < 0 && SUING.test(o.stance ?? "");
}
export const mostlyUndecided = (c: IssueCounts, stance?: string | null, task: { skill?: string | null; goal?: string | null } = {}): boolean => c.total >= 3 && !asksForUs({ stance: stance ?? null, ...task }) && (c.total - c.decided) * 2 > c.total;

/** 程序性事项：AI 在材料里读到线索的（例如合同里的仲裁条款）置顶，其余按清单顺序；已定的沉底。 */
export function orderProcedural(issues: readonly IssueRow[]): IssueRow[] {
  const rank = (i: IssueRow): number => (decided(i) ? 2 : i.reason ? 0 : 1);
  return issues.filter((i) => i.type === "procedural").sort((a, b) => rank(a) - rank(b) || a.order - b.order);
}
/** 离截止日这么多天以内的才直接列出来。 */
const PROC_NEAR_DAYS = 14;
/**
 * 直接列出来的只有现在要看的：没定、并且有线索（助手读到的、你自己说过的）、快到期或过期、或者要先登记送达日才算得出截止日。
 * 已定的、离期限还远的收成一行（V56 第七轮界面评审 R9：8～9 条排最前，对方的主张要滚一屏多才看到）。
 */
export function proceduralFront(i: IssueRow, now = Date.now()): boolean {
  if (decided(i) && i.choice !== "later") return false;
  if (!decided(i) && (i.reason || i.said)) return true;
  const d = i.due?.due ?? null;
  return d ? daysUntil(d, now) <= PROC_NEAR_DAYS : !decided(i) && i.proc?.must === true && i.proc.due === "calc";
}
/** 收起来的那一行：已定几项、还没到时候几项，其中签发前要定的几项。 */
export function proceduralRest(rest: readonly IssueRow[]): string {
  const done = rest.filter(decided).length;
  const open = rest.filter((i) => !decided(i));
  const must = open.filter((i) => i.proc?.must === true).length;
  return [done ? `已定 ${done} 项` : "", open.length ? `还没到时候 ${open.length} 项${must ? `（其中 ${must} 项签发前要定）` : ""}` : ""].filter(Boolean).join(" · ");
}

export interface DueLine {
  text: string;
  tone: "red" | "orange" | "plain";
}
/** 程序性事项的最后时点：有日子的写日子与天数；挂在开庭日、举证期限上而没登记的说清要先登记什么。 */
export function proceduralDue(i: IssueRow, now = Date.now()): DueLine {
  const last = `须在${i.last_point ?? i.proc?.last ?? "规定期限内"}提出`.replace("须在随时提出", "随时可以提");
  const d = i.due?.due ?? null;
  if (d) {
    const n = daysUntil(d, now);
    const md = `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日`;
    // 填过收到日期、还没登记的：日子照样算给他看，写明是按哪天算的
    const early = i.due?.unregistered ? ` · 按 ${i.due.unregistered} 收到算，还没登记` : "";
    if (n < 0) return { text: decided(i) && i.choice !== "later" ? `${last} · ${md}已过` : `已过期，未提出（${md}截止）${early}`, tone: decided(i) && i.choice !== "later" ? "plain" : "red" };
    return { text: `${last} · ${md}截止（${n === 0 ? "今天" : `还有 ${n} 天`}）${early}`, tone: decided(i) && i.choice !== "later" ? "plain" : n <= 3 ? "red" : n <= 7 ? "orange" : "plain" };
  }
  const need = i.proc?.due === "calc" ? `登记${i.track === "labor" || i.track === "arbitration" ? "仲裁申请书" : "起诉状"}的送达日后算出截止日` : i.proc?.due === "doc" ? "登记举证期限后显示截止日" : i.proc?.due === "hearing" ? "登记开庭日后提醒" : "";
  return { text: [last, need].filter(Boolean).join(" · "), tone: "plain" };
}

/** 按键 → 动作。焦点在输入框时由调用方挡住；回车在这一页什么都不接受。 */
export type IssueKey = { kind: "move"; step: 1 | -1 } | { kind: "advice" } | { kind: "choose"; choice: string } | null;
export function issueKey(key: string): IssueKey {
  const k = key.toLowerCase();
  if (k === "j") return { kind: "move", step: 1 };
  if (k === "k") return { kind: "move", step: -1 };
  if (k === "a") return { kind: "advice" };
  const n = Number(k);
  return Number.isInteger(n) && n >= 1 && n <= OPPONENT_KEYS.length ? { kind: "choose", choice: OPPONENT_KEYS[n - 1]! } : null;
}
/** 接受一条建议之后停 300 毫秒，其间再按 A 不算数：连按不会变成批量接受。 */
export const ADVICE_LOCK_MS = 300;
export const adviceReady = (lastAt: number, now: number): boolean => now - lastAt >= ADVICE_LOCK_MS;

export function stepId(ids: readonly string[], cur: string | null, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const i = cur ? ids.indexOf(cur) : -1;
  if (i < 0) return step === 1 ? ids[0]! : ids[ids.length - 1]!;
  return ids[Math.min(ids.length - 1, Math.max(0, i + step))]!;
}

/** 一起定的只有“否认”“不知情”，由律师自己勾选；每次不超过 6 项，好把依据摆在同一屏里看。 */
export const GROUP_MAX = 6;
export const groupable = (i: IssueRow): boolean => i.type === "opponent" && !decided(i);

/** 已定的一句：决定 + 承认到哪里 + 理由 + 谁定的。 */
export function decidedLine(i: IssueRow, names: Readonly<Record<string, string>>, me: string): string {
  const who = i.told_by ? `${i.told_by}决定，${i.decided_by === me ? "你" : (names[i.decided_by ?? ""] ?? "同事")}录入` : i.decided_by ? (i.decided_by === me ? "你定的" : `${names[i.decided_by] ?? "同事"}定的`) : "";
  return [i.scope ? `承认到：${i.scope}` : "", i.decision_reason ? `${i.type === "opponent" ? "写明" : "理由"}：${i.decision_reason}` : "", who].filter(Boolean).join(" · ");
}

/** 像对方文书的材料：标了“对方”的在前，其次看名字；标了“我方”的不列（我方自己的答辩状不是对照对象）。 */
export function opponentDocs<T extends { document_version_id: string; filename: string; role?: string | null; quarantined_at?: string | null }>(docs: readonly T[]): T[] {
  const re = /起诉状|答辩状|上诉状|申请书|反诉状|代理词|答辩书/;
  const score = (d: T): number => (d.role === "theirs" ? 2 : 0) + (re.test(d.filename) ? 1 : 0);
  return docs.filter((d) => !d.quarantined_at && d.role !== "ours" && score(d) > 0).sort((a, b) => score(b) - score(a));
}

/** 对照页顶上一句。 */
export function compareLine(paras: readonly OppPara[]): string {
  const open = paras.filter((p) => p.open).length;
  const skip = paras.filter((p) => !p.open && p.skip).length;
  return open > 0 ? `共 ${paras.length} 段，还有 ${open} 段没有对上。不妨碍先开始写；签发和导出对外版之前要处理完。` : `共 ${paras.length} 段都处理过了（${paras.length - skip} 段对到主张，${skip} 段无需回应）。`;
}

/** 客户自己写给我们的、我们自己记的：里面认了的事，对外说“否认”之前要再想一遍。 */
const OWN_WORDS = /口述|客户.{0,6}(?:说明|陈述|自述|回复)|情况说明|内部|访谈|谈话记录/;
/**
 * 定了“否认”“不知情”，可 AI 列的依据里就有客户自己的说法、AI 也没有建议这样答：把那句话摆出来（第十一轮界面评审小毛病 6：
 * 否认“设备是融资租赁来的”，客户说明里写着就是，页面一声不吭）。只提醒，不改决定。
 */
export function ownWordsAgainst(i: { type: string; choice: string; advice: string | null; evidence: readonly { document_version_id: string | null; quote: string | null }[] }, docs: readonly { document_version_id: string; filename: string }[]): { filename: string; quote: string } | null {
  if (i.type !== "opponent" || (i.choice !== "deny" && i.choice !== "unknown") || i.advice === i.choice) return null;
  for (const e of i.evidence) {
    const d = e.quote ? docs.find((x) => x.document_version_id === e.document_version_id) : undefined;
    if (d && OWN_WORDS.test(d.filename) && !/对方/.test(d.filename)) return { filename: d.filename, quote: e.quote! };
  }
  return null;
}
