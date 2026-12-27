/**
 * 在一个事项里学到、记下的东西，能不能带进另一个事项发给 AI（V57 隐私复评 A2、第二轮 C2/C3）。
 *
 * 客户拒绝云端处理、或还没登记授权的事项，里面的内容不能换个事项再发出去——律师自己改写过也不行，客户同意的是那一个事项。
 * 目标事项用本所自己的模型时不出所，可以带；说好了不用 AI 的事项一律不带。敏感事项的只带进同样按敏感处理的事项。
 * 来源事项删除之后，“拒绝”“敏感”“不使用 AI”这几个标记还在，照样算数；登记过的依据随删除清掉了，不再核。
 * 不在这台电脑上的，没有登记可核：同一来源交给团队的内容被提交人停用了的，一样不带（同事把它复制成自己的也算）；其余按各处原来的规矩（当事人核对、批准）走。
 */
import { basisCompleteOf, dataLevelOf } from "../egress/gate-host.ts";
import type { KernelDb } from "../db.ts";
import { isolation } from "./isolation.ts";
import { followUpChain } from "./run-answers.ts";

interface Row {
  confidentiality: string;
  consent_status: string;
  basis: string | null;
  model_endpoint: string | null;
  lifecycle: string | null;
}
const rowOf = (db: KernelDb, id: string): Row | undefined => db.get<Row>(`SELECT confidentiality, consent_status, basis, model_endpoint, lifecycle FROM matters WHERE matter_id = ?`, [id]);

const STOPPED = "它的来源事项现在不能往外带";
/** 来源事项不在这台电脑上：看提交人有没有因为它停用过交给团队的内容。只认提交人自己写的，后写的为准。 */
function stoppedElsewhere(db: KernelDb, sourceId: string): boolean {
  return db
    .all<{ id: string; author: string }>(`SELECT record_id AS id, author_id AS author FROM work_records WHERE kind = 'library.submit' AND json_extract(payload, '$.body.source') = ?`, [sourceId])
    .some((s) => {
      const r = db.get<{ on: number | null }>(
        `SELECT json_extract(payload, '$.body.stopped') AS "on" FROM work_records WHERE kind = 'library.source' AND author_id = ? AND json_extract(payload, '$.body.submission') = ? ORDER BY at DESC, seq DESC LIMIT 1`,
        [s.author, s.id],
      );
      return r?.on === 1;
    });
}

/** 来源事项在不在这台电脑上、还在用：不在的，这台电脑说不出它现在能不能往外带。 */
export const sourceHere = (db: KernelDb, sourceId: string): boolean => {
  const m = rowOf(db, sourceId);
  return !!m && m.lifecycle !== "purged";
};

/** 不能带时返回原因（一句话，接在“这一条不能带：”后面读得通）；能带返回 null。targetId 为 null：不放进哪个事项，直接发给云端 AI。 */
export function sourceKept(db: KernelDb, sourceId: string | null, targetId: string | null): string | null {
  if (!sourceId || sourceId === targetId) return null;
  const src = rowOf(db, sourceId);
  if (!src) return stoppedElsewhere(db, sourceId) ? STOPPED : null;
  if (src.model_endpoint === "none") return "它来自不使用 AI 的事项";
  const to = targetId ? rowOf(db, targetId) : undefined;
  if (to?.model_endpoint === "private") return null;
  const level = dataLevelOf(src.confidentiality, src.consent_status);
  if (level === "L3b") return "它来自客户要求不上云的事项";
  if (src.model_endpoint === "private") return "它来自只用本所模型的事项";
  if (src.lifecycle !== "purged" && !basisCompleteOf(src)) return "它的来源事项还没有登记客户授权";
  if (level === "L3a" && (!to || dataLevelOf(to.confidentiality, to.consent_status) !== "L3a")) return "它来自敏感事项，只能带进同样是敏感的事项";
  return null;
}

/** 能不能交给团队、本所共用：批准以后哪个事项都会带，同事的电脑上又查不到来源，所以按最严的核。 */
export function sourceShareable(db: KernelDb, sourceId: string | null): string | null {
  if (!sourceId) return null;
  const m = rowOf(db, sourceId);
  if (!m || m.lifecycle === "purged") return "产生它的事项已经删除，没法核对里面有没有案情";
  if (isolation(db, sourceId)) return "它来自设了隔离的事项";
  if (m.confidentiality !== "normal" || m.consent_status === "refused") return "它来自敏感事项";
  return sourceKept(db, sourceId, null);
}

/** 发起时存下的那一份里，从别处带来的每一条。src：当时记下的来源事项（V57 起），条目删掉以后靠它判断。 */
interface Carried {
  id: string;
  title: string;
  part: "knowledge" | "items" | "method";
  src?: string | null;
}
const srcOf = (x: any): Pick<Carried, "src"> => (x && "src" in x ? { src: typeof x.src === "string" ? x.src : null } : {});
const carriedIn = (snap: any): Carried[] => [
  ...(Array.isArray(snap?.knowledge?.items) ? snap.knowledge.items : []).map((x: any) => ({ id: String(x?.id ?? ""), title: String(x?.title ?? ""), part: "knowledge" as const, ...srcOf(x) })),
  ...(Array.isArray(snap?.learned?.items) ? snap.learned.items : []).map((x: any) => ({ id: String(x?.item_id ?? ""), title: String(x?.text ?? ""), part: "items" as const, ...srcOf(x) })),
  ...(typeof snap?.learned?.method_id === "string" ? [{ id: snap.learned.method_id as string, title: String(snap.learned.method?.title ?? ""), part: "method" as const, ...("method_src" in snap.learned ? { src: snap.learned.method_src as string | null } : {}) }] : []),
];
/** 发起时把每一条的来源事项记进那一份里。 */
export function withSources<K, L>(db: KernelDb, p: { knowledge: K; learned: L }): { knowledge: K; learned: L } {
  const at = (id: unknown) => ({ src: originOf(db, String(id ?? ""))?.src ?? null });
  const k = p.knowledge as any;
  const l = p.learned as any;
  return {
    knowledge: k?.items ? { ...k, items: k.items.map((x: any) => ({ ...x, ...at(x.id) })) } : k,
    learned: l ? { ...l, items: (l.items ?? []).map((x: any) => ({ ...x, ...at(x.item_id) })), ...(l.method_id ? { method_src: at(l.method_id).src } : {}) } : l,
  };
}
/** 这一条的来源事项（src 为 null = 没有来源）；stopped：交给团队的那一条，提交人已经因为来源停用。undefined = 条目已经不在了。 */
function originOf(db: KernelDb, id: string): { src: string | null; stopped?: boolean } | undefined {
  const mine = db.get<{ m: string | null; t: string | null }>(`SELECT source_matter_id AS m, tier AS t FROM learned_items WHERE item_id = ?`, [id]);
  if (mine) return { src: mine.t === "format" ? null : mine.m };
  const note = db.get<{ m: string | null }>(`SELECT source_matter_id AS m FROM kb_notes WHERE note_id = ?`, [id]);
  if (note) return { src: note.m };
  const body = (kind: string, more: string, args: string[]): any => {
    const r = db.get<{ b: string }>(`SELECT payload AS b FROM work_records WHERE kind = ? AND subject_id = ?${more} ORDER BY at DESC, seq DESC LIMIT 1`, [kind, id, ...args]);
    return r ? JSON.parse(r.b) : undefined;
  };
  const shared = body("library.submit", "", []);
  if (!shared) return undefined;
  return { src: (shared.body?.source as string | null) ?? null, stopped: body("library.source", " AND author_id = ?", [shared.author])?.body?.stopped === true };
}
const cut = (s: string): string => (s.length > 24 ? `${s.slice(0, 24)}…` : s);

/**
 * 当时能带、现在不能再发的：来源事项后来改成拒绝上云、设了隔离，或者条目已经删掉了。
 * talk：接着原来的对话。律师只是整理笔记、删掉一条普通知识的，不因此断了追问；记着来源的按来源判断，早先没记的从严。
 */
export function keptBack(db: KernelDb, matterId: string, userId: string, snap: unknown, talk = false): (Carried & { why: string })[] {
  return carriedIn(snap).flatMap((c) => {
    const now = originOf(db, c.id) ?? (talk && c.src !== undefined ? { src: c.src } : undefined);
    if (!now) return [{ ...c, title: cut(c.title), why: "它已经删除" }];
    const { src } = now;
    const wall = src && src !== matterId ? isolation(db, src) : null;
    const why = wall && !wall.allowed.includes(userId) ? "它来自对你隔离的事项" : now.stopped ? STOPPED : sourceKept(db, src, matterId);
    return why ? [{ ...c, title: cut(c.title), why }] : [];
  });
}
/** 从存下的那一份里去掉这几条。 */
export function withoutKept(snap: any, back: readonly Carried[]): any {
  const gone = (part: Carried["part"]): Set<string> => new Set(back.filter((b) => b.part === part).map((b) => b.id));
  const [k, i, m] = [gone("knowledge"), gone("items"), gone("method")];
  return {
    ...snap,
    ...(snap?.knowledge ? { knowledge: { ...snap.knowledge, items: snap.knowledge.items.filter((x: any) => !k.has(String(x?.id))) } } : {}),
    ...(snap?.learned ? { learned: { ...snap.learned, items: (snap.learned.items ?? []).filter((x: any) => !i.has(String(x?.item_id))), ...(m.size > 0 ? { method: null, method_id: null, method_src: null } : {}) } } : {}),
  };
}
/** 接着原来的对话之前：前面几轮带过、现在不能再发的。对话里已经有原话，去不掉。 */
export function keptInTalk(db: KernelDb, matterId: string, userId: string, runId: string): (Carried & { why: string }) | null {
  for (const id of followUpChain(db, runId)) {
    const raw = db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [id])?.s;
    const hit = keptBack(db, matterId, userId, JSON.parse(raw ?? "{}"), true)[0];
    if (hit) return hit;
  }
  return null;
}
