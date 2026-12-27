/** V57 架构评审第二轮 G4：名字到后面才认得出的，同一次请求里前面那几处也一起换；下一次请求的历史一字不差。姓名、公司均虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "@zr-legal/tokenizer";
import { processChatPayload } from "../src/index.ts";

const tz = () => new MatterTokenizer({ matterKey: new Uint8Array(32).fill(7) });
const first = { role: "user", content: "附件里有一份方圆写的说明，货到之后方圆没有回话。" };
const later = { role: "user", content: "民事起诉状\n被告：方圆，男，1980年3月2日出生，住云州市江北区。" };
const texts = (r: { body: Record<string, unknown> }): string[] => (r.body.messages as { content: string }[]).map((m) => m.content);

test("后面的材料写明了是谁，同一次请求里前面几处一起换成代号，不把原名发出去", () => {
  const t = tz();
  const r = processChatPayload({ model: "m", messages: [first, { role: "assistant", content: "收到，方圆的说法记下了。" }, later] }, t);
  assert.doesNotMatch(JSON.stringify(r.body), /方圆/);
  const again = processChatPayload({ model: "m", messages: [first, { role: "assistant", content: "收到，方圆的说法记下了。" }, later, { role: "user", content: "接着写。" }] }, t);
  assert.deepEqual(texts(again).slice(0, 3), texts(r), "下一次请求的历史和这一次发出去的一字不差，缓存接得上");
});

test("没有新认出名字的只换一遍；计数按最后那一遍，不翻倍", () => {
  const t = tz();
  const r = processChatPayload({ model: "m", messages: [later] }, t);
  const n = (texts(r)[0]!.match(/〔当事人·|〔[^〕]*人[^〕]*〕/g) ?? []).length;
  assert.ok(n >= 1);
  const before = t.table().length;
  const s = processChatPayload({ model: "m", messages: [later] }, t);
  assert.equal(t.table().length, before);
  assert.deepEqual(s.present, r.present);
  assert.equal(s.segments, r.segments);
});
