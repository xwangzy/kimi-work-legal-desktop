/** 代号写掉了外框也要换回原名（V56 真实任务：提问的选项里直接写了“2MGS2F总服务费79,200元”，律师看不出是谁）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../src/api.ts";
import { hasTokens, restoreTokens, restoredPlain, splitTokens } from "../src/lib/tokens.ts";

const names: Record<string, string> = { "2MGS2F": "逄桦", "H0VZQ5": "年丰" };
const asked: string[] = [];
(api as { restore: unknown }).restore = async (_m: string, text: string) => {
  asked.push(text);
  return { text: text.replace(/〔?(?:自然人\s*·?\s*)?([0-9A-Z]{6})〕?/g, (raw, c: string) => names[c] ?? raw), restored: 0, unknown: [] };
};

test("带外框、写掉外框、只剩括号、带类别的四种写法都换回原名", async () => {
  const t = "〔自然人·H0VZQ5〕与2MGS2F总服务费79,200元；自然人H0VZQ5、〔2MGS2F〕各一笔";
  assert.ok(hasTokens(t));
  const map = await restoreTokens("m1", t);
  assert.equal(restoredPlain(t, map), "年丰与逄桦总服务费79,200元；年丰、逄桦各一笔");
  assert.deepEqual(splitTokens(t, map).filter((x) => x.kind === "token").map((x) => (x as { value: string | null }).value), ["年丰", "逄桦", "年丰", "逄桦"]);
});

test("型号、编号、金额、日期不当代号；对不上本事项代号的原样显示，不画成代号", async () => {
  for (const t of ["订单 20261223 金额 345840 元", "网址 a.com/2MGS2F", "编号 AB-2MGS2F-01"]) assert.equal(hasTokens(t), false, t);
  const t = "设备型号 HTF850 一台，批号 7K8M9N";
  const map = await restoreTokens("m2", t);
  assert.equal(restoredPlain(t, map), t);
  assert.deepEqual(splitTokens(t, map), [{ kind: "text", text: t }]);
});

test("核过一次的不再问第二次", async () => {
  await restoreTokens("m3", "2MGS2F 与 7K8M9N");
  const n = asked.length;
  await restoreTokens("m3", "再提到 7K8M9N 和 2MGS2F");
  assert.equal(asked.length, n);
});
