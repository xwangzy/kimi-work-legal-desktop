/**
 * 律师在一份文书上先后说过的话（V57 第九轮界面评审：律师先在文书页叫把五日改成七日，后来在任务页追问别的，复核人只看得到当初
 * 答提问时选的“5 日内”，两轮都把“七日”报成必须改；改稿的助手知道律师改过主意，白跑一轮）。
 *
 * 文书页上叫改的、另一条追问里说的、这条追问链上说的，放在一起按时间排，写明什么时候、在哪里说的，最后一条是这一次说的，后说的为准。
 * 原来只列别处说的、又写着“以这里为准”，先说的反而盖过了这一次说的（架构第十八轮 N2）。只收办成了的。
 */
import { cnToInt } from "../tools/tools/cn-numerals.ts";
import type { KernelDb } from "../db.ts";
import { chainRoot } from "./artifact-lineage.ts";
import type { WorkRecord } from "./work-records.ts";

export interface SaidOnce {
  at: string;
  text: string;
  where: "文书页上说的" | "另一条追问里说的" | "之前追问时说的" | "之前追问时说的，那一次没有全部做完" | "这一次说的";
}
/** 一封函改了二十几轮，“从五日改成七日”是头几轮说的：只留 12 条，后面每一轮又拿最早的回答说它写错了（V57 第十二轮界面评审该改 1）。 */
const MAX = 40;
/** 没有办成的：停掉的、失败的、过期的 */
const NOT_DONE = new Set(["cancelled", "failed", "expired", "timed_out"]);
const goalOf = (raw: string | null): { goal: string; followUp: boolean } => {
  try {
    const s = JSON.parse(raw ?? "{}") as { goal?: unknown; followup_of?: unknown };
    return { goal: typeof s.goal === "string" ? s.goal.trim().slice(0, 600) : "", followUp: typeof s.followup_of === "string" };
  } catch {
    return { goal: "", followUp: false };
  }
};
/** records：request.add 与 request.status 两种工作记录，要先过“这条记录作不作数”那道检查（work-records.ts 的 listRecords）。 */
export function saidInOrder(db: KernelDb, matterId: string, runId: string, chain: readonly string[], records: readonly WorkRecord[]): SaidOnce[] {
  const root = chainRoot(db, runId);
  const now = db.get<{ created_at: string }>(`SELECT created_at FROM runs WHERE run_id = ?`, [runId])?.created_at ?? "9999";
  const out: SaidOnce[] = [];
  for (const r of db.all<{ run_id: string; created_at: string; status: string; input_snapshot: string | null }>(`SELECT run_id, created_at, status, input_snapshot FROM runs WHERE matter_id = ? AND created_at <= ?`, [matterId, now])) {
    const { goal, followUp } = goalOf(r.input_snapshot);
    if (!goal || !followUp || chainRoot(db, r.run_id) !== root) continue;
    if (r.run_id === runId) out.push({ at: "9999", text: goal, where: "这一次说的" });
    // 停掉、没办成的一轮，稿子没有照它改；“部分完成”的话算他说过，写明那一次没有全部做完
    else if (chain.includes(r.run_id) && !NOT_DONE.has(r.status)) out.push({ at: r.created_at, text: goal, where: r.status === "partial" ? "之前追问时说的，那一次没有全部做完" : "之前追问时说的" });
    else if (r.status === "succeeded") out.push({ at: r.created_at, text: goal, where: "另一条追问里说的" });
  }
  // 文书页上叫 AI 改的，照办了的
  const mine = new Set(db.all<{ id: string }>(`SELECT artifact_version_id AS id FROM artifact_versions WHERE matter_id = ? AND lineage LIKE ?`, [matterId, `run:${root}|%`]).map((x) => x.id));
  // 按最后一次的状态算：办完又重新打开、改成不采纳的，不算照办了（架构第十九轮 S2）
  const status = new Map<string, unknown>();
  for (const r of [...records].filter((r) => r.kind === "request.status").sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq)) status.set(r.subject_id, r.body?.status);
  const done = new Set([...status].filter(([, s]) => s === "done").map(([id]) => id));
  for (const r of records) {
    const b = r.body as { source?: unknown; artifact_version_id?: unknown; text?: unknown };
    if (r.kind !== "request.add" || r.at >= now || b?.source !== "member" || !mine.has(String(b.artifact_version_id)) || !done.has(r.subject_id)) continue;
    if (typeof b.text === "string" && b.text.trim()) out.push({ at: r.at, text: b.text.trim().slice(0, 600), where: "文书页上说的" });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX);
}
const FMT = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export const saidLines = (list: readonly SaidOnce[]): string => list.map((x, i) => `${i + 1}.（${x.where === "这一次说的" ? "" : `${FMT.format(new Date(x.at))} `}${x.where}）${x.text}`).join("\n");
/** 别处说过的才要另外交代；只在这条追问链上说的，委托原话里已经有了。 */
export const saidElsewhere = (list: readonly SaidOnce[]): boolean => list.some((x) => x.where === "文书页上说的" || x.where === "另一条追问里说的");

/**
 * 后来说的把先前的哪个数改了（V57 产品负责人第五轮：先答“10日内”，追问改成七日，函改对了，逐条核对交代的那一道仍拿“10日内”说“没改好”，
 * 意见里还叫人改回十日）。先前那句留在本案指示里没有错，错在核对时不知道后来又说过。
 */
const DIGITS = "\\d零〇一二两三四五六七八九十百千万";
const NUM = "(?:\\d[\\d,，]*(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千]+)";
const QTY = `(?:[百千万]分之${NUM}|${NUM}\\s*(?:个?工作日|个月|[日天月年周元倍份次人名]|万元?|%|％|‰))`;
const RATIO: Record<string, number> = { 百: 1, 千: 10, 万: 100 };
const numOf = (t: string): number | null => (/\d/.test(t) ? Number(t.replace(/[,，]/g, "")) : cnToInt(t.replace(/两/g, "二").replace(/〇/g, "零")));
const pct = (n: number, per: number): string => `${Number((n / per).toFixed(6))}%`;
/** “十日、10 天、10日”“千分之三、0.3%”记成同一个样子。认不出的返回空。 */
function norm(q: string): string {
  const r = new RegExp(`^([百千万])分之(${NUM})$`).exec(q);
  const m = r ?? new RegExp(`^(${NUM})\\s*(.+)$`).exec(q);
  const n = m ? numOf(r ? m[2]! : m[1]!) : null;
  if (!m || n === null || Number.isNaN(n)) return "";
  if (r) return pct(n, RATIO[m[1]!]!);
  if (/^[%％‰]$/.test(m[2]!)) return pct(n, m[2] === "‰" ? 10 : 1);
  return `${n}${m[2]!.replace("天", "日").replace(/^个?工作日$/, "工作日").replace(/^万元?$/, "万元")}`;
}
const unitOf = (q: string): string => q.replace(/^[\d.]+/, "");
const quantities = (t: string): Set<string> => new Set([...t.matchAll(new RegExp(QTY, "g"))].map((m) => norm(m[0])).filter(Boolean));

export interface Change {
  /** 原来的数；律师只说“放宽到二十日”、没说原来是多少的为空 */
  from: string;
  to: string;
  /** 律师说这件事的那一小句 */
  said: string;
}
const TURN = "(?:改|换|调|变|放宽|缩短|延长|提高|降低|减少|增加|压缩|宽限|加|减|降|提)";
const GAP = `[^，,。；;\\n${DIGITS}]`;
const FROM_TO = new RegExp(`(${QTY})[^，,。；;\\n]{0,8}?${TURN}${GAP}{0,4}?(?:成|为|到|至|作)${GAP}{0,4}(${QTY})`, "g");
const NOT_BUT = new RegExp(`(?:不是|不要|别写|不写|不用)${GAP}{0,4}(${QTY})[^，,。；;\\n]{0,4}[，,]?\\s*(?:而是|是|要|写|改)${GAP}{0,4}(${QTY})`, "g");
const TOO = new RegExp(`(${QTY})${GAP}{0,2}太(?:短|长|高|低|多|少|紧|松)了?[，,。；;]?\\s*(?:还是|就|请)?(?:给|要|写|按|定|用|改|放|算)${GAP}{0,3}(${QTY})`, "g");
/** “写回十日”“再改回十日”：改回先前那个数 */
const BACK = new RegExp(`(?:写|改|调|换|恢复|退|变|定|用)回${GAP}{0,6}(${QTY})`, "g");
/** “期限放宽到二十日”：只说了要多少 */
const TO_ONLY = new RegExp(`${TURN}${GAP}{0,4}?(?:成|为|到|至)${GAP}{0,2}(${QTY})`, "g");

/** 日期不是数量：“开庭改到3月1日”不能认成改成了三个月 */
const DATE = new RegExp(`(?:\\d{4}\\s*年\\s*)?${NUM}\\s*月\\s*${NUM}\\s*[日号]|\\d{4}\\s*年(?:\\s*\\d{1,2}\\s*月)?`, "g");

/** 一段话里说了哪些改动，连同改动以外又提到的数。 */
function readTurn(text: string): { turns: (Change & { back?: boolean })[]; loose: Set<string> } {
  const turns: (Change & { back?: boolean })[] = [];
  let rest = text.replace(DATE, (m) => " ".repeat(m.length));
  const clause = (i: number, len: number): string => {
    const left = Math.max(...["，", "。", "；", "\n", "：", ","].map((c) => text.lastIndexOf(c, i))) + 1;
    const right = /[，。；\n]/.exec(text.slice(i + len));
    return text.slice(left, i + len + (right ? right.index : 40)).trim().slice(0, 120);
  };
  for (const [re, back] of [[FROM_TO], [NOT_BUT], [TOO], [BACK, true], [TO_ONLY]] as const)
    for (const m of [...rest.matchAll(re)]) {
      const [from, to] = m[2] === undefined ? ["", norm(m[1]!)] : [norm(m[1]!), norm(m[2])];
      // 认过的那一截抹掉，后面几种说法不再认一遍
      rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length);
      if (to && from !== to) turns.push({ from, to, said: clause(m.index, m[0].length), ...(back ? { back } : {}) });
    }
  const loose = [...rest.matchAll(new RegExp(QTY, "g"))].filter((m) => !/(?:原来|原先|之前|本来|早先|先前|当初|别再|不再|不要|不用|不是|别)[^，。；\n]{0,6}$/.test(rest.slice(0, m.index)));
  return { turns, loose: new Set(loose.map((m) => norm(m[0])).filter(Boolean)) };
}
/** 追问里把哪个数改成了哪个数：“还款期限从十日改成七日”。 */
export const changesIn = (text: string): Change[] => readTurn(text).turns.filter((c) => c.from).map(({ from, to, said }) => ({ from, to, said }));
/**
 * 先后几次连起来看，每个旧数最后成了什么：十日改成七日，又从七日改成十五日，十日也是改成十五日；改回去的不算改过。
 * 后来又提到旧数、说不清是不是改回来了的，不再当“改掉了”：宁可多列一条让律师看，不把真漏掉的悄悄放过（产品负责人第五轮复看）。
 */
export function changesOver(texts: readonly string[]): Change[] {
  const now = new Map<string, Change>();
  let open: Change[] = [];
  const set = (c: Change): void => {
    for (const [from, was] of now) if (was.to === c.from) now.set(from, { ...c, from });
    now.set(c.from, c);
    now.delete(c.to);
  };
  for (const t of texts) {
    const { turns, loose } = readTurn(t);
    for (const c of turns) {
      const unit = unitOf(c.to);
      if (c.from) set({ from: c.from, to: c.to, said: c.said });
      else if (c.back) {
        // 改回十日：先前改成的那个数成了旧数
        const was = [...new Set([...now.values()].filter((x) => x.from === c.to).map((x) => x.to))];
        for (const from of was) set({ from, to: c.to, said: c.said });
        now.delete(c.to);
        open = open.filter((x) => unitOf(x.to) !== unit);
        if (was.length === 0) open.push({ from: "", to: c.to, said: c.said });
      } else {
        // 只说要多少：同一种单位改过的，都成了这个数；没改过的记下来，不知道原来是多少
        const same = [...now.values()].filter((x) => unitOf(x.to) === unit && x.to !== c.to);
        for (const x of same) now.set(x.from, { from: x.from, to: c.to, said: c.said });
        for (const from of new Set(same.map((x) => x.to))) now.set(from, { from, to: c.to, said: c.said });
        now.delete(c.to);
        open = open.filter((x) => unitOf(x.to) !== unit);
        if (same.length === 0) open.push({ from: "", to: c.to, said: c.said });
      }
    }
    for (const q of loose) now.delete(q);
  }
  return [...now.values(), ...open];
}

/** 这句交代说的还是改以前的数。 */
export const outdatedBy = (text: string, changes: readonly Change[]): Change | null => {
  const q = quantities(text);
  return changes.find((c) => c.from !== "" && q.has(c.from) && !q.has(c.to)) ?? null;
};
/** 这条意见是叫人把律师刚改的数再改回去：改法里要写成的是旧数，说到的现状是新数。 */
export function undoesChange(f: { problem: string; fix: string }, changes: readonly Change[]): Change | null {
  if (changes.length === 0) return null;
  const into = quantities([...f.fix.matchAll(/(?:改(?:为|成|回|作|到)|恢复(?:为|成)?|统一(?:为|成|到)?|写(?:为|成|明))[^，。；\n]{0,40}/g)].map((m) => m[0]).join("\n"));
  const all = quantities(`${f.problem}\n${f.fix}`);
  return changes.find((c) => all.has(c.to) && (c.from ? into.has(c.from) : [...into].some((q) => q !== c.to && unitOf(q) === unitOf(c.to)))) ?? null;
}
/** 说的只是律师改掉的那个数，没有夹着别的事（“改为10日，并补上逾期利息”就夹着）。 */
export function onlyThatNumber(text: string, c: Change): boolean {
  const parts = text.split(/[；;。\n，,、]|并且|以及|同时|并(?=[补写加删注改列说])/).map((x) => x.trim()).filter((x) => /[\u4e00-\u9fff]/.test(x));
  return parts.length > 0 && parts.every((x) => [...quantities(x)].some((q) => q === c.from || q === c.to));
}

/** 先前的交代后面注上后来改成了什么；在那之后才交代的不动。 */
export function withLater<T extends { text: string; when?: string }>(orders: readonly T[], said: readonly SaidOnce[]): T[] {
  return orders.map((o) => {
    const c = outdatedBy(o.text, changesOver(said.filter((l) => !o.when || l.at > o.when).map((l) => l.text)));
    return c ? { ...o, text: `${o.text}（律师后来改了：“${c.said}”。以后来说的为准）` } : o;
  });
}

/** 给每道小核对的一段说明：律师后来又说过什么（主复核早就看得到，小核对原来只拿着最初的交代）。 */
export function laterNote(said: readonly SaidOnce[]): string {
  if (said.length === 0) return "";
  return [
    "律师看过上一稿以后又说过，按先后：",
    ...said.slice(-6).map((l, i) => `${i + 1}. “${l.text}”`),
    "和更早的交代、本案指示、委托原话对不上的，以后来说的为准：早先那句已经改了，不再是律师的要求，不要拿它说成果写错，也不要叫人改回去。",
  ].join("\n");
}

/** 叫人把律师刚改的数改回去的意见：依据就是他早先那句交代的，不列；有别的理由（法律规定的最短期限）的，不叫助手改，请律师定。 */
export function respectChanges<T extends { problem: string; fix: string; must: boolean; basis?: string }>(list: readonly T[], changes: readonly Change[], yours: Partial<T>): { kept: T[]; dropped: string[] } {
  const dropped: string[] = [];
  const kept = list.flatMap((f): T[] => {
    const c = undoesChange(f, changes);
    if (!c) return [f];
    const his = c.from !== "" && /律师[^。；]{0,12}(?:交代|要求|指示|说|定|写)|本案指示|委托/.test(`${f.problem}${f.basis ?? ""}`);
    // 除了那个数还说着别的事的，照列照改，只写明那个数不用改回去
    if (his && !onlyThatNumber(f.fix, c)) return [{ ...f, problem: `（你后来说过“${c.said}”，这个数以后来说的为准，不用改回去；别的照看）${f.problem}` }];
    if (his) return dropped.push(`${f.problem.slice(0, 160)}（你后来改了：“${c.said}”）`), [];
    return [{ ...f, ...yours, must: false, problem: `（这个数是你后来改的，要不要改回去由你定）${f.problem}` }];
  });
  return { kept, dropped };
}
