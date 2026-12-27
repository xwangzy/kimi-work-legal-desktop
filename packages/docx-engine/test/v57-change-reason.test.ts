/** V57 第十轮界面评审该改 4：每处修改只写它自己的理由；处理完，理由那条批注一起去掉。案情为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDocx, editBlockText, projectDocx, resolveChanges } from "../src/index.ts";

const AI = "Kimi Work 法律助手（AI 建议，待律师确认）";
const changesOf = (b: Buffer) => projectDocx(b).blocks.flatMap((x) => x.changes);

test("同一段里先后两次改：后一次没写理由的，不拿前一次的理由顶上；前一次处理完，它的批注不留在字两边", () => {
  const src = createDocx("律师函", [{ heading: "", paragraphs: ["请贵司自本函送达之日起五日内，一次性向委托人支付人民币9,600元。"] }]);
  const at = projectDocx(src).blocks.findIndex((b) => b.text.includes("五日内"));
  const one = editBlockText(src, at, "请贵司自本函送达之日起七日内，一次性向委托人支付人民币9,600元。", { author: AI, comment: "付款期限由五日改为七日" });
  assert.deepEqual(changesOf(one).map((c) => c.comment), ["付款期限由五日改为七日"]);
  // 前一处接受掉，再改第二回
  const taken = resolveChanges(one, [{ id: changesOf(one)[0]!.id, action: "accept" }]);
  assert.equal(projectDocx(taken).comments.length, 0, "理由批注跟着去掉");
  // 前一处还没处理时另一个人在同一段里删字：各写各的理由
  const both = editBlockText(one, at, projectDocx(one).blocks[at]!.text.replace("一次性", ""), { author: "测试律师" });
  assert.deepEqual(changesOf(both).map((c) => [c.author === AI, c.comment ?? null]), [[true, "付款期限由五日改为七日"], [false, null]]);
});

test("一次把一段改成几处的，每处都看得到这次的理由", () => {
  const src = createDocx("说明", [{ heading: "", paragraphs: ["甲方应当在三十日内付款，乙方应当在十日内交货，双方另行签订补充协议。"] }]);
  const at = projectDocx(src).blocks.findIndex((b) => b.text.includes("三十日"));
  const out = editBlockText(src, at, "甲方应当在二十日内付款，乙方应当在五日内交货，双方不再另行签订补充协议。", { author: AI, comment: "按谈判结果改" });
  const cs = changesOf(out);
  assert.ok(cs.length >= 2, JSON.stringify(cs));
  assert.ok(cs.every((c) => c.comment === "按谈判结果改"), JSON.stringify(cs));
  assert.equal(projectDocx(resolveChanges(out, cs.map((c) => ({ id: c.id, action: "accept" as const })))).comments.length, 0);
});
