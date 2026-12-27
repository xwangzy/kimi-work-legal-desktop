/** V56（D-578）：别的事项的公司名称不能随检索词、网址出去。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MatterTokenizer } from "@zr-legal/tokenizer";
import { screenSearchQuery } from "../src/search-guard.ts";
import { checkUrlStatic } from "../src/url-guard.ts";

const others = [{ value: "苏州霁野铸造科技有限公司", category: "org" as const }, { value: "霁野铸造", category: "org" as const }, { value: "平安", category: "org" as const }];
const tokenizer = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [], others });
test("检索词里的公司全名、简称改成“某公司”；平常的词不动", () => {
  for (const dataLevel of ["L2", "L3a"] as const) {
    const ask = (q: string) => screenSearchQuery(q, { tokenizer, dataLevel, basisComplete: true, preauthorizedGeneralize: true, ...(dataLevel === "L3a" ? { confirmed: "generalized" } : {}) } as unknown as Parameters<typeof screenSearchQuery>[1]) as { decision: string; sent?: string };
    assert.equal(ask("苏州霁野铸造科技有限公司 质量纠纷 判决").sent, "某公司 质量纠纷 判决");
    assert.equal(ask("霁野铸造 失信被执行").sent, "某公司 失信被执行");
    assert.equal(ask("货物平安送达 举证责任").sent, "货物平安送达 举证责任");
  }
});
test("网址里带着的，不访问", () => {
  assert.deepEqual(checkUrlStatic(`https://www.example.com/s?q=${encodeURIComponent("霁野铸造")}`, tokenizer), { ok: false, reason: "party_entity_in_url" });
});
