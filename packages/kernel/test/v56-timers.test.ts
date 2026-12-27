/** V56：定时器登记在一处，关闭时一次停完；index.ts 里不再直接开周期定时器。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Timers } from "../src/timers.ts";
import { kernelBootSource } from "./api-source.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("停完之后一个都不再跑，也登记不进新的；做一次的做完就不占名字", async () => {
  const t = new Timers();
  const n = { a: 0, b: 0, c: 0 };
  t.every("a", 5, () => void n.a++);
  t.after("b", 5, () => void n.b++);
  assert.ok(t.has("a") && t.has("b"));
  await wait(60);
  assert.ok(n.a >= 2);
  assert.equal(n.b, 1);
  assert.equal(t.has("b"), false);
  t.stopAll();
  const at = n.a;
  t.every("c", 1, () => void n.c++);
  await wait(40);
  assert.equal(n.a, at);
  assert.equal(n.c, 0);
});

test("同名的再登记一次：旧的停掉，不会两个一起跑", async () => {
  const t = new Timers();
  let old = 0;
  t.every("x", 5, () => void old++);
  t.every("x", 1000, () => undefined);
  await wait(40);
  assert.equal(old, 0);
  t.stopAll();
});

test("内核启动文件不直接开周期定时器（漏关一个，关库之后还会跑）", () => {
  assert.doesNotMatch(kernelBootSource(), /setInterval\(/);
});
