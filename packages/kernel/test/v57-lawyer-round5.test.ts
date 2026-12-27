/** 按律师第五轮评审改的几处（V57）：金额请求没有证据、证明目的替对方说话、只有客户说过的牌子写给了对方、差额不交代、核对结论压在答复最前。例子全部虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCounterRead } from "../src/services/counter-read.ts";
import { EXHIBIT_AMOUNT, exhibitCheckMessages, parseExhibitCheck } from "../src/services/exhibit-check.ts";
import { insiderCheckMessages, parseInsiderCheck } from "../src/services/insider-facts-check.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { withCheckNote } from "../src/services/reply-handling.ts";

const suit = {
  filename: "民事起诉状.docx",
  text: "一、判令被告赔偿货物损失1,425,600.00元；\n以上合计1,825,600.00元，原告本案请求赔偿1,425,600.00元。\n二、案件受理费由被告负担。",
};
const catalog = { filename: "证据目录.docx", text: "1\n冷库仓储合同\n证明仓储关系以及温度、备用电源、赔偿限额、索赔期限的约定\n2\n温控数据导出表\n证明库温超标" };
const files = [
  { filename: "01-冷库仓储合同.docx", text: "第8.1条 赔偿以三个月仓储费为限。" },
  { filename: "02-入库与货值.docx", text: "采购合同与发票摘录：虾仁单价62,000元/吨，14吨。" },
];

test("请求的金额在目录里没有一份证据：报必须改，写出案卷里的依据，要求照列客户手里的凭证；有证据的、不带数的不报", () => {
  const answer = [
    "有｜冷库仓储合同｜01-冷库仓储合同.docx",
    "有｜温控数据导出表｜03",
    "金额｜判令被告赔偿货物损失1,425,600.00元｜没有｜02-入库与货值.docx：虾仁单价62,000元/吨",
    "金额｜案件受理费由被告负担｜没有｜无",
    "金额｜正文里没有的一句话500元｜没有｜无",
  ];
  const out = parseExhibitCheck(answer.join("\n"), [suit, catalog], files);
  assert.deepEqual(out.map((i) => [i.key, i.must, i.regress, i.judge]), [[EXHIBIT_AMOUNT, true, true, true]]);
  assert.match(out[0]!.problem, /1,425,600\.00元[\s\S]*案卷里的依据：02-入库与货值/);
  assert.match(out[0]!.fix, /采购合同、发票[\s\S]*原件由当事人提供[\s\S]*撤下的，加回来/);
  answer[2] = "金额｜判令被告赔偿货物损失1,425,600.00元｜采购合同与发票｜";
  assert.deepEqual(parseExhibitCheck(answer.join("\n"), [suit, catalog], files), []);
});

test("证明目的里写了该由对方证明的限额、索赔期限：点出来；目录里没有的字不算", () => {
  const out = parseExhibitCheck("有｜冷库仓储合同｜01\n目的｜冷库仓储合同｜赔偿限额、索赔期限的约定｜这两条只对被告有利\n目的｜温控数据导出表｜证明原告随时能看到温度｜x", [suit, catalog], files);
  assert.deepEqual(out.map((i) => i.key), ["exhibit-purpose|all"]);
  assert.match(out[0]!.problem, /赔偿限额、索赔期限/);
  assert.doesNotMatch(out[0]!.problem, /随时能看到/);
  assert.match(exhibitCheckMessages({ docs: [suit, catalog], materials: files })![0]!.content, /第四步[\s\S]*第五步[\s\S]*金额｜[\s\S]*目的｜/);
});

test("正文自己写着的两个数对不上又没交代：必须改；只和证据里的数对不上的照旧请律师定", () => {
  const own = parseCounterRead("没交代差额｜以上合计1,825,600.00元，原告本案请求赔偿1,425,600.00元｜合计182.56万元，只请求1,425,600元，差40万元没有解释｜写明已获保险赔付40万元", [suit])[0]!;
  assert.equal(own.must, true);
  assert.doesNotMatch(own.fix, /正文先不写成承认/);
  const other = parseCounterRead("没交代差额｜判令被告赔偿货物损失1,425,600.00元｜发票合计1,300,000元，少了125,600元｜补一句", [suit])[0]!;
  assert.equal(other.must, false);
  assert.match(other.fix, /请律师定/);
});

test("修订稿里写了只有客户说明提过的牌子：报必须改，换成不点名的说法；合同里本来就有的名字、编的名字不报", () => {
  const redline = { filename: "01-区域经销合同（供方稿）（修订后全文）.docx", text: "7.1 乙方不得经销同类竞品。乙方于本合同签订前已经销的“澜声”牌产品不受本款限制。\n2.1 乙方年度进货额不得低于4,500,000元。甲方“云栖”牌产品由乙方经销。" };
  const materials = [
    { filename: "01-区域经销合同（供方稿）.docx", text: "甲方授权乙方经销“云栖”牌产品，年度进货额不低于6,000,000元。" },
    { filename: "02-客户背景说明.docx", text: "我们现在店里三成卖的是澜声。云栖这个牌子好卖。年度任务可以接受 4,500,000 元，最多不超过 5,000,000 元。" },
  ];
  const messages = insiderCheckMessages({ docs: [redline], materials, orders: [] })!;
  assert.match(messages[0]!.content, /只有内部说明里出现过的名称[\s\S]*点名：名称/);
  assert.match(messages[1]!.content, /澜声/);
  const out = parseInsiderCheck(
    [
      `我们现在店里三成卖的是澜声｜${redline.filename}｜乙方于本合同签订前已经销的“澜声”牌产品不受本款限制｜点名：澜声，对方知道客户在卖竞品`,
      `云栖这个牌子好卖｜${redline.filename}｜甲方“云栖”牌产品由乙方经销｜点名：云栖，无`,
      `我们现在店里三成卖的是澜声｜${redline.filename}｜乙方不得经销同类竞品｜点名：青禾，无`,
      `年度任务可以接受 4,500,000 元｜${redline.filename}｜乙方年度进货额不得低于4,500,000元｜可以压价`,
    ].join("\n"),
    [redline],
    materials,
  );
  assert.deepEqual(out.map((i) => i.must), [true]);
  assert.match(out[0]!.problem, /澜声/);
  assert.match(out[0]!.fix, /不点名的说法/);
});

test("核对结论放在第一段后面：律师先看到结论；开头是标题的连着下面一段一起算", () => {
  const note = "> **系统核对**：第 7 条在文件里没有核到改动。";
  assert.equal(withCheckNote("起诉状写好了。\n\n还差两件事。", note), `起诉状写好了。\n\n${note}\n\n还差两件事。`);
  assert.equal(withCheckNote("# 结果\n\n起诉状写好了。\n\n还差两件事。", note), `# 结果\n\n起诉状写好了。\n\n${note}\n\n还差两件事。`);
  assert.equal(withCheckNote("只有一段。", note), `只有一段。\n\n${note}`);
});

test("必查规定：冷库货损、限额条款、保险已赔、经销合同认得出；一般买卖不认", () => {
  const ids = (goal: string, ...texts: string[]): string[] => topicsOf(goal, texts.map((text, i) => ({ filename: `材料${i}.docx`, text }))).map((t) => t.id);
  const cold = ids("起诉冷库赔偿货损，保险赔的 40 万元能不能先不提", "冷库仓储合同：保管人应保持库温。赔偿以三个月仓储费为限。保险公司已赔付 400,000 元。");
  for (const id of ["storage", "limit-clause", "insured-loss"]) assert.ok(cold.includes(id), id);
  assert.ok(ids("审一下这份区域经销合同", "年度任务、返利、市场保证金").includes("distribution"));
  assert.deepEqual(ids("审一下这份办公桌椅采购合同", "甲方向乙方采购办公桌椅 40 套。"), []);
});
