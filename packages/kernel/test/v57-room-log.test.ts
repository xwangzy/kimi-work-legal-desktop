/** V57（D-689）加密日志通道：顺序一致、内容只有本事项的人解得开、谁也替不了别人说话、断网不丢字。中继用内存替身。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { NewEvent, RoomEvent } from "@zr-legal/office";
import { type LiveItem, type LiveKind, LiveFailure, type LiveWire, type LogState, RoomLog, roomIdOf } from "../src/services/office-room-log.ts";

const ROOM = roomIdOf("t", "m", "l");
class Relay {
  gen = 1;
  items: LiveItem[] = [];
  readonly down = new Set<string>();
  readonly #wake = new Set<() => void>();
  wire(d: string, u: string): LiveWire {
    const up = (): void => {
      if (this.down.has(d)) throw new LiveFailure("offline", "cut");
    };
    const here = (): { d: string; u: string }[] => [...new Set(this.items.map((x) => x.d).concat(d))].map((x) => ({ d: x, u: `u-${x}` }));
    return {
      peek: async () => (up(), { gen: this.gen, next: this.items.length, here: here() }),
      renew: async () => (up(), { gen: ++this.gen }),
      put: async (gen: number, kind: LiveKind, items) => {
        up();
        if (gen !== this.gen) throw new LiveFailure("moved", "live_moved");
        for (const x of items) if (kind !== "flash" && !this.items.some((y) => y.i === x.i)) this.items.push({ s: this.items.length + 1, a: 1000 + this.items.length, u, d, ...x, ...(kind === "presence" ? { p: 1 as const } : {}) });
        for (const w of this.#wake) w();
        return { next: this.items.length };
      },
      poll: async (gen, after, _flash, wait) => {
        up();
        if (gen !== this.gen) throw new LiveFailure("moved", "live_moved");
        if (wait && this.items.length <= after)
          await new Promise<void>((r) => {
            const t = setTimeout(done, 200);
            const all = this.#wake;
            function done(): void {
              clearTimeout(t);
              all.delete(done);
              r();
            }
            all.add(done);
          });
        up();
        return { items: this.items.slice(after), next: this.items.length, more: false, flash: [], flash_next: 0, here: here() };
      },
    };
  }
}
const KEY = randomBytes(32);
function side(relay: Relay, d: string, o: { key?: () => Uint8Array | null; fork?: number } = {}): { log: RoomLog; got: RoomEvent[]; states: LogState[]; forkedAt: number[]; pulls: number[] } {
  const got: RoomEvent[] = [];
  const states: LogState[] = [];
  const forkedAt: number[] = [];
  const pulls: number[] = [];
  const key = o.key ?? ((): Uint8Array => KEY);
  const log = new RoomLog({ room: ROOM, gen: relay.gen, wire: relay.wire(d, `u-${d}`), keys: { now: () => ({ epoch: 1, key: key()! }), of: () => key() }, me: { dev: d, uid: `u-${d}` }, pull: () => pulls.push(1), onState: (s) => states.push(s), onFork: () => forkedAt.push(got.length), onChange: () => undefined, forkAfterMs: o.fork ?? 150 });
  log.subscribe((ev) => got.push(ev));
  void log.start(0);
  return { log, got, states, forkedAt, pulls };
}
const join = (d: string, mid = `w-${d}`): NewEvent => ({ t: "join", mid, user: { id: `u-${d}`, name: d }, view: false });
const write = (d: string, text: string): NewEvent => ({ t: "changes", mid: `w-${d}`, changes: [text], first: true, last: true, cutFrom: -1, release: true, unlock: false, cell: false });
const until = async (ok: () => boolean, ms = 4000): Promise<void> => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const said = (x: RoomEvent[]): string[] => x.flatMap((e) => (e.t === "changes" ? e.changes : []));

test("两台电脑收到同一份先后；中继存的看不出内容", async () => {
  const r = new Relay();
  const [a, b] = [side(r, "a"), side(r, "b")];
  await Promise.all([a.log.append(join("a")), b.log.append(join("b"))]);
  await Promise.all(["甲一", "甲二", "甲三"].map((t) => a.log.append(write("a", t))).concat(["乙一", "乙二"].map((t) => b.log.append(write("b", t)))));
  await until(() => said(a.got).length === 5 && said(b.got).length === 5);
  assert.deepEqual(a.got, b.got);
  for (const x of r.items) assert.ok(!Buffer.from(x.b, "base64").includes(Buffer.from("甲一")));
  a.log.close();
  b.log.close();
});

test("替别人写、换到别的编号重放、拿别的密钥封的：每台电脑都跳过，后面的照常", async () => {
  const r = new Relay();
  const [a, b, c] = [side(r, "a"), side(r, "b"), side(r, "c", { key: () => createHash("sha256").update("别的事项").digest() })];
  await a.log.append(join("a"));
  await b.log.append(join("b"));
  await b.log.append({ ...write("a", "冒甲的窗口写") });
  await b.log.append({ t: "join", mid: "w-x", user: { id: "u-a", name: "a" }, view: false });
  await c.log.append(write("c", "没有钥匙的人写的"));
  const first = r.items.find((x) => x.d === "a")!;
  r.items.push({ ...first, s: r.items.length + 1, d: "b", u: "u-b" });
  await a.log.append(write("a", "甲自己写"));
  await until(() => said(b.got).length === 1);
  assert.deepEqual(said(a.got), ["甲自己写"]);
  assert.deepEqual(a.got.filter((e) => e.t === "join").map((e) => e.mid), ["w-a", "w-b"]);
  for (const x of [a, b, c]) x.log.close();
});

test("中继给两台电脑看不同的先后：发现后停下，不各写各的", async () => {
  const r = new Relay();
  const [a, b] = [side(r, "a"), side(r, "b")];
  await a.log.append(join("a"));
  await a.log.append(write("a", "一"));
  await until(() => said(b.got).length === 1);
  // 甲看到的第 1 条被掉过包：摘要从此对不上
  (r.items[0] as any).i = "0".repeat(24);
  const c = side(r, "c");
  await until(() => c.states.includes("diverged") || c.log.after >= 2);
  await b.log.append(join("b"));
  await until(() => c.states.includes("diverged"));
  for (const x of [a, b, c]) x.log.close();
});

test("密钥还没同步到：停在那一条等，催同步，到了接着放，次序不乱", async () => {
  const r = new Relay();
  const a = side(r, "a");
  let key: Uint8Array | null = null;
  const b = side(r, "b", { key: () => key });
  await a.log.append(join("a"));
  await a.log.append(write("a", "一"));
  await until(() => b.pulls.length > 0);
  assert.deepEqual(b.got, []);
  key = KEY;
  await until(() => said(b.got).length === 1, 5000);
  a.log.close();
  b.log.close();
});

test("断网：排着没送出的也在本机生效，并算在断开之后；连上后说一声，由上层接回去", { timeout: 15_000 }, async () => {
  const r = new Relay();
  const a = side(r, "a");
  await a.log.append(join("a"));
  await a.log.append(write("a", "断网前"));
  await until(() => said(a.got).length === 1);
  r.down.add("a");
  void a.log.append(write("a", "正要送出时断了"));
  await until(() => a.states.includes("local"));
  await a.log.append(write("a", "断网后"));
  assert.deepEqual(said(a.got), ["断网前", "正要送出时断了", "断网后"]);
  assert.equal(a.forkedAt[0], 2, "从“正要送出”那条起都算断开之后写的");
  assert.equal(r.items.length, 2, "没有偷偷送出去");
  r.down.delete("a");
  await until(() => a.states.includes("moved"), 6000);
  a.log.close();
});

test("断着网插图：不挂住，自己马上看得到；正在送时断的也一样；都记着，接回去时补发", { timeout: 10_000 }, async () => {
  const r = new Relay();
  const a = side(r, "a");
  await a.log.append(join("a"));
  r.down.add("a");
  const [one, two] = [randomBytes(3000), randomBytes(3000)];
  const sending = a.log.addFile("image1.png", one);
  await until(() => a.states.includes("local"));
  await sending;
  await a.log.addFile("image2.png", two);
  assert.ok(a.log.media.get("image1.png")!.equals(one) && a.log.media.get("image2.png")!.equals(two));
  assert.deepEqual([...a.log.unsent], ["image1.png", "image2.png"]);
  a.log.close();
  await a.log.addFile("image3.png", one);
});

test("短断一下：重发不重复，不转本机", async () => {
  const r = new Relay();
  const a = side(r, "a", { fork: 5000 });
  await a.log.append(join("a"));
  r.down.add("a");
  const p = a.log.append(write("a", "一"));
  await until(() => a.states.includes("offline"));
  r.down.delete("a");
  await p;
  await until(() => said(a.got).length === 1);
  assert.equal(a.states.at(-1), "live");
  assert.equal(r.items.length, 2);
  a.log.close();
});

test("底稿与图片分片传、到齐才算有；大图不丢字节", async () => {
  const r = new Relay();
  const [a, b] = [side(r, "a"), side(r, "b")];
  const bin = randomBytes(2_600_000);
  const img = randomBytes(50_000);
  await a.log.addBase({ bin, media: new Map([["image1.png", img]]) }, { version: "v1", ext: "docx", dirty: false });
  await until(() => b.log.base !== null);
  assert.ok(b.log.bin!.equals(bin) && b.log.media.get("image1.png")!.equals(img));
  assert.equal(b.log.base!.version, "v1");
  a.log.close();
  b.log.close();
});
