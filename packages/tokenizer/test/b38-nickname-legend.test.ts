/**
 * V13 第 38 批：称呼代号说明。“周总”与“周启明”按设计各有代号（不能断定是同一人），真实走查 W1 里模型以为是两个人，
 * 在起草说明里写出“指示人代号不一致”（评分律师列为必删）。本事项只有一位同姓全名时，给模型一句只含代号的说明。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer, findTokens, nicknameLegend, onlyRenames } from "../src/index.ts";

const KEY = Buffer.alloc(32, 7);

test("称呼与唯一同姓全名同时出现：说明两代号通常指同一人；说明里只有代号，没有姓或名", () => {
  const t = new MatterTokenizer({ matterKey: KEY });
  const mail = t.tokenize("发件人：周启明 <zhou@example.cn>\\n顾律师：协议用我们的抬头起草。周启明");
  const goal = t.tokenize("客户董事长周启明11月5日来信；周总的指示和条款清单不一致的，单独列清单。");
  const toks = findTokens(goal.text);
  assert.equal(toks.length, 2, goal.text);
  const legend = nicknameLegend(t.table(), [goal.text, mail.text]);
  assert.match(legend, /【代号说明】/);
  for (const tok of toks) assert.ok(legend.includes(tok), legend);
  assert.doesNotMatch(legend, /周|启明/, "说明里不出现姓名");
});

test("同姓全名有两位：列出来请按上下文判断；全名不在本次文字里：不给说明", () => {
  const t = new MatterTokenizer({ matterKey: KEY });
  const a = t.tokenize("原告：周启明。被告：周敏。周总表示同意。");
  const two = nicknameLegend(t.table(), [a.text]);
  assert.match(two, /与它同姓的有〔自然人·\w+〕、〔自然人·\w+〕：按上下文/);
  assert.match(two, /不要[^。]*“材料记载有差异”/);
  assert.doesNotMatch(two, /周/, "说明里只有代号");
  const one = t.tokenize("原告：周启明。周总表示同意。");
  assert.match(nicknameLegend(t.table(), [one.text]), /另外还有这里没出现的/, "另一位同姓的这次没出现，也不说只有一位");
  const t2 = new MatterTokenizer({ matterKey: KEY });
  t2.tokenize("原告：周启明，男。");
  const b = t2.tokenize("周总表示同意。");
  assert.equal(nicknameLegend(t2.table(), [b.text]), "", "全名不在本次文字里，不说明");
});

test("改法只是把称呼换成同一个人的全名：认得出；换的是两个人、或者另有要改的，不算", () => {
  const e = (token: string, value: string) => ({ token, value, category: "person" as const }) as any;
  const table = [e("〔自然人·AAAAAA〕", "蒙亦舟"), e("〔自然人·BBBBBB〕", "蒙总"), e("〔自然人·CCCCCC〕", "岑若水")];
  assert.equal(onlyRenames("收件人写错；将标题中的“〔自然人·AAAAAA〕”均改为“〔自然人·BBBBBB〕”。", table), true);
  assert.equal(onlyRenames("把“〔自然人·BBBBBB〕”改成“〔自然人·AAAAAA〕”", table), true);
  assert.equal(onlyRenames("把“〔自然人·CCCCCC〕”改为“〔自然人·BBBBBB〕”", table), false, "两个人");
  assert.equal(onlyRenames("写明〔自然人·BBBBBB〕同意的日期", table), false);
  assert.equal(onlyRenames("把“〔自然人·AAAAAA〕”改为“〔自然人·BBBBBB〕”", [...table, e("〔自然人·DDDDDD〕", "蒙清越")]), false, "同姓有两位，不能断定");
});
