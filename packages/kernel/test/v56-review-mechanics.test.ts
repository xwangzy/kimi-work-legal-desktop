/** V56 真实任务第二轮评分暴露的几处机制缺陷：每条用例都是真实出过的那句话（换成虚构名）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { followUpSection, parseFindings, parseFollowUp, saysLeftover } from "../src/services/independent-review.ts";
import { termsOf, twinTermIssues, saidNotInBody } from "../src/services/twin-text-check.ts";
import { tidyCell, tidyTokenSpaces } from "../src/services/text-tidy.ts";
import { checkDeliverable } from "../src/services/deliverable-check.ts";
import type { AmountDoc } from "../src/services/amount-check.ts";

test("复核意见：正文里的“【90】日”“【2,000】元”不当成新的一条", () => {
  const f = parseFindings("【1】第 4.2 条｜付款期过短｜第五百一十条｜改为“收到发票后【90】日内支付，逾期按每日【2】元计”｜必须改\n【2】第 9 条｜违约金过高｜第五百八十五条｜改为万分之三｜建议改");
  assert.deepEqual(f.map((x) => [x.no, x.must]), [[1, true], [2, false]]);
  assert.match(f[0]!.fix, /【90】日内支付，逾期按每日【2】元计/);
});

test("复核意见：写在同一行的几条照样分开", () => {
  assert.deepEqual(parseFindings("【1】甲｜乙｜丙｜丁｜必须改 【2】甲｜乙｜丙｜丁｜建议改").map((x) => x.no), [1, 2]);
});

test("回看：依据里的“【4】个月”不当成第 4 条的结论", () => {
  const r = parseFollowUp("【3】已落实｜已改成【4】个月\n【4】未落实｜第二节仍写三个月", [3, 4]);
  assert.deepEqual(r.map((x) => x.verdict), ["done", "open"]);
});

test("回看：判已落实而说明里写着还留有一处的，另记一笔；说没有残留的不记", () => {
  const r = parseFollowUp("【4】已落实｜退租函已撤出我方证据目录，仅核对清单第9项仍将6月25日回函误写为证据9，不影响撤函结论。\n【5】已落实｜全文无残留，旧编号已全部删除。", [4, 5]);
  assert.equal(r[0]!.verdict, "done");
  assert.equal(r[0]!.residue, true);
  assert.equal(r[1]!.residue, undefined);
  assert.match(followUpSection(r), /\| 4 \| 已落实（还留有一处，见说明） \|/);
  for (const ok of ["原句已删，不再有旧说法", "第三节改为“证据8”，清单同步改了", "未见残留", "原内部复核指令已删除；风险卡残留的“适用亦需核对”属于意见允许的未核提示"]) assert.equal(saysLeftover(ok), false, ok);
});

const docx = (filename: string, paragraphs: string[]): AmountDoc => ({ filename, kind: "docx", paragraphs: paragraphs.map((text) => ({ where: "正文", text })), rows: [] }) as unknown as AmountDoc;
const xlsx = (filename: string, columns: string[], rows: string[][]): AmountDoc => ({ filename, kind: "xlsx", paragraphs: [], rows: rows.map((cells, i) => ({ where: `“表”第 ${i + 1} 行`, columns, cells })) }) as unknown as AmountDoc;

test("意见书与问题清单同一项写了两个数：列为必须改；折算的年化、一份多写一个数不报", () => {
  const word = (rate: string) => docx("审查意见书.docx", ["问题 1｜第 2 条｜甲", "建议改为：保证金为人民币 50,000 元，十日内退还。", "问题 2｜第 9.1 条｜违约金", `建议改为：每逾期一日按逾期金额的${rate}支付违约金（折合年化约 18.25%）。`, "问题 3｜第 12 条｜管辖", "建议改为：提交甲市仲裁委员会仲裁，仲裁费由败诉方承担。"]);
  const list = xlsx("问题清单.xlsx", ["序号", "条款", "首选修改"], [["1", "2", "保证金为人民币 5 万元，十日内退还。"], ["2", "9.1", "每逾期一日按万分之三支付违约金（年化 10.95%）。"], ["3", "12", "提交甲市仲裁委员会仲裁，仲裁费由败诉方承担。"]]);
  const hit = twinTermIssues([word("万分之五"), list]);
  assert.equal(hit.length, 1);
  assert.equal(hit[0]!.must, true);
  assert.match(hit[0]!.problem, /共 1 处数不一样：问题 2：意见书写“万分之五”，清单写“万分之三”/);
  assert.equal(twinTermIssues([word("万分之三"), list]).length, 0);
  assert.deepEqual([...termsOf("违约金（年化 10.95%）按万分之三").keys()], ["违约金比率"]);
});

test("清单说没写进正文、正文却写着这个数：报；说的不是数、正文没有的不报", () => {
  const body = docx("民事答辩状.docx", ["退一步讲，未付本金至多为 98,280 元。"]);
  const list = (t: string) => xlsx("提交前核对清单.xlsx", ["事项", "说明"], [["备位", t]]);
  assert.equal(saidNotInBody([body, list("备位参考（未写入正文）：若减租不支持，未付本金为98,280元。")]).length, 1);
  assert.equal(saidNotInBody([body, list("营业损失约 8 万元，未写入答辩状。")]).length, 0);
  assert.equal(saidNotInBody([body, list("送达回证只用于计算答辩期，未写入正文。未付本金 98,280 元见第三节。")]).length, 0);
});

test("代号两侧的空格与段首标记：成句的文字里去掉，短格与文号不动", () => {
  assert.equal(tidyTokenSpaces("会议上，〔自然人·K7Q2MX〕 反对，理由是找 〔自然人·AB12CD〕 个人。"), "会议上，〔自然人·K7Q2MX〕反对，理由是找〔自然人·AB12CD〕个人。");
  assert.equal(tidyTokenSpaces("〔自然人·K7Q2MX〕 男"), "〔自然人·K7Q2MX〕 男");
  assert.equal(tidyTokenSpaces("依据法释〔2020〕 17号，应当支持。"), "依据法释〔2020〕 17号，应当支持。");
  assert.equal(tidyCell("〖回应3〗 逾期天数不对，见证据 2。"), "逾期天数不对，见证据2。");
});

test("合同原文栏里的旧法名不叫助手改；我方自己写的照报", () => {
  const table = { columns: ["序号", "原文摘录（逐字）", "首选修改"], rows: [["1", "根据《中华人民共和国合同法》的规定订立本合同。", "根据《中华人民共和国民法典》的规定订立本合同。"]] };
  const opts = { table: true, asOf: "2026-12-01" };
  const terms = (t: typeof table) => checkDeliverable("问题清单", [{ heading: "问题清单", paragraphs: [], table: t }], opts).issues.filter((i) => i.kind === "term");
  assert.equal(terms(table).length, 0);
  assert.equal(terms({ ...table, rows: [["1", "见第一条", "根据《中华人民共和国合同法》的规定订立本合同。"]] }).length, 1);
  const quoted = checkDeliverable("审查意见书", [{ heading: "逐条意见", paragraphs: ["合同原文：根据《中华人民共和国合同法》的规定订立本合同。"] }], { asOf: "2026-12-01" });
  assert.equal(quoted.issues.filter((i) => i.kind === "term").length, 0);
});

test("工作过程的话写进成果：当场报回", () => {
  for (const t of ["方法规定的格式照填。", "见合同第 89 段。", "检索词包括减资、退出。", "依本事项称呼对应关系确定。", "工作台审查意见见附件。"]) {
    assert.ok(checkDeliverable("核对清单", [{ heading: "说明", paragraphs: [t] }]).issues.some((i) => i.kind === "internal_term"), t);
  }
  assert.ok(!checkDeliverable("核对清单", [{ heading: "说明", paragraphs: ["合同第 8 条第 2 款约定了付款期限。"] }]).issues.some((i) => i.kind === "internal_term"));
});
