/** 协同房间：先后有序的事件推出同样的结果；谁能写、谁在等、谁占着哪一段。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { canHold, type HeldLock } from "../src/coauth/locks.ts";
import { DocRoom, type Effect, type RoomEvent } from "../src/coauth/room.ts";

const A = { id: "u-a", name: "甲律师" };
const B = { id: "u-b", name: "乙律师" };
let at = 1_000_000;
const ev = (e: Record<string, unknown>): RoomEvent => ({ at: (at += 1000), ...e }) as unknown as RoomEvent;
const to = (fx: Effect[], mid: string, type?: string): Effect[] => fx.filter((f) => f.to === mid && (!type || f.msg.type === type));
const write = (mid: string, changes: string[], o: Record<string, unknown> = {}): RoomEvent => ev({ t: "changes", mid, changes, first: true, last: true, cutFrom: -1, release: true, unlock: false, cell: false, ...o });
const room = (): DocRoom => new DocRoom({ docId: "d1", kind: "word" });

test("两人同开：后来的先等，前一位交出手头改动后才进来，进来时拿到全部已有改动", () => {
  const r = room();
  assert.equal(to(r.apply(ev({ t: "join", mid: "a", user: A, view: false })), "a", "auth").length, 1);
  r.apply(write("a", ["1", "2"]));
  const j = r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  assert.equal(to(j, "b", "waitAuth").length, 1);
  assert.equal(to(j, "b", "auth").length, 0);
  assert.equal((to(j, "a", "connectState")[0]!.msg as any).waitAuth, true, "请前一位交出手头改动");
  // 等着的人写不进来
  assert.equal(r.apply(write("b", ["x"])).length, 1);
  assert.equal(r.changes.length, 2);
  const h = r.apply(write("a", ["3"], { unlock: true }));
  const got = to(h, "b");
  assert.deepEqual(got.map((g) => g.msg.type), ["authChanges", "auth"]);
  assert.equal((got[0]!.msg as any).changes.length, 3, "已有改动一次给全，不重不漏");
  assert.equal(to(h, "b", "saveChanges").length, 0);
});

test("前一位没交就断线：等着的人直接进来", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  assert.equal(to(r.apply(ev({ t: "leave", mid: "a" })), "b", "auth").length, 1);
});

test("占用：同一段只给一个人；离开、保存后放开；只看的人占不到也写不进", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  r.apply(ev({ t: "unlockDoc", mid: "a", cutFrom: -1, release: false, unlock: true }));
  r.apply(ev({ t: "lock", mid: "a", blocks: ["p1"] }));
  r.apply(ev({ t: "lock", mid: "b", blocks: ["p1"] }));
  assert.deepEqual(r.locksOf("a"), ["p1"]);
  assert.deepEqual(r.locksOf("b"), []);
  r.apply(ev({ t: "lock", mid: "b", blocks: ["p2"] }));
  assert.deepEqual(r.locksOf("b"), ["p2"]);
  const saved = r.apply(write("a", ["1"]));
  assert.deepEqual((to(saved, "b", "saveChanges")[0]!.msg as any).locks.map((l: any) => l.block), ["p1"], "保存时放开的占用告诉别人");
  r.apply(ev({ t: "join", mid: "v", user: { id: "u-v", name: "旁观" }, view: true }));
  r.apply(ev({ t: "lock", mid: "v", blocks: ["p9"] }));
  assert.deepEqual(r.locksOf("v"), []);
  r.apply(write("v", ["坏"]));
  assert.equal(r.changes.length, 1);
  assert.equal(to(r.apply(ev({ t: "leave", mid: "b" })), "a", "releaseLock").length, 1);
});

test("保存权同时只有一个人；拿着不放的 60 秒后让出", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  r.apply(ev({ t: "unlockDoc", mid: "a", cutFrom: -1, release: false, unlock: true }));
  const ask = (mid: string): boolean => (r.apply(ev({ t: "askSave", mid }))[0]!.msg as any).saveLock;
  assert.equal(ask("a"), false);
  assert.equal(ask("b"), true);
  at += 61_000;
  assert.equal(ask("b"), false);
});

test("撤销只能撤自己的尾部改动；要撤到别人写的就拒绝，内容不动", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  r.apply(write("a", ["a1"], { unlock: true }));
  r.apply(write("b", ["b1", "b2"]));
  r.apply(write("b", ["b3"], { cutFrom: 2 }));
  assert.deepEqual(r.changes.map((c) => JSON.parse(c.change)), ["a1", "b1", "b3"]);
  r.apply(write("b", ["坏"], { cutFrom: 0 }));
  assert.deepEqual(r.changes.map((c) => JSON.parse(c.change)), ["a1", "b1", "b3"]);
  assert.deepEqual([...r.contributors], [["u-a", "甲律师"], ["u-b", "乙律师"]]);
});

test("同样的事件给两台电脑，推出的内容、成员、占用一致", () => {
  const list: RoomEvent[] = [
    ev({ t: "join", mid: "a", user: A, view: false }),
    write("a", ["1"]),
    ev({ t: "join", mid: "b", user: B, view: false }),
    write("a", ["2"], { unlock: true }),
    ev({ t: "lock", mid: "b", blocks: ["p3"] }),
    write("b", ["3"], { release: false }),
    ev({ t: "askVersion", mid: "save-1" }),
    ev({ t: "saved", mid: "save-1", rev: 3, versionId: "v2" }),
  ];
  const [x, y] = [room(), room()];
  const fx = list.map((e) => JSON.stringify(x.apply(e)));
  assert.deepEqual(list.map((e) => JSON.stringify(y.apply(e))), fx);
  assert.deepEqual(x.saved, y.saved);
  assert.equal(x.saved?.versionId, "v2");
});

test("表格占用：区域相交才冲突；整表与其中区域冲突；不同工作表互不影响", () => {
  const cell = (guid: string, c: [number, number, number, number], sheetId = "s1") => ({ guid, type: 1, subType: null, sheetId, rangeOrObjectId: { c1: c[0], c2: c[1], r1: c[2], r2: c[3] } });
  const held = new Map<string, HeldLock>([["g1", { time: 1, user: "x", block: cell("g1", [0, 2, 0, 2]) }]]);
  assert.equal(canHold("cell", [cell("g2", [3, 4, 0, 2])], held, "y"), true);
  assert.equal(canHold("cell", [cell("g3", [2, 4, 2, 5])], held, "y"), false);
  assert.equal(canHold("cell", [cell("g4", [0, 2, 0, 2], "s2")], held, "y"), true);
  assert.equal(canHold("cell", [{ guid: "s1", type: 3, sheetId: "s1", rangeOrObjectId: "s1" }], held, "y"), false);
});

test("存版本同时只有一个人：第二个申请的等着；存完、没存成都让出来，拿着不放两分钟后让给别人", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(write("a", ["1"]));
  r.apply(ev({ t: "askVersion", mid: "s1" }));
  r.apply(ev({ t: "askVersion", mid: "s2" }));
  assert.equal(r.versionRight, "s1");
  r.apply(ev({ t: "saved", mid: "s2", rev: 1, versionId: "v9" }));
  assert.equal(r.saved, null, "没轮到的说存好了不算");
  r.apply(ev({ t: "leave", mid: "a" }));
  r.apply(ev({ t: "saved", mid: "s1", rev: 1, versionId: "v2" }));
  assert.deepEqual(r.saved, { rev: 1, versionId: "v2" }, "最后一个人关了窗口再存也算");
  r.apply(ev({ t: "askVersion", mid: "s3" }));
  r.apply(ev({ t: "saved", mid: "s3", rev: 1, versionId: null }));
  assert.equal(r.versionRight, null);
  r.apply(ev({ t: "askVersion", mid: "s4" }));
  at += 121_000;
  r.apply(ev({ t: "askVersion", mid: "s5" }));
  assert.equal(r.versionRight, "s5");
});

test("请大家先停一下：各自交完手头改动说一声，封住之后谁也写不进、占不到；放开后接着写", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  r.apply(ev({ t: "unlockDoc", mid: "a", cutFrom: -1, release: false, unlock: true }));
  r.apply(ev({ t: "freeze", mid: "f1", stage: "ask", by: A, why: "ai" }));
  r.apply(ev({ t: "freeze", mid: "f2", stage: "seal", by: B, why: "merge" }));
  assert.equal(r.frozen?.mid, "f1", "先说的算");
  assert.deepEqual(r.busy, ["a", "b"]);
  r.apply(write("b", ["手头的"]));
  r.apply(ev({ t: "idle", mid: "b" }));
  assert.deepEqual(r.busy, ["a"]);
  assert.equal(r.changes.length, 1, "封住之前交的都收");
  r.apply(ev({ t: "freeze", mid: "f1", stage: "seal", by: A, why: "ai" }));
  assert.equal(to(r.apply(write("a", ["晚了"])), "a", "drop").length, 1);
  assert.equal((r.apply(ev({ t: "askSave", mid: "b" }))[0]!.msg as any).saveLock, true);
  r.apply(ev({ t: "lock", mid: "b", blocks: ["p1"] }));
  assert.deepEqual(r.locksOf("b"), []);
  r.apply(ev({ t: "freeze", mid: "f1", stage: "off", by: A, why: "ai" }));
  r.apply(write("b", ["接着写"]));
  assert.equal(r.changes.length, 2);
});

test("断线期间写的接回来：没人写过就接上并发给在场的人；有人写过、或要收回别人已看到的，就接不上", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "b", user: B, view: false }));
  r.apply(write("b", ["1", "2"]));
  const one = [{ change: '"断线写的"', time: 1000 }];
  const fx = r.apply(ev({ t: "graft", mid: "g1", user: A, expect: 2, from: 2, changes: one }));
  assert.equal(r.grafted("g1"), r.rev);
  assert.equal(to(fx, "b", "saveChanges").length, 1);
  assert.deepEqual([...r.contributors.keys()], ["u-b", "u-a"]);
  r.apply(ev({ t: "graft", mid: "g2", user: A, expect: 2, from: 2, changes: one }));
  assert.equal(r.grafted("g2"), false, "这期间已经有第 3 条");
  r.apply(ev({ t: "graft", mid: "g3", user: A, expect: 3, from: 2, changes: [] }));
  assert.equal(r.grafted("g3"), false, "乙还开着，收不回");
  r.apply(ev({ t: "leave", mid: "b" }));
  r.apply(ev({ t: "graft", mid: "g4", user: A, expect: 3, from: 2, changes: [] }));
  assert.equal(r.changes.length, 2);
});

test("撤掉一条又写一条，条数没变也算改过：不会被当成已经存过", () => {
  const r = room();
  r.apply(ev({ t: "join", mid: "a", user: A, view: false }));
  r.apply(write("a", ["1", "2"]));
  r.apply(ev({ t: "askVersion", mid: "s1" }));
  r.apply(ev({ t: "saved", mid: "s1", rev: r.rev, versionId: "v2" }));
  assert.equal(r.saved!.rev, r.rev);
  r.apply(write("a", ["3"], { cutFrom: 1 }));
  assert.equal(r.changes.length, 2);
  assert.ok(r.rev > r.saved!.rev);
});
