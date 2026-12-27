/**
 * 一份文书的协同房间：确定性状态机。
 *
 * 每台电脑各自持有一个房间副本，按同一份有序日志逐条推演，得到相同的参与人、占用、保存权和改动序列——
 * 所以中继只需要给加密后的日志排先后，不需要看到（也不参与判断）任何内容。只有本人一个人编辑时，日志就在本机内存里。
 *
 * 约束：apply 只能用事件本身和已有状态做判断，不读时钟、不取随机数、不看本机环境；时间一律用日志给的 at。
 */
import { blockKey, canHold, isBlock, shiftHeldRanges, type EditorKind, type HeldLock, type LockBlock } from "./locks.ts";

/** 申请存版本后多久没存完就让给别人：上百页的稿子合成也在几秒内。 */
export const VERSION_RIGHT_MS = 120_000;
/** 保存权最长占用：持有者断线又没人宣告离开时，超过这个时间别人可以接手。 */
export const SAVE_RIGHT_MS = 60_000;

export interface RoomUser {
  /** 律师账号编号（作者归属用）。 */
  id: string;
  name: string;
}

export type RoomEvent =
  | { t: "join"; mid: string; at: number; user: RoomUser; view: boolean }
  | { t: "leave"; mid: string; at: number }
  | { t: "lock"; mid: string; at: number; blocks: unknown[] }
  | { t: "askSave"; mid: string; at: number }
  | { t: "unSave"; mid: string; at: number }
  | {
      t: "changes";
      mid: string;
      at: number;
      /** 编辑器给出的改动，每条已是一段序列化文本。 */
      changes: string[];
      first: boolean;
      last: boolean;
      /** 一个人编辑时撤销会把尾部改动整段替换掉；-1 为不替换。 */
      cutFrom: number;
      release: boolean;
      unlock: boolean;
      sheetInfo?: string | null;
      cell: boolean;
    }
  | { t: "unlockDoc"; mid: string; at: number; cutFrom: number; release: boolean; unlock: boolean }
  | { t: "cursor"; mid: string; at: number; cursor: string }
  /** 要把现在的内容存成一个版本：同时只让一个人存，免得两人各存一份一样的。 */
  | { t: "askVersion"; mid: string; at: number }
  /** 已把到第 rev 次为止的内容存成一个版本（mid 是申请时用的那个）；versionId 为空是没存成，让给别人。 */
  | { t: "saved"; mid: string; at: number; rev: number; versionId: string | null }
  /** 请大家先停一下（助手要改、要合并版本）：ask 请交出手头改动，seal 起不再收改动，off 接着改。 */
  | { t: "freeze"; mid: string; at: number; stage: "ask" | "seal" | "off"; by: RoomUser; why: string }
  /** 手头改动已经交完。 */
  | { t: "idle"; mid: string; at: number }
  /** 断线期间自己写的改动接回来：这期间没有别人写过才接得上。 */
  | { t: "graft"; mid: string; at: number; user: RoomUser; expect: number; from: number; changes: { change: string; time: number }[] };

/** 编辑器协议里的参与人条目。 */
export interface Participant {
  id: string;
  idOriginal: string;
  username: string;
  indexUser: number;
  view: boolean;
  connectionId: string;
  isCloseCoAuthoring: false;
}

export interface ChangeRecord {
  docid: string;
  change: string;
  time: number;
  user: string;
  useridoriginal: string;
}

export type EditorMessage = { type: string } & Record<string, unknown>;

export interface Effect {
  to: string;
  msg: EditorMessage;
}

interface Member {
  mid: string;
  uid: string;
  index: number;
  user: RoomUser;
  view: boolean;
  /** 还在等前一位把手头改动交出来，没进入编辑。 */
  waiting: boolean;
}

export interface Freeze {
  mid: string;
  by: RoomUser;
  why: string;
  at: number;
  sealed: boolean;
}

export interface RoomOptions {
  docId: string;
  kind: EditorKind;
  /** 单条下发给编辑器的改动上限（字符）；大文书分批给。 */
  chunkChars?: number;
}

export class DocRoom {
  readonly docId: string;
  readonly kind: EditorKind;
  readonly changes: ChangeRecord[] = [];
  readonly #members = new Map<string, Member>();
  readonly #locks = new Map<string, HeldLock>();
  readonly #chunk: number;
  #nextIndex = 1;
  #rev = 0;
  #saveRight: { mid: string; at: number } | null = null;
  /** 第二位进来时，先请第一位交出手头改动；交出来之前后来的人都等着。 */
  #handover: string | null = null;
  #saved: { rev: number; versionId: string } | null = null;
  #versionRight: { mid: string; at: number } | null = null;
  #freeze: Freeze | null = null;
  readonly #idle = new Set<string>();
  readonly #grafted = new Map<string, number | false>();
  #contributors = new Map<string, string>();

  constructor(o: RoomOptions) {
    this.docId = o.docId;
    this.kind = o.kind;
    this.#chunk = o.chunkChars ?? 1_500_000;
  }

  get members(): Participant[] {
    return [...this.#members.values()].map(participant);
  }
  /** 内容改到第几次：撤掉几条又写几条，条数可能不变，次数一定往前走。存没存过都按它比。 */
  get rev(): number {
    return this.#rev;
  }
  /** 最近存成的版本，含到第几次改动。 */
  get saved(): { rev: number; versionId: string } | null {
    return this.#saved;
  }
  /** 轮到谁存版本。 */
  get versionRight(): string | null {
    return this.#versionRight?.mid ?? null;
  }
  get frozen(): Freeze | null {
    return this.#freeze;
  }
  /** 能改的人里，还没说“手头改动交完了”的。 */
  get busy(): string[] {
    return [...this.#members.values()].filter((m) => !m.view && !m.waiting && !this.#idle.has(m.mid)).map((m) => m.mid);
  }
  /** 接回来的改动接上后内容是第几次；接不上为 false，还没轮到时为 undefined。 */
  grafted(mid: string): number | false | undefined {
    return this.#grafted.get(mid);
  }
  /** 动过这份文书的人（账号编号 → 姓名），按第一次改动的先后。 */
  get contributors(): ReadonlyMap<string, string> {
    return this.#contributors;
  }
  locksOf(mid: string): LockBlock[] {
    const uid = this.#members.get(mid)?.uid;
    return uid === undefined ? [] : [...this.#locks.values()].filter((h) => h.user === uid).map((h) => h.block);
  }
  /** 编辑器协议里的连接编号（账号编号 + 序号）。 */
  uidOf(mid: string): string | null {
    return this.#members.get(mid)?.uid ?? null;
  }
  has(mid: string): boolean {
    return this.#members.has(mid);
  }

  apply(ev: RoomEvent): Effect[] {
    switch (ev.t) {
      case "join":
        return this.#join(ev);
      case "askVersion": {
        const h = this.#versionRight;
        if (h === null || ev.at - h.at > VERSION_RIGHT_MS) this.#versionRight = { mid: ev.mid, at: ev.at };
        return [];
      }
      case "saved":
        if (this.#versionRight?.mid !== ev.mid) return [];
        this.#versionRight = null;
        if (ev.versionId !== null && ev.rev >= (this.#saved?.rev ?? 0) && ev.rev <= this.#rev) this.#saved = { rev: ev.rev, versionId: ev.versionId };
        return [];
      case "freeze":
        if (ev.stage === "off") this.#freeze = null;
        else if (this.#freeze === null || this.#freeze.mid === ev.mid) {
          if (this.#freeze === null) this.#idle.clear();
          this.#freeze = { mid: ev.mid, by: ev.by, why: ev.why, at: ev.at, sealed: ev.stage === "seal" };
        }
        return [];
      case "graft":
        return this.#graft(ev);
    }
    const m = this.#members.get(ev.mid);
    if (!m) return [];
    switch (ev.t) {
      case "leave":
        return this.#leave(m, ev.at);
      case "lock":
        return this.#lock(m, ev);
      case "askSave": {
        const h = this.#saveRight;
        const ok = !m.view && !m.waiting && !this.#freeze?.sealed && (h === null || h.mid === m.mid || !this.#members.has(h.mid) || ev.at - h.at > SAVE_RIGHT_MS);
        if (ok) this.#saveRight = { mid: m.mid, at: ev.at };
        return [{ to: m.mid, msg: { type: "saveLock", saveLock: !ok } }];
      }
      case "unSave": {
        if (this.#saveRight?.mid === m.mid) this.#saveRight = null;
        return [{ to: m.mid, msg: { type: "unSaveLock", index: -1, time: -1, syncChangesIndex: -1 } }];
      }
      case "changes":
        return this.#changes(m, ev);
      case "unlockDoc": {
        if (!this.#cut(m, ev.cutFrom)) return [refuse(m.mid)];
        const out = ev.unlock ? this.#handOver(m.mid) : [];
        if (ev.release) out.push(...this.#release(m, ev.at, true));
        return out;
      }
      case "cursor":
        return this.#others(m.mid, {
          type: "cursor",
          messages: [{ cursor: ev.cursor, time: ev.at, user: m.uid, useridoriginal: m.user.id }],
        });
      case "idle":
        this.#idle.add(m.mid);
        return [];
    }
  }

  #join(ev: Extract<RoomEvent, { t: "join" }>): Effect[] {
    const out: Effect[] = [];
    if (this.#members.has(ev.mid)) return out;
    const index = this.#nextIndex++;
    const editorsBefore = [...this.#members.values()].filter((x) => !x.view);
    const m: Member = { mid: ev.mid, uid: `${ev.user.id}${index}`, index, user: ev.user, view: ev.view, waiting: false };
    this.#members.set(ev.mid, m);
    let startHandover = false;
    if (!ev.view) {
      if (this.#handover !== null) m.waiting = true;
      else if (editorsBefore.length === 1) {
        this.#handover = editorsBefore[0]!.mid;
        m.waiting = true;
        startHandover = true;
      }
    }
    if (m.waiting) {
      const holder = this.#members.get(this.#handover!)!;
      out.push({ to: m.mid, msg: { type: "waitAuth", lockDocument: participant(holder) } });
    } else out.push(...this.#admit(m));
    out.push(...this.#presence(m.mid, ev.at, startHandover));
    return out;
  }

  /** 让一位进入编辑：先给已有改动，再给身份与占用。 */
  #admit(m: Member): Effect[] {
    m.waiting = false;
    const out: Effect[] = [];
    let batch: ChangeRecord[] = [];
    let size = 0;
    const flush = (): void => {
      if (batch.length > 0) out.push({ to: m.mid, msg: { type: "authChanges", changes: batch } });
      batch = [];
      size = 0;
    };
    for (const c of this.changes) {
      batch.push(c);
      size += c.change.length;
      if (size >= this.#chunk) flush();
    }
    flush();
    out.push({
      to: m.mid,
      msg: {
        type: "auth",
        result: 1,
        sessionId: m.mid,
        indexUser: m.index,
        participants: this.members,
        locks: this.#lockTable(),
      },
    });
    return out;
  }

  #leave(m: Member, at: number): Effect[] {
    this.#members.delete(m.mid);
    this.#idle.delete(m.mid);
    if (this.#saveRight?.mid === m.mid) this.#saveRight = null;
    const out = this.#release(m, at, false);
    if (this.#handover === m.mid) out.push(...this.#handOver(m.mid));
    else if (this.#handover !== null && ![...this.#members.values()].some((x) => x.waiting)) this.#handover = null;
    out.push(...this.#presence(m.mid, at, false));
    return out;
  }

  #lock(m: Member, ev: Extract<RoomEvent, { t: "lock" }>): Effect[] {
    const blocks = ev.blocks.filter((b): b is LockBlock => isBlock(this.kind, b));
    if (!m.view && !m.waiting && this.#freeze === null && blocks.length === ev.blocks.length && canHold(this.kind, blocks, this.#locks, m.uid)) {
      for (const b of blocks) this.#locks.set(blockKey(b), { time: ev.at, user: m.uid, block: b });
    }
    // 给不给都回同一张占用表：编辑器据此判断自己拿到了没有
    const msg: EditorMessage = { type: "getLock", locks: this.#lockTable() };
    return [{ to: m.mid, msg }, ...this.#others(m.mid, msg)];
  }

  #changes(m: Member, ev: Extract<RoomEvent, { t: "changes" }>): Effect[] {
    if (m.view || m.waiting || this.#freeze?.sealed) return [refuse(m.mid)];
    const h = this.#saveRight;
    if (h !== null && h.mid !== m.mid && this.#members.has(h.mid)) return []; // 不是轮到你保存：编辑器超时后会重新申请
    this.#saveRight = { mid: m.mid, at: ev.at };
    if (ev.first && !this.#cut(m, ev.cutFrom)) return [refuse(m.mid)];
    const startIndex = this.changes.length;
    const time = Math.floor(ev.at / 1000) * 1000;
    const added = ev.changes.map((c): ChangeRecord => ({ docid: this.docId, change: JSON.stringify(c), time, user: m.uid, useridoriginal: m.user.id }));
    for (const r of added) this.changes.push(r);
    if (added.length > 0) {
      this.#contributors.set(m.user.id, m.user.name);
      this.#rev++;
    }
    const count = this.changes.length;
    const changesIndex = ev.cutFrom === -1 && ev.first ? startIndex : -1;
    if (!ev.last) {
      return [
        ...this.#editorsReady(m.mid, { type: "saveChanges", changes: added, changesIndex: count, syncChangesIndex: count, endSaveChanges: false, locks: [], excelAdditionalInfo: undefined }),
        { to: m.mid, msg: { type: "savePartChanges", changesIndex, syncChangesIndex: count } },
      ];
    }
    if (ev.cell && ev.sheetInfo) shiftHeldRanges(this.#locks, m.uid, parse(ev.sheetInfo));
    const freed = ev.release ? this.#freeLocks(m.uid) : [];
    const out: Effect[] = [];
    const handed = ev.unlock ? this.#handOver(m.mid) : [];
    if (handed.length > 0) out.push(...handed);
    else {
      out.push(
        ...this.#editorsReady(m.mid, {
          type: "saveChanges",
          changes: added,
          changesIndex: count,
          syncChangesIndex: count,
          endSaveChanges: true,
          locks: freed.map((f) => ({ block: f.block, user: f.user, time: ev.at, changes: null })),
          excelAdditionalInfo: ev.sheetInfo ?? null,
        }),
      );
    }
    this.#saveRight = null;
    out.push({ to: m.mid, msg: { type: "unSaveLock", index: changesIndex, time, syncChangesIndex: count } });
    return out;
  }

  /** 接上断线期间写的：全员推出同一个结果，接不上的由写的人自己另存一版。 */
  #graft(ev: Extract<RoomEvent, { t: "graft" }>): Effect[] {
    const cut = ev.from < this.changes.length;
    const tail = this.changes.slice(ev.from);
    // 要先撤掉几条的（断线时按了撤销）：别人的窗口里已经有那几条，收不回来，只有没别人在时才行
    const ok = this.#freeze === null && this.changes.length === ev.expect && ev.from <= ev.expect && (!cut || (this.#members.size === 0 && tail.every((c) => c.useridoriginal === ev.user.id)));
    if (!ok) {
      this.#grafted.set(ev.mid, false);
      return [];
    }
    this.#grafted.set(ev.mid, ++this.#rev);
    this.changes.length = ev.from;
    const added = ev.changes.map((c): ChangeRecord => ({ docid: this.docId, change: c.change, time: c.time, user: `${ev.user.id}0`, useridoriginal: ev.user.id }));
    for (const r of added) this.changes.push(r);
    if (added.length > 0) this.#contributors.set(ev.user.id, ev.user.name);
    const count = this.changes.length;
    return this.#editorsReady(ev.mid, { type: "saveChanges", changes: added, changesIndex: count, syncChangesIndex: count, endSaveChanges: true, locks: [], excelAdditionalInfo: null });
  }

  /** 撤掉尾部改动。只允许撤自己写的；要撤到别人的改动，说明两边已经对不上。 */
  #cut(m: Member, from: number): boolean {
    if (from < 0 || from >= this.changes.length) return from <= this.changes.length;
    for (let i = from; i < this.changes.length; i++) if (this.changes[i]!.useridoriginal !== m.user.id) return false;
    this.changes.length = from;
    this.#rev++;
    return true;
  }

  #handOver(mid: string): Effect[] {
    if (this.#handover !== mid) return [];
    this.#handover = null;
    return [...this.#members.values()].filter((x) => x.waiting).flatMap((x) => this.#admit(x));
  }

  #freeLocks(uid: string): HeldLock[] {
    const mine: HeldLock[] = [];
    for (const [k, h] of this.#locks) {
      if (h.user !== uid) continue;
      mine.push(h);
      this.#locks.delete(k);
    }
    return mine;
  }

  #release(m: Member, at: number, tellSelf: boolean): Effect[] {
    const mine = this.#freeLocks(m.uid);
    if (mine.length === 0) return [];
    const msg: EditorMessage = { type: "releaseLock", locks: mine.map((h) => ({ block: h.block, user: h.user, time: at, changes: null })) };
    return [...(tellSelf ? [{ to: m.mid, msg }] : []), ...this.#others(m.mid, msg)];
  }

  #lockTable(): unknown {
    return this.kind === "word" ? Object.fromEntries([...this.#locks].map(([k, h]) => [k, { ...h }])) : [...this.#locks.values()].map((h) => ({ ...h }));
  }

  #presence(except: string, at: number, waitAuth: boolean): Effect[] {
    return this.#others(except, { type: "connectState", participantsTimestamp: at, participants: this.members, waitAuth });
  }
  #others(except: string, msg: EditorMessage): Effect[] {
    return [...this.#members.keys()].filter((k) => k !== except).map((to) => ({ to, msg }));
  }
  /** 还在等着进来的人不发改动：进来时会一次给全，先发会重复。 */
  #editorsReady(except: string, msg: EditorMessage): Effect[] {
    return [...this.#members.values()].filter((x) => x.mid !== except && !x.waiting).map((x) => ({ to: x.mid, msg }));
  }
}

const participant = (m: Member): Participant => ({
  id: m.uid,
  idOriginal: m.user.id,
  username: m.user.name,
  indexUser: m.index,
  view: m.view,
  connectionId: m.mid,
  isCloseCoAuthoring: false,
});

const refuse = (to: string): Effect => ({ to, msg: { type: "drop", description: "out_of_step", code: 4001 } });

function parse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
