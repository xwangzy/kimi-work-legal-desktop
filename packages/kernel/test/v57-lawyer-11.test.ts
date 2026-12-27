/** V57 第十一轮律师评审：复核把对的改错、必查规定没认出来。案情、姓名均为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EXHIBIT_ABSENT, EXHIBIT_AMOUNT, overDropIssue, overDropped, parseExhibitCheck } from "../src/services/exhibit-check.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { lawPoints, topicsOf } from "../src/services/must-check.ts";
import { sweepingSentences } from "../src/services/sweeping-check.ts";
import { checkDeliverable } from "../src/services/deliverable-check.ts";

const materials = [
  { filename: "01-经过.docx", text: "8月20日争吵中乔远打了她。她报警，公安机关当天出具家庭暴力告诫书。共同账户余额240,000元。打赏186,000元，有平台流水。孩子9月21日起没有到园。" },
];
const before = "证据1\t结婚证\n证据2\t报警记录、家庭暴力告诫书\n证据3\t房屋贷款合同、婚后还款明细\n证据4\t2026年9月21日起缺勤证明";
const docs = [
  { filename: "民事起诉状.docx", text: "请求判令被告净支付1,191,000元。" },
  { filename: "证据目录.xlsx", text: before },
  { filename: "提交前核对清单.xlsx", text: "向当事人取原件。" },
];
const said = "有｜结婚证｜01-经过.docx\n没有｜家庭暴力告诫书｜无\n没有｜房屋贷款合同、婚后还款明细｜无\n没有｜2026年9月21日起缺勤证明｜无";

test("同一份证据先叫照列、补改时又算成没有：不再叫撤；上一轮点过名的照旧要撤", () => {
  const first = parseExhibitCheck(said, docs, materials);
  assert.match(first.find((i) => i.key === EXHIBIT_ABSENT)!.problem, /贷款合同[\s\S]*缺勤证明/, "没有前一版可比时照模型说的");
  // 材料写着“当天出具家庭暴力告诫书”：有这份东西，只是没给到手里，要去取，不叫撤（架构第十二轮 S1）
  assert.doesNotMatch(first.find((i) => i.key === EXHIBIT_ABSENT)!.problem, /告诫书/);
  assert.match(first.find((i) => i.key === "exhibit-fetch|all")!.problem, /告诫书/);
  const again = parseExhibitCheck(said, docs, materials, { before, told: "“2026年9月21日起缺勤证明”（材料里没有）" });
  const absent = again.find((i) => i.key === EXHIBIT_ABSENT)!;
  assert.match(absent.problem, /缺勤证明/);
  assert.doesNotMatch(absent.problem, /告诫书|贷款合同/);
  assert.match(again.find((i) => i.key === "exhibit-fetch|all")!.problem, /告诫书[\s\S]*贷款合同/, "改成提交前要取");
  assert.match(absent.fix, /只撤这里点到名的/);
});

test("改稿时多撤的，叫加回来；意见点过名的不算多撤", () => {
  const absent = { machine_key: EXHIBIT_ABSENT, where: "证据目录", problem: "“孩子入园缴费”（没有）；“家校联系”（没有）；“幼儿园入园证明”；“2026年9月21日起缺勤证明”", fix: "把这几份从证据目录里撤下" };
  const keep = { machine_key: "exhibit-fetch|all", where: "提交前要取的证据", problem: "“报警记录、家庭暴力告诫书”提交前要取到", fix: "目录照列：不撤" };
  const over = overDropped(["孩子入园缴费、家校联系", "报警记录、家庭暴力告诫书", "幼儿园入园证明及2026年9月21日起缺勤证明"], [absent, keep], []);
  assert.deepEqual(over, ["报警记录、家庭暴力告诫书"]);
  const i = overDropIssue("证据目录.xlsx", over);
  assert.ok(i.must && i.regress && i.judge);
  assert.match(i.fix, /加回来/);
});

test("请求金额的依据只认案卷材料：引的是自己的起诉状、核对清单的，算没有依据", () => {
  const [a] = parseExhibitCheck("有｜结婚证｜01\n金额｜请求判令被告净支付1,191,000元｜没有｜《民事起诉状.docx》财产清算明细", docs, materials).filter((i) => i.key === EXHIBIT_AMOUNT);
  assert.match(a!.problem, /案卷里也没有找到依据/);
  assert.match(a!.fix, /附页，不列成证据/);
});

test("“提交前按最新利率复核”“余额仍需核对”是例行提醒，不是说文书没有依据；真写着材料没有的照报", () => {
  const letter = { filename: "民事起诉状.docx", text: "原告名下共同账户现有存款240,000元，属于夫妻共同财产。附：执行债权计算明细一份。被告多次酒后驾车，不宜抚养。" };
  const draft = { filename: "提交前核对清单.xlsx", text: "实际余额和流水仍需核对。正式提交前须按最新公布报价复核。酒后驾车一节材料没有记载，也没有核实。未见存款原件，尚未核实。" };
  const ask = (t: string) => parseInsiderClash(t, [letter, draft], materials);
  assert.deepEqual(ask("没核｜实际余额和流水仍需核对｜民事起诉状.docx｜原告名下共同账户现有存款240,000元，属于夫妻共同财产｜删去这一句"), []);
  assert.deepEqual(ask("附送｜正式提交前须按最新公布报价复核｜民事起诉状.docx｜附：执行债权计算明细一份｜正在复核"), []);
  assert.deepEqual(ask("没核｜未见存款原件，尚未核实｜民事起诉状.docx｜原告名下共同账户现有存款240,000元，属于夫妻共同财产｜删去这一句"), [], "这笔数材料里写着");
  assert.equal(ask("没核｜酒后驾车一节材料没有记载，也没有核实｜民事起诉状.docx｜被告多次酒后驾车，不宜抚养｜删去这一句").length, 1);
});

test("合计、算式、表格行不当成概括话去核；真概括照挑", () => {
  const text = "［表格行］13｜未清偿合计｜早端：1,763,400.00＋220,899.21＝1,984,299.21元\n债权合计2,187,116.59元，均已确认。\n被申请人始终认可上述欠款，两次盖章确认均写明了金额。";
  assert.deepEqual(sweepingSentences([{ filename: "追加被执行人申请书.docx", text }]).map((x) => x.text), ["被申请人始终认可上述欠款，两次盖章确认均写明了金额。"]);
});

test("执行不到位找股东的案子认得出来：审查期间就能先查封的那一条排在前面；一类里各部法轮流取", () => {
  const goal = "我们代表申请执行人云帆设备。请写一份方案：钱还能从谁那里要，先走哪条。";
  const files = [{ filename: "判决与执行.docx", text: "2025年11月28日裁定终结本次执行程序，理由为没有可供执行的财产。股东乔甲认缴6,000,000元，出资期限2019年5月20日。验资账户四天后转出5,900,000元。" }];
  const topics = topicsOf(goal, files);
  assert.equal(topics[0]!.id, "shareholder-enforcement");
  const got = lawPoints(topics);
  assert.ok(got.some((x) => /变更、追加/.test(x.law) && x.article === 29));
  assert.ok(new Set(got.slice(0, 5).map((x) => x.law)).size >= 4, "前五条来自至少四部");
  assert.equal(topicsOf("请审查这份股权转让协议。", [{ filename: "协议.docx", text: "标的股权认缴出资100万元，出资期限2030年。" }]).some((t) => t.id === "shareholder-enforcement"), false, "只提到出资期限的转让合同不算");
});

test("给当事人的说明、递交的申请书里留着内部记号：报出来", () => {
  const hit = (title: string, text: string): boolean => checkDeliverable(title, [{ heading: "一、说明", paragraphs: [text] }]).issues.some((i) => i.kind === "internal_term");
  assert.ok(hit("顾问答复-离婚与孩子", "孩子一直由您照顾（来源：律师确认）。"));
  assert.ok(hit("追加被执行人申请书", "内部复核附页：执行债权计算明细（本版不随申请送交）"));
  assert.equal(hit("追加被执行人申请书", "附：执行债权计算明细（暂计至2026年12月25日）。"), false);
});
