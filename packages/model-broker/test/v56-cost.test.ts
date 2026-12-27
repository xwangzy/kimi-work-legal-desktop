import { test } from "node:test";
import assert from "node:assert/strict";
import { costMicroCny } from "../src/meter.ts";
import { emptyUsage } from "../src/providers/types.ts";

test("本机估算：写进缓存的已经算在未命中里，只换价不重复加", () => {
  const u = { ...emptyUsage(), uncached_input: 1000, cached_input: 9000, cache_write: 400, output: 100 };
  assert.equal(costMicroCny("k3", u), 600 * 13 + 400 * 26 + 9000 * 1.3 + 100 * 68);
  assert.equal(costMicroCny("k3", { ...u, cache_write: 0 }), 1000 * 13 + 9000 * 1.3 + 100 * 68);
  assert.equal(costMicroCny("没有这个价", u), null);
});
