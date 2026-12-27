/**
 * 和同事一起编辑同一份文书（V57，D-689）：团队事项里打开编辑器就进这份文书的房间，几个人看到彼此正在写的字。
 *
 * - 房间里的内容 = 底稿（某一版转成的编辑器格式）+ 大家的改动，存在中继的加密日志里（office-room-log.ts），谁的电脑关了都不丢；
 * - 存成版本：同时只由一台电脑合成，写成普通的成果版本随事项同步；最后一个人关窗口时没存的自动存一版；
 * - 本机的工作副本（doc_drafts）是房间内容的一份抄本，侧栏、合成版本都照旧读它；抄本带房间记号，不参加空闲合成；
 * - 助手改稿、合并两版、准备签发前先请大家停一下，做完拿结果当新底稿重开一轮，各人的窗口自动接上；
 * - 断网久了只在本机往下写，连上后没人动过就接回去，动过就另存一版走“两版合并”。绝不丢字。
 * 中继没开、连不上、不是团队事项时回到原来的单人编辑。
 */
import { randomBytes } from "node:crypto";
import { extname } from "node:path";
import { DomainError } from "@zr-legal/domain";
import { AutoSaver, DocRoom, EDITABLE, RoomHost, type EditorHost, type RoomEvent, type RoomUser, type SharedDoc } from "@zr-legal/office";
import type { Identity } from "../identity.ts";
import { type ArtRow, artOf, commitDraft, discardDraft, editable, draftOf, docLineKey, lineageVersions, originalBytes, type PageDeps, tagDraft, touchedOf, workingBytes } from "./doc-page.ts";
import { saveFromEditor } from "./editor-draft.ts";
import { type LiveKeys, type LiveWire, type LogState, RoomLog, roomIdOf } from "./office-room-log.ts";
import type { HarvestResult } from "./learned.ts";

export interface OfficeRoomsDeps {
  host: () => Promise<EditorHost>;
  /** 这个事项能不能一起编辑；不能返回 null。 */
  live: (matterId: string, room: string) => LiveWire | null;
  keys: (matterId: string) => LiveKeys;
  deviceId: string;
  depsOf: (id: Identity) => PageDeps;
  canWrite: (matterId: string, id: Identity) => boolean;
  /** 催一次收、发。 */
  pull: () => void;
  push: () => void;
  notify: (m: Record<string, unknown> & { type: string }) => void;
  audit: (id: Identity, action: string, objectId: string, detail?: string) => void;
  onError?: (e: unknown) => void;
}

/** 各种等候的时长；用例调小。 */
export const ROOM_TIMING = { quietMs: 2_500, longestMs: 15_000, othersQuietMs: 8_000, othersLongestMs: 30_000, idleWaitMs: 10_000, claimWaitMs: 150_000, versionWaitMs: 30_000, forkAfterMs: 20_000, peekMs: 5_000, lingerMs: 20_000, handoverMs: 1_500 };
const NO_WRITE = "你现在不能改这个事项了（被移出、改成只看，或事项已结案）：已存的内容都在，之后的改动没有存";
/** 日志大过这个，趁没人在时换新的一轮。 */
const COMPACT_BYTES = 4 * 1024 * 1024;

const tick = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) return false;
    await tick(25);
  }
  return true;
}
const within = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, tick(ms).then(() => Promise.reject(new Error("timeout")))]);

export interface RoomPeer {
  user_id: string;
  name: string;
  view: boolean;
  me: boolean;
}
export interface RoomView {
  people: RoomPeer[];
  /** 有人请大家停一下；text 是给在场的人看的一句话。 */
  frozen: { me: boolean; text: string } | null;
  state: LogState;
}

/** 本机这一端的一个房间。 */
class OpenRoom {
  readonly key: string;
  readonly tag: string;
  readonly log: RoomLog;
  readonly host: RoomHost;
  readonly ext: string;
  readonly who: Identity;
  readonly art: ArtRow;
  /** 本机开着的窗口 → 编辑器连接编号。 */
  readonly windows = new Set<string>();
  readonly #m: OfficeRooms;
  /** 改动接在哪一版后面（本机已有的）；同事刚存、还没同步到的先记着。 */
  target: string;
  awaiting: string | null = null;
  rev = 0;
  /** 断网转成只在本机往下写那一刻：房间里有几条，之后撤到过第几条。 */
  fork: { at: number; low: number } | null = null;
  /** 断线期间在本机存过的版本，含到第几次改动。 */
  alone: { id: string; rev: number } | null = null;
  /** 我自己另外写的、进房间前各存成了哪几版：告诉界面，提示去合并。 */
  readonly kept: string[] = [];
  freezeId: string | null = null;
  /** 停下来的时候这份文书有哪些版本：之后多出来的就是这次做出来的。 */
  before: ReadonlySet<string> = new Set();
  name: string;
  dead = false;
  /** 窗口都关了，内容却还没存进这台电脑：留着接着试，存上了再收尾。 */
  stuck = false;
  readonly #saver: AutoSaver;
  #lastView = "";

  constructor(m: OfficeRooms, x: { key: string; room: string; art: ArtRow; who: Identity; name: string; log: RoomLog }) {
    this.#m = m;
    this.key = x.key;
    this.log = x.log;
    this.tag = `${x.room}/${x.log.gen}`;
    this.art = x.art;
    this.who = x.who;
    this.name = x.name;
    this.target = x.art.artifact_version_id;
    this.ext = extname(x.art.filename).slice(1).toLowerCase();
    this.host = new RoomHost(new DocRoom({ docId: this.tag.replace("/", "."), kind: EDITABLE[this.ext]!.kind }), x.log);
    this.#saver = new AutoSaver({
      rev: () => this.room.rev,
      write: () => this.#write(),
      again: () => this.#schedule(true),
      retryMs: () => m.t.longestMs,
      onSaved: () => {
        this.saidSaved();
        if (this.stuck) m.landedLate(this);
      },
      onFailed: (message) => {
        for (const sid of this.windows) m.d.notify({ type: "editor.failed", sid, message });
      },
    });
    this.host.onEvent((ev) => this.#on(ev));
  }
  get stored(): number {
    return this.#saver.stored;
  }
  set stored(rev: number) {
    this.#saver.stored = rev;
  }
  /** 最近一次没存进这台电脑的原因。 */
  get failed(): string | null {
    return this.#saver.failed;
  }
  /** 收掉了，或大家停下来之后换到了新的一轮：再写也进不去，窗口得重新打开。 */
  get over(): boolean {
    return this.dead || (this.log.state === "moved" && !this.fork && this.room.frozen?.sealed === true);
  }
  get room(): DocRoom {
    return this.host.room;
  }
  get deps(): PageDeps {
    return this.#m.d.depsOf(this.who);
  }
  /** 底稿与之后插进来的图片。 */
  get content(): { bin: Buffer; media: Map<string, Buffer> } {
    return { bin: this.log.bin!, media: this.log.media };
  }
  /** 房间里没有还没存成版本的内容。 */
  get clean(): boolean {
    return this.room.saved ? this.room.saved.rev === this.room.rev : !this.log.base?.dirty && this.room.rev === 0;
  }
  /** 房间内容对应的最近一版。 */
  get head(): string {
    return this.room.saved?.versionId ?? this.log.base!.version;
  }
  /** 还在的人：掉线超过中继时限的不算。 */
  alive(mid: string): boolean {
    const d = this.log.deviceOf(mid);
    return d === this.#m.d.deviceId ? true : !!d && this.log.here.has(d);
  }
  get others(): number {
    return this.room.members.filter((x) => this.log.deviceOf(x.connectionId) !== this.#m.d.deviceId && this.alive(x.connectionId)).length;
  }

  #on(ev: RoomEvent): void {
    if (ev.t === "cursor") return;
    if (this.log.local && this.fork && (ev.t === "changes" || ev.t === "unlockDoc") && ev.cutFrom >= 0) this.fork.low = Math.min(this.fork.low, ev.cutFrom);
    if (ev.t === "saved" && ev.versionId && ev.versionId !== this.target) {
      this.awaiting = ev.versionId;
      this.follow();
    }
    if (((ev.t === "changes" && ev.last) || ev.t === "unlockDoc" || ev.t === "graft") && this.room.rev !== this.stored) this.#schedule(ev.t === "graft" || this.log.deviceOf(ev.mid) !== this.#m.d.deviceId);
    this.tell();
  }

  /** 同事存的那一版同步到了：本机的抄本接到它后面。 */
  follow(): boolean {
    if (this.awaiting === null) return true;
    const deps = this.deps;
    if (!artOf(deps, this.awaiting)) {
      this.#m.d.pull();
      return false;
    }
    const was = this.target;
    this.target = this.awaiting;
    this.awaiting = null;
    deps.db.tx(() => this.dropCopy(was));
    this.rev = 0;
    this.stored = this.room.saved?.rev ?? this.stored;
    this.saidSaved();
    if (this.room.rev !== this.stored) this.#schedule(true);
    return true;
  }
  dropCopy(baseId: string): void {
    const d = draftOf(this.deps, baseId, this.who.userId);
    if (d && touchedOf(d).room === this.tag) discardDraft(this.deps, baseId, this.who.userId);
  }
  saidSaved(): void {
    for (const sid of this.windows) this.#m.d.notify({ type: "editor.saved", sid, artifact_version_id: this.target, rev: this.rev, pending: this.awaiting === null && this.#saver.pending });
  }

  view(): RoomView {
    const seen = new Map<string, RoomPeer>();
    for (const m of this.room.members) {
      if (!this.alive(m.connectionId)) continue;
      const me = m.idOriginal === this.who.userId;
      const had = seen.get(m.idOriginal);
      if (!had || (had.view && !m.view)) seen.set(m.idOriginal, { user_id: m.idOriginal, name: m.username, view: m.view, me });
    }
    const f = this.room.frozen;
    return { people: [...seen.values()], frozen: f ? { me: f.by.id === this.who.userId, text: f.by.id === this.who.userId ? "正在请同事停一下" : `${f.by.name}${WHY[f.why] ?? WHY.edit}` } : null, state: this.log.state };
  }
  tell(force = false): void {
    const v = this.view();
    const k = JSON.stringify(v);
    if (k === this.#lastView && !force) return;
    this.#lastView = k;
    for (const sid of this.windows) this.#m.d.notify({ type: "editor.room", sid, ...v });
  }

  // ─── 抄本 ───

  #schedule(others: boolean): void {
    if (this.dead || !this.#m.d.canWrite(this.art.matter_id, this.who)) return;
    const t = this.#m.t;
    if (others) this.#saver.soon(t.othersQuietMs, t.othersLongestMs);
    else this.#saver.soon(t.quietMs, t.longestMs);
  }
  catchUp(): void {
    this.#schedule(false);
  }
  /** 把房间内容抄进工作副本。 */
  store(): Promise<void> {
    return this.#saver.save();
  }
  async #write(): Promise<number | null> {
    if (this.awaiting !== null || !this.log.bin) return null;
    // 编辑途中被移出、改成只看或事项已结案：不再写
    if (!this.#m.d.canWrite(this.art.matter_id, this.who)) throw new DomainError("forbidden", NO_WRITE, 403);
    const out = await (await this.#m.d.host()).compose(this.room, this.content, this.ext, this.name);
    if (this.awaiting !== null) return null; // 合成这会儿同事存了新版：按新版重来
    const deps = this.deps;
    const authors = Object.fromEntries([...this.room.contributors].map(([uid, name]) => [name, uid]));
    const s = deps.db.tx(() => {
      const r = saveFromEditor(deps, { artifactVersionId: this.target, userId: this.who.userId, rev: this.rev, seen: "", bytes: out.bytes, authors: { ...authors, [this.name]: this.who.userId }, me: this.name });
      if (r.draft) tagDraft(deps, r.artifactVersionId, this.who.userId, this.log.local ? null : this.tag);
      return r;
    });
    this.target = s.artifactVersionId;
    this.rev = s.draft?.rev ?? 0;
    return out.rev;
  }

  /** 写的都有了着落：送到大家那里（返回 true），连不上的先记在这台电脑上（返回 false）。 */
  async landed(ms?: number): Promise<boolean> {
    if (await this.log.flushed(ms)) return true;
    if (this.log.unsentChanges) this.log.fork(true);
    return false;
  }
  /** 关窗之前：送不出去、又存不进这台电脑的，返回原因（窗口先别关）。 */
  async unkept(): Promise<string | null> {
    if (this.dead || !this.#m.d.canWrite(this.art.matter_id, this.who) || (await this.landed(3000))) return null;
    return this.store().then(
      () => null,
      () => this.failed,
    );
  }

  /** 存成一版。别人正在存就等他存完；存完没有新改动的，就用他那一版。 */
  async commit(): Promise<{ id: string; saved: boolean; learned?: HarvestResult }> {
    if (!this.#m.d.canWrite(this.art.matter_id, this.who)) throw new DomainError("forbidden", NO_WRITE, 403);
    if (!(await this.landed())) return this.#commitAlone();
    const caught = (): Promise<boolean> => until(() => this.follow(), this.#m.t.versionWaitMs);
    const late = (): DomainError => new DomainError("conflict", "同事刚存的那一版还没同步到这台电脑，请稍等几秒再存", 409);
    const claim = randomBytes(9).toString("hex");
    const end = Date.now() + this.#m.t.claimWaitMs;
    for (;;) {
      if (this.room.versionRight === null && this.clean) {
        if (!(await caught())) throw late();
        return { id: this.target, saved: false };
      }
      await this.log.append({ t: "askVersion", mid: claim });
      await until(() => this.room.versionRight !== null || this.log.state !== "live", 3000);
      if (this.room.versionRight === claim) break;
      if (Date.now() > end || this.log.state !== "live") throw new DomainError("conflict", "同事正在存这份文书，请稍后再试", 409);
      await until(() => this.room.versionRight === null || this.log.state !== "live", 5000);
    }
    let rev = this.room.rev;
    try {
      if (!(await caught())) throw late();
      if (this.clean) return { id: this.target, saved: false };
      await this.store();
      rev = this.stored;
      const deps = this.deps;
      const made = deps.db.tx(() => {
        tagDraft(deps, this.target, this.who.userId, null);
        return commitDraft(deps, this.target, this.who.userId);
      });
      if (made) {
        this.#m.d.audit(this.who, "draft.commit", made.art.artifact_version_id, made.art.sha256);
        this.target = made.art.artifact_version_id;
      }
      this.rev = 0;
      this.#m.d.push();
      await this.log.append({ t: "saved", mid: claim, rev, versionId: this.target });
      await until(() => this.room.versionRight !== claim, 5000);
      return { id: this.target, saved: made !== null, ...(made?.learned ? { learned: made.learned } : {}) };
    } finally {
      // 没存成：让给别人
      if (this.room.versionRight === claim) void this.log.append({ t: "saved", mid: claim, rev, versionId: null });
    }
  }
  /** 连不上：在本机存一版，连上后和同事的内容合并。 */
  async #commitAlone(): Promise<{ id: string; saved: boolean; learned?: HarvestResult }> {
    await this.store();
    const deps = this.deps;
    const made = deps.db.tx(() => commitDraft(deps, this.target, this.who.userId));
    if (made) {
      this.#m.d.audit(this.who, "draft.commit", made.art.artifact_version_id, made.art.sha256);
      this.target = made.art.artifact_version_id;
      this.alone = { id: this.target, rev: this.stored };
    }
    this.rev = 0;
    return { id: this.target, saved: made !== null, ...(made?.learned ? { learned: made.learned } : {}) };
  }

  stop(): void {
    this.dead = true;
    this.#saver.stop();
    this.host.dispose();
    this.log.close();
  }
}

export class OfficeRooms {
  readonly d: OfficeRoomsDeps;
  readonly t = ROOM_TIMING;
  readonly #rooms = new Map<string, OpenRoom>();
  /** 同一份文书的进出依次做。 */
  readonly #turn = new Map<string, Promise<unknown>>();
  readonly #bySid = new Map<string, OpenRoom>();
  #poke: NodeJS.Timeout | null = null;

  constructor(d: OfficeRoomsDeps) {
    this.d = d;
  }

  #serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.#turn.get(key) ?? Promise.resolve()).then(fn, fn);
    const done = p.catch(() => undefined);
    this.#turn.set(key, done);
    void done.then(() => this.#turn.get(key) === done && this.#turn.delete(key));
    return p;
  }

  /** 打开编辑器时：能一起编辑就进房间，不能返回 null（照单人编辑打开）。 */
  open(a: ArtRow, who: Identity, name: string, view: boolean): Promise<OpenRoom | null> {
    const key = docLineKey(a);
    return this.#serial(key, async () => {
      const old = this.#rooms.get(key);
      if (old && !old.dead && (old.log.state === "live" || old.log.state === "offline")) return this.#sameLine(old, a) ? old : null;
      return this.#reenter(old ?? null, a, who, name, view);
    });
  }

  async #reenter(old: OpenRoom | null, a: ArtRow, who: Identity, name: string, view: boolean): Promise<OpenRoom | null> {
    const key = docLineKey(a);
    if (old && !old.fork && old.log.unsentChanges) old.log.fork(true);
    if (old && old.log.state === "diverged") await old.store().catch((e) => this.d.onError?.(e));
    const s = await this.#enter(a, who, name, view).catch((e: unknown) => {
      this.d.onError?.(e);
      return null;
    });
    if (old) await this.#bringBack(old, s);
    if (s) this.#rooms.set(key, s);
    else this.#rooms.delete(key);
    if (s && !view) this.#absorbDrafts(s);
    this.#keepPoking();
    return s;
  }

  /** 这一版和房间里的是不是同一条线：两人各改出一版、还没合并时，落在另一支上的各改各的。 */
  #sameLine(s: OpenRoom, a: ArtRow): boolean {
    const deps = s.deps;
    if (!artOf(deps, s.head)) return true;
    const versions = lineageVersions(deps, a);
    const by = new Map(versions.map((v) => [v.artifact_version_id, v]));
    const under = (from: string, to: string): boolean => {
      for (let v = by.get(from); v; v = v.baseline_id ? by.get(v.baseline_id) : undefined) if (v.artifact_version_id === to) return true;
      return false;
    };
    return under(a.artifact_version_id, s.head) || under(s.head, a.artifact_version_id);
  }

  async #enter(a: ArtRow, who: Identity, name: string, view: boolean): Promise<OpenRoom | null> {
    const deps = this.d.depsOf(who);
    const room = roomIdOf(who.tenantId, a.matter_id, docLineKey(a));
    const wire = this.d.live(a.matter_id, room);
    if (!wire) return null;
    // 能不能拿这一版开新的一轮：只看的、不是最新一版的不行（照单人编辑的规矩请律师去最新一版）
    const mayStart = !view && editable(lineageVersions(deps, a), a.artifact_version_id);
    let p = await within(wire.peek(), this.t.peekMs);
    for (let n = 0; n < 6; n++) {
      if (p.gen === 0) {
        if (!mayStart) return null;
        const s = await this.#create(a, who, name, wire, room, 0, 0);
        if (s) return s;
        p = await wire.peek();
        continue;
      }
      const s = this.#attachLog(a, who, name, wire, room, p.gen);
      try {
        await s.log.start(p.next);
        // 开头的人正在传底稿：等一等；他半路走了就由我重开一轮
        if (!s.log.base) await until(() => s.log.base !== null || s.log.state !== "live" || (s.log.here.size > 0 && ![...s.log.here].some((d) => d !== this.d.deviceId)), 30_000);
        if (s.log.state !== "live") throw new Error(s.log.state);
        if (s.log.base) {
          if (!this.#sameLine(s, a) || (view && s.others === 0 && s.clean)) {
            s.stop();
            return null;
          }
          if (view) return s;
          await this.#sayGone(s);
          const latest = lineageVersions(deps, a).at(-1)?.artifact_version_id;
          const mine = draftOf(deps, a.artifact_version_id, who.userId);
          const own = mine !== null && touchedOf(mine).room === undefined;
          const stale = s.room.changes.length > 0 || latest !== s.head || own || s.log.bytes > COMPACT_BYTES;
          if (!(s.room.members.length === 0 && s.clean && artOf(deps, s.head) && stale)) {
            this.#settleOn(s);
            return s;
          }
        }
        if (!mayStart) {
          s.stop();
          return null;
        }
        const made = await this.#create(a, who, name, wire, room, p.gen, s.log.after);
        s.stop();
        if (made) return made;
      } catch (e) {
        s.stop();
        if (n === 5 || (e as { kind?: string }).kind === "denied") throw e;
      }
      p = await within(wire.peek(), this.t.peekMs);
    }
    return null;
  }

  /** 接到房间最近一版后面；那一版还没同步到的先等着。 */
  #settleOn(s: OpenRoom): void {
    s.stored = s.log.base!.dirty && !s.room.saved ? -1 : (s.room.saved?.rev ?? 0);
    if (s.head !== s.target) {
      s.awaiting = s.head;
      s.follow();
    }
    // 底稿里带着还没存成版本的内容：马上抄一份，侧栏才列得出同事刚改的
    s.catchUp();
  }

  #attachLog(a: ArtRow, who: Identity, name: string, wire: LiveWire, room: string, gen: number): OpenRoom {
    let s: OpenRoom | null = null;
    const log = new RoomLog({
      room,
      gen,
      wire,
      keys: this.d.keys(a.matter_id),
      me: { dev: this.d.deviceId, uid: who.userId },
      pull: () => this.d.pull(),
      forkAfterMs: this.t.forkAfterMs,
      onState: (state, code) => s && this.#onState(s, state, code),
      onFork: () => s && (s.fork = { at: s.room.changes.length, low: s.room.changes.length }),
      onChange: () => s?.tell(),
    });
    s = new OpenRoom(this, { key: docLineKey(a), room, art: a, who, name, log });
    return s;
  }

  #onState(s: OpenRoom, state: LogState, code: string | null): void {
    s.tell(true);
    if (state === "moved" || state === "denied" || state === "diverged") for (const sid of s.windows) this.d.notify({ type: "editor.moved", sid, why: code ?? state, artifact_version_id: s.target });
  }

  /** 用这一版（或我还没存的草稿）当底稿开新的一轮；被别人抢先返回 null。 */
  async #create(a: ArtRow, who: Identity, name: string, wire: LiveWire, room: string, expect: number, next: number): Promise<OpenRoom | null> {
    const deps = this.d.depsOf(who);
    const draft = draftOf(deps, a.artifact_version_id, who.userId);
    const base = await (await this.d.host()).base(draft ? workingBytes(deps, a, who.userId) : originalBytes(deps, a), extname(a.filename).slice(1).toLowerCase());
    let gen: number;
    try {
      gen = (await wire.renew(expect, next)).gen;
    } catch (e) {
      if ((e as { kind?: string }).kind === "moved") return null;
      throw e;
    }
    const s = this.#attachLog(a, who, name, wire, room, gen);
    s.log.bin = base.bin;
    for (const [n, b] of base.media) s.log.media.set(n, b);
    s.log.base = { version: a.artifact_version_id, ext: s.ext, dirty: draft !== null, files: ["Editor.bin", ...base.media.keys()] };
    void s.log.addBase(base, { version: a.artifact_version_id, ext: s.ext, dirty: draft !== null }).catch(() => undefined);
    void s.log.start(0);
    if (draft) {
      s.rev = draft.rev;
      tagDraft(deps, a.artifact_version_id, who.userId, s.tag);
    }
    return s;
  }

  /** 掉线的人还占着段落：替他说一声离开。 */
  async #sayGone(s: OpenRoom): Promise<void> {
    if (!this.d.canWrite(s.art.matter_id, s.who)) return;
    const gone = s.room.members.filter((m) => !s.alive(m.connectionId) || (s.log.deviceOf(m.connectionId) === this.d.deviceId && !s.windows.size));
    for (const m of gone) await s.log.append({ t: "leave", mid: m.connectionId });
    if (gone.length > 0) await until(() => gone.every((m) => !s.room.has(m.connectionId)), 5000);
  }

  /** 我自己以前没存的草稿：是这个房间抄下来的就丢掉（内容在房间里），自己单独写的另存一版，等合并。 */
  #absorbDrafts(s: OpenRoom): void {
    const deps = s.deps;
    for (const v of lineageVersions(deps, s.art)) {
      const d = draftOf(deps, v.artifact_version_id, s.who.userId);
      if (!d || d.running) continue;
      const tag = touchedOf(d).room;
      if (tag === s.tag && v.artifact_version_id === s.target) {
        s.rev = d.rev;
        continue;
      }
      try {
        const made = deps.db.tx(() => (tag === undefined ? commitDraft(deps, v.artifact_version_id, s.who.userId) : (discardDraft(deps, v.artifact_version_id, s.who.userId), null)));
        if (made) {
          s.kept.push(made.art.artifact_version_id);
          this.d.audit(s.who, "draft.commit", made.art.artifact_version_id, made.art.sha256);
          this.d.push();
        }
      } catch (e) {
        this.d.onError?.(e);
      }
    }
  }

  /** 断网期间写在本机的：没人动过房间就接上，动过就另存一版。 */
  async #bringBack(old: OpenRoom, now: OpenRoom | null): Promise<void> {
    const f = old.fork;
    const mine = f ? old.room.changes.slice(f.low) : [];
    const wrote = f !== null && (mine.length > 0 || f.low < f.at);
    old.dead = true;
    if (!wrote) {
      old.stop();
      return;
    }
    if (now && now.tag === old.tag) {
      for (const n of old.log.unsent) if (old.log.media.has(n)) await now.log.addFile(n, old.log.media.get(n)!);
      const mid = randomBytes(9).toString("hex");
      await now.log.append({ t: "graft", mid, user: { id: old.who.userId, name: old.name }, expect: f.at, from: f.low, changes: mine.map((c) => ({ change: c.change, time: c.time })) });
      await until(() => now.room.grafted(mid) !== undefined || now.log.state !== "live", 15_000);
      const at = now.room.grafted(mid);
      if (typeof at === "number") {
        const deps = old.deps;
        deps.db.tx(() => discardDraft(deps, old.target, old.who.userId));
        old.stop();
        // 断线时在本机存过版本：之后的版本接在它后面；存完又写过的，房间仍算没存
        if (old.alone) {
          await now.log.append({ t: "askVersion", mid });
          await now.log.append({ t: "saved", mid, rev: old.alone.rev === old.room.rev ? at : at - 1, versionId: old.alone.id });
        }
        return;
      }
    }
    old.dead = false;
    if (await this.#hold(old)) old.stop();
    // 存进了自己的工作副本（没有房间记号）：进了新房间的由 #absorbDrafts 另存一版；没进成的就是单人编辑接着写
  }

  /** 存进这台电脑的工作副本；没存上就留着这一份接着试，返回 false。 */
  async #hold(s: OpenRoom): Promise<boolean> {
    try {
      await s.store();
      return true;
    } catch (e) {
      this.d.onError?.(e);
      s.stuck = !(e instanceof DomainError && e.httpStatus === 403);
      return !s.stuck;
    }
  }

  /** 编辑器窗口开好了。 */
  attach(s: OpenRoom, sid: string): void {
    s.windows.add(sid);
    this.#bySid.set(sid, s);
    s.tell(true);
  }
  shared(s: OpenRoom): SharedDoc {
    return {
      host: s.host,
      base: async () => {
        await until(() => s.log.bin !== null && s.log.base !== null, 30_000);
        return s.content;
      },
      addImage: (name, bytes) => s.log.addFile(name, bytes),
      over: () => s.over,
    };
  }
  of(sid: string): OpenRoom | undefined {
    return this.#bySid.get(sid);
  }
  /** 这份文书可不可能有人一起编辑：团队事项、开着共享。 */
  possible(a: ArtRow): boolean {
    return !!EDITABLE[extname(a.filename).slice(1).toLowerCase()] && this.d.live(a.matter_id, "0".repeat(32)) !== null;
  }
  /** 本机正开着的房间。 */
  at(a: ArtRow): OpenRoom | undefined {
    const s = this.#rooms.get(docLineKey(a));
    return s && !s.dead ? s : undefined;
  }
  /** 手头改动交完了（大家先停一下时界面来说）。 */
  async idle(sid: string, mids: readonly string[]): Promise<void> {
    const s = this.#bySid.get(sid);
    if (s) for (const mid of mids) if (s.room.has(mid)) await s.log.append({ t: "idle", mid });
  }

  /** 窗口都关了、之前没存上的刚存上：接着收尾；已经有新的一份顶上的，存进工作副本就够了（下次打开时另存成一版）。 */
  landedLate(s: OpenRoom): void {
    s.stuck = false;
    if (this.#rooms.get(s.key) !== s) return s.stop();
    void this.#serial(s.key, () => this.#finish(s)).catch((e) => this.d.onError?.(e));
  }
  /** 窗口关了。最后一个人走时，没存的存成一版；还有同事在，内容留在房间里。 */
  async detach(sid: string): Promise<{ id: string; saved: boolean } | null> {
    const s = this.#bySid.get(sid);
    this.#bySid.delete(sid);
    s?.windows.delete(sid);
    if (!s || s.windows.size > 0 || s.freezeId) return null;
    // 界面换新内容是先关旧窗口再开新的：等一下，不把这个空档当成走了而多存一版
    if (await until(() => s.windows.size > 0 || s.dead, this.t.handoverMs)) return null;
    return this.#serial(s.key, () => this.#finish(s));
  }
  async #finish(s: OpenRoom): Promise<{ id: string; saved: boolean } | null> {
    if (s.dead || s.windows.size > 0 || s.freezeId) return null;
    // 房间换了一轮、我写的都在里面：抄本丢掉就行
    if (s.log.state === "moved" && !s.fork && !s.log.unsentChanges) {
      s.deps.db.tx(() => s.dropCopy(s.target));
      s.stop();
      if (this.#rooms.get(s.key) === s) this.#rooms.delete(s.key);
      return null;
    }
    // 断线期间写过、刚连上：先接回房间，再按最后一个人走来收尾
    if (s.fork && s.log.state === "moved") {
      const now = await this.#reenter(s, artOf(s.deps, s.target) ?? s.art, s.who, s.name, false);
      if (now) this.#linger(now);
      return null;
    }
    let made: { id: string; saved: boolean } | null = null;
    try {
      const writer = this.d.canWrite(s.art.matter_id, s.who);
      if (!(await s.log.flushed())) {
        // 连不上：写的留在本机的工作副本里，照单人编辑那样空闲时存成一版，下次打开再合并
        s.log.fork(true);
        if (writer && !(await this.#hold(s))) return null;
      } else if (writer) {
        await until(() => s.room.members.every((m) => s.log.deviceOf(m.connectionId) !== this.d.deviceId), 3000);
        await this.#sayGone(s);
        if (s.room.members.length === 0 && !s.clean && s.log.state === "live") made = await s.commit();
        else s.deps.db.tx(() => s.dropCopy(s.target));
      }
      await s.log.flushed();
    } catch (e) {
      this.d.onError?.(e);
    }
    s.stop();
    if (this.#rooms.get(s.key) === s) this.#rooms.delete(s.key);
    return made;
  }

  /**
   * 请大家先停一下，拿到此刻的内容（在我的工作副本里）。房间里没有别人、也没有没存的内容时不用停，返回 null。
   * 之后必须调 resume 或 release。
   */
  async pause(a: ArtRow, who: Identity, name: string, why: string): Promise<OpenRoom | null> {
    let s = this.at(a) ?? null;
    if (!s) {
      const wire = this.d.live(a.matter_id, roomIdOf(who.tenantId, a.matter_id, docLineKey(a)));
      const p = wire ? await within(wire.peek(), this.t.peekMs).catch(() => null) : null;
      if (!p || p.gen === 0 || !p.here.some((h) => h.d !== this.d.deviceId)) return null;
      s = await this.open(a, who, name, false);
    }
    // 已经停下来了（助手还在改，又排了一条）：照着做就行
    if (!s || s.freezeId || s.log.state !== "live") return null;
    const by: RoomUser = { id: who.userId, name };
    const mid = randomBytes(9).toString("hex");
    s.freezeId = mid;
    try {
      const f0 = s.room.frozen;
      if (f0 && !this.#holderGone(s)) throw new DomainError("conflict", `${f0.by.name}${WHY[f0.why] ?? "正在处理这份文书"}，等做完再试`, 409);
      if (f0) await s.log.append({ t: "freeze", mid, stage: "off", by, why });
      await s.log.append({ t: "freeze", mid, stage: "ask", by, why });
      await until(() => s!.room.frozen !== null, 8000);
      if (s.room.frozen?.mid !== mid) throw new DomainError("conflict", "同事正在处理这份文书，等做完再试", 409);
      await until(() => s!.room.busy.every((m) => !s!.alive(m)), this.t.idleWaitMs);
      await s.log.append({ t: "freeze", mid, stage: "seal", by, why });
      if (!(await until(() => s!.room.frozen?.sealed === true, 8000))) throw new DomainError("conflict", "没能请同事停下来，请稍后再试", 409);
      if (!(await until(() => s!.follow(), this.t.versionWaitMs))) throw new DomainError("conflict", "同事刚存的那一版还没同步到这台电脑，请稍等几秒再试", 409);
      await s.store();
      const deps = s.deps;
      deps.db.tx(() => tagDraft(deps, s!.target, who.userId, null));
      s.before = new Set(lineageVersions(deps, a).map((v) => v.artifact_version_id));
      return s;
    } catch (e) {
      await this.release(s);
      throw e;
    }
  }
  #holderGone(s: OpenRoom): boolean {
    const f = s.room.frozen!;
    const d = s.log.deviceOf(f.mid);
    // 发起停下的不是某个窗口，按人找：他的电脑都不在了才算走了
    return d ? !s.log.here.has(d) : ![...s.log.here].some((x) => s.log.userOf(x) === f.by.id);
  }

  /** 做完了：拿最新的内容当底稿重开一轮，大家的窗口自动接上。 */
  resume(s: OpenRoom, madeId?: string): Promise<void> {
    return this.#serial(s.key, async () => {
      const deps = s.deps;
      const fresh = lineageVersions(deps, s.art).findLast((v) => !s.before.has(v.artifact_version_id) && v.created_by === s.who.userId);
      const last = artOf(deps, madeId ?? fresh?.artifact_version_id ?? s.target)!;
      // 什么也没改成：放开就行，不让大家的窗口白白重开
      if (last.artifact_version_id === s.target && (draftOf(deps, s.target, s.who.userId)?.rev ?? 0) === s.rev) return void (await this.#letGo(s));
      const room = s.tag.split("/")[0]!;
      const wire = this.d.live(last.matter_id, room);
      let made: OpenRoom | null = null;
      for (let n = 0; wire && !made && n < 5 && s.log.state === "live"; n++) made = await this.#create(last, s.who, s.name, wire, room, s.log.gen, s.log.after).catch(() => null);
      if (!made) return void (await this.#apart(s, last.artifact_version_id));
      s.freezeId = null;
      this.d.push();
      this.#rooms.set(s.key, made);
      for (const sid of s.windows) this.d.notify({ type: "editor.moved", sid, why: "renewed", artifact_version_id: made.target });
      s.stop();
      this.#linger(made);
    });
  }
  /** 做完了却换不上（这会儿断了网）：做好的在我的工作副本里，窗口改开那一份接着写；连上后另存一版，和同事的合并。 */
  async #apart(s: OpenRoom, target: string): Promise<void> {
    const mid = s.freezeId;
    s.freezeId = null;
    if (mid && s.log.state === "live") await within(s.log.append({ t: "freeze", mid, stage: "off", by: { id: s.who.userId, name: s.name }, why: "" }), 5000).catch(() => undefined);
    if (this.#rooms.get(s.key) === s) this.#rooms.delete(s.key);
    for (const sid of s.windows) this.d.notify({ type: "editor.moved", sid, why: "apart", artifact_version_id: target });
    s.stop();
  }
  /** 还没有窗口接着用它：过一会儿没人来就收掉。 */
  #linger(s: OpenRoom): void {
    setTimeout(() => void (s.windows.size === 0 && this.#serial(s.key, () => this.#finish(s))), this.t.lingerMs).unref();
  }
  /** 没做成、或不用换底稿：放开，大家接着改。 */
  release(s: OpenRoom): Promise<void> {
    return this.#serial(s.key, () => this.#letGo(s));
  }
  async #letGo(s: OpenRoom): Promise<void> {
    const mid = s.freezeId;
    s.freezeId = null;
    if (s.dead) return;
    if (mid && s.room.frozen?.mid === mid) {
      await s.log.append({ t: "freeze", mid, stage: "off", by: { id: s.who.userId, name: s.name }, why: "" });
      // 放开真的生效了才算完：界面接着重试同一件事时，不会撞上自己刚才那一次
      await until(() => s.room.frozen?.mid !== mid || s.log.state !== "live", 5000);
    }
    if (s.log.state === "live" && draftOf(s.deps, s.target, s.who.userId)) s.deps.db.tx(() => tagDraft(s.deps, s.target, s.who.userId, s.tag));
    if (s.windows.size === 0) await this.#finish(s);
  }

  /** 收到了同事的版本：等着的马上接上，不等下一轮。 */
  arrived(): void {
    for (const s of this.#rooms.values()) if (!s.dead) s.follow();
  }

  /** 定时看一眼：掉线的人替他离开、等同步的版本到了没有、发起停下的人不在了就放开。 */
  #keepPoking(): void {
    this.#poke ??= setInterval(() => {
      for (const s of this.#rooms.values()) {
        if (s.dead || s.log.state !== "live") continue;
        s.follow();
        s.tell();
        if (!this.d.canWrite(s.art.matter_id, s.who)) continue;
        void this.#sayGoneIfAny(s);
        if (s.room.frozen && !s.freezeId && Date.now() - s.room.frozen.at > 60_000 && this.#holderGone(s)) void s.log.append({ t: "freeze", mid: s.room.frozen.mid, stage: "off", by: { id: s.who.userId, name: s.name }, why: "" });
      }
      if (this.#rooms.size === 0 && this.#poke) {
        clearInterval(this.#poke);
        this.#poke = null;
      }
    }, 3000);
    this.#poke.unref();
  }
  async #sayGoneIfAny(s: OpenRoom): Promise<void> {
    if (s.windows.size > 0 && s.room.members.some((m) => !s.alive(m.connectionId))) await this.#sayGone(s).catch(() => undefined);
  }

  /** 带房间记号、窗口已关的抄本（上次没来得及收尾）：能进房间就收尾。每分钟一次。 */
  async settle(who: Identity): Promise<void> {
    const deps = this.d.depsOf(who);
    const rows = deps.db.all<{ base_version_id: string }>(`SELECT base_version_id FROM doc_drafts WHERE user_id = ? AND running IS NULL AND touched LIKE '%"room":%'`, [who.userId]);
    for (const r of rows) {
      const a = artOf(deps, r.base_version_id);
      if (!a || this.at(a) || touchedOf(draftOf(deps, r.base_version_id, who.userId)).room === undefined) continue;
      const s = await this.open(a, who, deps.memberName(who.userId) ?? "我", false);
      if (s && s.windows.size === 0) await this.#serial(s.key, () => this.#finish(s));
    }
  }

  /** 退出前收尾；中继不通时不久等。 */
  async close(): Promise<void> {
    if (this.#poke) clearInterval(this.#poke);
    for (const s of this.#rooms.values()) s.windows.clear();
    await Promise.race([Promise.all([...this.#rooms.values()].map((s) => this.#serial(s.key, () => this.#finish(s)))), tick(12_000)]);
    for (const s of this.#rooms.values()) s.stop();
    this.#rooms.clear();
  }
}

export type { OpenRoom };
/** 停下的原因：给在场的人看的话。 */
export const WHY: Readonly<Record<string, string>> = {
  ai: "正在让助手改这份文书",
  merge: "正在合并两个版本",
  import: "正在把 Word 里改的写回来",
  signoff: "正在准备签发",
  edit: "正在处理这份文书",
};
