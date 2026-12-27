import { test } from "node:test";
import assert from "node:assert/strict";
import { recordedHead } from "../src/lib/recorded.ts";

test("本次记下了：只写有的几样；四样都没有就不显示", () => {
  const none = { instructions: [], authorities: [], reasons: [], facts: 0, once: [] };
  assert.equal(recordedHead(none), "");
  assert.equal(recordedHead({ ...none, instructions: [{ id: "a", text: "不主动提时效" }], facts: 3 }), "本次记下了：你的要求 1 条、事实 3 条");
  assert.equal(recordedHead({ ...none, once: ["这段改短一点"] }), "你有 1 句话只用在了这次改稿", "什么都没记下时，也要让律师看到哪句没记");
  assert.equal(recordedHead({ ...none, facts: 2, once: ["这段改短一点"] }), "本次记下了：事实 2 条");
});
