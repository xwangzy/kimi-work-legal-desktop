/** V56 产品评审 P2-9：案件类型没定时，名称认不出就看材料开头写的案由，给律师一个点一下就定的建议。名称虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, importText, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "case-guess-firm");
});
after(async () => {
  await k.kernel.close();
});

test("名称看不出类型：按材料开头的“案由”猜；名称看得出的仍按名称", async () => {
  const M = await newMatter(k, { stance: "被申请人", title: "青禾公司一案（虚构）" });
  await importText(k.inv, M, "材料一.txt", "仲裁申请书\n申请人：林某\n被申请人：青禾公司\n案由：劳动争议\n仲裁请求：……");
  const v = await k.inv("analysis.view", { matter_id: M });
  assert.deepEqual([v.case.case_type, v.case.auto], ["labor", true]);
  assert.equal(v.case.guess_from, "material");
  const N = await newMatter(k, { stance: "被告", title: "买卖合同纠纷（虚构）" });
  const w = await k.inv("analysis.view", { matter_id: N });
  assert.deepEqual([w.case.case_type, w.case.auto], ["sale", true]);
  assert.equal(w.case.guess_from, "name");
  // 非诉事项的名称不当案由
  const P = await newMatter(k, { stance: "买方", title: "买卖合同审查（虚构）" });
  const x = await k.inv("analysis.view", { matter_id: P });
  assert.equal(x.case.case_type, null);
});
