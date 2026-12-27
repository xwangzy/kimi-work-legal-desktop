/**
 * 条目里的联系（V57 D-743）：双链 [[标题]]、事项与成果的链接、法条与案号。只从正文里认，不另存一份关系让人维护。
 * 法条不用做记号：写“《民法典》第五百八十五条”就认得，并按本机法规库说清楚现在用的是哪一版、有没有变。
 */
import { findRows } from "../tools/tools/law.ts";
import type { Lawdb } from "@zr-legal/lawdb";
import { DELETED, versionAt } from "@zr-legal/lawdb";
import { sureCitations, suffixNo, versionNoteOf } from "../tools/tools/citations.ts";
import { repealedInfo } from "../tools/tools/law-names.ts";
import { caseRefsIn } from "./case-provenance.ts";
import { refGram, type ArticleRef } from "./kb-text.ts";

export type LinkKind = "note" | "law" | "case" | "matter" | "artifact";
export interface NoteLink {
  kind: LinkKind;
  target: string;
  label: string;
}

/** 标题里不能有的字换成全角：[[ ]]、文件名与 Obsidian 都认得同一个标题。 */
export function cleanTitle(s: unknown): string {
  const map: Record<string, string> = { "[": "［", "]": "］", "|": "｜", "#": "＃", "^": "＾", "/": "／", "\\": "＼", ":": "：", "*": "＊", "?": "？", '"': "”", "<": "＜", ">": "＞" };
  return (typeof s === "string" ? s : "")
    .replace(/[\u0000-\u001f\u200b-\u200f\u2028\u2029\ufeff]/g, " ")
    .replace(/[[\]|#^/\\:*?"<>]/g, (c) => map[c]!)
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80);
}
export const titleKey = (s: string): string => cleanTitle(s).normalize("NFKC").toLowerCase().replace(/\s+/g, "");

export const WIKI = /\[\[([^\[\]|#\n]{1,120})(#[^\[\]|\n]{0,120})?(?:\|([^\[\]\n]{1,120}))?\]\]/g;
const KWL = /\[([^\[\]\n]{0,120})\]\(kwl:\/\/(matter|artifact)\/([A-Za-z0-9_-]{4,80})\)/g;
/** 代码块里的不算。长度不变，位置才对得上。 */
const blankCode = (s: string): string => s.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (m) => " ".repeat(m.length));

export function linksIn(body: string, basis = ""): NoteLink[] {
  const t = blankCode(body);
  const out = new Map<string, NoteLink>();
  const add = (l: NoteLink): void => {
    const k = `${l.kind}|${l.target}`;
    if (l.target && !out.has(k)) out.set(k, l);
  };
  for (const m of t.matchAll(WIKI)) add({ kind: "note", target: titleKey(m[1]!), label: m[1]!.trim() });
  for (const m of t.matchAll(KWL)) add({ kind: m[2] as "matter" | "artifact", target: m[3]!, label: m[1]!.trim() });
  for (const c of citesIn(`${t}\n${basis}`)) add({ kind: "law", target: refGram(c), label: c.raw });
  for (const c of caseRefsIn(`${t}\n${basis}`)) add({ kind: "case", target: c.key, label: c.raw });
  return [...out.values()];
}

export interface Cite {
  raw: string;
  law: string;
  article: number;
  /** “第二百一十九条之一”的 1；没有就是 0 */
  suffix: number;
  offset: number;
}
export const citesIn = (text: string): Cite[] => sureCitations(text).filter((c) => c.article > 0).map((c) => ({ raw: c.raw, law: c.law, article: c.article, suffix: suffixNo(c.suffix), offset: c.offset }));

/** 改名：别处写着 [[旧名]] 的一起改；写了显示文字的保留显示文字。代码块不动。 */
export function renameIn(body: string, keys: ReadonlySet<string>, to: string): string {
  const mask = blankCode(body);
  let out = "";
  let at = 0;
  for (const m of mask.matchAll(WIKI)) {
    if (!keys.has(titleKey(m[1]!))) continue;
    out += `${body.slice(at, m.index)}[[${to}${m[2] ?? ""}${m[3] ? `|${m[3]}` : ""}]]`;
    at = m.index + m[0].length;
  }
  return out + body.slice(at);
}

/** 事项删掉之后：正文里指向它的链接去掉名字与编号（名字里常有当事人）。 */
export const dropRefs = (body: string, targets: ReadonlySet<string>): string => body.replace(KWL, (m, _label: string, _kind: string, id: string) => (targets.has(id) ? "已删除的事项" : m));

/** 要给 AI、给同事看之前：不在 keep 里的事项与成果，链接文字换成“（另一事项）”，编号也去掉。 */
export const hideRefs = (body: string, keep: ReadonlySet<string>): string => body.replace(KWL, (m, _label: string, _kind: string, id: string) => (keep.has(id) ? m : "（另一事项）"));

/** “提到了但没连”：正文里原样写着别的条目的标题，却没有做成链接。 */
export function mentionsOf(body: string, title: string): number {
  if ([...title].length < 3) return -1;
  const t = blankCode(body).replace(WIKI, (m) => " ".repeat(m.length)).replace(KWL, (m) => " ".repeat(m.length));
  return t.indexOf(title);
}
export function linkMention(body: string, title: string): string | null {
  const i = mentionsOf(body, title);
  return i < 0 ? null : `${body.slice(0, i)}[[${title}]]${body.slice(i + title.length)}`;
}

// ── 法条现在怎么样 ─────────────────────────────────────────

/** newer：核对之后才施行的新版，库里又没有之前那版——文字、条号变没变比不出来，要人看一眼（公司法 2023 年修订就是这样） */
export type LawState = "ok" | "changed" | "newer" | "repealed" | "future" | "missing" | "unknown";
export interface LawRef {
  raw: string;
  /** 与索引、反链同一个词 */
  target: string;
  law_name: string;
  article: number;
  state: LawState;
  /** 给律师看的一句话 */
  note: string;
  lsv_id: string | null;
  effective: string | null;
  text: string | null;
  /** 条文变了的：核对那天的原文 */
  before?: { effective: string; text: string };
  /** 正文里同一条的别的写法（第585条、第五百八十五条） */
  also?: string[];
}

const squash = (s: string): string => s.replace(/\s+/g, "");

/** checkedOn：本人最近核对这条知识的日子。今天的版本与那天的版本不同、且这一条文字变了，才说“条文改过”。 */
export function lawStateOf(lawdb: Lawdb, c: Pick<Cite, "raw"> & ArticleRef, checkedOn: string, today: string): LawRef {
  const base = { raw: c.raw, target: refGram(c), article: c.article, lsv_id: null, effective: null, text: null };
  const gone = repealedInfo(c.law);
  const rows = findRows(lawdb, c.law);
  if (rows.length === 0) {
    if (gone) return { ...base, law_name: c.law, state: "repealed", note: "这部法已经废止，不能再当现行依据" };
    return { ...base, law_name: c.law, state: "unknown", note: "本机法规库没有收录这部法，请自己核对还有没有效" };
  }
  const law_name = rows[0]!.law_name;
  const now = versionAt(rows, today);
  if (!now) {
    const later = rows.filter((r) => r.effective > today).sort((a, b) => a.effective.localeCompare(b.effective))[0];
    if (later) return { ...base, law_name, lsv_id: later.lsv_id, effective: later.effective, state: "future", note: `${later.effective} 起施行，现在还不能引用` };
    return { ...base, law_name, state: "repealed", note: "库里的版本都已失效，不能再当现行依据" };
  }
  const src = lawdb.sourceOfVersion(now.lsv_id);
  if (src) lawdb.assertAction(src, "display");
  const at = { ...base, law_name, lsv_id: now.lsv_id, effective: now.effective };
  if (c.article > now.total_articles) return { ...at, state: "missing", note: `现行版本只有 ${now.total_articles} 条，没有这一条` };
  const parts = lawdb.articleParts(now.lsv_id, c.article);
  const text = parts.find((x) => x.suffix === (c.suffix ?? 0))?.text ?? null;
  if (parts.length > 0 && (text === null || text === DELETED)) return { ...at, state: "missing", note: text === null ? "现行版本里没有这一条" : "这一条已经删去，不能再当现行依据" };
  const next = now.superseded && now.superseded > today ? `；${now.superseded} 起换新版，到时要重新核对` : "";
  // 写明了引的是哪一年的版本：不说“改过”，只说现在是哪一版
  const then = versionNoteOf(c.raw) ? null : versionAt(rows, checkedOn);
  if (then && then.lsv_id !== now.lsv_id) {
    const old = lawdb.getArticle(then.lsv_id, c.article, c.suffix);
    if (old !== null && text !== null && squash(old) !== squash(text)) {
      const to = [...new Set(lawdb.getRenumbering(now.law_id, then.lsv_id, now.lsv_id).filter((r) => r.from_article === c.article).map((r) => r.to_article))];
      return { ...at, text, state: "changed", before: { effective: then.effective, text: old }, note: `${now.effective} 起施行新版，这一条的文字变了${to.length > 0 && !to.includes(c.article) ? `，原来的内容改在第 ${to.join("、")} 条` : ""}。请核对这条知识还对不对${next}` };
    }
    return { ...at, text, state: "ok", note: `现行（${now.effective} 施行）。核对之后换过版，这一条文字没变${next}` };
  }
  if (!then && !versionNoteOf(c.raw) && checkedOn < now.effective)
    return { ...at, text, state: "newer", note: `现行版 ${now.effective} 起施行，在你核对之后。库里没有之前那版，比不出这一条变没变，条号也可能挪了，请看一眼${next}` };
  return { ...at, text, state: "ok", note: `现行（${now.effective} 施行）${text === null ? "，库里没有这一条的正文" : ""}${next}` };
}
export const lawTrouble = (s: LawState): boolean => s === "changed" || s === "newer" || s === "repealed" || s === "missing";
