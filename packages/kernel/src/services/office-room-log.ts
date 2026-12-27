/**
 * 一起编辑同一份文书：中继上的加密有序日志（V57，D-689）。
 *
 * 每条内容在本机用事项密钥加密后交给中继，中继只排先后；各台电脑按同一份先后各自推演（packages/office 的 DocRoom）。
 * - 条目里带写入者自己的编号，收到后与中继按凭据记的核对；对不上、解不开、形状不对的跳过，每台电脑跳过的都一样；
 * - 条目还带“写的时候看到第几条、到那条为止的摘要”，中继给两台电脑看不同的先后时能发现；
 * - 断网：短的排队重发；长过 20 秒转成只在本机往下推（local），改动一处不丢，连上之后由上层接回去。
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { MEDIA_NAME, type NewEvent, type OrderedLog, type RoomEvent } from "@zr-legal/office";

export interface LiveItem {
  s: number;
  a: number;
  u: string;
  d: string;
  p?: 1;
  i: string;
  b: string;
}
export interface LivePage {
  items: LiveItem[];
  next: number;
  more: boolean;
  flash: Omit<LiveItem, "s" | "p">[];
  flash_next: number;
  here: { d: string; u: string }[];
}
export type LiveKind = "log" | "presence" | "flash";
/** 中继上的一个房间（ShareRelaySync.liveRoom 给出）；出错一律抛 LiveFailure。 */
export interface LiveWire {
  peek(): Promise<{ gen: number; next: number; here: { d: string; u: string }[] }>;
  renew(expect: number, next: number): Promise<{ gen: number }>;
  put(gen: number, kind: LiveKind, items: { i: string; b: string }[]): Promise<{ next: number }>;
  poll(gen: number, after: number, flash: number, wait: boolean): Promise<LivePage>;
}
/** moved：别人开了新的一轮；denied：没有权限了、事项没了；offline：连不上，可以重试。 */
export class LiveFailure extends Error {
  readonly kind: "moved" | "denied" | "offline";
  readonly code: string;
  constructor(kind: "moved" | "denied" | "offline", code: string) {
    super(code);
    this.kind = kind;
    this.code = code;
  }
}
export interface LiveKeys {
  /** 现在用哪把事项密钥封。 */
  now(): { epoch: number; key: Uint8Array };
  /** 某一代的密钥；还没同步到本机为 null。 */
  of(epoch: number): Uint8Array | null;
}

/** 底稿与图片：分片走同一条日志，图片先于用到它的改动。 */
export interface LiveBase {
  /** 底稿来自哪一版。 */
  version: string;
  ext: string;
  /** 底稿里已经有还没存成版本的改动。 */
  dirty: boolean;
  files: string[];
}
type Body = { k: "ev"; ev: NewEvent } | { k: "file"; name: string; n: number; of: number } | ({ k: "base" } & LiveBase);

const PART = 1_200_000;
const MAX_PLAIN = 24 * 1024 * 1024;
const FORK_AFTER_MS = 20_000;
const CURSOR_EVERY_MS = 250;
const PUT_BATCH = 100;
const PUT_BYTES = 6_000_000;

const sha = (...x: (string | Uint8Array)[]): Buffer => x.reduce((h, y) => h.update(y), createHash("sha256")).digest();

/** 房间编号：同一份文书在每台电脑上算出来都一样，中继看不出是哪一份。 */
export const roomIdOf = (tenant: string, matter: string, lineage: string): string => sha(["kwl.live.1", tenant, matter, lineage].join("\n")).toString("hex").slice(0, 32);

export class Sealer {
  readonly #room: string;
  readonly #gen: number;
  readonly #keys: LiveKeys;
  readonly #derived = new Map<number, Buffer>();
  constructor(room: string, gen: number, keys: LiveKeys) {
    this.#room = room;
    this.#gen = gen;
    this.#keys = keys;
  }
  #key(epoch: number, key: Uint8Array): Buffer {
    let k = this.#derived.get(epoch);
    if (!k) this.#derived.set(epoch, (k = Buffer.from(hkdfSync("sha256", key, this.#room, `kwl.live.1|${this.#gen}`, 32))));
    return k;
  }
  #aad = (dev: string, id: string): Buffer => Buffer.from(`${this.#room}|${this.#gen}|${dev}|${id}`, "utf8");

  seal(dev: string, id: string, head: object, raw: Uint8Array = new Uint8Array()): string {
    const { epoch, key } = this.#keys.now();
    const h = Buffer.from(JSON.stringify(head), "utf8");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(h.length);
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.#key(epoch, key), nonce).setAAD(this.#aad(dev, id));
    const e = Buffer.alloc(5);
    e[0] = 1;
    e.writeUInt32BE(epoch, 1);
    const ct = Buffer.concat([c.update(gzipSync(Buffer.concat([len, h, raw]), { level: 4 })), c.final()]);
    return Buffer.concat([e, nonce, ct, c.getAuthTag()]).toString("base64");
  }

  /** 解不开（被动过、不是这个房间的）返回 null；密钥还没到返回 "key"。 */
  open(dev: string, id: string, b: string): { head: unknown; raw: Buffer } | "key" | null {
    const x = Buffer.from(b, "base64");
    if (x.length < 33 || x[0] !== 1) return null;
    const epoch = x.readUInt32BE(1);
    const key = this.#keys.of(epoch);
    if (!key) return "key";
    try {
      const d = createDecipheriv("aes-256-gcm", this.#key(epoch, key), x.subarray(5, 17)).setAAD(this.#aad(dev, id));
      d.setAuthTag(x.subarray(-16));
      const p = gunzipSync(Buffer.concat([d.update(x.subarray(17, -16)), d.final()]), { maxOutputLength: MAX_PLAIN });
      const n = p.readUInt32BE(0);
      return { head: JSON.parse(p.subarray(4, 4 + n).toString("utf8")), raw: p.subarray(4 + n) };
    } catch {
      return null;
    }
  }
}

export type LogState = "live" | "offline" | "local" | "moved" | "denied" | "diverged";
/** 这一轮到头了，要整个重开。 */
const ENDED: ReadonlySet<LogState> = new Set(["moved", "denied", "diverged"]);
export interface RoomLogOptions {
  room: string;
  gen: number;
  wire: LiveWire;
  keys: LiveKeys;
  me: { dev: string; uid: string };
  /** 缺某一代密钥时催一次同步。 */
  pull: () => void;
  onState: (s: LogState, code: string | null) => void;
  /** 从此刻起只在本机往下写；排着没送出的随后才在本机生效，都算断开之后写的。 */
  onFork: () => void;
  /** 底稿、图片到了，或在场的设备变了。 */
  onChange: () => void;
  forkAfterMs?: number;
}
interface Pending {
  id: string;
  head: Body;
  raw?: Uint8Array;
  kind: LiveKind;
  done: () => void;
}

export class RoomLog implements OrderedLog {
  readonly #o: RoomLogOptions;
  readonly #sealer: Sealer;
  readonly #subs = new Set<(ev: RoomEvent) => void>();
  readonly #queue: Pending[] = [];
  readonly #hash: Buffer[];
  readonly #owner = new Map<string, string>();
  readonly #parts = new Map<string, Buffer[]>();
  readonly #cursors = new Map<string, { ev: NewEvent; timer: NodeJS.Timeout | null }>();
  readonly media = new Map<string, Buffer>();
  /** 还没送到中继的图片：断线期间插的，接回去时补发。 */
  readonly unsent = new Set<string>();
  bin: Buffer | null = null;
  base: LiveBase | null = null;
  /** 最近还在取数的设备。 */
  here = new Set<string>();
  readonly #users = new Map<string, string>();
  /** 从中继取到第几条、一共多少字节。 */
  after = 0;
  bytes = 0;
  /** 转成只在本机往下推之后的事件。 */
  local: RoomEvent[] | null = null;
  state: LogState = "live";
  #flash = 0;
  #at = 0;
  #sending = false;
  #downAt: number | null = null;
  #timer: NodeJS.Timeout | null = null;
  #closed = false;
  readonly #wakes = new Set<() => void>();

  constructor(o: RoomLogOptions) {
    this.#o = o;
    this.#sealer = new Sealer(o.room, o.gen, o.keys);
    this.#hash = [sha(`${o.room}|${o.gen}`)];
  }
  get gen(): number {
    return this.#o.gen;
  }

  // ─── 写 ───

  append(ev: NewEvent): Promise<void> {
    if (ev.t === "cursor") return this.#cursor(ev);
    if (this.local) return this.#apply(ev);
    const seen = ev.t === "join" ? ev.view : ev.t === "leave" && this.#viewer.has(ev.mid);
    return this.#push({ k: "ev", ev }, seen ? "presence" : "log");
  }
  /** 只看的窗口：进来、离开单独一类，中继许只读成员写。 */
  readonly #viewer = new Set<string>();

  #push(head: Body, kind: LiveKind, raw?: Uint8Array): Promise<void> {
    if (head.k === "ev" && head.ev.t === "join" && head.ev.view) this.#viewer.add(head.ev.mid);
    return new Promise((done) => {
      this.#queue.push({ id: randomBytes(12).toString("hex"), head, kind, done, ...(raw ? { raw } : {}) });
      void this.#send();
    });
  }

  /** 自己插的图自己手里就有，不等中继转一圈回来。断着网、这一轮到头了也不等：记在 unsent 里，接回去时补发。 */
  async addFile(name: string, bytes: Buffer): Promise<void> {
    if (name !== "Editor.bin") this.media.set(name, bytes);
    this.unsent.add(name);
    if (this.local || this.#closed || ENDED.has(this.state)) return;
    const of = Math.max(1, Math.ceil(bytes.length / PART));
    const all: Promise<void>[] = [];
    for (let n = 0; n < of; n++) all.push(this.#push({ k: "file", name, n, of }, "log", bytes.subarray(n * PART, (n + 1) * PART)));
    await Promise.all(all);
    if (!this.local && !this.#closed && !ENDED.has(this.state)) this.unsent.delete(name);
  }
  async addBase(b: { bin: Buffer; media: Map<string, Buffer> }, x: Omit<LiveBase, "files">): Promise<void> {
    const all = [this.addFile("Editor.bin", b.bin), ...[...b.media].map(([n, y]) => this.addFile(n, y))];
    all.push(this.#push({ k: "base", ...x, files: ["Editor.bin", ...b.media.keys()] }, "log"));
    await Promise.all(all);
  }

  async #send(): Promise<void> {
    if (this.#sending || this.#closed) return;
    this.#sending = true;
    try {
      while (this.#queue.length > 0 && !this.#closed && !this.local && !ENDED.has(this.state)) {
        const kind = this.#queue[0]!.kind;
        const batch: Pending[] = [];
        const items: { i: string; b: string }[] = [];
        let size = 0;
        for (const p of this.#queue) {
          if (p.kind !== kind || batch.length >= PUT_BATCH) break;
          const b = this.#sealer.seal(this.#o.me.dev, p.id, { u: this.#o.me.uid, seen: [this.after, this.#hash[this.after]!.toString("hex").slice(0, 24)], x: p.head }, p.raw);
          if (batch.length > 0 && size + b.length > PUT_BYTES) break;
          batch.push(p);
          items.push({ i: p.id, b });
          size += b.length;
        }
        try {
          await this.#o.wire.put(this.#o.gen, kind, items);
          this.#up();
          for (const p of this.#queue.splice(0, batch.length)) p.done();
        } catch (e) {
          if (!this.#down(e)) return;
          await this.#sleep(1000);
        }
      }
    } finally {
      this.#sending = false;
    }
  }

  /** 光标：一个窗口只留最新的，隔一小会儿发一次；发不出去就算了。 */
  #cursor(ev: NewEvent & { t: "cursor" }): Promise<void> {
    const c = this.#cursors.get(ev.mid) ?? { ev, timer: null };
    c.ev = ev;
    this.#cursors.set(ev.mid, c);
    c.timer ??= setTimeout(() => {
      c.timer = null;
      if (this.#closed || this.state !== "live" || this.here.size < 2) return;
      const id = randomBytes(12).toString("hex");
      void this.#o.wire.put(this.#o.gen, "flash", [{ i: id, b: this.#sealer.seal(this.#o.me.dev, id, { u: this.#o.me.uid, x: { k: "ev", ev: c.ev } }) }]).catch(() => undefined);
    }, CURSOR_EVERY_MS);
    return Promise.resolve();
  }

  // ─── 读 ───

  subscribe(on: (ev: RoomEvent) => void): () => void {
    this.#subs.add(on);
    return () => this.#subs.delete(on);
  }

  /** 先把现有的条目取完，再在后台一直取。upTo 之前的取不完（断网、被拒）抛原因。 */
  async start(upTo: number, ms = 30_000): Promise<void> {
    const end = Date.now() + ms;
    while (this.after < upTo) {
      if (Date.now() > end || ENDED.has(this.state)) throw new LiveFailure("offline", "slow");
      await this.#pull(false);
    }
    void this.#follow();
  }

  async #follow(): Promise<void> {
    while (!this.#closed && !ENDED.has(this.state) && !this.local) {
      try {
        await this.#pull(true);
        this.#up();
      } catch (e) {
        if (this.local || !this.#down(e)) return;
        await this.#sleep(1000);
      }
    }
  }
  /** 只在本机写的时候：另外探着，一连上就请上层重开（旧的长轮询可能还要挂半分钟）。 */
  async #probe(): Promise<void> {
    while (!this.#closed && this.state === "local") {
      await this.#sleep(3000);
      if (this.#closed) return;
      try {
        await this.#o.wire.peek();
        this.#set("moved", "reconnected");
      } catch (e) {
        if (e instanceof LiveFailure && e.kind === "denied") this.#set("denied", e.code);
      }
    }
  }

  async #pull(wait: boolean): Promise<void> {
    const r = await this.#o.wire.poll(this.#o.gen, this.after, this.#flash, wait);
    // 已经转成只在本机往下推：连上了也不往里掺，由上层整个重开
    if (this.#closed || this.local) return;
    for (const x of r.items) if (!(await this.#take(x))) return;
    this.#flash = r.flash_next;
    for (const x of r.flash) {
      const o = this.#sealer.open(x.d, x.i, x.b);
      const h = o && o !== "key" ? (o.head as { u?: unknown; x?: Body }) : null;
      if (h && h.u === x.u && x.d !== this.#o.me.dev && h.x?.k === "ev" && h.x.ev.t === "cursor" && this.#owner.get(h.x.ev.mid) === x.d) this.#emit({ ...h.x.ev, at: x.a });
    }
    for (const y of r.here) this.#users.set(y.d, y.u);
    const now = new Set(r.here.map((y) => y.d));
    if (now.size !== this.here.size || [...now].some((d) => !this.here.has(d))) {
      this.here = now;
      this.#o.onChange();
    }
  }

  /** 收一条。返回 false：密钥还没到，先停在这一条，过会儿再来。 */
  async #take(x: LiveItem): Promise<boolean> {
    const o = this.#sealer.open(x.d, x.i, x.b);
    if (o === "key") {
      this.#o.pull();
      await this.#sleep(1500);
      return false;
    }
    this.after = x.s;
    this.bytes += x.b.length;
    this.#at = Math.max(this.#at, x.a);
    this.#hash.push(sha(this.#hash[x.s - 1]!, x.i, sha(x.b)));
    const h = o?.head as { u?: unknown; seen?: unknown; x?: Body } | undefined;
    if (!h || h.u !== x.u || !h.x || typeof h.x !== "object") return true;
    const seen = h.seen as [number, string] | undefined;
    if (Array.isArray(seen) && this.#hash[seen[0]] && this.#hash[seen[0]]!.toString("hex").slice(0, 24) !== seen[1]) {
      this.#set("diverged", "order_mismatch");
      return false;
    }
    if (h.x.k === "ev") {
      if (this.#allowed(h.x.ev, x)) this.#emit({ ...h.x.ev, at: x.a } as RoomEvent);
    } else if (x.p) return true;
    else if (h.x.k === "file") this.#file(h.x, o!.raw);
    else if (this.base === null && h.x.files.every((f) => (f === "Editor.bin" ? this.bin : this.media.has(f)))) {
      const { k: _k, ...b } = h.x;
      void _k;
      this.base = b;
      this.#o.onChange();
    }
    return true;
  }

  /** 谁能替谁说话：窗口归第一次报到的那台电脑；别人只能宣告它离开。只看的人只能说自己进来、离开。 */
  #allowed(ev: NewEvent, x: LiveItem): boolean {
    const own = this.#owner.get(ev.mid);
    if (ev.t === "join") {
      if (own || ev.user?.id !== x.u || (x.p === 1 && !ev.view)) return false;
      this.#owner.set(ev.mid, x.d);
      return true;
    }
    if (ev.t === "leave") return x.p !== 1 || own === x.d;
    if (x.p === 1) return false;
    if (ev.t === "graft") return ev.user?.id === x.u;
    if (ev.t === "askVersion" || ev.t === "saved" || ev.t === "freeze") return ev.t !== "freeze" || ev.by?.id === x.u || ev.stage === "off";
    return own === x.d;
  }
  /** 这个窗口在哪台电脑上。 */
  deviceOf(mid: string): string | undefined {
    return this.#owner.get(mid);
  }

  /** 这台电脑是谁的。 */
  userOf(dev: string): string | undefined {
    return this.#users.get(dev);
  }

  #file(h: { name: string; n: number; of: number }, raw: Buffer): void {
    if (typeof h.name !== "string" || (h.name !== "Editor.bin" && !MEDIA_NAME.test(h.name)) || !Number.isInteger(h.n) || h.n < 0 || h.n >= h.of || h.of > 200 || (h.name === "Editor.bin" ? this.bin : this.media.has(h.name))) return;
    const p = this.#parts.get(h.name) ?? [];
    p[h.n] = raw;
    this.#parts.set(h.name, p);
    if (Object.keys(p).length < h.of) return;
    this.#parts.delete(h.name);
    const all = Buffer.concat(p);
    if (h.name === "Editor.bin") this.bin = all;
    else this.media.set(h.name, all);
    this.#o.onChange();
  }

  #emit(ev: RoomEvent): void {
    for (const s of this.#subs) s(ev);
  }

  // ─── 断网 ───

  #apply(ev: NewEvent): Promise<void> {
    this.#at = Math.max(this.#at, Date.now());
    const e = { ...ev, at: this.#at } as RoomEvent;
    this.local!.push(e);
    this.#emit(e);
    return Promise.resolve();
  }
  #up(): void {
    this.#downAt = null;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.state === "offline") this.#set("live", null);
  }
  /** 返回 false：不用再试了。 */
  #down(e: unknown): boolean {
    const f = e instanceof LiveFailure ? e : new LiveFailure("offline", "unknown");
    if (f.kind !== "offline") {
      this.#set(f.kind, f.code);
      return false;
    }
    if (this.#downAt === null) {
      this.#downAt = Date.now();
      if (this.state === "live") this.#set("offline", f.code);
      this.#timer = setTimeout(() => this.fork(), this.#o.forkAfterMs ?? FORK_AFTER_MS);
    }
    return true;
  }
  /** 断得久了：没送出去的先在本机生效，往后都只在本机推，让律师接着写。 */
  fork(force = false): void {
    if (this.#closed || this.local || (!force && this.state !== "offline")) return;
    this.local = [];
    this.#o.onFork();
    for (const p of this.#queue.splice(0)) {
      if (p.head.k === "ev") void this.#apply(p.head.ev);
      p.done();
    }
    this.#set("local", null);
    void this.#probe();
  }
  #set(s: LogState, code: string | null): void {
    if (this.#closed || this.state === s || ENDED.has(this.state)) return;
    this.state = s;
    this.#o.onState(s, code);
  }
  #sleep(ms: number): Promise<void> {
    return new Promise((r) => {
      const done = (): void => {
        clearTimeout(t);
        this.#wakes.delete(done);
        r();
      };
      const t = setTimeout(done, ms);
      this.#wakes.add(done);
    });
  }
  /** 等手头的都送出去；断网时返回 false。 */
  async flushed(ms = 8000): Promise<boolean> {
    const end = Date.now() + ms;
    while (this.#queue.length > 0 && !this.local && !ENDED.has(this.state) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    return this.#queue.length === 0 && !this.local;
  }
  /** 还有没送出去的改动（不算进来、离开、占用这些）。 */
  get unsentChanges(): boolean {
    return this.#queue.some((p) => p.head.k === "ev" && p.head.ev.t === "changes");
  }
  close(): void {
    this.#closed = true;
    if (this.#timer) clearTimeout(this.#timer);
    for (const c of this.#cursors.values()) if (c.timer) clearTimeout(c.timer);
    for (const w of [...this.#wakes]) w();
    for (const p of this.#queue.splice(0)) p.done();
  }
}
