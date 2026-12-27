/**
 * 发送前“将发送什么”与发送视图（v9.2 §3.3–3.4；调研 Y5 §3.3、§4.3 ②③；Y4 §3.3、#15；P1-10、P1-11 ③）。
 *
 * - 发起前计数：对任务将用到的材料与任务说明，用与出站闸门同一套事项令牌化器离线预跑（不出站、不写回令牌表），
 *   给出按类别的替换次数、机构名称是否保留、疑似未替换的姓名（规则候选器二次检测）。
 * - 发送视图：某份材料令牌化之后的前若干字（即模型会看到的样子），代号与疑似姓名的位置；**不返回代号的真值**——
 *   界面悬停时经受审计、限量的还原接口逐个还原。
 * - 疑似姓名核对（L3a 必须、L2 可选）：律师逐个判定“是姓名 → 加入当事人名单”或“不是姓名 → 本事项记住、不再提示”；
 *   L3a 事项在核对完之前不能发起（内核在估价与发起两处判定）。
 */
import { DomainError, validation } from "@zr-legal/domain";
import { doubtfulNames, suspectedNames, type SuspectedName, type TokenCategory } from "@zr-legal/tokenizer";
import type { KernelDb } from "../db.ts";
import { dataLevelOf } from "../egress/gate-host.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";

export const PREVIEW_CHARS = 4000;
/** L2 计数时每份材料最多预跑的字数（超过的部分按“约”计）。 */
const SUMMARY_CHARS_PER_DOC = 400_000;
/**
 * L3a 核对必须覆盖实际发送的全部内容（复核 S5A-02）：A1 材料快照单份上限 200 万字（executor AGENT_SNAPSHOT_MAX_CHARS），
 * 超出部分不发送；核对按同一上限全文扫描。
 */
export const FULL_SCAN_CHARS_PER_DOC = 2_000_000;

export interface SendSummary {
  docs: number;
  chars: number;
  /** 按类别的替换次数（代号类别：person/id_number/phone/…）。 */
  replaced: Partial<Record<TokenCategory, number>>;
  replaced_total: number;
  orgs_kept: boolean;
  /** said：其中在律师自己写的话里的（任务说明、填写的内容），不含材料里的。 */
  suspects: { high: number; medium: number; unreviewed: number; said: number };
  truncated: boolean;
  /** 没勾材料：助手能读本事项全部材料，上面的数按全部材料算；preview_ids 是其中可以先看的几份 */
  every?: boolean;
  preview_ids?: string[];
}

export interface SuspectView {
  value: string;
  confidence: SuspectedName["confidence"];
  cue: SuspectedName["cue"];
  /** 出现处的前后文（发送稿形态：其他代号保持代号）。 */
  context: string;
  occurrences: number;
  /** 可能是在叫本事项里的这个人（“平安”与“樊平安”）。只给律师看，不发出去。 */
  full?: string;
}

function docTexts(db: KernelDb, matterId: string, docIds: readonly string[]): { id: string; filename: string; text: string }[] {
  const out: { id: string; filename: string; text: string }[] = [];
  for (const id of docIds) {
    const r = db.get<{ filename: string; content: string }>(
      `SELECT dv.filename, pt.content FROM document_versions dv
         JOIN parse_versions pv ON pv.document_version_id = dv.document_version_id
         JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id
        WHERE dv.document_version_id = ? AND dv.matter_id = ? AND dv.quarantined_at IS NULL
        ORDER BY pv.created_at DESC LIMIT 1`,
      [id, matterId],
    );
    if (r) out.push({ id, filename: r.filename, text: String(r.content ?? "") });
  }
  return out;
}

/** 律师不便先看“将发送什么”的地方（回答提问、按意见修改）：话里有像人名又没换成代号的，先不发，问一句（V56，D-562）。 */
export function askUnsureNames(db: KernelDb, tokens: MatterTokenStore, matterId: string, texts: readonly unknown[]): void {
  const said = texts.filter((x): x is string => typeof x === "string" && x.trim() !== "");
  if (said.length === 0) return;
  const known = dismissedSuspects(db, matterId);
  const names = [...new Set(tokens.preview(matterId, said).flatMap((r) => [...suspectedNames(r.text, { said: true }), ...r.given].map((s) => s.value)))].filter((v) => !known.has(v)).slice(0, 5);
  if (names.length === 0) return;
  throw new DomainError("conflict", `${names.map((v) => `“${v}”`).join("、")}像是人名，还没换成代号，这句话没有发出`, 409, { reason: "unsure_names", matter_id: matterId, names });
}

export function dismissedSuspects(db: KernelDb, matterId: string): Set<string> {
  return new Set(db.all<{ value: string }>(`SELECT value FROM matter_suspect_reviews WHERE matter_id = ? AND decision = 'not_name'`, [matterId]).map((r) => r.value));
}

/** 对令牌化后的文本做二次检测，去掉律师已判“不是姓名”的值，按值合并。 */
function collectSuspects(sentTexts: readonly { text: string; said: boolean; given: readonly { value: string; full: string; index: number }[] }[], dismissed: ReadonlySet<string>, sensitive: boolean): SuspectView[] {
  const byValue = new Map<string, SuspectView>();
  for (const { text: t, said, given } of sentTexts) {
    // 同一处两边都提的，按“可能是在叫谁”列（隐私第十三轮 M2）
    const calls = given.map((g) => ({ value: g.value, confidence: "medium" as const, cue: "given_name" as const, index: g.index, full: g.full }));
    const others = doubtfulNames(t, { said, sensitive }).filter((s) => !calls.some((g) => g.index < s.index + s.value.length && s.index < g.index + g.value.length));
    for (const s of [...calls, ...others] as (SuspectedName & { full?: string })[]) {
      if (dismissed.has(s.value)) continue;
      const cur = byValue.get(s.value);
      if (cur) {
        cur.occurrences++;
        if (s.confidence === "high") cur.confidence = "high";
        continue;
      }
      const from = Math.max(0, s.index - 24);
      const to = Math.min(t.length, s.index + s.value.length + 24);
      byValue.set(s.value, { value: s.value, confidence: s.confidence, cue: s.cue, context: t.slice(from, to).replace(/\s+/g, " "), occurrences: 1, ...(s.full ? { full: s.full } : {}) });
    }
  }
  return [...byValue.values()].sort((a, b) => (a.confidence === b.confidence ? b.occurrences - a.occurrences : a.confidence === "high" ? -1 : 1));
}

/** 这几段话里还有几处像姓名、没换成代号也没核对过的（敏感、全部化名的事项用）。 */
export function unsureNamesIn(db: KernelDb, tokens: MatterTokenStore, matterId: string, texts: readonly string[]): number {
  return collectSuspects(tokens.preview(matterId, texts).map((r) => ({ text: r.text, said: false, given: r.given })), dismissedSuspects(db, matterId), true).length;
}

/** 没勾材料的任务，助手能读本事项全部现行材料：按这些算，不是按“一份都没有”算（隐私第十二轮 M1、S2）。 */
function readable(db: KernelDb, matterId: string): string[] {
  return db.all<{ id: string }>(`SELECT document_version_id AS id FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL ORDER BY created_at`, [matterId]).map((r) => r.id);
}
/** 勾了几份的，没勾的那些只把文件名告诉助手。 */
function otherNames(db: KernelDb, matterId: string, checked: readonly string[]): string[] {
  return db.all<{ id: string; filename: string }>(`SELECT document_version_id AS id, filename FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL`, [matterId]).filter((r) => !checked.includes(r.id)).map((r) => r.filename);
}

/** 敏感的、要求全部换成代号的事项：像姓名的没核对完，一份材料都不发给 AI。返回写给律师看的开头半句；不是这两种为 null。 */
export function strictWhy(db: KernelDb, matterId: string): string | null {
  const m = db.get<{ confidentiality: string; consent_status: string; full_pseudonym: number }>(`SELECT confidentiality, consent_status, full_pseudonym FROM matters WHERE matter_id = ?`, [matterId]);
  return !m ? null : m.full_pseudonym === 1 ? "这个事项要求全部换成代号" : dataLevelOf(m.confidentiality, m.consent_status) === "L3a" ? "这是敏感事项" : null;
}
/**
 * 不经“发起任务”、直接把材料全文交给 AI 的几处（读材料、批量读、预填），发出前过与发起任务同一道核对
 * （隐私第十四轮 M4：敏感事项点“读材料”，没核对过的整份就发出去了）。放在真正取材料发出的地方，不放在按钮上。
 */
export function assertChecked(db: KernelDb, tokens: MatterTokenStore | null | undefined, matterId: string, docIds: readonly string[], then: string): void {
  const why = tokens && docIds.length > 0 ? strictWhy(db, matterId) : null;
  if (!why) return;
  const n = summarizeSend(db, tokens!, matterId, docIds, "", true, { fullScan: true, only: true }).summary.suspects.unreviewed;
  if (n > 0) throw validation(`${why}：${docIds.length > 1 ? "这几份" : "这份"}里还有 ${n} 处像姓名的文字没有核对，核对完${then}`, { block_kind: "suspects", count: n });
}

export function summarizeSend(
  db: KernelDb,
  tokens: MatterTokenStore,
  matterId: string,
  docIds: readonly string[],
  goal: string,
  fullPseudonym: boolean,
  /** only：只看这几份，不带没勾的那些文件名 */
  o: { fullScan?: boolean; extraTexts?: readonly string[]; only?: boolean } = {},
): { summary: SendSummary; suspects: SuspectView[] } {
  const every = docIds.length === 0;
  const docs = docTexts(db, matterId, every ? readable(db, matterId) : docIds);
  const cap = o.fullScan ? FULL_SCAN_CHARS_PER_DOC : SUMMARY_CHARS_PER_DOC;
  let truncated = false;
  // 没勾材料、又不要求全部核对的：全事项合起来只数前面这么多字，估价不为一堆材料等上几秒
  let room = every && !o.fullScan ? SUMMARY_CHARS_PER_DOC : Infinity;
  const inputs = docs.map((d) => {
    const take = Math.min(cap, room);
    if (d.text.length > take) truncated = true;
    room -= Math.min(d.text.length, take);
    return d.text.slice(0, take);
  });
  // 文件名与任务说明同样随请求发出（复核 S5A-03）；事项口径（立场、法域等）由调用方给出
  for (const d of docs) inputs.push(d.filename);
  if (!every && !o.only) inputs.push(...otherNames(db, matterId, docIds));
  const saidFrom = inputs.length;
  if (goal.trim()) inputs.push(goal.trim());
  for (const t of o.extraTexts ?? []) if (t.trim()) inputs.push(t.trim());
  const results = tokens.preview(matterId, inputs);
  const replaced: Partial<Record<TokenCategory, number>> = {};
  let total = 0;
  for (const r of results) {
    for (const [k, v] of Object.entries(r.counts) as [TokenCategory, number][]) {
      replaced[k] = (replaced[k] ?? 0) + v;
      total += v;
    }
  }
  const dismissed = dismissedSuspects(db, matterId);
  const sent = results.map((r, i) => ({ text: r.text, said: i >= saidFrom, given: r.given }));
  const suspects = collectSuspects(sent, dismissed, fullPseudonym);
  return {
    summary: {
      docs: docs.length,
      ...(every && docs.length > 0 ? { every: true, preview_ids: docs.slice(0, 40).map((d) => d.id) } : {}),
      chars: docs.reduce((s, d) => s + d.text.length, 0) + goal.trim().length,
      replaced,
      replaced_total: total,
      orgs_kept: !fullPseudonym,
      suspects: { high: suspects.filter((s) => s.confidence === "high").length, medium: suspects.filter((s) => s.confidence === "medium").length, unreviewed: suspects.length, said: collectSuspects(sent.slice(saidFrom), dismissed, fullPseudonym).length },
      // 全文扫描时超出部分本来就不会发送（快照同一上限截断），不算“只统计了一部分”
      truncated: o.fullScan ? false : truncated,
    },
    suspects,
  };
}

export interface SendPreview {
  filename: string;
  sent_text: string;
  chars: number;
  truncated: boolean;
  replaced: Partial<Record<TokenCategory, number>>;
  /** 发送稿中代号的位置（不含真值）。 */
  tokens: { start: number; end: number; category: string }[];
  /** 发送稿中疑似未替换姓名的位置。 */
  suspects: { start: number; end: number; confidence: string }[];
  orgs_kept: boolean;
}

const TOKEN_RE = /〔([^〔〕·]{1,8})·[0-9A-HJKMNP-TV-Z]{6,10}〕/g;

export function sendPreview(db: KernelDb, tokens: MatterTokenStore, matterId: string, docId: string, fullPseudonym: boolean): SendPreview | null {
  const [doc] = docTexts(db, matterId, [docId]);
  if (!doc) return null;
  // 先按整段令牌化再截取（截断处不切开代号：取到完整代号为止）。发送视图把新条目写回令牌表（与真正发送时闸门写回的同一组确定性代号），
  // 界面悬停时才能经受审计的还原接口逐个还原；估价时的计数预跑不写回
  const head = doc.text.slice(0, PREVIEW_CHARS * 2);
  const [r] = tokens.tokenizeAll(matterId, [head]);
  let sent = r!.text;
  let truncated = doc.text.length > head.length;
  if (sent.length > PREVIEW_CHARS) {
    let cut = PREVIEW_CHARS;
    const open = sent.lastIndexOf("〔", cut);
    const close = sent.lastIndexOf("〕", cut);
    if (open > close) cut = open;
    sent = sent.slice(0, cut);
    truncated = true;
  }
  const tokenSpans = [...sent.matchAll(TOKEN_RE)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, category: m[1]! }));
  const dismissed = dismissedSuspects(db, matterId);
  const suspectSpans: SendPreview["suspects"] = [];
  for (const g of r!.given) if (!dismissed.has(g.value) && g.index + g.value.length <= sent.length) suspectSpans.push({ start: g.index, end: g.index + g.value.length, confidence: "medium" });
  for (const s of doubtfulNames(sent, { sensitive: fullPseudonym })) {
    if (dismissed.has(s.value)) continue;
    let from = 0;
    for (;;) {
      const i = sent.indexOf(s.value, from);
      if (i < 0) break;
      if (!suspectSpans.some((x) => x.start < i + s.value.length && i < x.end)) suspectSpans.push({ start: i, end: i + s.value.length, confidence: s.confidence });
      from = i + s.value.length;
    }
  }
  suspectSpans.sort((a, b) => a.start - b.start);
  return { filename: doc.filename, sent_text: sent, chars: doc.text.length, truncated, replaced: r!.counts, tokens: tokenSpans, suspects: suspectSpans, orgs_kept: !fullPseudonym };
}

/** 律师对疑似姓名的判定（只存本机账本；删除事项时一并清除）。 */
export function recordSuspectReview(db: KernelDb, matterId: string, value: string, decision: "not_name" | "name", by: string): void {
  db.run(
    `INSERT INTO matter_suspect_reviews (matter_id, value, decision, decided_by) VALUES (?,?,?,?)
     ON CONFLICT (matter_id, value) DO UPDATE SET decision = excluded.decision, decided_by = excluded.decided_by, decided_at = CURRENT_TIMESTAMP`,
    [matterId, value, decision, by],
  );
}
