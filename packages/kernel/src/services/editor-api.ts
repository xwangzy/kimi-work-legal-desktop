/**
 * 编辑器接口（V57）：editor.open / editor.save / editor.close / editor.state，以及用同一引擎排版的 PDF。
 *
 * 成果：能改的打开即编辑，改动存进工作副本；材料与旧版本只看。编辑器网页与内核之间的内容往来走 OfficeEngine.handle，不经界面。
 */
import { extname } from "node:path";
import { DomainError, notFound, validation } from "@zr-legal/domain";
import { withFrozenCols, xlsxSheetWidths } from "@zr-legal/docx-engine";
import { EDITABLE, type EditorHost } from "@zr-legal/office";
import type { Identity } from "../identity.ts";
import type { DocPageApiDeps } from "./doc-page-api.ts";
import { type ArtRow, artOf, commitDraft, isWord, docLineKey } from "./doc-page.ts";
import { editorDocument, followCommitted, saveAside, saveFromEditor } from "./editor-draft.ts";
import type { OfficeEngine } from "./office-engine.ts";
import type { OfficeRooms, OpenRoom, RoomView } from "./office-rooms.ts";

export interface EditorApiDeps extends DocPageApiDeps {
  engine: OfficeEngine;
  /** 团队事项里和同事一起编辑 */
  rooms: OfficeRooms;
  /** 材料原件（已核对能不能看、有没有被隔离）。 */
  material: (documentVersionId: string, who: Identity) => { filename: string; bytes: Buffer };
  /** 将要交出去的对外版（已过导出检查）。 */
  external: (p: any, who: Identity) => Promise<{ filename: string; bytes: Buffer }>;
  /** 通用办公做出来的文件。 */
  officeFile: (p: any, who: Identity) => { filename: string; bytes: Buffer };
  /** 界面推送：编辑器自动存了一次（pending：又写了新的，马上再存；aside：在别处也改过，另存成了一版）、没存上 */
  notify: (m: { type: "editor.saved"; sid: string; artifact_version_id: string; rev: number; pending: boolean; aside?: true } | { type: "editor.failed"; sid: string; message: string }) => void;
}

interface Opened {
  userId: string;
  /** 现在还看不看得到：事项设了隔离、人被移出之后抛错。本人的办公成品没有这一问 */
  still?: () => unknown;
  /** 成果的编辑会话：存到哪一版的工作副本 */
  /** seen：编辑器手头那份内容的指纹（EditorDocument.sha） */
  target: { artifactVersionId: string; rev: number; seen: string } | null;
  /** 和同事一起编辑的房间 */
  room?: OpenRoom;
  /** 界面已离开、正在交手头的改动；关好了 resolve */
  leaving?: Promise<void>;
  gone?: () => void;
}

/** 离开的窗口最多等多久：界面自己等编辑器交字是 5 秒。 */
const LEAVE_MS = 8_000;

/** 只看的表格有多宽；读不出来就照原大小显示，不挡着打开。 */
function widthsOf(filename: string, bytes: Buffer): { sheetWidths?: number[][] } {
  if (extname(filename).toLowerCase() !== ".xlsx") return {};
  try {
    return { sheetWidths: xlsxSheetWidths(bytes) };
  } catch {
    return {};
  }
}

/** 自己做的表只看时补冻左边几列（早先做的没冻）；读不出来就照原样开。 */
function shown(filename: string, bytes: Buffer): Buffer {
  if (extname(filename).toLowerCase() !== ".xlsx") return bytes;
  try {
    return withFrozenCols(bytes);
  } catch {
    return bytes;
  }
}

type Handler = (p: any, id: Identity) => unknown;

export function createEditorApi(d: EditorApiDeps): Record<string, Handler> {
  const open = new Map<string, Opened>();
  const mine = (p: any, id: Identity): { sid: string; o: Opened } => {
    const sid = String(p?.sid ?? "");
    const o = open.get(sid);
    if (!o || o.userId !== id.userId) throw new DomainError("not_found", "这个编辑窗口已关闭，请重新打开。", 404);
    return { sid, o };
  };
  const extOf = (name: string): string => extname(name).slice(1).toLowerCase();
  const writable = (a: ArtRow, id: Identity): boolean => {
    try {
      d.requireMatterWriter(a.matter_id, id);
      return true;
    } catch {
      return false;
    }
  };

  return {
    /** 这台电脑上能不能用编辑器、能开哪些文件（界面据此决定显示哪种页面）。 */
    "editor.capabilities": () => ({ available: d.engine.available, extensions: d.engine.available ? Object.keys(EDITABLE) : [] }),

    "editor.open": async (p, id) => {
      const theme = p?.theme === "dark" ? "dark" : "light";
      const host = await d.engine.host();
      // 只看的几种来源：对外版成品、通用办公的产出、材料原件
      if (p?.external || p?.office || p?.document_version_id) {
        const m = p.external ? await d.external(p.external, id) : p.office ? d.officeFile(p.office, id) : d.material(String(p.document_version_id), id);
        const r = host.open({ ...widthsOf(m.filename, m.bytes), bytes: m.bytes, ext: extOf(m.filename), title: m.filename, user: { id: id.userId, name: d.nameOf(id.userId, id.tenantId) ?? "我" }, view: true, trackChanges: false, theme, ...(typeof p.password === "string" && p.password ? { password: p.password.slice(0, 200) } : {}) });
        const doc = p.external ? String(p.external.artifact_version_id ?? "") : "";
        open.set(r.sid, { userId: id.userId, target: null, ...(p.office ? {} : { still: () => (p.external ? d.requireArtifact(doc, id) : d.material(String(p.document_version_id), id)) }) });
        return { ...(await ready(r.sid)), page: r.page, view: true, rev: 0 };
      }
      const a = d.requireArtifact(String(p?.artifact_version_id ?? ""), id);
      const deps = d.depsOf(id);
      const view = p?.view === true || !writable(a, id);
      // 团队事项：进房间和同事一起编辑；明确只要看某一版（view）的不进
      const joined = p?.view === true ? null : await inRoom(a, id, view, p?.reopen === true, theme);
      if (joined) return joined;
      if (!view) await settleOthers(host, a, id);
      const doc = editorDocument(deps, a.artifact_version_id, id.userId, { view, reopen: p?.reopen === true });
      let aside = false;
      const o: Opened = { userId: id.userId, still: () => d.requireArtifact(a.artifact_version_id, id), target: view ? null : { artifactVersionId: a.artifact_version_id, rev: doc.rev, seen: doc.sha } };
      const title = deps.restore ? deps.restore(a.matter_id, a.filename).text : a.filename;
      const r = host.open({
        ...(view ? widthsOf(a.filename, doc.bytes) : {}),
        bytes: view ? shown(a.filename, doc.bytes) : doc.bytes,
        ext: extOf(a.filename),
        title,
        user: { id: id.userId, name: doc.author },
        view,
        trackChanges: isWord(a),
        people: doc.people,
        theme,
        ...(view
          ? {}
          : {
              onAutosave: async (out) => {
                const t = o.target!;
                // 开着编辑器的这段时间里，人可能被移出、改成只看，事项可能结案：每次写都重新核
                d.requireMatterWriter(a.matter_id, id);
                const save = { artifactVersionId: t.artifactVersionId, userId: id.userId, rev: t.rev, seen: t.seen, bytes: out.bytes, authors: { [doc.author]: id.userId } };
                aside = false;
                try {
                  const s = deps.db.tx(() => saveFromEditor(deps, save));
                  o.target = { artifactVersionId: s.artifactVersionId, rev: s.draft?.rev ?? 0, seen: s.seen };
                } catch (e) {
                  // 这份稿子在别处也改过：编辑器里写的另存成一版，两边都不丢
                  if (!(e instanceof DomainError && e.code === "stale_change")) throw e;
                  o.target = { ...deps.db.tx(() => saveAside(deps, save)), rev: 0 };
                  d.audit(id, "draft.commit", o.target.artifactVersionId);
                  aside = true;
                }
              },
              onSaved: (x) => d.notify({ type: "editor.saved", sid: r.sid, artifact_version_id: o.target!.artifactVersionId, rev: o.target!.rev, ...x, ...(aside ? { aside: true as const } : {}) }),
              onSaveFailed: (message) => d.notify({ type: "editor.failed", sid: r.sid, message }),
            }),
      });
      open.set(r.sid, o);
      if (!view) d.audit(id, "editor.open", a.artifact_version_id);
      return { ...(await ready(r.sid)), page: r.page, view, artifact_version_id: a.artifact_version_id, rev: doc.rev };
    },

    /** 界面让编辑器交出手头改动之后调：现在就存进工作副本；commit 时顺带合成一版。 */
    "editor.save": async (p, id) => {
      const { sid, o } = mine(p, id);
      if (!o.target) throw validation("这份文件是只看的，没有可保存的改动");
      d.requireMatterWriter(o.room ? o.room.art.matter_id : d.requireArtifact(o.target.artifactVersionId, id).matter_id, id);
      if (o.room) {
        const s = o.room;
        if (s.over) throw new DomainError("conflict", "这份文书已经换到新的内容上，请重新打开", 409, { reason: "moved" });
        await s.landed();
        if (p?.commit === true) {
          const c = await s.commit();
          return { artifact_version_id: c.id, rev: s.rev, committed: c.saved, ...(c.learned ? { learned: c.learned } : {}) };
        }
        await s.store();
        return { artifact_version_id: s.target, rev: s.rev, committed: false };
      }
      const host = await d.engine.host();
      await host.save(sid);
      if (p?.commit !== true) return { artifact_version_id: o.target.artifactVersionId, rev: o.target.rev, committed: false };
      const deps = d.depsOf(id);
      const t = o.target;
      // 空闲时可能已经合成过一版：接着那一版算
      const at = followCommitted(deps, t.artifactVersionId, id.userId, t.seen).id;
      const made = deps.db.tx(() => commitDraft(deps, at, id.userId));
      if (!made) {
        o.target = { artifactVersionId: at, rev: 0, seen: t.seen };
        return { artifact_version_id: at, rev: 0, committed: false };
      }
      d.audit(id, "draft.commit", made.art.artifact_version_id, made.art.sha256);
      o.target = { artifactVersionId: made.art.artifact_version_id, rev: 0, seen: made.art.sha256 };
      return { artifact_version_id: made.art.artifact_version_id, rev: 0, committed: true, ...(made.learned ? { learned: made.learned } : {}) };
    },

    "editor.state": async (p, id) => {
      const { sid, o } = mine(p, id);
      // 开着的时候事项设了隔离、人被移出：窗口关掉，里面的字不留在屏幕上（界面收到治理变化后来问一次）
      try {
        o.still?.();
      } catch {
        open.delete(sid);
        o.gone?.();
        if (o.room) await d.rooms.detach(sid).catch(() => undefined);
        await (await d.engine.host()).close(sid, true);
        return { open: false, denied: true, unsaved: 0, failed: null, artifact_version_id: null, rev: null, members: [] };
      }
      if (o.room) return { open: !o.room.dead, unsaved: o.room.room.rev - Math.max(0, o.room.stored), failed: o.room.failed, artifact_version_id: o.room.target, rev: o.room.rev, members: o.room.room.members.map((m) => ({ id: m.idOriginal, name: m.username, view: m.view })), room: o.room.view() };
      const s = (await d.engine.host()).state(sid);
      return { open: s !== null, unsaved: s ? s.rev - s.stored : 0, failed: s?.failed ?? null, artifact_version_id: o.target?.artifactVersionId ?? null, rev: o.target?.rev ?? null, members: s?.members ?? [] };
    },

    /** 大家先停一下：这个窗口的手头改动交完了。 */
    "editor.idle": async (p, id) => {
      const { sid, o } = mine(p, id);
      const mid = (await d.engine.host()).midOf(sid);
      if (o.room && mid) await d.rooms.idle(sid, [mid]);
      return { ok: true };
    },

    /**
     * 马上要让编辑器交出手头的改动。和同事那边刚断开的，从此刻起先写在这台电脑上，不然编辑器一直等不到许可、交不出来。
     * leaving：界面已离开，交完就关；同一份文书这时又打开的，等它交完。
     */
    "editor.handover": async (p, id) => {
      const { o } = mine(p, id);
      if (p?.leaving === true) o.leaving ??= new Promise((done) => (o.gone = done));
      if (o.room?.log.state === "offline") o.room.log.fork(true);
      return { ok: true };
    },

    /** 关窗。写的还没存上时不关（closed 为 false），内容留着接着试；存上后会推送 editor.saved，那时再关一次。 */
    "editor.close": async (p, id) => {
      const { sid, o } = mine(p, id);
      const host = await d.engine.host();
      if (o.room) {
        const why = o.target ? await o.room.unkept() : null;
        if (why) return { closed: false, failed: why };
      }
      if (!(await host.close(sid))) return { closed: false, failed: host.state(sid)?.failed ?? null };
      open.delete(sid);
      o.gone?.();
      if (!o.room) return { closed: true, artifact_version_id: o.target?.artifactVersionId ?? null, rev: o.target?.rev ?? null };
      const made = await d.rooms.detach(sid);
      return { closed: true, artifact_version_id: made?.id ?? o.room.target, rev: made ? 0 : o.room.rev };
    },
  };

  /**
   * 同一份文书我上一次开的窗口还在（刚离开又回来、界面重载过）：等它把手头的交完，存下，关掉，再按存好的打开。
   * 两个窗口各拿一份底稿的话，后存的会被当成“在别处改过”。
   */
  async function settleOthers(host: EditorHost, a: ArtRow, id: Identity): Promise<void> {
    const deps = d.depsOf(id);
    for (const [sid, o] of [...open]) {
      const was = o.target && !o.room && o.userId === id.userId ? artOf(deps, o.target.artifactVersionId) : null;
      if (!was || docLineKey(was) !== docLineKey(a)) continue;
      if (o.leaving) await Promise.race([o.leaving, new Promise((r) => setTimeout(r, LEAVE_MS))]);
      if (!open.has(sid)) continue;
      if (!(await host.close(sid))) throw new DomainError("conflict", `上一次写的还没有存上（${host.state(sid)?.failed ?? "原因不明"}），正在接着试。存上以后再打开。`, 409, { reason: "unsaved" });
      open.delete(sid);
    }
  }

  /** 进这份文书的房间；不能一起编辑的返回 null，照单人编辑打开。 */
  async function inRoom(a: ArtRow, id: Identity, view: boolean, reopen: boolean, theme: "light" | "dark"): Promise<Record<string, unknown> | null> {
    const deps = d.depsOf(id);
    const doc = editorDocument(deps, a.artifact_version_id, id.userId, { view, reopen, room: true });
    const s = await d.rooms.open(a, id, doc.author, view);
    if (!s) return null;
    const title = deps.restore ? deps.restore(a.matter_id, a.filename).text : a.filename;
    const people = { ...doc.people };
    for (const [uid, name] of s.room.contributors) if (uid !== id.userId) people[name] ??= "member";
    const r = (await d.engine.host()).open({ bytes: Buffer.alloc(0), ext: extOf(a.filename), title, user: { id: id.userId, name: s.name }, view, trackChanges: isWord(a), ...(view ? widthsOf(a.filename, doc.bytes) : {}), people, theme, shared: d.rooms.shared(s) });
    const o: Opened = { userId: id.userId, still: () => d.requireArtifact(a.artifact_version_id, id), target: view ? null : { artifactVersionId: s.target, rev: s.rev, seen: "" }, room: s };
    open.set(r.sid, o);
    d.rooms.attach(s, r.sid);
    if (!view) d.audit(id, "editor.open", a.artifact_version_id);
    return { ...(await ready(r.sid)), page: r.page, view, artifact_version_id: s.target, rev: s.rev, room: s.view() satisfies RoomView, ...(s.kept.length > 0 ? { kept: s.kept.splice(0) } : {}) };
  }

  /** 等底稿转好再回给界面：有密码、已损坏的在这里就说清楚，不让律师对着空白页。 */
  async function ready(sid: string): Promise<{ sid: string }> {
    const host = await d.engine.host();
    try {
      await host.opened(sid);
      return { sid };
    } catch (e) {
      open.delete(sid);
      await host.close(sid, true);
      throw e;
    }
  }
}

export function materialForEditor(row: { filename: string; matter_id: string; storage_mode: string; quarantined_at: string | null } | undefined, read: () => Buffer, quarantine: () => string): { filename: string; bytes: Buffer } {
  if (!row) throw notFound("文档");
  if (row.quarantined_at) throw new DomainError("conflict", quarantine(), 409, { reason: "quarantined" });
  if (row.storage_mode !== "import") throw new DomainError("unsupported_file", "这份材料没有留原件，只能看识别出的文字", 422);
  return { filename: row.filename, bytes: read() };
}
