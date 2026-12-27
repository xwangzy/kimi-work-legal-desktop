/** V57 界面评审第二轮：给律师的提醒写清哪份文件哪一处；合同自己的条号不当法条；修订稿出过的要指得到。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openLine, residueLine } from "../src/executor/review/outcome.ts";
import { settleElsewhere } from "../src/services/independent-review.ts";
import { isInternalName } from "../src/services/outbound.ts";
import { unknownRefs } from "../src/services/signoff.ts";

test("没改好的写明在哪、是什么问题、改法见第几条；系统内部的说法不进这一句", () => {
  const f = { no: 12, where: "审查意见书问题18", problem: "仲裁条款无效后仍写“均锁定在乙方所在地”；问题清单第18行也重复了同一概括。" };
  assert.equal(openLine(f), "审查意见书问题18还没改好：仲裁条款无效后仍写“均锁定在乙方所在地”。改好再用，改法见《独立复核意见》第 12 条");
  assert.equal(residueLine(f, "已改；清单第 9 项仍写为“证据9”"), "审查意见书问题18已经按复核意见改过，可能还有一处没跟着改（“证据9”）：请看一眼");
  assert.equal(residueLine(f, "已改，还有一处没有同步"), "审查意见书问题18已经按复核意见改过，可能还有一处没跟着改：请看一眼");
});

test("签发页：合同自己的条题和指回自己条号的话不算“没写明是哪部法规”；真没写明的照列", () => {
  const b = (key: string, text: string, no: number) => ({ key, text, no }) as never;
  const contract = [b("a", "第一条 标的与价款", 1), b("b", "第八条 违约责任", 2), b("c", "乙方逾期交货的，按第八条处理。", 3), b("d", "依照第五百八十五条，可以请求适当减少。", 4)];
  assert.deepEqual(unknownRefs(contract).map((x) => x.block_no), [4]);
  assert.equal(unknownRefs([b("a", "根据第八条的规定，应予驳回。", 1)]).length, 1, "不是合同、没有自己的条号，照列");
});

test("意见点的那一句已经改好、只有内部测算表还留着旧说法：不把整单记成没做完，写明是哪份文件；要交出去的文件里还有的，照样算没改好", () => {
  const f = [{ no: 18, where: "《民事起诉状.docx》正文", problem: "正文写着“被告未在十日内将停工事由书面告知原告，不得据此主张顺延。”，可是内部稿自己承认没有依据" }];
  const docs = (complaint: string) => [
    { filename: "民事起诉状.docx", text: complaint },
    { filename: "计算明细-逾期交付.xlsx", text: "口径一：未按第9.3条在十日内书面告知，不扣停工天数。" },
    { filename: "证据目录-逾期交付.xlsx", text: "停工通知：证明被告没有告知。" },
  ];
  const fixed = "被告应举证证明已经书面告知；不能证明的，不得据此主张顺延。";
  const at = (file: string) => [{ no: 18, verdict: "open" as const, note: `起诉状虽已改写，但《${file}》“汇总”第2行仍写着旧说法。` }];
  const [inner] = settleElsewhere(at("计算明细-逾期交付.xlsx"), f, docs(fixed), isInternalName);
  assert.deepEqual([inner!.verdict, inner!.residue, inner!.elsewhere], ["done", true, "计算明细-逾期交付.xlsx"]);
  assert.match(residueLine(f[0]!, inner!.note, inner!.elsewhere), /《计算明细-逾期交付.xlsx》里可能还有一处没跟着改/);
  const [out] = settleElsewhere(at("证据目录-逾期交付.xlsx"), f, docs(fixed), isInternalName);
  assert.deepEqual([out!.verdict, out!.elsewhere], ["open", "证据目录-逾期交付.xlsx"]);
  assert.match(openLine(f[0]!, out!.elsewhere), /^《证据目录-逾期交付.xlsx》里还留着同样的说法（《民事起诉状.docx》正文那一处已经改好）/);
  // 那一句其实还在、回看没写明是哪份文件的，照回看的结论
  assert.equal(settleElsewhere(at("计算明细-逾期交付.xlsx"), f, docs("被告未在十日内将停工事由书面告知原告，不得据此主张顺延。"), isInternalName)[0]!.verdict, "open");
  assert.equal(settleElsewhere([{ no: 18, verdict: "open", note: "没有改。" }], f, docs(fixed), isInternalName)[0]!.verdict, "open");
});
