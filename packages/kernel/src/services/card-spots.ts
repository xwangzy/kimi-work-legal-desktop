/**
 * 一条审查意见对着修订稿里的哪几处修改、每一处现在定成了什么（V57 架构第二十六轮）。
 *
 * 不拿整段文字猜。助手写成的那一版里，每一处修改（谁写的、改前、改后、在哪一段）先归给意见；定没定、怎么定的，
 * 看它现在还在不在、有没有取舍记录（工作副本里的 disposed，存成新版以后的 change.disposed）。两样都对不上的
 * 写“另改过”，不猜成接受或拒绝。纯计算，不读库。
 */
import { type BlockChange, type BlockView, pickByHint } from "@zr-legal/docx-engine";
import { isAiAuthor } from "./doc-page.ts";
import { statementOverlap } from "./review-cards.ts";

export interface SpotCard {
  id: string;
  /** 界面上怎么叫这一条 */
  name: string;
  /** 条款号、行名列名：同一句在几处时靠它分 */
  hint: string | null;
  missing: boolean;
  anchor: string;
  suggestion: string;
  /** 律师已经接受或改写时要写进去的字；没定的、拒绝的为空 */
  wanted: string;
  /** 接受的是“删除本条” */
  drop?: boolean;
  /** 助手没写、律师从工作台写进去的，写在哪几段（段落的固定编号） */
  placed?: readonly string[];
  /** 审查意见里的先后：几条缺失的条款插在同一段后面时照它排 */
  seq?: number;
}
export interface Disposal {
  block: string;
  action: "accept" | "reject";
  author: string;
  before: string;
  after: string;
  /** 在当前工作副本的取舍记录里排第几；已经存成新版的为空（不能从这里撤回） */
  item: number | null;
  /** 退回助手这一处，换成了律师自己的写法 */
  swapped?: string | undefined;
}
export interface Spot {
  state: "open" | "taken" | "kept" | "absent" | "changed";
  /** 修订稿里现在的写法（和首选条文不一样时才给） */
  now: string | null;
  block: string | null;
  /** 还没定的，在当前这一稿里的编号 */
  ids: { id: string; block: string }[];
  /** 已经定了的，取舍记录的序号 */
  items: number[];
  undo: boolean;
  /** 律师定的字已经在修订稿里（工作台写进去的，或者正好就是这几个字） */
  mine: boolean;
  /** 写着律师那些字的、还能单独撤掉的修改 */
  mineIds: string[];
  /** 本人在这一句上手改过 */
  hand: boolean;
  /** 对着同一处修改的别的意见 */
  along: string[];
  /** 原文在合同里对得上的几段；为缺失条款插进来的，是它前面那一段 */
  hits: Hit[];
  /** 为缺失条款加的那几段前面是哪一段 */
  after: string | null;
  /** 助手的修订稿里写了这一条 */
  written: boolean;
  /** 助手没写，律师写进去的那一段还在稿子里，字和他定的不一样 */
  stays: boolean;
  /** 这一句、这一段现在的字：标了“改了主意、稿子里还是原来定的”以后，看他有没有照提示改过 */
  text: string;
  /** 那几段现在的全文（去了空格） */
  whole: string;
}
export interface Hit {
  i: number;
  key: string;
  range: [number, number];
  line: string;
  /** 那一段原来的文字（助手的修改都不算） */
  ref: string;
}
interface Copy {
  blocks: readonly BlockView[];
  keys: readonly string[];
}

export const squash = (s: string): string => s.replace(/\s+/g, "");
interface Flat {
  s: string;
  at: number[];
}
function flatOf(text: string): Flat {
  const at: number[] = [];
  let s = "";
  for (let i = 0; i < text.length; i++) if (/\S/.test(text[i]!)) (s += text[i], at.push(i));
  return { s, at };
}
/** 不看空白，一段字在整段里的每一处起止。 */
function placesOf(f: Flat, needle: string): [number, number][] {
  const n = squash(needle);
  const out: [number, number][] = [];
  if (n) for (let k = f.s.indexOf(n); k >= 0; k = f.s.indexOf(n, k + n.length)) out.push([f.at[k]!, f.at[k + n.length - 1]! + 1]);
  return out;
}
export const placesIn = (text: string, needle: string): [number, number][] => placesOf(flatOf(text), needle);
export const linesOf = (anchor: string): string[] => anchor.split("\n").map((x) => x.trim()).filter((x) => squash(x).length >= 2);

interface Ref {
  /** 不算“自己”那几处修改时的文字；别人留下的修改照接受后的样子 */
  text: string;
  flat: Flat;
  /** 自己的每处修改动的是其中哪一截（插入的是一个点） */
  at: Map<string, [number, number]>;
}
function refOf(b: BlockView, own: (author: string) => boolean): Ref {
  const who = new Map(b.changes.map((c) => [c.id, c.author]));
  const at = new Map<string, [number, number]>();
  let text = "";
  for (const s of b.spans) {
    const mine = !!s.c && own(who.get(s.c) ?? "");
    const from = text.length;
    if (!s.c || (mine ? s.k !== "ins" : s.k !== "del")) text += s.t;
    if (!mine) continue;
    const had = at.get(s.c!);
    at.set(s.c!, [Math.min(had?.[0] ?? from, from), Math.max(had?.[1] ?? 0, text.length)]);
  }
  return { text, flat: flatOf(text), at };
}
const inside = ([a, b]: [number, number], [x, y]: [number, number]): boolean => b > x && a < y;
const beside = ([a, b]: [number, number], [x, y]: [number, number]): boolean => b >= x && a <= y;

/** 数字后面跟着这些的是数量，不是条款号：“1.2%的违约金”“30日内付款”。“3.2 日常维护”“5.1 个人信息”仍是条款号。 */
const UNIT = "(?!\\s*(?:[%％‰]|倍)|(?:元(?!旦|件|器)|万(?!一)|亿|日(?!常|志|程|本)|天(?!然|气)|年(?!度|报)|个(?!人|别|体)|月(?!度|报)|工作日|小时|平方|公里|公斤|吨|台|件|份|次|期))";
const CLAUSE = new RegExp(`^(?:第\\s*([一二三四五六七八九十百零〇\\d]+(?:[.．]\\d+)*)\\s*条|(\\d+(?:[.．]\\d+)*)(?=[.．、\\s\\u4e00-\\u9fa5])(?![.．]\\d)${UNIT})`);
export const clauseNo = (s: string): string | null => ((m) => (m ? (m[1] ?? m[2])!.replace(/．/g, ".") : null))(CLAUSE.exec(s.trim()));
/** 这一段属于第几条：自己没有编号的往前找。 */
function clauseOf(blocks: readonly BlockView[], refs: readonly Ref[], i: number): string | null {
  for (let k = i; k >= 0; k--) {
    const no = clauseNo(`${blocks[k]!.label ?? ""}${refs[k]!.text}`);
    if (no) return no;
  }
  return null;
}
/** 几段里都有这句话时，按条款号、行名列名挑一段；挑不出唯一一段的为空。 */
function byHint(ai: Copy, refs: readonly Ref[], at: readonly number[], hint: string | null): number | null {
  if (!hint?.trim()) return null;
  const facts = at.map((i) => {
    const b = ai.blocks[i]!;
    const row = b.cell ? ai.blocks.flatMap((x, k) => (x.cell && x.cell.table === b.cell!.table && x.cell.row === b.cell!.row ? [refs[k]!.text] : [])).join(" | ") : "";
    return { label: b.label, text: refs[i]!.text, row, col: b.cell?.header ?? "", lead: b.cell?.lead != null ? (refs[b.cell.lead]?.text ?? "") : "" };
  });
  const n = pickByHint(facts, hint);
  if (n !== null) return n;
  const no = clauseNo(hint) ?? clauseNo(`${hint} `);
  const same = no ? at.flatMap((i, k) => (clauseOf(ai.blocks, refs, i) === no ? [k] : [])) : [];
  return same.length === 1 ? same[0]! : null;
}

/** 去掉开头的条款号 */
const NUMBER = new RegExp(`^(?:第[一二三四五六七八九十百零〇\\d]+(?:[.．]\\d+)*条|\\d+(?:[.．]\\d+)+(?![\\d.．])${UNIT}|\\d+(?:[.．]\\d+)*[.．、](?!\\d))\\s*`);
export const bare = (s: string): string => s.replace(NUMBER, "");
const sameLine = (a: string, b: string): boolean => a === b || bare(a) === bare(b);
const noStop = (s: string): string => bare(s).replace(/[，。；;,.、]+$/, "");
/** 条款号的先后；有一边没有号的为空。 */
function byNo(a: string, b: string): number | null {
  const [x, y] = [clauseNo(a), clauseNo(b)].map((n) => (n && /^[\d.]+$/.test(n) ? n.split(".").map(Number) : null));
  if (!x || !y) return null;
  for (let k = 0; k < Math.max(x.length, y.length); k++) if ((x[k] ?? 0) !== (y[k] ?? 0)) return (x[k] ?? 0) - (y[k] ?? 0);
  return 0;
}

const cut = (s: string): string => [...s].slice(0, 2000).join("");
const sigOf = (c: Pick<BlockChange, "author" | "before" | "after">): string => [c.author.slice(0, 200), cut(c.before), cut(c.after)].join("\u0000");
const adds = (c: BlockChange): boolean => c.kind === "insert_block" || c.kind === "insert_row";

interface Claim {
  own: { i: number; c: BlockChange }[];
  hits: Hit[];
}
/** 这一段（助手新加的）是不是这条意见里写的那几句。 */
const said = (c: SpotCard, text: string): boolean => ((t) => t.length >= 8 && squash(c.suggestion).includes(t.slice(0, 40)))(bare(squash(text)));
const addedIn = (b: BlockView): BlockChange[] => b.changes.filter((x) => adds(x) && isAiAuthor(x.author));

/** 每一处修改归给哪几条意见。 */
function claims(cards: readonly SpotCard[], ai: Copy, refs: readonly Ref[]): Map<string, Claim> {
  const changeAt = new Map(ai.blocks.flatMap((b, i) => b.changes.filter((c) => isAiAuthor(c.author)).map((c) => [c.id, { i, c }] as const)));
  const out = new Map<string, Claim>();
  const taken = new Set<string>();
  const loose: { card: SpotCard; id: string }[] = [];
  // 缺失条款先认：接在条文后面新加的几段，先看是不是它们的
  for (const c of [...cards].sort((a, b) => Number(b.missing) - Number(a.missing))) {
    const hits: Hit[] = [];
    for (const line of linesOf(c.anchor)) {
      const found = refs.flatMap((r, i) => {
        const all = placesOf(r.flat, line);
        if (all.length === 0) return [];
        const hit = all.find((x) => [...r.at.values()].some((a) => inside(a, x)));
        return [{ i, key: ai.keys[i]!, line, ref: r.text, range: hit ?? all[0]!, touched: !!hit }];
      });
      const one = found.length > 1 ? byHint(ai, refs, found.map((x) => x.i), c.hint) : found.length - 1;
      if (one !== null) {
        if (one >= 0) hits.push(found[one]!);
        continue;
      }
      // 条款号分不清：助手只改了其中一处的就是它；改了几处的取写法最像首选条文的
      const got = found.filter((x) => x.touched);
      const like = got.map((x) => statementOverlap(c.suggestion, ai.blocks[x.i]!.text));
      const best = got.filter((_, k) => like[k]! >= Math.max(...like) - 1e-9);
      hits.push(...(best.length > 0 ? best : found.slice(0, 3)));
    }
    const own: { i: number; c: BlockChange }[] = [];
    if (c.missing) own.push(...addedFor(c, ai, hits));
    else
      for (const h of hits)
        for (const [id, at] of refs[h.i]!.at) {
          if (inside(at, h.range)) own.push(changeAt.get(id)!);
          else if (beside(at, h.range)) loose.push({ card: c, id });
        }
    if (!c.missing) {
      // 首选条文有好几段的，助手常常改掉原来那一句、把其余几段接着加在后面；也有原句不动、只在后面加的
      const mine = (i: number): boolean => said(c, ai.blocks[i]!.text) || (statementOverlap(c.suggestion, ai.blocks[i]!.text) >= 0.6 && !addedIn(ai.blocks[i]!).some((x) => taken.has(x.id)));
      const after: number[] = [];
      const from = hits.at(-1)?.i ?? -1;
      for (let i = from + 1; from >= 0 && i < ai.blocks.length && after.length < 20 && (addedIn(ai.blocks[i]!).length > 0 || !ai.blocks[i]!.text.trim()); i++) if (addedIn(ai.blocks[i]!).length > 0 && ai.blocks[i]!.text.trim() && mine(i)) after.push(i);
      const away = own.length + after.length > 0 ? [] : ai.blocks.flatMap((b, i) => (addedIn(b).length > 0 && b.text.trim() && mine(i) ? [i] : []));
      own.push(...[...after, ...away].flatMap((i) => addedIn(ai.blocks[i]!).map((x) => ({ i, c: x }))));
    }
    for (const x of own) taken.add(x.c.id);
    out.set(c.id, { own, hits });
  }
  // 挨着原文、没有动到它的（句尾加半句）：首选条文里有这几个字的才算；这一条别的地方都没改时，加在旁边的那处算它的
  const fits = (x: { card: SpotCard; id: string }): boolean => ((t) => !!t && squash(x.card.suggestion).includes(t))(squash(changeAt.get(x.id)!.c.after));
  for (const x of loose) {
    const { i, c } = changeAt.get(x.id)!;
    const mine = out.get(x.card.id)!;
    if (taken.has(x.id) || mine.own.some((o) => o.c.id === x.id)) continue;
    const said = loose.some((y) => y.id === x.id && fits(y));
    if (fits(x) || (!said && mine.own.length === 0 && squash(c.before) === "" && !adds(c))) mine.own.push({ i, c });
  }
  return out;
}

/** 为缺失的条款加的：原文那一段后面新加的几段；没有的，看有没有加在哪一段里面。 */
function addedFor(c: SpotCard, ai: Copy, hits: readonly Hit[]): { i: number; c: BlockChange }[] {
  const added = (i: number): BlockChange[] => addedIn(ai.blocks[i]!);
  const next: number[] = [];
  const from = hits.at(-1)?.i ?? -1;
  for (let i = from + 1; from >= 0 && i < ai.blocks.length && next.length < 12 && (added(i).length > 0 || !ai.blocks[i]!.text.trim()); i++) if (added(i).length > 0 && ai.blocks[i]!.text.trim()) next.push(i);
  const like = (i: number): number => statementOverlap(c.suggestion, ai.blocks[i]!.text);
  const exact = (i: number): boolean => squash(c.suggestion).includes(squash(ai.blocks[i]!.text).slice(0, 40));
  const tiers = [next.filter(exact), next.filter((i) => like(i) >= 0.3), ai.blocks.flatMap((b, i) => (added(i).length > 0 && b.text.trim() && like(i) >= 0.5 ? [i] : []))];
  const blocks = tiers.find((x) => x.length > 0);
  if (blocks) return blocks.flatMap((i) => added(i).map((x) => ({ i, c: x })));
  return ai.blocks.flatMap((b, i) => b.changes.filter((x) => isAiAuthor(x.author) && !adds(x) && squash(x.before) === "" && statementOverlap(c.suggestion, x.after) >= 0.5).map((x) => ({ i, c: x })));
}

interface Fate {
  state: "open" | "taken" | "kept" | "changed";
  ids: string[];
  item: number | null;
  /** 不是不要，是换成了律师自己的写法 */
  swapped?: boolean;
}
/** 看得见的文字里，一处修改前后各几个字。 */
function around(b: BlockView, id: string): [string, string] {
  let left = "";
  let right = "";
  let past = false;
  for (const s of b.spans) {
    if (s.c === id) past = true;
    else if (s.k === "del") continue;
    else if (past) right += s.t;
    else left += s.t;
  }
  return [squash(left).slice(-6), squash(right).slice(0, 6)];
}
/** 没有取舍记录的（在 Word 里改了再导回来的）：旁边几个字都对得上时才下结论。 */
function guess(was: BlockView, c: BlockChange, now: BlockView): Fate["state"] {
  const [l, r] = around(was, c.id);
  const t = squash(now.text);
  if (!l && !r) return "changed";
  const a = t.includes(l + squash(c.after) + r);
  const b = t.includes(l + squash(c.before) + r);
  return a === b ? "changed" : a ? "taken" : "kept";
}
/** 同样的几处里还剩几处没定：剩下的是哪几处，按先后和旁边的字对。 */
function leftOf(was: BlockView, all: readonly BlockChange[], now: BlockView, rest: readonly BlockChange[]): Map<string, string> {
  const same = (x: BlockChange, y: BlockChange): number => {
    const [a, b] = around(was, x.id);
    const [c, d] = around(now, y.id);
    let n = 0;
    for (let k = 1; k <= 6 && a.at(-k) !== undefined && a.at(-k) === c.at(-k); k++) n++;
    for (let k = 0; k < 6 && b[k] !== undefined && b[k] === d[k]; k++) n++;
    return n;
  };
  let best: { score: number; pick: number[] } = { score: -1, pick: [] };
  const walk = (from: number, pick: number[], score: number): void => {
    if (pick.length === rest.length) return void (score > best.score && (best = { score, pick }));
    for (let k = from; k <= all.length - (rest.length - pick.length); k++) walk(k + 1, [...pick, k], score + same(all[k]!, rest[pick.length]!));
  };
  if (all.length > 12) return new Map(rest.map((y, k) => [all[k]!.id, y.id]));
  walk(0, [], 0);
  return new Map(best.pick.map((k, n) => [all[k]!.id, rest[n]!.id]));
}
/** 助手那一版里每处修改，现在怎么样了。 */
function fatesOf(ai: Copy, cur: ReadonlyMap<string, BlockView>, log: readonly Disposal[]): Map<string, Fate> {
  const out = new Map<string, Fate>();
  ai.blocks.forEach((was, i) => {
    const all = was.changes.filter((c) => isAiAuthor(c.author));
    if (all.length === 0) return;
    const key = ai.keys[i]!;
    const now = cur.get(key);
    const said = log.filter((d) => d.block === key);
    const told = (c: BlockChange): Disposal[] => said.filter((d) => sigOf(d) === sigOf(c));
    const settled = (d: Disposal): Fate => ({ state: d.action === "accept" ? "taken" : "kept", ids: [], item: d.item, swapped: !!d.swapped });
    if (!now) {
      // 整段没了：加的那段被拒绝，或者删的那段被接受
      for (const c of all) out.set(c.id, ((d) => (d ? settled(d) : { state: adds(c) ? "kept" : /^delete/.test(c.kind) ? "taken" : "changed", ids: [], item: null }))(told(c).at(-1)));
      return;
    }
    let spare = now.changes.filter((c) => isAiAuthor(c.author));
    const lost: BlockChange[] = [];
    for (const sig of new Set(all.map(sigOf))) {
      const same = all.filter((c) => sigOf(c) === sig);
      const rest = spare.filter((c) => sigOf(c) === sig).slice(0, same.length);
      spare = spare.filter((c) => !rest.includes(c));
      const at = rest.length === 0 ? new Map<string, string>() : rest.length === same.length ? new Map(same.map((c, k) => [c.id, rest[k]!.id])) : leftOf(was, same, now, rest);
      const done = same.filter((c) => !at.has(c.id));
      for (const c of same) if (at.has(c.id)) out.set(c.id, { state: "open", ids: [at.get(c.id)!], item: null });
      const ds = told(done[0] ?? same[0]!).slice(-done.length || undefined);
      const agree = ds.length > 0 && ds.every((d) => d.action === ds[0]!.action);
      done.forEach((c, k) => {
        // 同样的几处定得不一样：旁边的字分得清才下结论
        const g = agree ? null : ds.length > 0 ? guess(was, c, now) : null;
        if (agree) out.set(c.id, settled(ds[Math.min(k, ds.length - 1)]!));
        else if (g && g !== "changed") out.set(c.id, { state: g, ids: [], item: ds.find((d) => (d.action === "accept") === (g === "taken"))?.item ?? null });
        else lost.push(c);
      });
    }
    for (const c of lost) {
      // 被接着改过、拆成了几处的：还有哪一处是它剩下的
      const bits = spare.filter((x) => (squash(x.after) || squash(x.before)) && squash(c.after).includes(squash(x.after)) && squash(c.before).includes(squash(x.before)));
      out.set(c.id, bits.length > 0 ? { state: "open", ids: bits.map((x) => x.id), item: null } : { state: guess(was, c, now), ids: [], item: null });
    }
  });
  return out;
}

/** 这一句现在写成了什么：按原文前后几个字找到它的起止；找不到的为空。 */
export function regionOf(ref: string, [from, to]: [number, number], text: string): [number, number] | null {
  const l = squash(ref.slice(0, from)).slice(-6);
  const r = squash(ref.slice(to)).slice(0, 6);
  const f = flatOf(text);
  const want = squash(ref.slice(0, from)).length;
  let best: [number, number] | null = null;
  for (let a = l ? f.s.indexOf(l) : 0; a >= 0; a = l ? f.s.indexOf(l, a + 1) : -1) {
    const s = a + l.length;
    const e = r ? f.s.indexOf(r, s) : f.s.length;
    if (e >= s && (!best || Math.abs(s - want) < Math.abs(best[0] - want))) best = [s, e];
  }
  if (!best) return null;
  return best[0] === best[1] ? [f.at[best[0]] ?? text.length, f.at[best[0]] ?? text.length] : [f.at[best[0]]!, f.at[best[1] - 1]! + 1];
}

/** 删掉一句：两个标点挨在一起的（“……价格，。”），去掉前面那个。at 是删的地方。 */
export function cutOut(text: string, [from, to]: [number, number]): { text: string; at: number } {
  const [head, tail] = [text.slice(0, from), text.slice(to)];
  const lead = /^\s*[，、；。]/.test(tail) ? head.replace(/[，、；：]\s*$/, "") : head;
  return { text: lead + tail, at: lead.length };
}
export interface SpotInput {
  cards: readonly SpotCard[];
  ai: Copy;
  now: Copy;
  log: readonly Disposal[];
  /** 工作台上的这位律师自己写的修改 */
  isSelf: (author: string) => boolean;
}
export function spotsIn({ cards, ai, now, log, isSelf }: SpotInput): Map<string, Spot> {
  const refs = ai.blocks.map((b) => refOf(b, isAiAuthor));
  const cur = new Map(now.keys.map((k, i) => [k, now.blocks[i]!]));
  const of = claims(cards, ai, refs);
  const fates = fatesOf(ai, cur, log);
  const nowRef = new Map<string, Ref>();
  const selfRef = (key: string): Ref => nowRef.get(key) ?? (nowRef.set(key, refOf(cur.get(key)!, isSelf)), nowRef.get(key)!);
  const out = new Map<string, Spot>();
  const inCur = new Map(now.keys.map((k, i) => [k, i]));
  /** 缺失条款写在哪几段里：最后一段的位置 */
  const tail = new Map<string, number>();
  for (const c of cards) {
    const { own, hits } = of.get(c.id)!;
    const got = own.map((o) => ({ ...o, f: fates.get(o.c.id)! }));
    const ids = got.flatMap((x) => x.f.ids.map((id) => ({ id, block: ai.keys[x.i]! })));
    const done = got.filter((x) => x.f.state !== "open");
    const items = done.flatMap((x) => (x.f.item === null ? [] : [x.f.item]));
    const seen = new Set(own.map((o) => o.i));
    const live = hits.filter((h) => cur.has(h.key));

    // 律师定的字是不是已经在里面
    const want = c.wanted.split("\n").map(squash).filter(Boolean).map((line, k) => ({ line, first: k === 0 })).filter((w) => c.missing || !hits.some((h) => (w.first ? sameLine(squash(h.line), w.line) : squash(h.line).includes(bare(w.line)))));
    // 补的条款先看写进去的那几段：别的意见改成了同一句话的，不能认成这一条（架构第三十一轮应当改 1）
    const placed = c.missing ? (c.placed ?? []).flatMap((k) => (cur.get(k)?.text.trim() ? [[k, cur.get(k)!] as [string, BlockView]] : [])) : [];
    const all = placed.length > 0 ? placed : [...cur];
    const there = c.missing || hits.length === 0 ? all : live.map((h) => [h.key, cur.get(h.key)!] as [string, BlockView]);
    // 条文自动编号的，写进去的字里没有条款号
    const holds = (b: BlockView, line: string): boolean => ((t) => t.includes(line) || (bare(line).length >= 6 && t.includes(bare(line))))(squash(b.text));
    /** 这一句现在的写法；前后的字对不上的为空 */
    const nowAt = (h: Hit): string | null => ((b) => (b ? ((r) => (r ? squash(b.text.slice(...r)) : null))(regionOf(h.ref, h.range, b.text)) : ""))(cur.get(h.key));
    const goneAt = (h: Hit): boolean => ((b) => !b?.text.trim() || nowAt(h) === "" || ((c) => ((r) => !!r && r[0] === r[1])(regionOf(c.text, [c.at, c.at], b.text)))(cutOut(h.ref, h.range)))(cur.get(h.key));
    // 写的是把原文删短的：整段里“有这几个字”说明不了什么，原来那句长的里面也有；这一处现在正好就是这几个字才算
    const cutShort = (w: { line: string; first: boolean }): boolean => w.first && !c.missing && hits.some((h) => squash(h.line).includes(bare(w.line)));
    const where = c.drop
      ? hits.filter(goneAt).map((h) => h.key)
      : want.map((w) => (cutShort(w) ? live.find((h) => ((t) => t !== null && noStop(t) === noStop(w.line))(nowAt(h)))?.key : (w.first ? there : all).find(([, b]) => holds(b, w.line))?.[0]));
    const mine = c.drop ? hits.length > 0 && where.length === hits.length : want.length > 0 && where.every((x) => x !== undefined);
    // 只有律师写进去的才能在这里拿掉：助手的修改被接受以后正好就是这几个字的，走取舍记录
    const byHand = mine && got.every((x) => x.f.state === "kept");
    /** 他写的和旁边那一句连成了一处修改：单独撤这一处，会把旁边那句他写的一起撤掉 */
    let joined = false;
    const mineIds = byHand
      ? [...new Set(where as string[])].filter((key) => cur.has(key)).flatMap((key) => {
          const r = selfRef(key);
          const line = hits.find((h) => h.key === key);
          const spot = line && !c.missing ? placesOf(r.flat, line.line)[0] : undefined;
          joined ||= !!spot && [...r.at.values()].some((at) => beside(at, spot) && /[\p{L}\p{N}]/u.test(r.text.slice(at[0], spot[0]) + r.text.slice(spot[1], at[1])));
          return [...r.at].filter(([, at]) => !spot || beside(at, spot)).map(([id]) => id);
        })
      : [];

    const any = (s: Fate["state"]): boolean => got.some((x) => x.f.state === s);
    // 缺失的条款没有原文：看为它加的那几段还在不在。接在哪一段后面、那一段又被别的意见改过没有，不相干（架构第二十八轮必须改 1）
    const inserted = c.missing && own.length > 0 && own.every((o) => adds(o.c) && !hits.some((h) => h.i === o.i));
    // 他改后接受的，助手那一段本来就换成了他自己的：“不在了”说明不了他拒绝（架构第二十九轮必须改 1）
    const ownWords = got.some((x) => x.f.swapped) || (!!c.wanted && squash(c.wanted) !== squash(c.suggestion));
    const said = inserted ? !ownWords && own.every((o) => !cur.get(ai.keys[o.i]!)?.text.trim()) : live.every((h) => placesIn(cur.get(h.key)!.text, h.line).length > 0);
    // 同一句里别的意见照改了，这句话就不再一字不差；自己那几处退回了原文的，仍是“拒绝”
    const others = own.some((o) => ai.blocks[o.i]!.changes.some((x) => isAiAuthor(x.author) && !own.some((m) => m.c.id === x.id) && fates.get(x.id)?.state !== "kept"));
    const backed = others && got.every((x) => ((b) => !!b && guess(ai.blocks[x.i]!, x.c, b) === "kept")(cur.get(ai.keys[x.i]!)));
    // 助手没写的那一条，律师自己把这一句改了：不是“还没有”，是另改过
    const only = own.length === 0 && !c.missing && hits.length === 1 ? hits[0]! : null;
    const rewritten = !!only && placesIn(ai.blocks[only.i]!.text, only.line).length > 0 && placesIn(cur.get(only.key)?.text ?? "", only.line).length === 0;
    // 接受过助手的写法，后来又手工改回了原来那句：现在就是照原文
    const at0 = c.missing ? [] : hits.filter((h) => own.some((o) => o.i === h.i));
    // 补的那一段接受以后又整段删掉的，一样：合同里已经没有这一条（架构第三十轮必须改 2）
    const wiped = inserted && own.every((o) => !cur.get(ai.keys[o.i]!)?.text.trim());
    const reverted = wiped || (at0.length > 0 && at0.every((h) => nowAt(h) === squash(h.line) && ((b) => ((r) => !!r && squash(b.text.slice(...r)) !== squash(h.line))(regionOf(h.ref, h.range, b.text)))(ai.blocks[h.i]!)));
    const touchedBySelf = [...new Set(own.map((o) => ai.keys[o.i]!))].some((key) => {
      const b = cur.get(key);
      if (!b || !b.changes.some((x) => isSelf(x.author))) return false;
      const h = hits.find((x) => x.key === key);
      const all = refOf(b, () => true);
      const at = h ? placesOf(all.flat, h.line)[0] : undefined;
      return !at || b.changes.some((x) => isSelf(x.author) && all.at.has(x.id) && beside(all.at.get(x.id)!, at));
    });
    // 改过的那一条接受以后又整段删掉的：合同里已经没有，不写“接受”
    const cleared = own.length > 0 && own.every((o) => !!squash(o.c.after) && !cur.get(ai.keys[o.i]!)?.text.trim());
    // 段里还有别的话，只把这一句删了的，也一样（架构第三十一轮应当改 2）
    const wrote = own.filter((o) => squash(o.c.after));
    const cutAway = wrote.length > 0 && at0.length > 0 && at0.every((h) => !nowAt(h)) && wrote.every((o) => !squash(cur.get(ai.keys[o.i]!)?.text ?? "").includes(squash(o.c.after)));
    const emptied = cleared || cutAway;
    // 助手没写、他从工作台写进去的那几段还在，字却不是他定的：后来另改过，不是“还没有”（架构第三十轮必须改 1）
    const kept = c.missing && own.length === 0 && !mine ? (c.placed ?? []).filter((k) => cur.get(k)?.text.trim()) : [];
    const stays = kept.length > 0;
    const state: Spot["state"] =
      own.length === 0
        ? mine ? "taken" : rewritten || stays ? "changed" : "absent"
        : any("open") ? "open"
        : mine ? "taken"
        : any("changed") ? "changed"
        : any("taken") && !reverted ? (emptied ? "changed" : "taken")
        : said || (backed && !touchedBySelf) ? "kept"
        : "changed";

    const on = hits.filter((h) => seen.has(h.i));
    const spots = rewritten ? new Set([only!.i]) : own.length === 0 || c.missing || on.length > 0 || hits.length !== 1 ? seen : new Set([hits[0]!.i, ...seen]);
    const parts = [...spots].sort((a, b) => a - b).flatMap((i) => {
      const b = cur.get(ai.keys[i]!);
      if (!b) return [];
      const h = hits.find((x) => x.i === i);
      const at = h && !c.missing ? regionOf(refs[i]!.text, h.range, b.text) : null;
      return [{ all: b.text, part: at ? b.text.slice(...at) : b.text, sure: c.missing || !!at }];
    });
    const whole = squash(parts.map((x) => x.all).join("\n"));
    const told = parts.map((x) => x.part).join("\n").trim();
    // 这一条说的那句话：意见的写法、原文的写法哪个在就是哪个；都不在的按切出来的算，没切准就空着
    const words = c.missing ? undefined : [c.suggestion, ...hits.map((h) => h.line)].map((x) => squash(bare(x))).find((x) => x && whole.includes(x));
    const here = stays ? squash(kept.map((k) => cur.get(k)!.text).join("\n")) : (words ?? (parts.every((x) => x.sure) ? squash(told) : ""));
    const first = own.length > 0 ? Math.min(...spots) : -1;
    // 助手写的那一段被律师换成了自己的写法：看他写在哪几段
    if (c.missing && (own.length > 0 || mine)) tail.set(c.id, Math.max(-1, ...[...own.map((o) => ai.keys[o.i]!), ...(mine ? (where as string[]) : [])].map((k) => inCur.get(k) ?? -1)));
    out.set(c.id, {
      state,
      now: (state === "open" || state === "changed" || (state === "taken" && !mine)) && told && c.suggestion && !whole.includes(squash(c.suggestion)) ? told : null,
      block: first >= 0 && cur.has(ai.keys[first]!) ? ai.keys[first]! : (where[0] ?? kept[0] ?? live[0]?.key ?? null),
      ids,
      items,
      undo: !joined && !(reverted && any("taken")) && (state === "taken" || state === "kept") && items.length === done.length && (state === "kept" || !mine ? items.length > 0 : own.length > 0 ? true : mineIds.length > 0),
      mine,
      mineIds,
      hand: touchedBySelf,
      along: state === "open" ? cards.filter((x) => x.id !== c.id && of.get(x.id)!.own.some((o) => own.some((m) => m.c.id === o.c.id))).map((x) => x.name) : [],
      hits: on.length > 0 && !c.missing ? on : hits,
      written: own.length > 0,
      stays,
      text: here,
      whole: stays ? here : whole,
      after: c.missing ? (own.length > 0 ? (own.some((o) => adds(o.c)) ? (ai.keys.slice(0, first).findLast((k) => cur.has(k)) ?? null) : ai.keys[first]!) : (hits.at(-1)?.key ?? null)) : null,
    });
  }
  // 几条缺失的条款接在同一段后面：排在它前面的已经写进去了，就接在那一条后面
  const waiting = cards.filter((c) => c.missing && out.get(c.id)!.state === "absent" && out.get(c.id)!.after !== null);
  for (const c of waiting) {
    const s = out.get(c.id)!;
    const from = inCur.get(s.after!);
    if (from === undefined) continue;
    const before = cards.filter((x) => tail.has(x.id) && of.get(x.id)!.hits.at(-1)?.key === s.after && (byNo(x.suggestion, c.suggestion) ?? (x.seq ?? 0) - (c.seq ?? 0)) < 0);
    const last = Math.max(from, ...before.map((x) => tail.get(x.id)!));
    s.after = now.keys[last]!;
  }
  return out;
}
