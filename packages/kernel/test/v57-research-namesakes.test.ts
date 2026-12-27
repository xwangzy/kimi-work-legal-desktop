/** V57 D-708：查公司遇到同名、相近名称的，先让律师选，不自己挑。企业名称全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { namesakesOf } from "../src/tools/tools/research.ts";

const search = (items: Record<string, string | null>[], keyword = "青禾科技") => ({ api: "tianyancha_company_search", status: "ok" as const, params: { search_keyword: keyword }, items });
const A = { 企业名称: "青禾科技（杭州）有限公司", 统一社会信用代码: "91330100MA00000A1X", 法定代表人: "欧阳某", 经营状态: "存续" };
const B = { 企业名称: "青禾科技（成都）有限公司", 统一社会信用代码: "91510100MA00000B2X", 法定代表人: "司马某", 经营状态: "注销" };

test("名称对应几家、没有唯一同名的：列出候选让律师选", () => {
  const r = namesakesOf([{ name: "青禾科技" }], [search([A, B])]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0]!.candidates.map((c) => [c.name, c.credit_code]), [[A.企业名称, A.统一社会信用代码], [B.企业名称, B.统一社会信用代码]]);
  assert.match(r[0]!.candidates[1]!.about, /法定代表人：司马某；经营状态：注销/);
});

test("唯一一家完全同名（括号全半角不论）、给了信用代码、只搜到一家的，不打断", () => {
  assert.deepEqual(namesakesOf([{ name: "青禾科技(杭州)有限公司" }], [search([A, B])]), []);
  assert.deepEqual(namesakesOf([{ name: "青禾科技", credit_code: "91330100MA00000A1X" }], [search([A, B])]), []);
  assert.deepEqual(namesakesOf([{ name: "青禾科技" }], [search([A])]), []);
  // 两家名称完全一样（一家注销、一家存续）也要选
  assert.equal(namesakesOf([{ name: A.企业名称 }], [search([A, { ...B, 企业名称: A.企业名称 }], A.企业名称)]).length, 1);
});

test("一次查两家的，按搜索词对回各自那一家；工商登记这类别的接口不算候选", () => {
  const two = namesakesOf([{ name: "青禾科技" }, { name: "石桥重工" }], [search([A, B]), search([{ 企业名称: "石桥重工有限公司" }], "石桥重工"), { api: "工商信息-企业基本信息", status: "ok", params: {}, items: [A, B] }]);
  assert.deepEqual(two.map((x) => x.asked), ["青禾科技"]);
});
