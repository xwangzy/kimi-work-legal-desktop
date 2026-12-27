/**
 * 技能用过之后补的要求（V56 D-522）：同一个技能做了几次，律师每次都要再补一句同样的话，说明这句话该写进技能里。
 *
 * 只用这里的确定性规则挑，不问模型；原话只在本机读，列给本人看：
 * - 看两处：在同一条追问链上接着说的话，和在稿子上提的意见（同事提的、对方批注里带进来的不算）。
 * - 至少两次不同的任务里都补过才提示；带案情的、提问的、太短的、指着某一条某一页说的不列。
 * - 并进技能之后，或本人说了“不用”之后，只看此后新补的。
 * 并进技能由本人在编辑框里改好再保存；要让 AI 帮着并的，走 learned.revise_method，那里对整段文字再核一遍案情。
 */
import { parseJson, type KernelDb } from "../db.ts";
import { chainRoot } from "./artifact-lineage.ts";
import { isolation } from "./isolation.ts";
import { assertGeneral, listLearned, type LearnedDeps } from "./learned.ts";

export interface SkillAsk {
  text: string;
  /** 意思相近的话在几次任务里说过 */
  tasks: number;
  at: string;
  matter_title: string;
  /** 是写法要求，话里又带着“对方、客户、三天”：可能只是那一件案子的事，界面不替律师勾上 */
  unsure?: boolean;
}
export interface SkillHint {
  target: string;
  kind: "mine" | "builtin";
  title: string;
  /** 这段时间里用它做完几次任务，其中几次之后又补了要求 */
  runs: number;
  corrected: number;
  asks: SkillAsk[];
  /** 带具体案情、没有列出来的条数 */
  specific: number;
}

const MIN_TASKS = 2;
const MAX_ASKS = 8;
/** 指着这份稿子的某一处说的，换个案子用不上。 */
const LOCAL = /第\s*[一二三四五六七八九十百零〇\d]+\s*[条款项段页行章节稿版份次]|[这那该此上下]\s*[一两几]?\s*[条段页句处份个版]|刚才|上面|下面|\d{4}\s*年|\d+\s*月\s*\d+\s*日/;
export const ASKING = /[？?]\s*$|^(为什么|怎么|是否|有没有|能不能|可不可以|请问|什么)|(?:吗|呢|多少|多久|几成|什么|怎么办|行不行)\s*$|吗[，,]/;
/** 讲的是这件案子里发生的事、谁说了什么、底线多少（V56 第十轮界面评审 U9：“客户说8月底对方报修过一台……”被当成以后每次都要的要求）。 */
const STORY = /(?:客户|对方|当事人|法官|老板|他|她|他们|我们)(?:说|讲|提|回|报|去|派|认|答应|承诺|没|已经|还)|底线|心里有数|[\d一二三四五六七八九十]+\s*(?:月|号|日|天|万|元|台|件|份|人)|月[初中底]|昨天|今天|上周|去年|今年/;
/** 带着具体日子、数目、底线：不论怎么说，都是这件案子的事 */
const CASE_FACT = /底线|心里有数|\d+\s*(?:月|号|日|天|万|元|台)|[一二三四五六七八九十]+\s*(?:月(?!内)|号|日(?!内)|万|元|台)|月[初中底]|昨天|今天|上周|去年|今年|(?:客户|对方|当事人|法官|老板|他|她|他们)(?:说(?!了什么|过的|的)|讲|答应|承诺)/;
/**
 * 说怎么写、怎么排、写到什么程度：“先写对方已经认可的，再写有争议的”“每个问题给一份备选条款”（第十四轮技术评审建议 1：见到“对方已经”“一份”就当成讲案情，说多少次都不列）。
 * 这样的话里又带着“对方、客户、三天”的，拿不准，列出来、不替律师勾上。
 */
const HOW_TO = /先(?:写|核对|看|列|说|讲)|再写|写(?:明|清|到|全|在)|逐(?:条|项|份|一)|每(?:个|件|份|一|处|项|段|行)|单(?:独)?列|列(?:给|出|成|在)|放(?:在|到)?(?:最)?前|备选|不要(?:用|写|提|引|出现)|不能漏|都要(?:回应|写|列|核)|分成|附(?:一份|上)|以内/;
/** 说的是写法、格式、做事的次序：只说过一次，也可能以后都要 */
const STYLE = /语气|口气|篇幅|字数|简短|精简|格式|标题|编号|字体|字号|表格|排版|用词|措辞|称呼|引用|法条|案号|附件|清单|开头|结尾|落款|日期写|金额写|大写|每次|以后|都要|一律|统一|先[^，。]{2,20}再|逐[条项]|不要写|不写|写明|写清|列(?:出|明|成)/;
const norm = (s: string): string => s.replace(/[\s，。、；：！,.;:!“”"'（）()]/g, "");
const grams = (s: string): Set<string> => {
  const t = [...norm(s)];
  return new Set(t.slice(1).map((c, i) => t[i]! + c));
};
/** 一句话是哪一种：case 那一件案子的事；style 写法要求；unsure 写法要求里带着“对方、三天”；maybe 看不出，几件任务里都说过才列。 */
export function askKind(text: string): "case" | "style" | "unsure" | "maybe" {
  if (LOCAL.test(text) || CASE_FACT.test(text) || /〔[^〕]*〕/.test(text)) return "case";
  if (STORY.test(text)) return HOW_TO.test(text) ? "unsure" : "case";
  return STYLE.test(text) || HOW_TO.test(text) ? "style" : "maybe";
}
/** 两句话像不像同一个要求：相邻两字重合过半（按短的那句算）。 */
export function alike(a: string, b: string): boolean {
  const [x, y] = [grams(a), grams(b)];
  const small = Math.min(x.size, y.size);
  if (small < 3) return norm(a) === norm(b);
  let n = 0;
  for (const g of x) if (y.has(g)) n++;
  return n / small >= 0.5;
}
/** 一段话拆成一条条要求：按行、按句号分号拆，去掉开头的序号与客套。 */
export function asksOf(text: string): string[] {
  return text
    .split(/[\n。；;！!]+/)
    .map((s) => s.replace(/^\s*(?:[-*·•]|\d+[.、)）]|[（(]\d+[)）])\s*/, "").replace(/^(请|麻烦|另外|还有|然后|再)[，,\s]*/, "").trim())
    .filter((s) => [...norm(s)].length >= 6 && [...s].length <= 200);
}

interface Said {
  root: string;
  text: string;
  at: string;
}

const parse = (s: string | null): any => parseJson<any>(s, null) ?? {};

export function markSeen(db: KernelDb, tenantId: string, userId: string, target: string, at = new Date().toISOString()): void {
  db.run(`INSERT INTO skill_tuning (tenant_id, user_id, target, seen_at) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET seen_at = excluded.seen_at`, [tenantId, userId, target, at]);
}

export function skillHints(d: LearnedDeps, userId: string, titleOf: (skill: string) => string | null): SkillHint[] {
  const seen = new Map(d.db.all<{ t: string; s: string }>(`SELECT target AS t, seen_at AS s FROM skill_tuning WHERE tenant_id = ? AND user_id = ?`, [d.tenantId, userId]).map((r) => [r.t, r.s]));
  const own = new Map(listLearned(d, userId, { kind: "method", statuses: ["active"] }).map((m) => [m.item_id, m]));
  const rows = d.db.all<{ run_id: string; matter_id: string; title: string; input_snapshot: string | null; status: string; created_at: string }>(
    `SELECT r.run_id, r.matter_id, m.title, r.input_snapshot, r.status, r.created_at FROM runs r
       JOIN matters m ON m.matter_id = r.matter_id AND m.lifecycle <> 'purged'
       JOIN open_matter_members mm ON mm.matter_id = r.matter_id AND mm.user_id = r.created_by AND mm.removed_at IS NULL
      WHERE r.tenant_id = ? AND r.created_by = ? AND r.scenario = 'a1.agent_task' ORDER BY r.created_at DESC LIMIT 600`,
    [d.tenantId, userId],
  );
  // 隔离的事项一律不看：从里面学来的话不该带到外面
  const walled = new Map<string, boolean>();
  const open = (mid: string): boolean => {
    if (!walled.has(mid)) walled.set(mid, isolation(d.db, mid) !== null);
    return !walled.get(mid);
  };
  const roots = new Map<string, { target: string; matter_id: string; title: string; at: string }>();
  const said: Said[] = [];
  for (const r of rows) {
    if (!open(r.matter_id)) continue;
    const snap = parse(r.input_snapshot);
    if (typeof snap.followup_of === "string") {
      // 按复核意见改、停下后接着做的，任务说明是产品写的，不是律师的要求
      if (snap.review_apply || snap.resume || typeof snap.goal !== "string") continue;
      said.push({ root: chainRoot(d.db, r.run_id), text: snap.goal, at: r.created_at });
      continue;
    }
    if (!["succeeded", "partial"].includes(r.status)) continue;
    const mid = snap.learned?.method_id;
    const target = typeof mid === "string" && mid ? (own.has(mid) ? mid : null) : typeof snap.skill === "string" && snap.skill ? `skill:${snap.skill}` : null;
    if (target) roots.set(r.run_id, { target, matter_id: r.matter_id, title: r.title, at: r.created_at });
  }
  if (roots.size === 0) return [];
  for (const q of d.db.all<{ matter_id: string; at: string; source: string; text: string; run_id: string }>(
    `SELECT q.matter_id, q.at, q.source, q.text, a.run_id FROM revision_requests q JOIN artifact_versions a ON a.artifact_version_id = q.artifact_version_id
      WHERE q.tenant_id = ? AND q.entered_by = ? AND a.run_id IS NOT NULL AND q.text IS NOT NULL ORDER BY q.at DESC LIMIT 600`,
    [d.tenantId, userId],
  )) {
    if (q.source !== "external" && q.source !== "reviewer" && open(q.matter_id)) said.push({ root: chainRoot(d.db, q.run_id), text: q.text, at: q.at });
  }

  const byTarget = new Map<string, { runs: Set<string>; corrected: Set<string>; list: Said[] }>();
  const since = (target: string): string => [seen.get(target) ?? "", own.get(target)?.updated_at ?? ""].sort().at(-1)!;
  for (const [id, r] of roots) {
    if (r.at <= since(r.target)) continue;
    const t = byTarget.get(r.target) ?? { runs: new Set(), corrected: new Set(), list: [] };
    t.runs.add(id);
    byTarget.set(r.target, t);
  }
  for (const s of said) {
    const r = roots.get(s.root);
    const t = r && byTarget.get(r.target);
    if (!t || !t.runs.has(s.root)) continue;
    t.corrected.add(s.root);
    t.list.push(s);
  }

  const general = new Map<string, boolean>();
  const ok = (text: string): boolean => {
    if (!general.has(text)) {
      try {
        assertGeneral(d, userId, text, "这句话");
        general.set(text, askKind(text) !== "case");
      } catch {
        general.set(text, false);
      }
    }
    return general.get(text)!;
  };
  const out: SkillHint[] = [];
  for (const [target, t] of byTarget) {
    const mine = own.get(target);
    const title = mine ? String(mine.body.title) : titleOf(target.slice("skill:".length));
    if (!title || t.corrected.size < MIN_TASKS) continue;
    const groups: { text: string; at: string; matter: string; tasks: Set<string> }[] = [];
    let specific = 0;
    for (const s of t.list.sort((a, b) => b.at.localeCompare(a.at))) {
      for (const text of asksOf(s.text)) {
        if (ASKING.test(text)) continue;
        if (!ok(text)) {
          specific++;
          continue;
        }
        const g = groups.find((x) => alike(x.text, text));
        if (g) g.tasks.add(s.root);
        else groups.push({ text, at: s.at, matter: s.root, tasks: new Set([s.root]) });
      }
    }
    // 写进技能的步骤里已经有的不再提
    const have = mine ? [...mine.body.steps.map((x: { text: string }) => x.text), ...mine.body.checks] : [];
    // 只在一件任务里说过、又看不出说的是写法的，多半是那一件案子的事（“保证金先抵违约金”），别带到别的客户那里
    const fits = groups.filter((g) => g.tasks.size > 1 || askKind(g.text) !== "maybe");
    specific += groups.length - fits.length;
    const asks = fits.filter((g) => !have.some((h) => alike(h, g.text)));
    if (new Set(asks.flatMap((g) => [...g.tasks])).size < MIN_TASKS) continue;
    asks.sort((a, b) => b.tasks.size - a.tasks.size || b.at.localeCompare(a.at));
    out.push({ target, kind: mine ? "mine" : "builtin", title, runs: t.runs.size, corrected: t.corrected.size, asks: asks.slice(0, MAX_ASKS).map((g) => ({ text: g.text, tasks: g.tasks.size, at: g.at, matter_title: roots.get(g.matter)!.title, ...(askKind(g.text) === "unsure" ? { unsure: true } : {}) })), specific });
  }
  return out.sort((a, b) => b.corrected - a.corrected || a.title.localeCompare(b.title));
}
