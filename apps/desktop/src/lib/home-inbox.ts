import { hearingTime } from "./deadline-page.ts";
/** 首页“等我处理的”的文字与顺序（V55 06 §3）。纯函数。 */
import { docHref } from "./doc-page.ts";
import { runName } from "./labels.ts";
import type { HomeInbox, InboxDate, InboxDecide, InboxDraft } from "../api-home.ts";

export interface InboxRow {
  key: string;
  matter: string;
  text: string;
  /** 灰字补充 */
  sub: string;
  to: string;
  due: string | null;
  overdue: boolean;
  /** 还剩几天（“还有 2 天”），没有日子的为空 */
  left?: string;
  /** 三天内到期 */
  soon?: boolean;
  /** 七天内到期 */
  near?: boolean;
  /** 只说一次的状态，例如“还没登记” */
  note?: string;
  /** 算得出、还没登记的期限：可以就地登记 */
  register?: { matter_id: string; key: string; due: string; name: string };
  /** 还没打开过：前面加一个点 */
  fresh: boolean;
}
export interface InboxGroup {
  id: "drafts" | "decide" | "unsigned" | "dates";
  title: string;
  rows: InboxRow[];
}

const stem = (f: string): string => f.replace(/\.(docx|xlsx|pdf|md|txt)$/i, "").replace(/（草稿）$/, "");
export function agoText(at: string | undefined, now = Date.now()): string {
  const m = Math.floor((now - Date.parse(at ?? "")) / 60_000);
  if (!Number.isFinite(m)) return "";
  return m < 1 ? "刚刚" : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.floor(m / 60)} 小时前` : `${Math.floor(m / 1440)} 天前`;
}
export function leftText(due: string, today: string): string {
  const d = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return d < 0 ? `已过 ${-d} 天` : d === 0 ? "今天到期" : `还有 ${d} 天`;
}

/** 一份稿子一行：新完成、AI 改了几处、同事改了几处、谁提了几条意见并在一起。 */
export function draftText(d: InboxDraft, now = Date.now()): string {
  // 什么时候的放最前：窗口窄时后面的会被截掉
  const parts: string[] = [];
  if (d.fresh) parts.push(d.saved_by_name ? `${d.saved_by_name}${agoText(d.created_at, now).replace(/^\d/, " $&")}保存了新版本` : `新完成 · ${agoText(d.created_at, now)}`);
  else parts.push(agoText(d.created_at, now));
  if (d.ai > 0) parts.push(`AI 改了 ${d.ai} 处待你看`);
  if (d.others > 0) parts.push(`${d.ai > 0 ? "另有" : "有"} ${d.others} 处修改待你看`);
  // 独立复核的意见分两种：签发前要逐条处理的，和看不看都行的建议；处理完了就不再像还欠着（V56 第八轮界面评审小毛病 11）
  for (const r of d.requests)
    parts.push(
      !r.reviewer ? `${r.by_name ?? "你"}提了 ${r.n} 条意见` : (r.must ?? 0) > 0 ? `独立复核有 ${r.must} 条要你处理${r.n > r.must! ? `，另有 ${r.n - r.must!} 条建议` : ""}` : `没有要你处理的意见，独立复核另有 ${r.n} 条建议`,
    );
  return parts.join(" · ");
}
function decideRow(x: InboxDecide, today: string, now: number): InboxRow {
  const base = { matter: x.matter_title, due: x.due, overdue: !!x.overdue, fresh: false };
  if (x.kind === "sign") return { ...base, key: `s${x.artifact_version_id}`, text: `${stem(x.filename ?? "")}待签发`, sub: [x.from ? `${x.from}送来` : "", agoText(x.at, now)].filter(Boolean).join(" · "), to: `/signoff/${x.artifact_version_id}` };
  if (x.kind === "returned") return { ...base, key: `r${x.artifact_version_id}`, text: `${stem(x.filename ?? "")}被退回`, sub: `${x.from ? `${x.from}退回` : "退回"} · 去看意见`, to: docHref(x.artifact_version_id ?? "", x.filename) };
  if (x.kind === "library") return { ...base, key: `l${x.entry_id}`, text: `${x.from ?? "同事"}提交了一条${x.type === "method" ? "技能" : x.type === "note" ? "知识条目" : "要点"}，请你批准`, sub: [x.text ?? "", agoText(x.at, now)].filter(Boolean).join(" · "), to: `/library/${x.matter_id}` };
  if (x.kind === "failed") return { ...base, key: `f${x.run_id}`, text: `“${runName(x, 24)}”没做成`, sub: [x.status === "timed_out" ? "超时停下" : "中途失败", "去看原因，可以重新运行", agoText(x.at, now)].filter(Boolean).join(" · "), to: `/run/${x.run_id}/${x.matter_id}` };
  if (x.kind === "next") return { ...base, key: `n${x.matter_id}${x.at ?? ""}`, text: `排着的“${x.text ?? ""}”轮到了，等你看一眼`, sub: `看过再开始 · ${agoText(x.at, now)}`, to: `/matter/${x.matter_id}` };
  if (x.kind === "sends") return { ...base, key: `e${x.matter_id}`, text: `${x.open ?? 1} 条发送不确定有没有发出，请核实`, sub: `点开记一下结果 · ${agoText(x.at, now)}`, to: "/connections/support" };
  if (x.kind === "isolation") return { ...base, key: `g${x.matter_id}`, text: `请把${x.text ?? "名单外的同事"}移出这个事项`, sub: `本所风控设了隔离 · ${agoText(x.at, now)}`, to: `/matter/${x.matter_id}/members` };
  if (x.kind === "issues") return { ...base, key: `i${x.matter_id}`, text: `${x.from ?? "同事"}请你定对方的主张怎么回应`, sub: [x.open ? `${x.open} 项没定` : "", x.text ?? ""].filter(Boolean).join(" · "), to: `/matter/${x.matter_id}/issues` };
  return x.need === "hearing_date"
    ? { ...base, key: `p${x.issue_id ?? `${x.matter_id}|${x.due}`}`, text: `${x.text}还没定，开庭日也没登记`, sub: "登记开庭日后会按它提醒", to: `/matter/${x.matter_id}/deadlines` }
    : { ...base, key: `p${x.issue_id ?? `${x.matter_id}|${x.due}`}`, text: `${x.text}提不提`, sub: x.due ? leftText(x.due, today) : "", to: `/matter/${x.matter_id}/issues${x.issue_id ? `/${x.issue_id}` : ""}` };
}
function dateRow(x: InboxDate, today: string): InboxRow {
  const base = { matter: x.matter_title, due: x.due, overdue: !!x.overdue, fresh: false, to: `/matter/${x.matter_id}/deadlines` };
  if (x.kind === "check") return { ...base, key: `c${x.service_id}`, text: "请核对期限", sub: `${x.from ?? "同事"}请你做第二人核对`, to: `/matter/${x.matter_id}/deadlines/${x.service_id}` };
  if (x.kind === "mismatch") return { ...base, key: `m${x.service_id}`, text: `${x.text ?? "送达日"}两人填的不一致`, sub: x.diff ?? "", to: `/matter/${x.matter_id}/deadlines/${x.service_id}` };
  if (x.kind === "date" && x.proposed && x.due) return { ...base, key: `h${x.key}`, text: `${x.text ?? "期限"}${/开庭/.test(x.text ?? "") ? hearingTime(x.from_text).trimEnd() : ""}`, ...(x.key ? { register: { matter_id: x.matter_id, key: x.key, due: x.due, name: x.text ?? "期限" } } : {}), sub: `${leftText(x.due, today)} · 还没登记，登记后会提醒`, note: "还没登记" };
  if (x.kind === "date") return { ...base, key: `h${x.key}`, text: `${x.text ?? "日期"}还没登记成期限`, sub: `任务里填的是 ${x.date ?? ""}，点开登记后会提醒` };
  if (x.kind === "todo") return { ...base, key: `t${x.todo_id}`, text: x.text ?? "", sub: x.due ? leftText(x.due, today) : "" };
  return { ...base, key: `d${x.deadline_id}`, text: `${x.text ?? ""}${/届满|到期|开庭|日$/.test(x.text ?? "") ? "" : "届满"}`, sub: [x.due ? leftText(x.due, today) : "日期还没定", x.confirm_state === "ok" ? "已由两人确认" : x.confirm_state === "pending" ? "等第二人核对" : x.confirm_state === "mismatch" ? "两人填的不一致" : ""].filter(Boolean).join(" · ") };
}

/** 还剩几天、三天内要变色：首页一行和任务页同一口径。 */
const SOON_DAYS = 3;
const NEAR_DAYS = 7;
function withLeft(r: InboxRow, today: string): InboxRow {
  if (!r.due) return r;
  const days = Math.round((Date.parse(`${r.due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { ...r, left: leftText(r.due, today), soon: !r.overdue && days >= 0 && days <= SOON_DAYS, near: days <= NEAR_DAYS };
}

/** 同一事项、同一最后时点的几项程序性事项并成一行，不把“待我决定”占满。 */
function mergeProcedural(list: readonly InboxDecide[]): InboxDecide[] {
  const out: InboxDecide[] = [];
  const at = new Map<string, { i: number; names: string[] }>();
  for (const x of list) {
    const k = `${x.matter_id}|${x.need}|${x.due}`;
    const g = x.kind === "procedural" ? at.get(k) : undefined;
    if (g) {
      g.names.push(x.text ?? "");
      const { issue_id: _one, ...rest } = out[g.i]!;
      out[g.i] = { ...rest, text: g.names.length > 2 ? `${g.names.slice(0, 2).join("、")}等 ${g.names.length} 项` : g.names.join("、") };
      continue;
    }
    if (x.kind === "procedural") at.set(k, { i: out.length, names: [x.text ?? ""] });
    out.push(x);
  }
  return out;
}

export function inboxGroups(v: HomeInbox, o: { todayOnly?: boolean } = {}, now = Date.now()): InboxGroup[] {
  const keep = (due: string | null): boolean => !o.todayOnly || (due !== null && due <= v.today);
  return [
    { id: "drafts" as const, title: "待我看的稿子", rows: o.todayOnly ? [] : v.drafts.map((d) => ({ key: d.artifact_version_id, matter: d.matter_title, text: `${stem(d.filename)}${d.about && !d.filename.includes(d.about) ? ` · ${d.about}` : ""} 第 ${d.version} 版`, sub: draftText(d, now), to: `/doc/${d.artifact_version_id}`, due: null, overdue: false, fresh: !d.opened || !!d.fresh })) },
    { id: "decide" as const, title: "待我决定", rows: mergeProcedural(v.decide.filter((x) => keep(x.due))).map((x) => withLeft(decideRow(x, v.today, now), v.today)) },
    {
      id: "unsigned" as const,
      title: "看过还没签发",
      // 期限已经在下面单独一行，这里只在补充里说，不当成这一行自己的日子
      rows: o.todayOnly ? [] : (v.unsigned ?? []).map((d): InboxRow => ({ key: `u${d.artifact_version_id}`, matter: d.matter_title, text: `${stem(d.filename)}${d.about && !d.filename.includes(d.about) ? ` · ${d.about}` : ""} 第 ${d.version} 版`, sub: d.due ? `${d.due_name ?? "期限"}${leftText(d.due, v.today)}` : agoText(d.created_at, now), to: `/signoff/${d.artifact_version_id}`, due: null, overdue: false, fresh: false })),
    },
    { id: "dates" as const, title: "期限与待办", rows: v.dates.filter((x) => keep(x.due)).map((x) => withLeft(dateRow(x, v.today), v.today)) },
  ].filter((g) => g.rows.length > 0);
}
export const inboxCount = (v: HomeInbox): number => inboxGroups(v).reduce((n, g) => n + g.rows.length, 0);


/** 首页那一行先说最急的：已过期 → 今天到期 → 最近的日期 → 待决定 → 待看的稿子。 */
export function inboxTop(v: HomeInbox, now = Date.now()): { count: number; overdue: number; today: number; row: InboxRow } | null {
  const rows = inboxGroups(v, {}, now).flatMap((g) => g.rows);
  if (rows.length === 0) return null;
  const dated = rows.filter((r) => r.due !== null).sort((a, b) => a.due!.localeCompare(b.due!));
  const overdue = dated.filter((r) => r.overdue || r.due! < v.today).length;
  const today = dated.filter((r) => r.due === v.today).length;
  const order = inboxGroups(v, {}, now);
  const row = dated[0] ?? order.find((g) => g.id === "decide")?.rows[0] ?? rows[0]!;
  return { count: rows.length, overdue, today, row };
}
