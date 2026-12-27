/** 第十三轮技术评审的几条建议：引用确认沿用时看它说的是哪几句；法条句子里本案的天数照标；改好的计划改反、夹带短句重新出卡。内容均为虚构。 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx } from "@zr-legal/docx-engine";
import { planStrayed } from "../../kap-host/src/runtime.ts";
import { artifactFactMarks } from "../src/services/artifact-facts.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { FULL_BASIS, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "tech13-firm");
});
after(async () => {
  await k.kernel.close();
});

type Sections = Parameters<typeof createDocx>[1];
test("引用确认沿用到新版：隔着过渡句、写在意见前面、在表格里的，那句意见改反了都要重新看；没动的照旧沿用", { timeout: 60_000 }, async () => {
  const m = (await k.inv("matters.create", { title: "沿用（虚构）", stance: "原告", basis: FULL_BASIS, basis_source: "engagement_terms", basis_ref: "第 9 条" })).matter;
  const who = k.kernel.db.get<{ tenant: string; user: string }>(`SELECT tenant_id AS tenant, created_by AS user FROM matters WHERE matter_id = ?`, [m.matter_id])!;
  let n = 0;
  const L = "依据：《民法典》第五百八十五条第二款。";
  const S = (...paragraphs: string[]): Sections => [{ heading: "第七条 违约金", paragraphs }];
  const T = (q: string): Sections => [{ heading: "审查表", paragraphs: ["见下表。"], table: { columns: ["条款", "问题", "建议", "依据"], rows: [["第七条", q, "请求调整", "《民法典》第五百八十五条第二款"]] } }];
  const next = async (a: Sections, b: Sections): Promise<(string | null)[]> => {
    const lineage = `T${++n}`;
    const put = (s: Sections): string => putArtifact(k, m.matter_id, createDocx("审查意见书", s), { ...who, filename: `${lineage}.docx`, lineage });
    const items = async (id: string) => (await k.inv("artifacts.citations", { artifact_version_id: id })).citations.items as { key: string; decision: string | null }[];
    const v1 = put(a);
    for (const i of await items(v1)) await k.inv("citations.decide", { artifact_version_id: v1, cite_key: i.key, decision: "supported" });
    return (await items(put(b))).map((i) => i.decision);
  };
  const [yes, no] = ["违约金过分高于损失的，可以请求适当减少。", "违约金过分高于损失的，也不能减少。"];
  assert.deepEqual(await next(S(yes, "理由如下。", L), S(no, "理由如下。", L)), [null], "隔一句过渡");
  assert.deepEqual(await next(S("问题：违约金明显过高，对我方不利。", "建议：请求按实际损失调整。", L), S("问题：违约金偏低，不足以约束对方。", "建议：请求按实际损失调整。", L)), [null], "隔一行建议");
  assert.deepEqual(await next(S(L, yes), S(L, no)), [null], "依据写在前面");
  assert.deepEqual(await next(T("违约金过高，可以请求减少"), T("违约金合法，不得请求减少")), [null], "表格的另一格");
  assert.deepEqual(await next(S(yes, L), S(yes, L, "新的一段。")), ["supported"]);
  assert.deepEqual(await next(T("违约金过高，可以请求减少"), T("违约金过高，可以请求减少")), ["supported"]);
});

test("引了法条的句子：法条自己定的期限不标，本案的天数、月数照标“未确认”", () => {
  const rows = [{ fact_id: "f1", statement: "申请人收到解除通知", status: "confirmed", occurred_on: "2026-02-03", quote: null, filename: null, decided_by: null, party: null, amount_yuan: null }, { fact_id: "f2", statement: "被申请人书面通知申请人解除劳动合同，未签合同", status: "confirmed", occurred_on: null, quote: null, filename: null, decided_by: null, party: null, amount_yuan: null }];
  const left = (t: string): string[] => artifactFactMarks({ all: (sql: string) => (/calc_results/.test(sql) ? [] : rows) } as unknown as Parameters<typeof artifactFactMarks>[0], "m", t).flatMap((x) => x.unmatched ?? []);
  assert.deepEqual(left("依据《中华人民共和国劳动合同法》第四十条，被申请人提前30日书面通知申请人解除劳动合同。"), ["30日"]);
  assert.deepEqual(left("《劳动合同法实施条例》第六条规定应当支付两倍工资，被申请人拖延8个月未签合同。"), ["8个月"]);
  assert.deepEqual(left("申请人收到解除通知；《劳动合同法》第四十条规定的提前30日书面通知解除劳动合同。"), []);
});

test("改好的计划：一句里改反、换了数、夹带短句，重新出卡；顺口一句说明、重排序号不算", () => {
  const before = [
    "# 计划",
    "## 一、怎么审",
    "- 争点页口径照办：五项诉请均主张否认；时效不提、反诉不提。",
    "- 逐项核对租金 312,000 元、违约金标准（日万分之三与 10% 上限对原告的日千分之一）。",
    "- 最紧期限 2026-12-30 届满，先写答辩要点。",
    "## 四、需要你决定的事",
    "1. 停机扣减天数按几天算？9 天还是 8 天？建议按 9 天。",
  ].join("\n");
  const words = "- 停机扣减天数按几天算？9 天还是 8 天？\n  律师定：按 8 天";
  const good = before.replace("按几天算？9 天还是 8 天？建议按 9 天。", "（已定）按 8 天算。");
  assert.equal(planStrayed(before, words, good), false);
  assert.equal(planStrayed(before, words, `已按你定的改好，下面是改后的计划：\n${good}\n其余照原计划。`), false);
  for (const [a, b] of [["主张否认", "主张承认"], ["反诉不提", "反诉提出"], ["312,000", "512,000"], ["日万分之三与", "日千分之一与"], ["2026-12-30", "2027-01-30"]] as const) assert.equal(planStrayed(before, words, good.replace(a, b)), true, `${a}→${b}`);
  for (const x of ["- 发律师函给原告。", "- 放弃时效抗辩。", "- 承认违约。", "- 联系对方谈和解。"]) {
    assert.equal(planStrayed(before, words, good.replace("## 四", `${x}\n## 四`)), true, x);
    assert.equal(planStrayed(before, words, `${good}\n${x}`), true, `写进最后一节：${x}`);
  }
});
