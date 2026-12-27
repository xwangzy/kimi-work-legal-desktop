/**
 * 本地知识库的接口（V57 D-742～D-747）：本人的条目、团队与本所批准过的条目、随包法条，在同一处找、同一处连。
 * 共享沿用知识库事项的加密同步与批准（library.ts），这里不另造同步。
 */
import { NOT_PDF_NOTES } from "./pdf-notes.ts";
import { chineseCount } from "@zr-legal/docx-engine";
import { DomainError, validation } from "@zr-legal/domain";
import { articleLabel, type Lawdb } from "@zr-legal/lawdb";
import type { Identity } from "../identity.ts";
import type { Handler } from "../api/model.ts";
import { exportNotes, filesUnder, importNotes, docxToMarkdown, STATUS_TEXT, type ImportFile } from "./kb-io.ts";
import { searchLawArticles } from "./kb-laws.ts";
import { citesIn, cleanTitle, lawStateOf, lawTrouble, linksIn, titleKey, type LinkKind } from "./kb-links.ts";
import {
  askOf, backlinks, handedIn, caseMarks, connect, findByTitle, KIND_TEXT, lawsOf, markNote, mentions, needCheck, noteOf, onlyFileDay, outLinks, removeNote, saveNote, searchNotes, snippetOf, wordsOf,
  type KbDeps, type NoteRow, type NoteSource, type SourceRef,
} from "./kb-notes.ts";
import { describe, knowledgeFor, ownCand, sharedCand, suggestNotes, type KnowledgeSnapshot, type RunDeps, type SharedNote } from "./kb-run.ts";
import { MemoryIndex } from "./kb-search.ts";
import { refGram, type Ask } from "./kb-text.ts";
import type { LearnedDeps } from "./learned.ts";
import { libraryNotes, libraryView, submitNoteToLibrary } from "./library.ts";
import { activeAuthorities } from "./matter-record.ts";
import { caseRefsIn } from "./case-provenance.ts";
import { indexRow, visibleNotes, withoutRefs } from "./kb-notes.ts";

export interface KbApiDeps {
  depsOf: (id: Identity) => LearnedDeps;
  lawdb: Lawdb;
  today: () => string;
  requireMatterAccess: (matterId: string, id: Identity) => any;
  requireMatterWriter: (matterId: string, id: Identity) => void;
  requireArtifact: (artifactId: string, id: Identity) => any;
  requireRun: (runId: string, id: Identity) => any;
  nameOf: (userId: string, tenantId: string) => string | null;
  /** 这段文字里写着哪些别的事项的当事人 */
  others: (matterId: string, text: string, id: Identity) => { title: string; names: string[] }[];
  /** 代号换回名字 */
  restore: (matterId: string, text: string) => string;
  /** 成果文件的字节（代号已换回名字） */
  artifactBytes: (row: any) => Buffer;
  artifactText: (filename: string, bytes: Buffer) => string | "format" | "error";
  skillTitle: (id: string) => string | null;
  workspaceDir: string;
  saveTo: (path: string, bytes: Buffer) => { name: string };
  /** 电脑被律所停用后不许把内容导出成文件 */
  mayExport: (what: string) => void;
  /** 负责人把本人移出了这个事项。 */
  removedFrom: (matterId: string) => boolean;
  audit: (id: Identity, action: string, objectId: string, detail?: string) => void;
}

type Side = "own" | "team";
const PAGE = 100;
const GRAPH_MAX = 60;
const EACH = 14;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface GraphNode {
  /** 种类:编号 */
  id: string;
  kind: LinkKind;
  label: string;
  hop: number;
  /** 法条：点开用 */
  law?: string;
  article?: number;
  /** 成果：在哪个事项里 */
  matter_id?: string;
  trouble?: true;
  shared?: true;
}

export function createKbApi(d: KbApiDeps): { api: Record<string, Handler>; hooks: { snapshot: (p: any, id: Identity, matterId: string, taskText: string) => KnowledgeSnapshot | null } } {
  const kbOf = (id: Identity): KbDeps => {
    const l = d.depsOf(id);
    return { db: l.db, tenantId: l.tenantId, lawdb: d.lawdb, namesIn: l.namesIn, today: d.today };
  };
  const sharedOf = (id: Identity): SharedNote[] => libraryNotes(d.depsOf(id), id.userId) as SharedNote[];
  /** 列表、备选里用的：自己交上去的那几条已经在自己这边，不重复列 */
  const othersShared = (id: Identity): SharedNote[] => ((mine) => sharedOf(id).filter((s) => !mine.has(s.entry_id)))(handedIn(d.depsOf(id).db, id.tenantId, id.userId));
  const runDeps = (id: Identity): RunDeps => ({ ...kbOf(id), others: (mid, text) => d.others(mid, text, id), shared: () => sharedOf(id) });

  /** 共享条目的索引在内存里：批准、停用、移出之后内容变了就重建。 */
  const sharedIndex = new Map<string, { sig: string; index: MemoryIndex }>();
  const searchShared = (id: Identity, rows: readonly SharedNote[], ask: Ask, limit: number): { s: SharedNote; score: number }[] => {
    if (rows.length === 0) return [];
    const sig = rows.map((r) => r.submission).join(",");
    const key = `${id.tenantId}|${id.userId}`;
    let b = sharedIndex.get(key);
    if (b?.sig !== sig) sharedIndex.set(key, (b = { sig, index: new MemoryIndex(rows.map((r) => indexRow({ ...r.content, aliases: JSON.stringify(r.content.aliases ?? []) }))) }));
    return b!.index.search(ask, limit).map((h) => ({ s: rows[h.at]!, score: h.score }));
  };
  const seeMatter = (id: Identity, mid: string): string | null =>
    d.depsOf(id).db.get<{ t: string }>(`SELECT m.title AS t FROM matters m JOIN open_matter_members mm ON mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL WHERE m.matter_id = ? AND m.tenant_id = ? AND m.lifecycle <> 'purged'`, [id.userId, mid, id.tenantId])?.t ?? null;
  const troubled = (k: KbDeps, n: { body: string; basis: string; checked_on: string }): boolean => lawsOf(k, n).some((l) => lawTrouble(l.state));

  const rowOf = (n: NoteRow, check: boolean, ask: Ask | null) => ({ id: n.note_id, side: "own" as Side, title: n.title, kind: n.kind, area: n.area, status: n.status, checked_on: n.checked_on, updated_at: n.updated_at, snippet: ask ? snippetOf(n.body, ask) : snippetOf(n.body, { grams: [], also: [], words: [], refs: [], same: [] }, 60), check, limited: n.reach !== "any" });
  const sharedRow = (k: KbDeps, s: SharedNote, ask: Ask | null) => ({ id: s.entry_id, side: "team" as Side, title: s.content.title, kind: s.content.kind, area: s.content.area, status: "active" as const, checked_on: s.content.checked_on, updated_at: s.at, snippet: snippetOf(s.content.body, ask ?? { grams: [], also: [], words: [], refs: [], same: [] }, ask ? 90 : 60), check: troubled(k, s.content), limited: false, library: s.library.name });

  /** client：来源事项的客户，存的时候选“只用在同一客户的事项”要写明是谁。 */
  const seenSource = (id: Identity, kind: NoteSource["kind"], mid: string | null, ref: SourceRef) => {
    const title = mid ? seeMatter(id, mid) : null;
    const gone = mid !== null && title === null;
    const client = mid && !gone ? (d.depsOf(id).db.get<{ c: string | null }>(`SELECT client_name AS c FROM matters WHERE matter_id = ?`, [mid])?.c ?? null) : null;
    return { kind, ...(gone ? {} : ref), matter_id: gone ? null : mid, matter_title: title, client, gone };
  };
  const sourceView = (id: Identity, n: NoteRow) => seenSource(id, n.source_kind, n.source_matter_id, JSON.parse(n.source_ref) as SourceRef);
  /** 从哪里存来的：只认本人看得到的事项、成果、材料、任务。 */
  const sourceOf = (id: Identity, s: any): NoteSource => {
    const l = d.depsOf(id);
    if (!s || typeof s !== "object") return { kind: "own", matter_id: null, ref: {} };
    if (s.artifact_version_id) {
      const a = d.requireArtifact(str(s.artifact_version_id), id);
      return { kind: "artifact", matter_id: a.matter_id, ref: { artifact_version_id: a.artifact_version_id, filename: d.restore(a.matter_id, String(a.filename)), ...(a.run_id ? { run_id: a.run_id } : {}) } };
    }
    if (s.document_version_id) {
      const doc = l.db.get<{ m: string; f: string }>(`SELECT matter_id AS m, filename AS f FROM document_versions WHERE document_version_id = ? AND tenant_id = ?`, [str(s.document_version_id), id.tenantId]);
      if (!doc) throw new DomainError("not_found", "找不到这份材料", 404);
      d.requireMatterAccess(doc.m, id);
      return { kind: "material", matter_id: doc.m, ref: { document_version_id: str(s.document_version_id), filename: doc.f } };
    }
    if (s.run_id) {
      const r = d.requireRun(str(s.run_id), id);
      return { kind: "answer", matter_id: r.matter_id, ref: { run_id: r.run_id } };
    }
    if (s.library_entry) {
      const e = sharedOf(id).find((x) => x.entry_id === s.library_entry);
      if (!e) throw new DomainError("not_found", "这条共享知识现在看不到了", 404);
      return { kind: "team", matter_id: null, ref: { library: e.library.name } };
    }
    if (s.law) return { kind: "law", matter_id: null, ref: { law: cleanTitle(s.law), article: Number(s.article) || 0 } };
    if (s.matter_id) return (d.requireMatterAccess(str(s.matter_id), id), { kind: s.answer === true ? "answer" : "own", matter_id: str(s.matter_id), ref: {} });
    return { kind: s.answer === true ? "answer" : "own", matter_id: null, ref: {} };
  };

  const linksOf = (k: KbDeps, id: Identity, n: { body: string; basis: string }, byKey: (key: string) => { note_id: string; title: string } | null) => {
    const { notes, matters, artifacts, cases } = outLinks(k, id.userId, n.body, n.basis, byKey);
    return { notes, matters, artifacts: artifacts.map((a) => (a.matter_id && a.filename ? { ...a, filename: d.restore(a.matter_id, a.filename) } : a)), cases };
  };
  /** 一条的全部：正文、连到哪里、谁提到它、法条现在怎么样、哪些任务用过。 */
  const view = (id: Identity, noteId: string): Record<string, unknown> => {
    const k = kbOf(id);
    const all = sharedOf(id);
    const s = all.find((x) => x.entry_id === noteId);
    // 本人交上去的：自己手上还有一份。那边还没批准时，从知识库页点“去改”过来的直接打开自己这份
    const mine = k.db.get<{ id: string }>(`SELECT note_id AS id FROM kb_notes WHERE library_item_id = ? AND tenant_id = ? AND user_id = ?`, [noteId, id.tenantId, id.userId])?.id;
    const byKey = (key: string): { note_id: string; title: string } | null => ((x) => (x ? { note_id: x.entry_id, title: x.content.title } : null))(all.find((x) => [x.content.title, ...(x.content.aliases ?? [])].some((t) => titleKey(t) === key)));
    if (s) {
      const c = s.content;
      const keys = [c.title, ...(c.aliases ?? [])].map(titleKey);
      return {
        note: { id: noteId, side: "team", title: c.title, aliases: c.aliases ?? [], kind: c.kind, area: c.area, body: c.body, basis: c.basis, status: "active", checked_on: c.checked_on, updated_at: s.at },
        library: { matter_id: s.library.matter_id, name: s.library.name, scope: s.library.scope, by: d.nameOf(s.by, id.tenantId) ?? "同事", at: s.at, mine: mine ?? null },
        links: linksOf(k, id, c, byKey),
        laws: lawsOf(k, c),
        backlinks: all.filter((x) => x.entry_id !== noteId && linksIn(x.content.body).some((l) => l.kind === "note" && keys.includes(l.target))).map((x) => ({ note_id: x.entry_id, title: x.content.title, text: "" })),
        mentions: [],
        uses: usesOf(id, noteId),
      };
    }
    const n = noteOf(k, id.userId, mine ?? noteId);
    const lib = n.library_matter_id && seeMatter(id, n.library_matter_id) ? libraryView(d.depsOf(id), n.library_matter_id, id.userId) : null;
    const entry = lib?.entries.find((e) => e.entry_id === n.library_item_id);
    return {
      note: { id: n.note_id, side: "own", title: n.title, aliases: JSON.parse(n.aliases), kind: n.kind, area: n.area, body: n.body, basis: n.basis, status: n.status, checked_on: n.checked_on, reach: n.reach, rev: n.rev, updated_at: n.updated_at },
      source: sourceView(id, n),
      links: linksOf(k, id, n, byKey),
      laws: lawsOf(k, n),
      backlinks: backlinks(k, id.userId, n),
      mentions: mentions(k, id.userId, n),
      uses: usesOf(id, n.note_id),
      submitted: lib && entry ? { matter_id: lib.matter_id, name: lib.name, status: entry.retired ? "retired" : (entry.versions.at(-1)?.status ?? "pending"), changed: entry.versions.at(-1)?.content.body !== n.body } : null,
    };
  };
  const usesOf = (id: Identity, noteId: string) =>
    d
      .depsOf(id)
      .db.all<{ run_id: string; matter_id: string; at: string }>(`SELECT u.run_id, u.matter_id, u.at FROM kb_uses u JOIN runs r ON r.run_id = u.run_id AND r.created_by = ? WHERE u.note_id = ? ORDER BY u.at DESC LIMIT 50`, [id.userId, noteId])
      .flatMap((u) => ((t) => (t ? [{ ...u, matter_title: t }] : []))(seeMatter(id, u.matter_id)));

  // ── 关系图 ────────────────────────────────────────────────
  const graph = (id: Identity, center: { kind: "note" | "matter"; id: string }, hops: number) => {
    const k = kbOf(id);
    const l = d.depsOf(id);
    const shared = sharedOf(id);
    const nodes = new Map<string, GraphNode>();
    const edges = new Map<string, { from: string; to: string }>();
    let left = 0;
    const own = (sql: string, params: unknown[]): NoteRow[] =>
      l.db.all<{ id: string }>(sql, params as string[]).flatMap((r) => {
        try {
          return [noteOf(k, id.userId, r.id)];
        } catch {
          return []; // 来源事项设了隔离的不出现
        }
      });
    const noteNode = (n: NoteRow): GraphNode => ({ id: `note:${n.note_id}`, kind: "note", label: n.title, hop: 0, ...(troubled(k, n) ? { trouble: true as const } : {}) });
    const sharedNode = (s: SharedNote): GraphNode => ({ id: `note:${s.entry_id}`, kind: "note", label: s.content.title, hop: 0, shared: true, ...(troubled(k, s.content) ? { trouble: true as const } : {}) });
    const lawNode = (label: string, checked = d.today()): GraphNode | null => {
      const c = citesIn(label)[0];
      if (!c) return null;
      const st = lawStateOf(d.lawdb, c, checked, d.today());
      return { id: `law:${refGram(c)}`, kind: "law", label: `《${st.law_name.replace(/^中华人民共和国/, "").replace(/[《》]/g, "")}》${articleLabel(c.article, c.suffix)}`, hop: 0, law: st.law_name, article: c.article, ...(lawTrouble(st.state) ? { trouble: true as const } : {}) };
    };
    const matterNode = (mid: string): GraphNode | null => ((t) => (t ? { id: `matter:${mid}`, kind: "matter" as const, label: t, hop: 0 } : null))(seeMatter(id, mid));
    const artNode = (aid: string): GraphNode | null => {
      const a = l.db.get<{ m: string; f: string }>(`SELECT matter_id AS m, filename AS f FROM artifact_versions WHERE artifact_version_id = ?`, [aid]);
      return a && seeMatter(id, a.m) ? { id: `artifact:${aid}`, kind: "artifact", label: d.restore(a.m, a.f), hop: 0, matter_id: a.m } : null;
    };
    /** 正文里写到的 */
    const outOf = (body: string, basis: string, checked: string): (GraphNode | null)[] =>
      linksIn(body, basis).map((x) => {
        if (x.kind === "note") {
          const n = findByTitle(k, id.userId, x.label);
          const s = n ? null : shared.find((e) => [e.content.title, ...(e.content.aliases ?? [])].some((t) => titleKey(t) === x.target));
          return n ? noteNode(n) : s ? sharedNode(s) : null;
        }
        if (x.kind === "law") return lawNode(x.label, checked);
        if (x.kind === "case") return { id: `case:${x.target}`, kind: "case", label: x.label, hop: 0 };
        return x.kind === "matter" ? matterNode(x.target) : artNode(x.target);
      });
    let adopted: Map<string, Set<string>> | null = null;
    /** 哪些事项采用过这一条法条、这个案例（“依据”里登记的） */
    const adoptedIn = (key: string): string[] => {
      if (!adopted) {
        adopted = new Map();
        for (const { m } of l.db.all<{ m: string }>(`SELECT DISTINCT w.matter_id AS m FROM work_records w JOIN open_matter_members mm ON mm.matter_id = w.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL WHERE w.kind = 'authority.set'`, [id.userId]))
          for (const n of lawsOfMatter(m)) (adopted.get(n.id) ?? adopted.set(n.id, new Set()).get(n.id)!).add(m);
      }
      return [...(adopted.get(key) ?? [])];
    };
    const lawsOfMatter = (mid: string): GraphNode[] =>
      activeAuthorities(l, mid).flatMap((a) => {
        const law = lawNode(a.name);
        return [...(law ? [law] : []), ...caseRefsIn(a.name).map((c): GraphNode => ({ id: `case:${c.key}`, kind: "case", label: c.raw, hop: 0 }))];
      });
    const around = (n: GraphNode): (GraphNode | null)[] => {
      const key = n.id.slice(n.kind.length + 1);
      if (n.kind === "note") {
        const s = shared.find((x) => x.entry_id === key);
        if (s) return outOf(s.content.body, s.content.basis, s.content.checked_on);
        const row = noteOf(k, id.userId, key);
        const ref = JSON.parse(row.source_ref) as SourceRef;
        return [...backlinks(k, id.userId, row).map((b) => noteNode(noteOf(k, id.userId, b.note_id))), ...outOf(row.body, row.basis, row.checked_on), row.source_matter_id ? matterNode(row.source_matter_id) : null, ref.artifact_version_id ? artNode(ref.artifact_version_id) : null];
      }
      const linked = own(`SELECT n.note_id AS id FROM kb_links l JOIN kb_notes n ON n.note_id = l.note_id WHERE l.kind = ? AND l.target = ? AND n.tenant_id = ? AND n.user_id = ? ORDER BY n.updated_at DESC LIMIT 40`, [n.kind, key, id.tenantId, id.userId]).map(noteNode);
      const alsoShared = n.kind === "law" || n.kind === "case" ? shared.filter((s) => linksIn(s.content.body, s.content.basis).some((x) => x.kind === n.kind && x.target === key)).map(sharedNode) : [];
      if (n.kind === "law" || n.kind === "case") return [...linked, ...alsoShared, ...adoptedIn(n.id).map(matterNode)];
      if (n.kind === "artifact") return [...own(`SELECT note_id AS id FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND json_extract(source_ref, '$.artifact_version_id') = ?`, [id.tenantId, id.userId, key]).map(noteNode), ...linked, matterNode(n.matter_id!)];
      return [
        ...own(`SELECT note_id AS id FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND source_matter_id = ? ORDER BY updated_at DESC LIMIT 40`, [id.tenantId, id.userId, key]).map(noteNode),
        ...linked,
        ...own(`SELECT DISTINCT u.note_id AS id FROM kb_uses u JOIN kb_notes n ON n.note_id = u.note_id WHERE u.matter_id = ? AND n.user_id = ? LIMIT 40`, [key, id.userId]).map(noteNode),
        ...lawsOfMatter(key),
      ];
    };
    const start = center.kind === "matter" ? matterNode(center.id) : ((s) => (s ? sharedNode(s) : noteNode(noteOf(k, id.userId, center.id))))(shared.find((x) => x.entry_id === center.id));
    if (!start) throw new DomainError("not_found", "找不到这个事项", 404);
    nodes.set(start.id, start);
    let ring = [start];
    for (let hop = 1; hop <= hops; hop++) {
      const next: GraphNode[] = [];
      for (const from of ring) {
        let n = 0;
        for (const x of around(from)) {
          if (!x || x.id === from.id) continue;
          const known = nodes.get(x.id);
          if (!known && (nodes.size >= GRAPH_MAX || (hop > 1 && n >= EACH))) {
            left += 1;
            continue;
          }
          if (!known) {
            n += 1;
            x.hop = hop;
            nodes.set(x.id, x);
            next.push(x);
          }
          const e = [from.id, x.id].sort().join("|");
          if (!edges.has(e)) edges.set(e, { from: from.id, to: x.id });
        }
      }
      ring = next;
    }
    return { center: start.id, nodes: [...nodes.values()], edges: [...edges.values()], left };
  };

  const lawText = (law: string, article: number, suffix = 0): string => `《${law.replace(/[《》]/g, "")}》${articleLabel(article, suffix)}`;
  const api: Record<string, Handler> = {
    /** 列表与搜索。有 q 时连法条一起找。 */
    "kb.list": (p, id) => {
      const k = kbOf(id);
      const q = str(p?.q).trim();
      const check = needCheck(k, id.userId);
      const side = p?.side === "own" || p?.side === "team" ? (p.side as Side) : null;
      const limit = Math.min(PAGE, Math.max(1, Number(p?.limit) || PAGE));
      const offset = Math.max(0, Number(p?.offset) || 0);
      const shared = side === "own" ? [] : side === "team" ? sharedOf(id) : othersShared(id);
      const libs = [...new Map(sharedOf(id).map((s) => [s.library.matter_id, s.library.name])).values()];
      const keep = (r: { kind: string; status: string; check: boolean }): boolean => (!p?.kind || r.kind === p.kind) && (p?.check !== true || r.check) && (p?.status === "old" ? r.status === "old" : p?.status === "all" || q !== "" || r.status !== "old");
      if (q) {
        const ask = askOf(q);
        const own = side === "team" ? [] : searchNotes(k, id.userId, ask, 60).map((h) => ({ score: h.score, r: rowOf(h.note, check.has(h.note.note_id), ask) }));
        const team = searchShared(id, shared, ask, 40).map((h) => ({ score: h.score, r: sharedRow(k, h.s, ask) }));
        const rows = [...own, ...team].sort((a, b) => Number(a.r.status === "old") - Number(b.r.status === "old") || b.score - a.score).map((x) => x.r).filter(keep);
        const laws = p?.laws === false ? [] : searchLawArticles(d.lawdb, ask, 5, d.today(), { sure: true }).map((a) => ({ law: a.law_name, article: a.article, name: lawText(a.law_name, a.article, a.suffix), effective: a.effective, snippet: snippetOf(a.text, ask, 80) }));
        return { items: rows.slice(offset, offset + limit), total: rows.length, laws, check: check.size, libraries: libs };
      }
      // 不搜的时候只取这一页的正文：一万条也不整库读出来。看不到的（来源事项设了隔离）不进总数
      const see = visibleNotes(k, id.userId);
      const heads = side === "team" ? [] : k.db.all<{ note_id: string; kind: string; status: string; updated_at: string }>(`SELECT note_id, kind, status, updated_at FROM kb_notes n WHERE ${see.where}`, see.params).map((n) => ({ id: n.note_id, kind: n.kind, status: n.status, at: n.updated_at, check: check.has(n.note_id), s: null as SharedNote | null }));
      const all = [...heads, ...shared.map((s) => ({ id: s.entry_id, kind: s.content.kind as string, status: "active", at: s.at, check: troubled(k, s.content), s: s as SharedNote | null }))].filter(keep).sort((a, b) => b.at.localeCompare(a.at));
      const items = all.slice(offset, offset + limit).flatMap((x) => {
        if (x.s) return [sharedRow(k, x.s, null)];
        try {
          return [rowOf(noteOf(k, id.userId, x.id), x.check, null)];
        } catch {
          return []; // 来源事项设了隔离、本人不在名单里
        }
      });
      return { items, total: all.length, laws: [], check: check.size, libraries: libs };
    },
    "kb.get": (p, id) => view(id, str(p?.id)),
    "kb.save": (p, id) => {
      const k = kbOf(id);
      const src = p?.note_id ? undefined : sourceOf(id, p?.source);
      const mid = src?.matter_id ?? (p?.note_id ? noteOf(k, id.userId, str(p.note_id)).source_matter_id : null);
      // 从案件里存来的可能还带着代号：换回名字再存，代号离开那个事项就没有意义
      const real = (v: unknown): unknown => (mid && typeof v === "string" && v.includes("〔") ? d.restore(mid, v) : v);
      const r = k.db.tx(() => saveNote(k, id.userId, { ...p, title: real(p?.title), body: real(p?.body), basis: real(p?.basis) }, src));
      d.audit(id, p?.note_id ? "kb.changed" : "kb.saved", r.note_id);
      return { ...view(id, r.note_id), relinked: r.relinked };
    },
    "kb.mark": (p, id) => {
      const k = kbOf(id);
      k.db.tx(() => markNote(k, id.userId, str(p?.id), p?.status));
      d.audit(id, "kb.changed", str(p?.id), str(p?.status));
      return view(id, str(p?.id));
    },
    "kb.delete": (p, id) => {
      const k = kbOf(id);
      const n = noteOf(k, id.userId, str(p?.id));
      const linked = backlinks(k, id.userId, n).length;
      k.db.tx(() => removeNote(k, id.userId, n.note_id));
      d.audit(id, "kb.deleted", n.note_id);
      return { deleted: true, linked };
    },
    "kb.connect": (p, id) => {
      const k = kbOf(id);
      k.db.tx(() => connect(k, id.userId, str(p?.from), str(p?.to)));
      d.audit(id, "kb.changed", str(p?.from));
      return view(id, str(p?.to));
    },
    "kb.graph": (p, id) => graph(id, p?.matter_id ? { kind: "matter", id: (d.requireMatterAccess(str(p.matter_id), id), str(p.matter_id)) } : { kind: "note", id: str(p?.id) }, p?.hops === 2 ? 2 : 1),
    /** 写 [[ 或 @ 时的备选：条目、法条、事项、成果。 */
    "kb.link_options": (p, id) => {
      const k = kbOf(id);
      const q = str(p?.q).trim().slice(0, 60);
      const key = titleKey(q);
      const db = k.db;
      const like = `%${key.replace(/[\\%_]/g, "\\$&")}%`;
      const notes = db
        .all<{ id: string; title: string }>(`SELECT note_id AS id, title FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND status <> 'old' AND note_id <> ? AND title_key LIKE ? ESCAPE '\\' ORDER BY length(title_key), updated_at DESC LIMIT 8`, [id.tenantId, id.userId, str(p?.except), like])
        .flatMap((n) => {
          try {
            return [noteOf(k, id.userId, n.id)];
          } catch {
            return [];
          }
        })
        .map((n) => ({ kind: "note", label: n.title, insert: `[[${n.title}]]`, detail: KIND_TEXT[n.kind] }));
      const shared = othersShared(id).filter((s) => titleKey(s.content.title).includes(key)).slice(0, 5).map((s) => ({ kind: "note", label: s.content.title, insert: `[[${s.content.title}]]`, detail: s.library.name }));
      const laws: { kind: string; label: string; insert: string; detail: string }[] = [];
      if (q) {
        const ask = askOf(q);
        for (const r of ask.refs.slice(0, 3)) {
          const st = lawStateOf(d.lawdb, { raw: "", ...r }, d.today(), d.today());
          if (st.text !== null) laws.push({ kind: "law", label: lawText(st.law_name, r.article, r.suffix), insert: lawText(st.law_name.replace(/^中华人民共和国/, ""), r.article, r.suffix), detail: st.note });
        }
        if (laws.length === 0 && [...q].length >= 2) for (const a of searchLawArticles(d.lawdb, ask, 3, d.today(), { sure: true })) laws.push({ kind: "law", label: lawText(a.law_name, a.article, a.suffix), insert: lawText(a.law_name.replace(/^中华人民共和国/, ""), a.article, a.suffix), detail: snippetOf(a.text, ask, 40) });
      }
      const mine = `JOIN open_matter_members mm ON mm.matter_id = m.matter_id AND mm.user_id = ? AND mm.removed_at IS NULL WHERE m.tenant_id = ? AND m.lifecycle <> 'purged'`;
      const link = (label: string, uri: string): string => `[${label.replace(/[[\]\n]/g, " ")}](kwl://${uri})`;
      const matters = q ? db.all<{ id: string; t: string }>(`SELECT m.matter_id AS id, m.title AS t FROM matters m ${mine} AND m.title LIKE ? ESCAPE '\\' ORDER BY m.created_at DESC LIMIT 5`, [id.userId, id.tenantId, `%${q.replace(/[\\%_]/g, "\\$&")}%`]).map((m) => ({ kind: "matter", label: m.t, insert: link(`〈${m.t}〉`, `matter/${m.id}`), detail: "事项" })) : [];
      const arts = q
        ? db
            .all<{ id: string; f: string; t: string; m: string }>(`SELECT a.artifact_version_id AS id, a.filename AS f, m.title AS t, m.matter_id AS m FROM artifact_versions a JOIN matters m ON m.matter_id = a.matter_id ${mine} AND a.status <> 'superseded' AND a.${NOT_PDF_NOTES} AND a.filename LIKE ? ESCAPE '\\' ORDER BY a.created_at DESC LIMIT 5`, [id.userId, id.tenantId, `%${q.replace(/[\\%_]/g, "\\$&")}%`])
            .map((a) => ((name) => ({ kind: "artifact", label: name, insert: link(name, `artifact/${a.id}`), detail: `成果 · ${a.t}` }))(d.restore(a.m, a.f)))
        : [];
      return { options: [...notes, ...shared, ...laws, ...matters, ...arts] };
    },
    /** 存进知识库之前的草稿：从哪来、能不能用到别的客户，都先核好；成果的正文带出来给律师删改，不直接入库。没签发过的成果、AI 的答复先标待核对。 */
    "kb.draft": (p, id) => {
      const s = sourceOf(id, p?.source);
      const from = seenSource(id, s.kind, s.matter_id, s.ref);
      if (s.kind === "law") return { title: "", body: "", basis: lawText(str(s.ref.law), Number(s.ref.article)), kind: "rule", status: "active", from };
      if (s.kind !== "artifact") return { title: "", body: "", basis: "", kind: "practice", status: s.kind === "answer" ? "doubt" : "active", from };
      const a = d.requireArtifact(str(s.ref.artifact_version_id), id);
      const name = str(s.ref.filename);
      let bytes: Buffer;
      try {
        bytes = d.artifactBytes(a);
      } catch {
        throw new DomainError("not_found", "这份成果的文件不在这台电脑上", 404);
      }
      const body = /\.docx$/i.test(name) ? docxToMarkdown(bytes) : d.artifactText(name, bytes);
      if (body === "format" || body === "error") throw new DomainError("unsupported_file", "这份成果不是文字文件，存不进知识库。可以打开它，把要留的内容复制过来", 422);
      // 标题只留这份东西叫什么：案件名、版本号、“修订稿”都不带
      const bare = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/（[^（）]*(?:稿|版)[^（）]*）$/, "").replace(/[-_ ]v\d+$/i, "").replace(from.matter_title || "\u0000", "").replace(/^[-_—·\s]+|[-_—·\s]+$/g, "");
      return { title: cleanTitle(bare), body: d.restore(a.matter_id, body), basis: "", kind: "practice", status: a.status === "approved" ? "active" : "doubt", from };
    },
    "kb.import": async (p, id) => {
      const k = kbOf(id);
      let files: ImportFile[];
      let skipped: { path: string; why: string }[] = [];
      if (p?.path) ({ files, skipped } = filesUnder(String(p.path), d.workspaceDir));
      else if (Array.isArray(p?.files)) files = p.files.slice(0, 500).map((f: any) => ({ path: str(f?.path).slice(0, 500), bytes: () => Buffer.from(str(f?.data_base64), "base64"), ...(/^\d{4}-\d{2}-\d{2}$/.test(str(f?.day)) ? { day: str(f.day) } : {}) }));
      else throw validation("请选一个文件夹");
      const r = await importNotes(k, id.userId, files, skipped);
      d.audit(id, "kb.imported", id.userId, JSON.stringify({ added: r.added, same: r.same, skipped: r.skipped.length }));
      return r;
    },
    "kb.export": (p, id) => {
      d.mayExport("导出知识库");
      const r = exportNotes(kbOf(id), id.userId, p?.limited === true, d.removedFrom);
      const filename = `知识库 ${d.today()}.zip`;
      const saved = p?.save_path ? d.saveTo(String(p.save_path), r.zip) : null;
      d.audit(id, "kb.exported", id.userId, JSON.stringify({ count: r.count, limited: p?.limited === true }));
      return { filename: saved?.name ?? filename, count: r.count, left: r.left, removed: r.removed, ...(saved ? { saved: true } : { data_base64: r.zip.toString("base64") }) };
    },
    /** 开工前：以前存下的哪几条和这次的事有关。给了 q：律师自己再找几条，能不能带照样逐条判。 */
    "kb.for_run": (p, id) => {
      const mid = str(p?.matter_id);
      d.requireMatterAccess(mid, id);
      const run = runDeps(id);
      const q = str(p?.q).trim();
      let items;
      if (q) {
        const ask = askOf(q);
        const found = [...searchNotes(run, id.userId, ask, 12).filter((h) => h.note.status !== "old").map((h) => ({ score: h.score, c: ownCand(h.note) })), ...searchShared(id, othersShared(id), ask, 12).map((h) => ({ score: h.score, c: sharedCand(h.s) }))];
        items = found.sort((a, b) => b.score - a.score).flatMap((x) => describe(run, id.userId, mid, x.c, "")).slice(0, 8);
      } else items = suggestNotes(run, id.userId, mid, taskText(id, mid, str(p?.goal), str(p?.skill)), 5, str(p?.goal));
      return { any: items.length > 0 || othersShared(id).length > 0 || !!run.db.get(`SELECT 1 FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND status <> 'old' LIMIT 1`, [id.tenantId, id.userId]), items: items.map((x) => ({ ...x, may: x.may.state === "ask" ? { ...x.may, members: x.may.members.map((u) => d.nameOf(u, id.tenantId) ?? "一位同事") } : x.may })) };
    },
    /** 这个事项里存下来的条目，删除事项前要看：哪些会一起删。 */
    "kb.of_matter": (p, id) => {
      const mid = str(p?.matter_id);
      d.requireMatterAccess(mid, id);
      const items = kbOf(id).db.all<{ id: string; title: string; reach: string; kind: string }>(`SELECT note_id AS id, title, reach, kind FROM kb_notes WHERE tenant_id = ? AND user_id = ? AND source_matter_id = ? ORDER BY updated_at DESC`, [id.tenantId, id.userId, mid]);
      return { items };
    },
    /** 交给团队或本所：先核有没有案情，再走知识库的批准。 */
    "kb.submit": (p, id) => {
      const k = kbOf(id);
      const mid = str(p?.matter_id);
      d.requireMatterWriter(mid, id);
      const n = noteOf(k, id.userId, str(p?.id));
      // 链接里的事项名、文件名交出去时会去掉（submitNoteToLibrary），按去掉之后的核
      const why = caseMarks(k, id.userId, wordsOf(withoutRefs(n)));
      if (why) throw new DomainError("validation", `不能给同事用：${why}。请改成一般说法再提交`, 422, { reason: "case_like" });
      // 给批准人的话同事也看得到
      const said = p?.note ? caseMarks(k, id.userId, str(p.note)) : null;
      if (said) throw new DomainError("validation", `给批准人的话里不能写案情：${said}。请改一下再提交`, 422, { reason: "case_like" });
      // 大家都会用到：自己还没核过的（AI 写的、导进来的）先核过再交
      if (n.status !== "active" || onlyFileDay(n)) throw new DomainError("validation", "这条你还没核对过。看过、点了“核过了”再交给同事", 422, { reason: "unchecked" });
      const same = n.library_matter_id === mid ? n.library_item_id : null;
      const r = k.db.tx(() => {
        const out = submitNoteToLibrary(d.depsOf(id), id.userId, mid, { title: n.title, aliases: JSON.parse(n.aliases), kind: n.kind, area: n.area, body: n.body, basis: n.basis, checked_on: n.checked_on, source_matter_id: n.source_matter_id, entry_id: same }, p?.note ? str(p.note) : null);
        k.db.run(`UPDATE kb_notes SET library_matter_id = ?, library_item_id = ? WHERE note_id = ?`, [mid, out.entry_id, n.note_id]);
        return out;
      });
      d.audit(id, "library.submitted", mid, r.submission);
      return view(id, n.note_id);
    },
  };
  /** 用来挑条目的文字：任务说明、方法名、事项名、案由，和已经采用的依据。 */
  const taskText = (id: Identity, mid: string, goal: string, skill: string): string => {
    const l = d.depsOf(id);
    const m = l.db.get<{ title: string; stage: string | null }>(`SELECT title, stage FROM matters WHERE matter_id = ?`, [mid]);
    return [goal, skill ? (d.skillTitle(skill) ?? "") : "", m?.title ?? "", m?.stage ?? "", ...activeAuthorities(l, mid).map((a) => a.name)].filter(Boolean).join("\n");
  };
  return {
    api,
    hooks: {
      snapshot: (p, id, matterId, goal) => {
        const list = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map(String))].slice(0, 20) : []);
        return knowledgeFor(runDeps(id), id.userId, matterId, list(p?.knowledge?.use), list(p?.knowledge?.ok), taskText(id, matterId, goal, str(p?.skill)));
      },
    },
  };
}
export { STATUS_TEXT };
