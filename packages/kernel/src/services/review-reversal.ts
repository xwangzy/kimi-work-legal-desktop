/**
 * 前后两轮复核对同一句话提相反的意见（V56 第九轮界面评审 T9）：第一轮叫补强，改了；下一轮说写过头、叫收窄；再下一轮又叫补强。
 * 律师不知道听哪条，助手照着来回改。两道：复核前把前几轮的意见交给复核人；复核后逐句比，相反的合成一条，写清两种说法，由律师定。
 */
import type { KernelDb } from "../db.ts";
import type { ReviewFinding, ReviewItem } from "./independent-review.ts";
import { heldIn } from "./rewrite-check.ts";
import { matterTexts, pickedIds, removedAfterUse } from "./run-materials.ts";

export type EarlierItem = Pick<ReviewItem, "where" | "problem" | "fix">;

/** 同一份稿子前几轮的复核意见（代号形态），近的在前。 */
export function earlierReviews(db: KernelDb, runIds: readonly string[]): EarlierItem[] {
  const out: EarlierItem[] = [];
  const seen = new Set<string>();
  for (const rid of runIds)
    for (const e of db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type IN ('review.completed','review.followup') ORDER BY event_id DESC`, [rid])) {
      let p: { items?: unknown; open_items?: unknown };
      try {
        p = JSON.parse(e.payload) ?? {};
      } catch {
        continue;
      }
      for (const i of [p.items, p.open_items].flatMap((x) => (Array.isArray(x) ? (x as EarlierItem[]) : []))) {
        const key = `${i.where}|${i.problem}`;
        if (typeof i.problem !== "string" || typeof i.fix !== "string" || seen.has(key)) continue;
        seen.add(key);
        out.push({ where: String(i.where ?? ""), problem: i.problem, fix: i.fix });
      }
    }
  return out;
}

const stemOf = (f: string): string => f.replace(/\.[A-Za-z0-9]{2,5}$/, "").trim();
const flat = (t: string): string => t.replace(/[\s，。；：、,.;:！？!?（）()“”"'‘’]/g, "");
/** 意见里有没有点名这份材料、或引了它的原话。text：材料文字（真名）；known：别的可读材料里也有的话不算。 */
function leansOn(i: EarlierItem, m: { stems: readonly string[]; text: string }, known: string): boolean {
  const said = `${i.where}\n${i.problem}\n${i.fix}`;
  if (m.stems.some((s) => s.length >= 2 && said.includes(`《${s.slice(0, 40)}`))) return true;
  return [...said.matchAll(/“([^”]{8,300})”/g)].some((q) => {
    const x = flat(q[1]!.replace(/…+$/, ""));
    return x.length >= 6 && m.text.includes(x) && !known.includes(x);
  });
}

/**
 * 交给复核人的前几轮意见（代号形态，D-655）。系统核对写进意见的是材料原句（真名），所以先逐条换成代号；另外两类不带：
 * - 那一轮用过的材料后来从事项里移除了：原文已删，认不出哪句是它的，整轮不带；
 * - 点名或引了这次没勾选的材料。
 */
export function earlierToSend(db: KernelDb, at: { matterId: string; runId: string }, runIds: readonly string[], tok: (t: string[]) => string[]): EarlierItem[] {
  const docs = db.all<{ id: string; filename: string; gone: string | null }>(`SELECT document_version_id AS id, filename, quarantined_at AS gone FROM document_versions WHERE matter_id = ?`, [at.matterId]);
  const stale = new Set(removedAfterUse(db, at.matterId, runIds).map((r) => r.runId));
  let items = earlierReviews(db, runIds.filter((rid) => !stale.has(rid)));
  const picked = pickedIds(db, at.runId);
  const shut = picked ? docs.filter((d) => !d.gone && !picked.has(d.id)) : [];
  if (items.length > 0 && shut.length > 0) {
    const live = new Map(matterTexts(db, at.matterId).map((m) => [m.id, m.content]));
    const open = docs.filter((d) => !d.gone && picked!.has(d.id));
    const known = flat(open.map((d) => live.get(d.id) ?? "").join("\n"));
    const sent = tok(shut.map((d) => stemOf(d.filename)));
    const mats = shut.map((d, k) => ({ stems: open.some((o) => stemOf(o.filename) === stemOf(d.filename)) ? [] : [stemOf(d.filename), sent[k]!], text: flat(live.get(d.id) ?? "") }));
    items = items.filter((i) => !mats.some((m) => leansOn(i, m, known)));
  }
  const t = tok(items.flatMap((i) => [i.where, i.problem, i.fix]));
  return items.map((_, k) => ({ where: t[3 * k]!, problem: t[3 * k + 1]!, fix: t[3 * k + 2]! }));
}

/** 交给复核人的一段；没有时为空。 */
export function earlierBlock(items: readonly EarlierItem[], max = 5_000): string {
  const lines: string[] = [];
  let n = 0;
  for (const i of items) {
    const l = `- ${i.where}｜${i.problem.slice(0, 160)}｜改法：${i.fix.slice(0, 160)}`;
    if ((n += l.length) > max) break;
    lines.push(l);
  }
  return lines.join("\n");
}
export const EARLIER_RULE =
  "上面是同一份稿子前几轮复核提过、起草人已经处理过的意见。提意见前先对一遍：同一句话，不要再提方向相反的意见（上一轮叫补强、这一轮叫收窄，或者反过来）。确实认为上一轮改过了头，合成一条，写清两种写法各自的好处和风险，标“建议改”，写明由律师定。已经照着改好的，不要换个说法再提一遍。";

const MORE = /补强|补上|补入|补写|补充|补一句|补(?=[：:“])|加上|加入|增加|写回|恢复|改强|写足/;
const LESS = /收窄|限缩|删(?:除|去|掉)|去掉|拿掉|改轻|弱化|降为|改为中性|不(?:宜|要|应)写成|撤回/;
/** 这条意见是叫写足还是叫收住：看改法里先出现的那个词。 */
export function wayOf(fix: string): "more" | "less" | null {
  const [a, b] = [fix.search(MORE), fix.search(LESS)];
  if (a < 0 && b < 0) return null;
  return b < 0 || (a >= 0 && a < b) ? "more" : "less";
}
export const quotesOf = (i: { problem: string; fix: string }): string[] => [...`${i.problem}\n${i.fix}`.matchAll(/“([^”]{8,200})”/g)].map((m) => m[1]!);
/** 说的是不是同一句话：引的原话大半相同。 */
export const sameSpot = (a: readonly string[], b: readonly string[]): boolean => a.some((x) => b.some((y) => Math.max(heldIn(x, y), heldIn(y, x)) >= 0.6));

/** 这一条说得出硬伤（编的判例、查不到、和材料对不上、日期金额写错、条文失效）：上一轮怎么说都得改（第十三轮技术评审建议 3）。 */
export const HARD = /虚构|编造|杜撰|检索不到|查不到|查无|找不到|不存在|没有(?:出处|依据|来源)|无(?:出处|依据|来源)|(?:已|已经)(?:废止|失效)|(?:日期|金额|数额|数字|天数|条号|案号|年份)[^。；]{0,16}(?:错|不对|不符|不一致|有误|对不上)|(?:写|算|引|抄|记)错|与(?:材料|原文|合同|证据|条文)[^。；]{0,14}(?:不符|不一致|矛盾|相反)/;

/** 和前几轮相反的：不自动改，写清前后两种说法，由律师定。纯函数。 */
export function settleReversals(findings: readonly ReviewFinding[], earlier: readonly EarlierItem[]): ReviewFinding[] {
  return findings.map((f) => {
    if (f.machine_key) return f;
    const way = wayOf(f.fix), said = quotesOf(f);
    if (!way || said.length === 0 || HARD.test(f.problem)) return f;
    const was = earlier.find((e) => {
      const w = wayOf(e.fix);
      return w !== null && w !== way && sameSpot(said, quotesOf(e));
    });
    if (!was) return f;
    return { ...f, must: false, level: "should" as const, yours: true as const, problem: `（前后两轮复核意见相反，由你定）${f.problem}`, fix: `${f.fix}（上一轮的意见正好相反：${was.fix.slice(0, 160)}${was.fix.length > 160 ? "……" : ""} 系统不再来回改，用哪种写法由你定。）` };
  });
}
