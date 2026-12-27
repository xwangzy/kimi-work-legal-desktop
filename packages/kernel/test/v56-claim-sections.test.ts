/** V56 产品评审 P1-4：每处引用标出在文书的哪一节；同一节看完的一起确认，每处各记一条。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createDocx } from "@zr-legal/docx-engine";
import { withSections } from "../src/services/artifact-citations.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel();
});
after(async () => {
  await k.kernel.close();
});
const docx = () =>
  createDocx("答辩状", [
    { heading: "一、关于解除", paragraphs: ["依据《中华人民共和国劳动合同法》第四十条，公司可以解除。", "《中华人民共和国劳动合同法》第四十六条规定了经济补偿。"] },
    { heading: "二、关于工资", paragraphs: ["依据《中华人民共和国劳动合同法》第三十条，工资已足额支付。"] },
  ]);

test("引用按先后落到各自的小标题；读不出的原样返回", () => {
  const items = [{ claim: "依据《中华人民共和国劳动合同法》第四十条，公司可以解除。", kind: "ok" }, { claim: "依据《中华人民共和国劳动合同法》第三十条，工资已足额支付。", kind: "ok" }, { claim: "文书里没有的一句。", kind: "ok" }];
  const r = withSections({ checked: true, items } as any, "答辩状.docx", docx);
  assert.deepEqual(r.items.map((i) => i.section), ["一、关于解除", "二、关于工资", undefined]);
  assert.equal(withSections({ checked: true, items } as any, "清单.xlsx", docx).items[0]!.section, undefined);
});

test("几处一起确认：每处各记一条；混进不存在的，一条也不记", async () => {
  const M = await newMatter(k);
  const u = k.kernel.db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const A = putArtifact(k, M, docx(), { tenant: u.tenant_id, user: u.created_by });
  const ok = (await k.inv("artifacts.citations", { artifact_version_id: A })).citations.items.filter((i: any) => i.kind === "ok");
  assert.ok(ok.length >= 2, JSON.stringify(ok.map((i: any) => i.raw)));
  assert.ok(ok.every((i: any) => i.section));
  const n = () => k.kernel.db.get<any>(`SELECT COUNT(*) AS n FROM citation_decisions WHERE artifact_version_id = ?`, [A]).n;
  await assert.rejects(k.inv("citations.decide", { artifact_version_id: A, cite_keys: [ok[0].key, "没有的#1"], decision: "supported" }));
  assert.equal(n(), 0);
  const r = await k.inv("citations.decide", { artifact_version_id: A, cite_keys: ok.map((i: any) => i.key), decision: "supported" });
  assert.equal(n(), ok.length);
  assert.equal(r.citations.support_pending, 0);
});
