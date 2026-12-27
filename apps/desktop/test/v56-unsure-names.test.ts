/** V56（D-562）：话里有像人名的词，内核先不发；问律师一句再发，关掉窗口就不发。 */
import assert from "node:assert/strict";
import test from "node:test";
import { setAskHost } from "../src/lib/ask.ts";
import { withNamesChecked } from "../src/lib/unsure-names.ts";

const refuse = () => Object.assign(new Error("像人名"), { detail: { reason: "unsure_names", matter_id: "m1", names: ["岑瑶瑶"] } });

test("换成代号、照原文、关掉：各是各的", async () => {
  for (const [said, decision] of [[true, "name"], [false, "not_name"]] as const) {
    setAskHost(async (r) => (assert.match(r.body, /“岑瑶瑶”/), said));
    let n = 0;
    const got: unknown[] = [];
    const out = await withNamesChecked(async () => (n++ === 0 ? Promise.reject(refuse()) : "发出"), async (mid, items) => void got.push(mid, items));
    assert.equal(out, "发出");
    assert.deepEqual(got, ["m1", [{ value: "岑瑶瑶", decision }]]);
  }
  setAskHost(async () => null);
  let n = 0;
  await assert.rejects(withNamesChecked(async () => (n++, Promise.reject(refuse())), async () => assert.fail("不该登记")), /没有发出/);
  assert.equal(n, 1);
  setAskHost(null);
});

test("别的错误照常报", async () => {
  await assert.rejects(withNamesChecked(async () => Promise.reject(new Error("网络断了")), async () => undefined), /网络断了/);
});
