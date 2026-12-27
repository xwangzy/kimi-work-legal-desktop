/** V57 架构第九轮：写对的条文不算到别的法头上；自己读争点的几种拿得到另一半推演；律师函分量、请求合计不误报；日常用词认得出必查规定。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { exhibitsDropped } from "../src/executor/doc-reconcile.ts";
import { readBrief, startBrief, SWEEP_HEAD, takeBrief } from "../src/services/argument-brief.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { pageLimitTarget } from "../src/services/page-limit.ts";
import { lawyerJargon, weakLetter } from "../src/services/reader-check.ts";
import { claimTotalOff } from "../src/services/sheet-check.ts";
import { citationsIn, citationsVerify, extractCitations, unrecognizedRefsAt } from "../src/tools/tools/citations.ts";

const repoPath = (p: string): string => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const doc = (filename: string, ...ps: string[]): AmountDoc => ({ kind: "docx", filename, text: ps.join("\n"), paragraphs: ps.map((text, i) => ({ where: `第 ${i + 1} 段`, text })), rows: [] }) as unknown as AmountDoc;
const sheet = (rows: unknown[][]): AmountDoc => ({ kind: "xlsx", filename: "计算明细.xlsx", text: "", rows: rows.map((cells, i) => ({ where: `第 ${i + 2} 行`, cells, columns: [] })) }) as unknown as AmountDoc;
const lawdb = openLawdb(repoPath("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: JSON.parse(readFileSync(repoPath("content/keys/content-signing-dev.pub.json"), "utf8")).publicKeyPem } as never);
const refs = (t: string): string[] => citationsIn(lawdb, t).map((c) => `${c.law}/${c.article}`);

test("后一句只写条号的：中间说到合同、手册、招标文件，或同段引过两部法、从几百条跳回十几条的，都不猜", () => {
  const L = "《民法典》第五百七十九条规定，未支付价款的，对方可以请求其支付。";
  assert.deepEqual(refs(`${L}第五百八十五条第一款规定，可以约定违约金。`), ["民法典/579", "民法典/585"], "本来就该认");
  assert.deepEqual(refs("《民法典》第五百七十七条规定，不履行合同义务的，应当承担违约责任。第五百八十四条规定，损失包括可得利益。"), ["民法典/577", "民法典/584"], "法条里说的合同义务不算提到合同");
  for (const t of [`${L}合同也有同样约定。第九条规定，逾期每日按万分之五支付违约金。`, `${L}第九条规定，逾期每日按万分之五支付违约金。`]) assert.deepEqual(refs(t), ["民法典/579"], t);
  assert.deepEqual(refs("《劳动合同法》第三十九条规定，可以解除。员工手册第三章写了处分种类。第十五条规定，旷工三日视为严重违纪。"), ["劳动合同法/39"]);
  assert.deepEqual(refs("《招标投标法》第四十六条规定了保证金。招标文件另有要求。第八十条规定，保证金不予退还。"), ["招标投标法/46"]);
  assert.deepEqual(refs("《民法典》第五百七十九条与《民事诉讼法》第六十七条都要看。第八十条规定，另有办法。"), ["民法典/579", "民事诉讼法/67"], "同段引过两部法");
});

test("猜出来的条号比那部法的总条数还大：退回“没写明是哪部法”，不判写错；过了六百六十的只能是民法典", () => {
  const over = "《招标投标法》第四十六条规定了订立合同的期限。第一百八十条规定，另有办法。";
  assert.deepEqual(refs(over), ["招标投标法/46"]);
  assert.equal(unrecognizedRefsAt(over, citationsIn(lawdb, over)).length, 1);
  assert.equal(citationsVerify(lawdb, { text: over, as_of: "2026-12-25" }).intercepted.length, 0);
  // 真实继承意见书：前一句是继承编解释，后一句说的是民法典
  const will = "本件适用民法典。《最高人民法院关于适用〈中华人民共和国民法典〉继承编的解释（一）》第二十四条规定，继承人不能作见证人。第一千一百三十七条规定，录音录像遗嘱应当有两个以上见证人在场见证。";
  assert.ok(refs(will).includes("民法典/1137"), refs(will).join());
  assert.equal(citationsVerify(lawdb, { text: will, as_of: "2026-12-25" }).intercepted.length, 0);
  assert.deepEqual(extractCitations("依第一千一百三十七条处理。"), [], "全文没提过民法典的不猜");
});

test("段首抄一条法条，不当成文件自己的条；合同自己的条照旧不算", () => {
  const memo = "第五百八十五条 当事人可以约定一方违约时应当支付的违约金。\n依第五百八十五条，可以请求调低。";
  assert.equal(unrecognizedRefsAt(memo, extractCitations(memo)).length, 2);
  const deal = "第一条 标的\n甲方出售设备。\n第二条 付款\n逾期的，按第一条处理。";
  assert.equal(unrecognizedRefsAt(deal, extractCitations(deal)).length, 0);
});

test("自己读争点的几种：先好的一半先给，写明还差一半；另一半写好了随下一次工具返回补交，不重复", async () => {
  let body = "";
  const db = { get: () => (body ? { body } : undefined), all: () => [], run: () => undefined } as never;
  let finish: (t: string) => void = () => undefined;
  startBrief("half-read", (early) => {
    early({ text: "", cut: false, sweep: ["1. 甲：前提"], queries: [] });
    return new Promise((r) => (finish = (t) => r({ text: t, cut: false, sweep: ["1. 甲：前提"], queries: [] })));
  }, (t) => (body = t));
  await new Promise((r) => setTimeout(r, 5));
  const first = await readBrief(db, "half-read", 10);
  assert.match(first.argument_notes ?? "", /1\. 甲：前提/);
  assert.equal(first.argument_notes_pending, true);
  assert.match(first.argument_notes_rule ?? "", /另一半还在写.*再读一次/);
  assert.equal(takeBrief(db, "half-read"), null, "没写好的不补交");
  finish("【逐项说理】说理甲乙丙");
  await new Promise((r) => setTimeout(r, 20));
  const late = takeBrief(db, "half-read");
  assert.match(late?.advance_notes ?? "", /说理甲乙丙/);
  assert.doesNotMatch(late?.advance_notes ?? "", new RegExp(SWEEP_HEAD), "给过的那一半不重复");
  const again = await readBrief(db, "half-read", 10);
  assert.match(again.argument_notes ?? "", /说理甲乙丙/);
  assert.equal(again.argument_notes_pending, undefined);
});

test("律师函的分量：写了拖欠、仍未、逾期付款、未按约定、未经许可的不报；认不出的只提醒；算好的违约金一个数没写才叫改", () => {
  const D = "请贵司于2027年1月5日前付清上述款项。";
  for (const t of ["贵司拖欠货款80万元。", "截至今日仍未付款。", "贵司逾期付款45日。", "贵司未按合同约定支付货款。", "贵司未经许可继续使用我方商标。", "贵司至今尚欠货款800,000元。", "该行为侵害注册商标专用权。"]) assert.deepEqual(weakLetter([doc("律师函.docx", t, D)]), [], t);
  const only = weakLetter([doc("律师函.docx", "货物于2026年6月1日交付。", D)]);
  assert.equal(only[0]?.must, false);
  const calc = doc("违约金计算说明.docx", "违约金共计30,000元。");
  assert.equal(weakLetter([doc("律师函.docx", "贵司已经违约。", D), calc])[0]?.must, true);
  assert.deepEqual(weakLetter([doc("律师函.docx", "贵司已经违约，应付违约金。暂计30,000元。", D), calc]), [], "数隔了一句");
  assert.deepEqual(weakLetter([doc("律师函.docx", "贵司已经违约。", D), doc("核对清单.docx", "对方主张我方违约金50,000元。")]), [], "清单里写的是对方要的");
});

test("请求合计：几处合计有一处对得上就不报；说的是本诉、对方的不取；差的正好是另列的一项只提醒", () => {
  const T = [["本金（元）", 80000], ["违约金（元）", 20000], ["合计（元）", 100000]];
  assert.deepEqual(claimTotalOff([doc("民事起诉状.docx", "以上货款合计80,000元。以上请求共计100,000元。"), sheet(T)]), []);
  assert.deepEqual(claimTotalOff([doc("民事反诉状.docx", "本诉原告的请求合计200,000元。反诉请求合计100,000元。"), sheet(T)]), []);
  const fee = claimTotalOff([doc("民事起诉状.docx", "支付律师费3,000元。以上请求合计103,000元。"), sheet(T)]);
  assert.equal(fee[0]?.must, false);
  assert.match(fee[0]!.problem, /差的 3,000\.00 元正好是诉状里另列的一项/);
  assert.equal(claimTotalOff([doc("劳动仲裁申请书.docx", "以上请求合计126,860.74元。"), sheet([["合计（元）", 112718.32]])])[0]?.must, true, "真的对不上照报");
});

test("必查规定：年卡退费、课时费怎么退、中介佣金认得出；离职协议里的提成、拿房抵工程款不认错", () => {
  const ids = (g: string, t = ""): string[] => topicsOf(g, t ? [{ filename: "a.docx", text: t }] : []).map((x) => x.id);
  for (const g of ["健身房年卡退费", "培训班跑路，预付的课时费怎么退", "美容院办的储值卡，店关了", "会员卡里的钱想退"]) assert.ok(ids(g).includes("prepaid-card"), g);
  assert.ok(ids("房产中介佣金纠纷").includes("brokerage"));
  assert.ok(ids("手术失败，向医院索赔").includes("medical-injury"));
  assert.ok(!ids("离职协议，会员卡充值提成怎么算").includes("prepaid-card"));
  assert.ok(ids("总包起诉业主要工程进度款，抵了几套房", "建设工程施工合同约定每月支付进度款。以商品房买卖合同抵付。竣工验收合格。签证单。").includes("construction"));
});

test("小项：第几页不是页数上限；会计口径不算行话；证据只改了写法不算拿掉", () => {
  assert.equal(pageLimitTarget("整理第 2 页说明里的数字", ["情况说明.docx"]), null);
  assert.deepEqual(lawyerJargon([doc("顾问答复.docx", "会计口径、统计口径、授信敞口、会计口径、统计口径、授信敞口")]), []);
  const table = (n: string): string => ["第1行\t序号\t证据名称\t证明目的", `第2行\t1\t${n}\t证明付款`].join("\n");
  assert.deepEqual(exhibitsDropped(table("付款回单（2026年3月1日）"), table("2026-03-01付款回单")), []);
  assert.equal(exhibitsDropped(table("付款回单"), table("催款函")).length, 1);
});
