/**
 * 审查意见和修订稿是同一件事的两面（V57 产品负责人评审：助手交了全改好的修订稿，任务页又请律师在工作台逐条定一遍，
 * 同一批意见要处理两遍、不知道哪份算数）。助手出了修订稿以后，一条意见定没定、怎么定的，从修订稿里看；
 * 在工作台定一条，就是在修订稿里定那一条对着的那几处，别的一处都不动。没有第二份进度要记。
 *
 * 意见对着哪几处、每处定成了什么，见 card-spots.ts。
 */
import { DomainError, sha256Hex } from "@zr-legal/domain";
import { projectDocx, withoutBoundaryRepeat } from "@zr-legal/docx-engine";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import { bare, cutOut, type Disposal, linesOf, placesIn, regionOf, type Spot, spotsIn, squash } from "./card-spots.ts";
import { place, placedOf } from "./card-placed.ts";
import { sameFollowUpChain } from "./artifact-lineage.ts";
import { reopenDisposed } from "./doc-reopen.ts";
import { type ArtRow, type DisposedItem, type PageDeps, applyOps, artOf, authorsOf, blockKeysOf, draftOf, lineageVersions, load, mustArt, originalBytes, originOfAuthor, parseManifest, resolve, touchedOf, writingRun } from "./doc-page.ts";
import { clauseText } from "./clause-text.ts";
import { acceptedText, decideRiskCard, listRiskCards, type RiskCardRow } from "./review-cards.ts";
import { latestRevisionOf } from "./structured-patch.ts";
import { listRecords } from "./work-records.ts";

export interface CardMark {
  /** open 修订稿里还没定；taken 照改了；kept 照原文；absent 修订稿里没写这一条；changed 这一句后来另改过，和当初那处修改对不上 */
  state: Spot["state"];
  /** 修订稿里现在的写法（和意见里的首选条文不一样时才给） */
  now: string | null;
  /** 在修订稿的哪一段（段落键） */
  block: string | null;
  /** 能不能在这里撤回：还在这一稿里、没有存成新一版的才能 */
  undo: boolean;
  /** 律师接受了、改写了，修订稿里还没有这一条 */
  unwritten?: true;
  /** 先前定过，这一稿里还要再定：当时怎么定的、他写的字 */
  before?: { status: "accepted" | "modified" | "rejected"; text: string | null };
  /** 和这几条意见对着同一处修改：定一条，它们一起定 */
  along?: string[];
  /** 助手做的时候他改了主意，稿子里还是原来定的那样：后来定成了什么 */
  turned?: "accepted" | "modified" | "rejected";
}
export type MarkedCard = RiskCardRow & { in_revision?: CardMark };
export interface LinkedRevision {
  /** 对着哪份合同 */
  doc: string;
  art: ArtRow;
  /** 助手写成的那一版：哪一处是哪条意见的，从它看 */
  ai: ArtRow;
  /** 出这一稿的那次任务、接着它的几轮追问，各从什么时候到什么时候（没有任务记录的为空） */
  during: { from: string; to: string }[];
}

/** 这份合同现在的修订稿是助手出的、那次任务也已经结束：意见和它是一件事。工作台自己生成的（文件名带“内部版”）不算。 */
export function linkedRevision(deps: Pick<PageDeps, "db">, matterId: string, documentVersionId: string): LinkedRevision | null {
  const last = latestRevisionOf(deps.db, matterId, documentVersionId);
  const art = last && /（修订稿）/.test(last.filename) ? artOf(deps, last.artifact_version_id) : null;
  if (!art) return null;
  // 接着它的追问在跑也一样：先定的记在卡片上，做完了再照进去
  if (writingRun(deps, art)) return null;
  const ai = lineageVersions(deps, art).map((v) => artOf(deps, v.artifact_version_id)!).filter((a) => a && !parseManifest(a).saved_by).pop();
  if (!ai) return null;
  // 结束之后状态不再变，updated_at 就是结束的时刻
  const runs = ai.run_id ? deps.db.all<{ run_id: string; from: string; to: string }>(`SELECT run_id, created_at AS "from", updated_at AS "to" FROM runs WHERE matter_id = ? AND scenario = 'a1.agent_task' AND created_at >= (SELECT created_at FROM runs WHERE run_id = ?) ORDER BY created_at`, [matterId, ai.run_id]) : [];
  return { doc: documentVersionId, art, ai, during: runs.filter((r) => sameFollowUpChain(deps.db, ai.run_id, r.run_id)).map(({ from, to }) => ({ from, to })) };
}
/** 任务在跑时定的，还能不能照进去：那次任务开始以后这一稿没人动过才行（在它之前就有的改动不碍事，任务在跑时稿子是锁着的）。返回算数的那几段时间。 */
function carryTimes(deps: PageDeps, rev: LinkedRevision, userId: string): { from: string; to: string }[] {
  const draft = draftOf(deps, rev.art.artifact_version_id, userId);
  const byAi = rev.art.artifact_version_id === rev.ai.artifact_version_id;
  return rev.during.filter((w) => (byAi || rev.art.created_at <= w.from) && (!draft || draft.updated_at <= w.from));
}
const within = (at: string | null, ws: readonly { from: string; to: string }[]): boolean => !!at && ws.some((w) => at >= w.from && at <= w.to);

export interface CardDeps extends PageDeps {
  tokens: MatterTokenStore;
}
const nameOf = (c: RiskCardRow): string => c.clause_ref?.trim() || `第 ${c.seq} 条意见`;
/** 接受或改写以后要写进合同的：条文、删掉这一处，或者只是一句建议（不能照原样写）。 */
const toWrite = (c: RiskCardRow, real: (t: string) => string): ReturnType<typeof clauseText> => {
  if (c.status !== "modified") return clauseText(real(acceptedText(c)), c.kind === "missing");
  // 律师自己写的字照写；写的是“改为：……”“删除本条”的同样认
  const t = clauseText(c.final_text ?? "", c.kind === "missing");
  return t.kind === "advice" ? { kind: "text", text: c.final_text ?? "" } : t;
};
const saidYes = (c: Pick<RiskCardRow, "status">): boolean => c.status === "accepted" || c.status === "modified";

/** 助手那一版之后，每一处是怎么定的：存成新版时的记录，加上手头这份工作副本里的。 */
function disposals(deps: PageDeps, rev: LinkedRevision, mine: readonly DisposedItem[]): Disposal[] {
  const after = new Set(lineageVersions(deps, rev.art).filter((v) => v.version > rev.ai.version && v.version <= rev.art.version).map((v) => v.artifact_version_id));
  const saved = after.size === 0 ? [] : listRecords<{ items: DisposedItem[] }>(deps, rev.art.matter_id, ["change.disposed"]).filter((r) => after.has(r.subject_id)).flatMap((r) => r.body.items.map((d) => ({ d, item: null })));
  return [...saved, ...mine.map((d, item) => ({ d, item }))].filter((x) => x.d.origin !== "self").map(({ d, item }) => ({ block: d.block, action: d.action, author: d.author, before: d.before, after: d.after, item, swapped: d.swapped }));
}

export function cardSpots(deps: CardDeps, rev: LinkedRevision, cards: readonly RiskCardRow[], userId: string): Map<string, Spot> {
  const real = (t: string | null | undefined): string => (t ? deps.tokens.restore(rev.art.matter_id, t).text : "");
  const l = load(deps, rev.art, userId);
  const authors = authorsOf(rev.art, l.draft);
  // 同一份合同的意见要放在一起看：一处修改归哪一条，和别的意见有关
  const asked = new Map(cards.map((c) => [c.card_id, c]));
  const all = [...listRiskCards(deps.db, rev.art.matter_id, { document_version_id: rev.doc }).filter((c) => !asked.has(c.card_id)), ...cards];
  const placed = placedOf(deps, rev.art.matter_id);
  return spotsIn({
    cards: all.map((c) => ({
      placed: placed.get(c.card_id)?.blocks ?? [],
      ...(saidYes(c) ? ((t) => ({ wanted: t.kind === "text" ? t.text : "", drop: t.kind === "delete" }))(toWrite(c, real)) : { wanted: "" }),
      id: c.card_id,
      seq: c.seq,
      name: nameOf(c),
      hint: c.clause_ref ? real(c.clause_ref) : null,
      missing: c.kind === "missing",
      anchor: real(c.anchor_text),
      suggestion: real(c.suggestion),
    })),
    ai: { blocks: projectDocx(originalBytes(deps, rev.ai)).blocks, keys: blockKeysOf(deps, rev.ai).keys },
    now: { blocks: l.projection.blocks, keys: l.keys },
    log: disposals(deps, rev, touchedOf(l.draft).disposed),
    isSelf: (author) => originOfAuthor(author, authors, userId) === "self",
  });
}

/** 接受了、改写了，要写的字还没有在修订稿里。 */
const unwrittenIn = (c: RiskCardRow, s: Spot): boolean => s.state === "absent" && saidYes(c) && !!(c.status === "modified" ? c.final_text : acceptedText(c))?.trim();

/** 意见的处理状态照修订稿写：还没定的是“待处理”，改了的是“接受”，退回原文的是“拒绝”；没写的、另改过的照卡片自己的。 */
export function withMarks(cards: readonly RiskCardRow[], spots: ReadonlyMap<string, Spot>, early: ReadonlySet<string> = new Set(), left: ReadonlySet<string> = new Set()): MarkedCard[] {
  return cards.map((c) => {
    const s = spots.get(c.card_id);
    if (!s) return c;
    const soon = early.has(c.card_id);
    const turned = left.has(c.card_id) && c.status !== "proposed" && turnedIn(c, s) ? (c.status as "accepted") : null;
    const before = s.state === "open" && !soon && c.status !== "proposed" ? { status: c.status as "accepted", text: c.final_text } : s.state === "open" && c.final_text ? { status: "modified" as const, text: c.final_text } : null;
    const mark: CardMark = {
      state: s.state,
      now: s.now,
      block: s.block,
      undo: s.undo || turned !== null || (!s.written && (s.state === "absent" || s.state === "changed") && c.status !== "proposed"),
      ...(unwrittenIn(c, s) && !soon ? { unwritten: true as const } : {}),
      ...(before ? { before } : {}),
      ...(s.along.length > 0 ? { along: s.along } : {}),
      ...(turned ? { turned } : {}),
    };
    // 任务还没结束时定过、马上要照进去的（carryDecided）：不先退成“待处理”
    if (soon || s.state === "absent" || s.state === "changed") return { ...c, in_revision: mark };
    if (s.state === "open") return { ...c, status: "proposed", decided_at: null, decided_by: null, in_revision: mark } as MarkedCard;
    if (s.state === "kept") return { ...c, status: "rejected", final_text: null, in_revision: mark };
    // 照改了：里面是律师定的字，就照他当时定的写；是助手的写法，就是“接受”
    return s.mine ? { ...c, in_revision: mark } : { ...c, status: "accepted", final_text: null, chosen_level: "suggestion", in_revision: mark };
  });
}

/** 卡片上定的，和修订稿里已经定下的不是一回事：先接受过、存了，后来又拒绝。还没定的、没写的另算。 */
function turnedIn(c: RiskCardRow, s: Spot): boolean {
  if (s.state === "open" || s.state === "absent") return false;
  // 改成拒绝的，稿子里不是原文就算；撤回的，稿子里已经定下就算。他自己改写过的那一处是 changed，不是 taken（架构第二十九轮必须改 2）
  if (c.status === "proposed") return true;
  if (c.status === "rejected") return s.state !== "kept";
  return c.status === "modified" || c.chosen_level === "fallback" ? !s.mine : s.state !== "taken";
}

const goThere = "请到修订稿里定这一处";
const no = (text: string): never => {
  throw new DomainError("conflict", `${text}${goThere}`, 409);
};
/** 在修订稿里把这一条定下来：接受就是接受它对着的那几处，拒绝就是把那几处退回原文，改后接受写成律师定的字。card 是定之前的样子。 */
export function decideInRevision(deps: CardDeps, rev: LinkedRevision, card: RiskCardRow, userId: string, input: { decision: "accept" | "modify" | "reject" | "reset"; final_text?: unknown; level?: unknown }): void {
  const id = rev.art.artifact_version_id;
  const real = (t: string): string => deps.tokens.restore(rev.art.matter_id, t).text;
  const look = (): Spot => cardSpots(deps, rev, [card], userId).get(card.card_id)!;
  const s = look();
  const base = { artifactVersionId: id, userId, rev: null };
  const settle = (ids: readonly string[], action: "accept" | "reject", swapped?: string): void => void (ids.length > 0 && resolve(deps, { ...base, decisions: ids.map((x) => ({ id: x, action })), ...(swapped ? { swapped } : {}) }));
  if (draftOf(deps, id, userId)?.running) throw new DomainError("conflict", "AI 正在改这份修订稿，改完再定", 409);
  if (input.decision === "reset") {
    // 还没定、没写进去的，只撤卡片上的
    if (s.state === "open" || s.state === "absent" || (s.state === "changed" && !s.written)) return;
    // 那一段是他自己先在稿子里写的：撤回的只是“接受”，不动他写的字
    if (card.kind === "missing" && !s.written && placedOf(deps, rev.art.matter_id).get(card.card_id)?.his) return;
    if (!s.undo) no("这一处已经写进修订稿，不能从这里撤回；");
    settle(s.mineIds, "reject");
    const items = (s.mineIds.length > 0 ? look() : s).items;
    if (items.length > 0) reopenDisposed(deps, { ...base, items });
    return;
  }
  // 点明要“首选”、修订稿里写的又不是首选：把首选写进去。没点明的“接受”收的是修订稿里写的那一处（产品负责人第四轮必须改）
  const top = input.decision === "accept" && input.level === "suggestion" && s.state === "open" && s.now !== null;
  const own = input.decision === "modify" ? String(input.final_text ?? "") : input.level === "fallback" || top ? acceptedText({ ...card, chosen_level: top ? "suggestion" : "fallback" }) : null;
  if (s.state === "taken" || s.state === "kept") no("修订稿里这一处已经定过了；要改，");
  if (s.state === "changed") {
    // 这一句后来另改过：可以就按现在的写法算定了，别的要到修订稿里做
    if (input.decision === "accept" && own === null) return;
    // 助手没写这一条、是律师自己改的：不采纳那条意见，稿子不用动
    if (input.decision === "reject" && !s.written && !s.stays) return;
    no("这一句在修订稿里另改过，和当初那处修改对不上了；");
  }
  if (input.decision === "reject") {
    if (s.ids.length > 0 && s.hand) no("你在修订稿里改过这一句，从这里拒绝会把你写的一起去掉；");
    return settle(s.ids.map((x) => x.id), "reject");
  }
  if (own === null && s.state === "open") {
    // 一条意见可能落在几段里：一段一段接受（接受一段，别的段编号会变，重新看一遍）。只接受它自己的那几处
    for (const block of new Set(s.ids.map((x) => x.block))) settle(look().ids.filter((x) => x.block === block).map((x) => x.id), "accept");
    return;
  }
  // 律师自己定的字，或者修订稿里没写的这一条：先撤掉助手写在这一处的，再写进去
  const want = toWrite(input.decision === "modify" ? { ...card, status: "modified", final_text: own } : { ...card, status: "accepted", chosen_level: own === null || top ? "suggestion" : "fallback" }, real);
  if (want.kind === "advice") return no("这一条写的是怎么改，不是能直接放进合同的条文；");
  const text = want.kind === "text" ? want.text : "";
  if (want.kind === "text" && !text.trim()) return;
  if (s.hand) no("你在修订稿里改过这一句，从这里写会把你写的盖掉；");
  const many = "这句话在合同里不止一处，拿不准是哪一处；";
  if (card.kind === "missing") {
    if (want.kind === "delete") return;
    const line = linesOf(real(card.anchor_text)).at(-1);
    if (s.state === "absent" && s.hits.filter((h) => h.line === line).length > 1) no(many);
    settle(s.ids.map((x) => x.id), "reject", text);
    const l = load(deps, mustArt(deps, id), userId);
    const at = s.after ? l.keys.indexOf(s.after) : -1;
    const lines = text.split("\n").filter((x) => x.trim());
    // 他自己已经在稿子里照抄补上了：认那几段，不再写一遍
    const has = lines.map((x) => l.projection.blocks.findIndex((b) => squash(b.text) === squash(x)));
    if (has.every((k) => k >= 0)) return place(deps, card.card_id, { blocks: has.map((k) => l.keys[k]!), his: true });
    if (at < 0) no("在修订稿里找不到插在哪一段后面；");
    applyOps(deps, { ...base, by: "self", ops: [{ op: "insert_after", block: l.keys[at]!, lines }] });
    const before = new Set(l.keys);
    return place(deps, card.card_id, { blocks: load(deps, mustArt(deps, id), userId).keys.filter((k) => !before.has(k)) });
  }
  if (linesOf(real(card.anchor_text)).length > 1) no("这一条跨了几段，不能从这里写进修订稿；");
  if (s.hits.length > 1) no(many);
  settle(s.ids.map((x) => x.id), "reject", text);
  const l = load(deps, mustArt(deps, id), userId);
  const hit = s.hits[0];
  const at = hit ? l.keys.indexOf(hit.key) : -1;
  const b = l.projection.blocks[at];
  if (!b || !hit) return no("在修订稿里找不到这一条对应的原文；");
  // 原文那句还在才写；同一段里有几处一样的，靠前后的字认
  const near = regionOf(hit.ref, hit.range, b.text);
  const same = placesIn(b.text, hit.line);
  const spot = near && squash(b.text.slice(...near)) === squash(hit.line) ? near : same.length === 1 ? same[0]! : null;
  if (!spot) return no("在修订稿里找不到这一条对应的原文；");
  if (want.kind === "delete") {
    const rest = cutOut(b.text, spot).text;
    const alone = !squash(bare(squash(rest)));
    // 说的是删掉整条，对得上的只是其中一句：这一段里别的话删不删，要律师自己看
    if (want.whole && !alone) no("这一条写的是删掉整条，对得上的只是其中一句；");
    return void applyOps(deps, { ...base, by: "self", ops: [alone ? { op: "delete", block: l.keys[at]! } : { op: "replace", block: l.keys[at]!, text: rest }] });
  }
  const [first = "", ...more] = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const [lead, tail] = [b.text.slice(0, spot[0]), b.text.slice(spot[1])];
  // 首选条文带着条款号，合同那一段前面已经有了（或者是自动编的号）：不写成“1.1 1.1”
  const no1 = first.slice(0, first.length - bare(first).length);
  const again = !!no1 && bare(hit.line) === hit.line && [lead, b.label ?? ""].some((x) => squash(x).endsWith(squash(no1)));
  const line = withoutBoundaryRepeat(lead, hit.line, again ? bare(first) : first, tail);
  applyOps(deps, { ...base, by: "self", ops: [{ op: "replace", block: l.keys[at]!, text: lead + line + tail }, ...(more.length > 0 ? [{ op: "insert_after" as const, block: l.keys[at]!, lines: more }] : [])] });
}

/**
 * 他改了主意、没能照进修订稿的：留着他后来定的，工作台和签发页都说一声，直到他撤回、另定，或者照提示到稿子里改过那一处
 * （后面记着那一处当时的字，字变了就是改过了；改得和他说的差几个字也算）。
 */
const LEFT = "left:";
const leftAt = (s: Spot): string => `${LEFT}${s.text.length}:${sha256Hex(s.text)}`;
/**
 * 说过“稿子里还是原来定的”、那句话到现在还在：看当时那句话是不是还一字不差地在那一段里，不看现在切出来的那一截——
 * 同一段里别的意见一改，切出来的长短就变，原来因此当成改过了，签发页不再拦（架构第三十一轮必须改）。补的条款整条比。
 */
const stillLeft = (b: string | undefined, s: Spot | undefined, c: Pick<RiskCardRow, "kind">): boolean => {
  if (!s || !b?.startsWith(LEFT)) return false;
  if (b === leftAt(s) || c.kind === "missing") return b === leftAt(s);
  const [n, sum] = b.slice(LEFT.length).split(":");
  const len = Number(n);
  // 当时就没切准（空的）：宁可接着拦，他还可以撤回
  if (len === 0) return true;
  for (let i = 0; i + len <= s.whole.length; i += 1) if (sha256Hex(s.whole.slice(i, i + len)) === sum) return true;
  return false;
};
const RESET = "reset:";
/** 已经照进助手这一版的那几条。 */
const carriedInto = (deps: Pick<PageDeps, "db">, rev: LinkedRevision): Set<string> => new Set(deps.db.all<{ id: string }>(`SELECT card_id AS id FROM risk_cards WHERE matter_id = ? AND carried_into = ?`, [rev.art.matter_id, rev.ai.artifact_version_id]).map((r) => r.id));
const noteCarried = (deps: Pick<PageDeps, "db">, rev: LinkedRevision, cardId: string): void => void deps.db.run(`UPDATE risk_cards SET carried_into = ? WHERE card_id = ?`, [rev.ai.artifact_version_id, cardId]);
const batches = (deps: Pick<PageDeps, "db">, matterId: string): Map<string, string> => new Map(deps.db.all<{ id: string; b: string }>(`SELECT card_id AS id, decided_batch AS b FROM risk_cards WHERE matter_id = ? AND decided_batch IS NOT NULL`, [matterId]).map((r) => [r.id, r.b]));
const mark = (deps: Pick<PageDeps, "db">, cardId: string, b: string): void => void deps.db.run(`UPDATE risk_cards SET decided_batch = ? WHERE card_id = ?`, [b, cardId]);
/** 助手还在做、稿子锁着时撤回了，另记一笔，做完好照进去：卡片上不留是谁、什么时候（was：改以前的卡片，batch：改以前的记号）。 */
export function noteChanged(deps: Pick<PageDeps, "db">, was: RiskCardRow, o: { reset: boolean; userId: string; batch: string | null }): void {
  deps.db.run(`UPDATE risk_cards SET carried_into = NULL WHERE card_id = ?`, [was.card_id]);
  if (o.reset && (was.status !== "proposed" || o.batch?.startsWith(RESET))) mark(deps, was.card_id, `${RESET}${o.userId}:${new Date().toISOString()}`);
}
const TURNED = { accepted: "你后来接受了，修订稿里还是原来那样", modified: "你后来改写了，修订稿里还是原来那样", rejected: "你后来拒绝了，修订稿里还是改过的写法", proposed: "你后来撤回了，修订稿里还是先前定的那样" } as const;
export interface Carried {
  /** 照进去了几条 */
  done: number;
  /** 没照进去的，和为什么 */
  left: { card_id: string; name: string; why: string }[];
}
/**
 * 追问让助手重出一稿，他先前定过、这一稿一个字没变的几条：照他先前定的算，不叫他重点一遍（产品负责人第四轮：八条定完，只叫加一句话，退回“1/9”）。
 * 接受过、改写过的，看那几段现在的全文和上一稿他定完以后的是不是一样；拒绝过的，看助手这次写的和他拒绝的那一稿是不是一样。
 * 差一个字都不算；这一稿有人动过、他在别的版本上还有没存的改动，也不算。
 */
function sameAsBefore(deps: CardDeps, rev: LinkedRevision, spots: ReadonlyMap<string, Spot>, cards: readonly RiskCardRow[], userId: string): Map<string, "accept" | "reject"> {
  const out = new Map<string, "accept" | "reject">();
  if (rev.art.artifact_version_id !== rev.ai.artifact_version_id) return out;
  const said = cards.filter((c) => c.status !== "proposed" && c.decided_by === userId && spots.get(c.card_id)?.state === "open" && !!spots.get(c.card_id)!.whole);
  if (said.length === 0 || draftOf(deps, rev.art.artifact_version_id, userId) || ownDraftElsewhere(deps, rev, userId)) return out;
  const older = lineageVersions(deps, rev.art).filter((v) => v.version < rev.ai.version).map((v) => artOf(deps, v.artifact_version_id)!).filter(Boolean);
  // 助手一轮里自己出了两版的（写完一版又补一句），中间那版他没见过：和他定完的那一版比（产品负责人第五轮：从 8/9 退回 1/9）
  while (older.length > 0 && rev.ai.run_id && older.at(-1)!.run_id === rev.ai.run_id && !parseManifest(older.at(-1)!).saved_by) older.pop();
  const [last, ai] = [older.at(-1), older.findLast((a) => !parseManifest(a).saved_by)];
  if (!last || !ai) return out;
  const at = (art: ArtRow): Map<string, Spot> => cardSpots(deps, { doc: rev.doc, art, ai, during: [] }, said, userId);
  const settled = at(last);
  const wrote = said.some((c) => c.status === "rejected") ? at(ai) : null;
  for (const c of said) {
    const [now, was] = [spots.get(c.card_id)!, settled.get(c.card_id)];
    if (c.status !== "rejected") {
      if (was?.state === "taken" && was.whole === now.whole) out.set(c.card_id, "accept");
    } else if (was?.state === "kept" && wrote!.get(c.card_id)?.whole === now.whole) out.set(c.card_id, "reject");
  }
  return out;
}
/**
 * 任务还没结束时律师已经在工作台定过的：修订稿出来以后照进去；助手没写的那条也写进去。只在修订稿还没人动过时做，
 * 免得把后来的修改当成定过的。写法和他看到的不一样、写不进去的不硬照，说明原因请律师看。
 */
export function carryDecided(deps: CardDeps, rev: LinkedRevision, cards: readonly RiskCardRow[], userId: string): Carried {
  const out: Carried = { done: 0, left: [] };
  const spots = cardSpots(deps, rev, cards, userId);
  const early = earlyDecided(deps, spots, rev, cards, userId);
  const same = sameAsBefore(deps, rev, spots, cards.filter((c) => !early.includes(c) && !carriedInto(deps, rev).has(c.card_id)), userId);
  const called = (c: RiskCardRow): string => deps.tokens.restore(rev.art.matter_id, nameOf(c)).text;
  for (const c of cards.filter((x) => same.has(x.card_id))) {
    noteCarried(deps, rev, c.card_id);
    // 几条意见说的是同一处：定了一条，别的已经跟着定了
    if (cardSpots(deps, rev, [c], userId).get(c.card_id)!.state === "open") decideInRevision(deps, rev, c, userId, { decision: same.get(c.card_id)! });
    out.done += 1;
  }
  for (const c of early) {
    // 只照一次：律师之后放弃了这一稿的改动，是他反悔了，不再自动照进去
    noteCarried(deps, rev, c.card_id);
    const s = spots.get(c.card_id)!;
    const turned = turnedIn(c, s);
    // 先前定的已经存成一版（或者那一句他另写过）：退不回去，留着他后来定的，请他到稿子里改
    if (turned && !s.undo) {
      if (c.status !== "proposed") mark(deps, c.card_id, leftAt(s));
      out.left.push({ card_id: c.card_id, name: called(c), why: TURNED[c.status as keyof typeof TURNED] });
      continue;
    }
    if (s.state === "open" && c.status === "accepted" && c.chosen_level !== "fallback" && s.now !== null) {
      out.left.push({ card_id: c.card_id, name: called(c), why: "修订稿里写的和你接受的不一样" });
      continue;
    }
    try {
      deps.db.tx(() => {
        if (turned) decideInRevision(deps, rev, c, userId, { decision: "reset" });
        if (c.status !== "proposed") decideInRevision(deps, rev, c, userId, { decision: c.status === "rejected" ? "reject" : c.status === "modified" ? "modify" : "accept", final_text: c.final_text, level: c.chosen_level });
      });
      out.done += 1;
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      if (turned && c.status !== "proposed") mark(deps, c.card_id, leftAt(s));
      out.left.push({ card_id: c.card_id, name: called(c), why: e.message.replace(new RegExp(`；?${goThere}$`), "") });
    }
  }
  return out;
}
/** 打开修订稿时：它对着哪份合同，那份合同的意见里有没有已经定过的。 */
export function carryInto(deps: CardDeps, art: ArtRow, userId: string): Carried {
  const doc = parseManifest(art).source_document_version_id;
  const rev = typeof doc === "string" ? linkedRevision(deps, art.matter_id, doc) : null;
  if (!rev || rev.art.artifact_version_id !== art.artifact_version_id) return { done: 0, left: [] };
  return carryDecided(deps, rev, listRiskCards(deps.db, art.matter_id, { document_version_id: rev.doc }), userId);
}
/** 哪几条要照进去：那次任务进行中本人定的、修订稿里还没定的，或者他要写而修订稿没写的；先前定过、这时又改了主意的也算（架构第二十八轮必须改 2）。 */
export function earlyDecided(deps: PageDeps, spots: ReadonlyMap<string, Spot>, rev: LinkedRevision, cards: readonly RiskCardRow[], userId: string): RiskCardRow[] {
  const times = carryTimes(deps, rev, userId);
  if (times.length === 0) return [];
  const said = batches(deps, rev.art.matter_id);
  const once = carriedInto(deps, rev);
  const undone = `${RESET}${userId}:`;
  return cards.filter((c) => {
    const s = spots.get(c.card_id);
    const b = said.get(c.card_id);
    if (!s || once.has(c.card_id) || b?.startsWith(LEFT)) return false;
    if (c.status === "proposed") return !!b?.startsWith(undone) && within(b.slice(undone.length), times) && turnedIn(c, s);
    return c.decided_by === userId && within(c.decided_at, times) && (s.state === "open" || unwrittenIn(c, s) || turnedIn(c, s));
  });
}

/** 一处一处定的入口：先前定过的先照进去，再定这一条；修订稿跟着定，卡片上同时记下是谁定的。 */
export function decideLinked(deps: CardDeps, rev: LinkedRevision, card: RiskCardRow, userId: string, input: { decision?: unknown; final_text?: unknown; level?: unknown }): { card: RiskCardRow; carried: Carried } {
  const decision = String(input.decision ?? "");
  if (!["accept", "modify", "reject", "reset"].includes(decision)) throw new DomainError("validation", "decision 须为 accept / modify / reject / reset", 422);
  return deps.db.tx(() => {
    // 任务结束时工作台还开着没刷新，接着定下一条：这一稿一有改动，先前定的就没机会照进去了
    const carried = carryDecided(deps, rev, listRiskCards(deps.db, rev.art.matter_id, { document_version_id: rev.doc }).filter((c) => c.card_id !== card.card_id), userId);
    // 改过主意、没照进去的那条，撤回的是后来那个主意，稿子不用动
    const at = cardSpots(deps, rev, [card], userId).get(card.card_id)!;
    const kept = decision === "reset" && stillLeft(batches(deps, rev.art.matter_id).get(card.card_id), at, card) && turnedIn(card, at);
    const row = decideRiskCard(deps.db, rev.art.matter_id, userId, { card_id: card.card_id, decision, final_text: input.final_text, level: input.level });
    if (!kept) decideInRevision(deps, rev, card, userId, { decision: decision as "accept", final_text: row.final_text, level: input.level });
    return { card: row, carried };
  });
}

/** 一个事项里的意见，跟着各自合同的修订稿走。修订稿读不出来的照卡片自己的显示，不挡工作台。 */
export function linkedCards(deps: CardDeps, matterId: string, cards: readonly RiskCardRow[], userId: string): { cards: MarkedCard[]; early: Map<string, number>; revisions: Map<string, LinkedRevision> } {
  const spots = new Map<string, Spot>();
  const early = new Map<string, number>();
  const soon = new Set<string>();
  const said = batches(deps, matterId);
  const revisions = new Map<string, LinkedRevision>();
  for (const doc of new Set(cards.map((c) => c.document_version_id).filter((x): x is string => !!x))) {
    try {
      const rev = linkedRevision(deps, matterId, doc);
      if (!rev) continue;
      const mine = cards.filter((c) => c.document_version_id === doc);
      const got = cardSpots(deps, rev, mine, userId);
      revisions.set(doc, rev);
      for (const [k, v] of got) spots.set(k, v);
      const e = earlyDecided(deps, got, rev, mine, userId);
      const once = carriedInto(deps, rev);
      const all = [...e.map((c) => c.card_id), ...sameAsBefore(deps, rev, got, mine.filter((c) => !e.includes(c) && !once.has(c.card_id)), userId).keys()];
      early.set(doc, all.length);
      for (const id of all) soon.add(id);
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
    }
  }
  return { cards: withMarks(cards, spots, soon, new Set(cards.flatMap((c) => (stillLeft(said.get(c.card_id), spots.get(c.card_id), c) ? [c.card_id] : [])))), early, revisions };
}

/** 送签发、签发时：这一稿是哪份合同的，哪几条意见接受了、改写了，稿子里还没有（names）；哪几条他后来改了主意，稿子里还是原来定的（turned）。 */
export function unwrittenCards(deps: CardDeps, art: ArtRow, userId: string): { doc: string; names: string[]; turned: string[] } | null {
  const doc = parseManifest(art).source_document_version_id;
  const rev = typeof doc === "string" ? linkedRevision(deps, art.matter_id, doc) : null;
  if (!rev || rev.art.artifact_version_id !== art.artifact_version_id) return null;
  const cards = listRiskCards(deps.db, art.matter_id, { document_version_id: rev.doc });
  const spots = cardSpots(deps, rev, cards, userId);
  const { tokens } = deps;
  const said = batches(deps, art.matter_id);
  const called = (cs: readonly RiskCardRow[]): string[] => cs.map((c) => tokens.restore(art.matter_id, nameOf(c)).text);
  return { doc: rev.doc, names: called(cards.filter((c) => unwrittenIn(c, spots.get(c.card_id)!))), turned: called(cards.filter((c) => stillLeft(said.get(c.card_id), spots.get(c.card_id), c) && c.status !== "proposed" && turnedIn(c, spots.get(c.card_id)!))) };
}

/** 这份修订稿的别的版本上，本人还有没存成新版的改动（同事先存了一版时会这样）：是哪一版。 */
export function ownDraftElsewhere(deps: PageDeps, rev: LinkedRevision, userId: string): { artifact_version_id: string; version: number } | null {
  const v = lineageVersions(deps, rev.art).findLast((x) => x.artifact_version_id !== rev.art.artifact_version_id && !!draftOf(deps, x.artifact_version_id, userId));
  return v ? { artifact_version_id: v.artifact_version_id, version: v.version } : null;
}

/**
 * 把修订稿里定的结果记回卡片：助手再做这件事、结案归档时读的是卡片。界面上不靠它（每次都从修订稿现看）。
 * 拿不准的不动律师原来的决定；他写过的字一直留着。返回改了哪几条，调用方逐条记审计。
 */
export function settleCards(deps: CardDeps, matterId: string, userId: string): { card_id: string; decision: string }[] {
  const own = listRiskCards(deps.db, matterId, {});
  const out: { card_id: string; decision: string }[] = [];
  if (own.length === 0) return out;
  const { cards, revisions } = linkedCards(deps, matterId, own, userId);
  const was = new Map(own.map((c) => [c.card_id, c]));
  const early = new Set([...revisions.values()].flatMap((rev) => [...carriedInto(deps, rev)]));
  const elsewhere = new Map([...revisions].map(([doc, rev]) => [doc, !!ownDraftElsewhere(deps, rev, userId)]));
  deps.db.tx(() => {
    for (const c of cards) {
      const m = c.in_revision;
      const rev = c.document_version_id ? revisions.get(c.document_version_id) : undefined;
      const old = was.get(c.card_id)!;
      // 他后来改了主意、稿子里还没跟上的：助手接着做时照他后来定的
      if (!m || !rev || m.turned || m.state === "absent" || m.state === "changed") continue;
      if (m.state === "open") {
        // 出了这一稿以后定过、又在修订稿里退回待定的，才算撤回；第二稿要重看的、同事那一版上还没定的，留着原来的决定
        const undone = c.status === "proposed" && old.status !== "proposed" && !elsewhere.get(rev.doc) && (early.has(c.card_id) || rev.during.length === 0 || ((old.decided_at ?? "") > rev.during[0]!.to && !within(old.decided_at, rev.during)));
        if (undone) {
          deps.db.run(`UPDATE risk_cards SET status = 'proposed', decided_by = NULL, decided_at = NULL WHERE card_id = ?`, [c.card_id]);
          out.push({ card_id: c.card_id, decision: "proposed" });
        }
        continue;
      }
      const status = m.now && c.status === "accepted" ? "modified" : c.status;
      const text = status === "modified" ? (m.now ?? c.final_text) : null;
      if (status === old.status && text === old.final_text) continue;
      const by = rev.art.artifact_version_id === rev.ai.artifact_version_id ? userId : rev.art.created_by;
      deps.db.run(`UPDATE risk_cards SET status = ?, final_text = ?, decided_by = ?, decided_at = ? WHERE card_id = ?`, [status, text, by, new Date().toISOString(), c.card_id]);
      out.push({ card_id: c.card_id, decision: status });
    }
  });
  return out;
}
