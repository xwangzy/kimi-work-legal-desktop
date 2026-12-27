/** V57 架构第十轮：为一句误报放宽，另一头不能漏。每一条都把反例和原来的正例写在一起。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { onlyRenames } from "@zr-legal/tokenizer";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { exhibitsDropped } from "../src/executor/doc-reconcile.ts";
import { factsAdded } from "../src/services/added-facts-check.ts";
import { lawExcerptLines, lawRefsIn } from "../src/services/independent-review.ts";
import { citesIn } from "../src/services/kb-links.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { weakLetter } from "../src/services/reader-check.ts";
import { keptOriginal } from "../src/services/redline-kept.ts";
import { withoutSelfPraise } from "../src/services/reply-handling.ts";
import { figuresGone, toldShorter } from "../src/services/rewrite-check.ts";
import { claimTotalOff } from "../src/services/sheet-check.ts";
import { unknownRefs } from "../src/services/signoff.ts";
import { citationsIn, joinCitationCells, unrecognizedRefsAt } from "../src/tools/tools/citations.ts";

const repoPath = (p: string): string => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const lawdb = openLawdb(repoPath("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: JSON.parse(readFileSync(repoPath("content/keys/content-signing-dev.pub.json"), "utf8")).publicKeyPem } as never);
const doc = (filename: string, ...ps: string[]): AmountDoc => ({ kind: "docx", filename, text: ps.join("\n"), paragraphs: ps.map((text, i) => ({ where: `第 ${i + 1} 段`, text })), rows: [] }) as unknown as AmountDoc;
const sheet = (rows: unknown[][]): AmountDoc => ({ kind: "xlsx", filename: "计算明细.xlsx", text: "", rows: rows.map((cells, i) => ({ where: `第 ${i + 2} 行`, cells, columns: [] })) }) as unknown as AmountDoc;
const refs = (t: string): string[] => citationsIn(lawdb, joinCitationCells(t)).map((c) => `${c.law.replace(/^中华人民共和国/, "")}/${c.article}`);
const lost = (t: string): number => ((b) => unrecognizedRefsAt(b, citationsIn(lawdb, b)).length)(joinCitationCells(t));

test("F1 改稿时新写的事实：解除通知、催告函、诉状照查；真要等签了才生效的合同、确认书不查", () => {
  const said = "被告于2026年8月3日书面通知原告停工。";
  const m = [{ filename: "合同.docx", text: "双方商定供货五百万元，期限一年。" }];
  for (const f of ["解除劳动合同通知书.docx", "关于解除租赁合同的函.docx", "催告函（设备买卖合同）.docx", "民事起诉状（买卖合同纠纷）.docx", "律师函-解除合同.docx", "民事起诉状.docx"]) assert.equal(factsAdded([{ filename: f, text: said }], m).length, 1, f);
  for (const f of ["借款合同.docx", "借款合同（草稿）.docx", "收款确认书.docx", "股东会决议.docx"]) assert.equal(factsAdded([{ filename: f, text: said }], m).length, 0, f);
});

test("F2 只换称呼的意见不列；改法里还改了数、删了条、留了空的照列", () => {
  const E = [{ category: "person", token: "〔自然人·AAAA〕", value: "蒙总" }, { category: "person", token: "〔自然人·BBBB〕", value: "蒙建国" }] as never;
  const S = "“〔自然人·AAAA〕”改为“〔自然人·BBBB〕”";
  assert.equal(onlyRenames(`将${S}`, E), true);
  assert.equal(onlyRenames(`第三条第2款将${S}，全文统一`, E), true);
  for (const t of ["把本金改为 320 万元，出借人由〔自然人·AAAA〕改为〔自然人·BBBB〕", `删去第 3.2 款；抬头${S}`, `${S}，落款日期留空`]) assert.equal(onlyRenames(t, E), false, t);
});

test("F3 违约金的数写在前面、后面、隔一句“暂计”都算写了；隔壁的货款不算", () => {
  const Q = "请贵司于2027年1月5日前付清上述款项。";
  const calc = doc("违约金计算说明.docx", "违约金共计30,000元。");
  const must = (t: string): boolean => weakLetter([doc("律师函.docx", t, Q), calc]).some((x) => x.must);
  for (const t of ["贵司已经违约，应当另行支付30,000元逾期付款违约金。", "贵司已经违约，应支付货款80万元及30,000元违约金。", "贵司已经违约，应付违约金。暂计30,000元。"]) assert.equal(must(t), false, t);
  for (const t of ["贵司已经违约，应承担违约金。请于五日内付清货款800,000元。", "贵司已经违约。"]) assert.equal(must(t), true, t);
});

test("F5 只抄法条、只作假设的函，提醒没有说对方违约；标题句写着“就贵司侵害……致函”的不提醒", () => {
  const Q = "请贵司于2027年1月5日前停止发布并删除文章。";
  const silent = (t: string): boolean => weakLetter([doc("律师函.docx", "双方于2026年3月1日签订合同。", t, Q)]).length > 0;
  for (const t of ["《民法典》第一千零二十四条规定，任何组织或者个人不得以侮辱、诽谤等方式侵害他人的名誉权。", "请就逾期履行产生的违约责任提出书面方案。", "如贵司逾期付款，本所将提起诉讼。"]) assert.equal(silent(t), true, t);
  for (const t of ["就贵司侵害注册商标专用权事宜致函如下。", "贵司至今仍未付款。", "因贵司逾期付款，我方已停止供货。"]) assert.equal(silent(t), false, t);
});

test("F4 中间说到保险条款、考勤规定、招标公告、另有约定的不顺着算；聊天记录、案卷的条不算法条", () => {
  for (const [a, mid] of [["《保险法》第十七条", "保险条款写得更窄"], ["《劳动合同法》第三十九条", "公司考勤规定写得更细"], ["《招标投标法》第十六条", "招标公告另有说明"], ["《公司法》第十五条", "股东之间另有约定"]] as const) assert.equal(refs(`${a}规定甲。${mid}。第二十条规定丙。`).length, 1, mid);
  const chat = "对账依据《民法典》。微信聊天记录第 700 条、第 812 条是催款，刑事案卷第 900 条证据为转账记录。";
  assert.deepEqual([refs(chat).length, lost(chat)], [0, 0]);
  assert.deepEqual(refs("本件适用民法典。依第一千一百三十七条处理。"), ["民法典/1137"]);
  assert.deepEqual(citesIn("《招标投标法》第四十六条规定了期限。第一百八十条规定，另有办法。").map((c) => c.article), [46], "知识库里不出点不开的链接");
  // 归错了法、条号对不上的，不告诉复核人“没有这一条”；自己写明的照旧说
  const lines = (t: string): string => lawExcerptLines(lawdb, lawRefsIn([t]), "2026-12-25").join("\n");
  assert.doesNotMatch(lines("《招标投标法》第四十六条规定了期限。第一百八十条规定，另有办法。"), /没有这一条/);
  assert.match(lines("《招标投标法》第一百八十条规定，另有办法。"), /没有这一条/);
});

test("没写法名的条号：别处写明过、只有一部的归那部；第几条路、第几条意见不是条号；表格里法名条号分两格的接起来", () => {
  assert.deepEqual(refs("《公司法》第八十八条区分两种情形。\n2024年7月1日后按第八十八条处理。"), ["公司法/88", "公司法/88"]);
  assert.deepEqual(refs("《公司法》第八十八条、《破产法》第八十八条都要看。\n按第八十八条处理。").length, 2, "两部法都有这一条，不猜");
  assert.deepEqual([refs("《劳动合同法》第八条要告知。\n见合同第八条。\n违反第八条的，扣减租金。").length], [1], "四十条以内的多半是合同自己的条");
  assert.deepEqual(refs("《劳动合同法》第四十二条禁止解除。加班费由用人单位举证（同解释第四十二条）。").length, 1, "说的是另一部解释");
  assert.equal(lost("（一）第一条路：保住争议股权\n（二）第二条路：转为赔偿\n按第二条意见修改。快递单背面印有第九条。"), 0);
  for (const sep of [" | ", "\t"]) assert.deepEqual(refs(`1${sep}《中华人民共和国公司法》${sep}第八十八条${sep}现行有效`), ["公司法/88"]);
  assert.deepEqual(refs("依据\n《中华人民共和国公司法》\n第八十八条\n现行有效"), ["公司法/88"], "Word 表格一格一行");
  assert.deepEqual(refs("19\t最高人民法院关于审理执行异议之诉案件适用法律问题的解释\t第一条\t2025-07-24").length, 1);
  assert.deepEqual(refs("依《劳动合同法》处理。用人单位不得依照该法第四十条、第四十一条解除。"), ["劳动合同法/40", "劳动合同法/41"]);
  // 逐条谈合同的问题清单：一格里单独写着的条号是那份合同的条；意见书里真没写明的还要说
  assert.equal(lost("13\t第五条\t提交仲裁委员会仲裁。\t尽量争\t见修订稿第五条\n14\t第五条后\t建议新增第九条、第十条"), 0);
  assert.equal(lost("现稿第三条已改。\n该日为周六，依第二百零三条第一款顺延。"), 1);
});

test("签发页与文书页同一个数，点得到原处", () => {
  const blocks = [{ key: "p1", no: 1, text: "《中华人民共和国公司法》" }, { key: "p2", no: 2, text: "第八十八条" }, { key: "p3", no: 3, text: "期限依第二百零三条顺延。" }] as never;
  assert.deepEqual(unknownRefs(blocks, lawdb).map((x) => x.block), ["p3"]);
});

test("F6 必查规定：工伤、交通事故不认成医疗；材料里的会员卡、年卡、闭店认得出；买房的不混进建设工程", () => {
  const ids = (g: string, t = ""): string[] => topicsOf(g, t ? [{ filename: "a.docx", text: t }] : []).map((x) => x.id);
  assert.deepEqual(ids("工地摔伤，手术后留有后遗症，向单位索赔"), ["work-injury"]);
  assert.ok(!ids("交通事故，手术后有后遗症，要肇事方赔").includes("medical-injury"));
  assert.ok(ids("手术失败，向医院索赔").includes("medical-injury"));
  assert.ok(ids("医院误诊，留下后遗症").includes("medical-injury"));
  assert.ok(ids("起诉健身房", "会员卡服务协议：年卡3,600元，闭店后不退。").includes("prepaid-card"));
  assert.ok(ids("健身房年卡退费").includes("prepaid-card"));
  assert.ok(!ids("孩子偷偷充值游戏，想退钱").includes("prepaid-card"));
  assert.ok(!ids("开发商逾期交房，业主要违约金", "商品房买卖合同。总包施工合同纠纷导致停工，竣工验收延后，发包人与承包人另案诉讼。").includes("construction"));
  assert.ok(ids("施工单位起诉开发商要进度款", "以商品房买卖合同抵了几套房。").includes("construction"));
});

test("F7 证据目录：同名不同日期、不同括注的逐份配对；只去掉日期、括注的不算拿掉", () => {
  const tb = (...rows: string[]): string => ["第1行\t序号\t证据名称\t证明目的", ...rows.map((n, i) => `第${i + 2}行\t${i + 1}\t${n}\t证明付款`)].join("\n");
  assert.deepEqual(exhibitsDropped(tb("催告函（2026年3月1日）", "催告函（2026年5月1日）"), tb("催告函（2026年3月1日）")), ["催告函（2026年5月1日）"]);
  assert.deepEqual(exhibitsDropped(tb("银行回单（首付款）", "银行回单（尾款）"), tb("银行回单（首付款）")), ["银行回单（尾款）"]);
  assert.deepEqual(exhibitsDropped(tb("2026年3月1日会议纪要", "2026年6月1日会议纪要"), tb("2026年6月1日会议纪要")), ["2026年3月1日会议纪要"]);
  assert.deepEqual(exhibitsDropped(tb("催告函（2026年3月1日）", "验收单"), tb("催告函", "验收单（复印件）")), []);
  assert.deepEqual(exhibitsDropped(tb("验收单", "催款函"), tb("验收单")), ["催款函"]);
});

test("小项：请求判令被告合计的照比；说第几页的不是叫压短；丢了“不得补写”的提醒要说；一句两样只去掉地址", () => {
  const T = sheet([["本金（元）", 80000], ["违约金（元）", 20000], ["合计（元）", 100000]]);
  assert.equal(claimTotalOff([doc("民事起诉状.docx", "请求判令被告支付货款及违约金合计126,860元。"), T]).length, 1);
  assert.equal(claimTotalOff([doc("民事反诉状.docx", "本诉原告的请求合计200,000元。反诉请求合计100,000元。"), T]).length, 0);
  assert.equal(toldShorter("代理词.docx", ["《代理词.docx》第 2 页第三段\n重复说了一遍\n删减重复的一句"]), false);
  assert.equal(toldShorter("代理词.docx", ["《代理词.docx》违约金一节\n把违约金压到年化 12%，第 3 页的算式一并改"]), false);
  assert.equal(toldShorter("说明.docx", ["《起草说明.docx》\n篇幅太长\n压缩到一页"]), false);
  assert.equal(toldShorter("代理词.docx", ["《代理词.docx》全文\n篇幅太长\n压缩到三页以内"]), true);
  assert.deepEqual(figuresGone(["以上清单不得补写或倒签。", "这一段说的是背景。"], "别的话。"), ["以上清单不得补写或倒签。"]);
  const kept = (r: string): number => keptOriginal([{ filename: "采购合同（修订稿）.docx", text: "第一条" }], r).length;
  assert.equal(kept("通知地址暂保留对方原文，待客户确认。"), 0);
  assert.equal(kept("违约金上限本次未写入，待客户决定；通知地址也暂保留对方原文。"), 1);
});

test("答复里只夸自己检查过了的半句去掉；写明还差什么的留着", () => {
  assert.equal(withoutSelfPraise("已改好第三条，引用依据均已核验。"), "已改好第三条。");
  assert.equal(withoutSelfPraise("互引及修改后的最新版定位均已检查。\n请先看第二条。"), "\n请先看第二条。");
  for (const t of ["引用已核 12 处，2 处没核到来源。", "除第五条外均已核对。", "> 引用依据均已核验。"]) assert.equal(withoutSelfPraise(t), t);
});
