/** V57：复核自己前后打架的几种（公司间借款新案）——意见叫留空、下一道又叫填回；签的那天才生效的文件被当成已经发生；叫压到一页又报少了二十一句。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addedCheckMessages } from "../src/services/added-check.ts";
import { factsAdded } from "../src/services/added-facts-check.ts";
import { figuresGone, toldShorter } from "../src/services/rewrite-check.ts";

test("新写的句子单独过一遍时，带上这一轮照着改的意见，并写明不要叫人改回去", () => {
  const doc = { filename: "律师函.docx", text: "请于收到本函后三日内付清。" };
  const with1 = addedCheckMessages({ added: [doc], docs: [doc], orders: [], asked: ["《律师函.docx》金额：到账金额留空，到账后按回单填写"], stance: "出借方" })!;
  assert.match(with1[0]!.content, /不要叫人改回去/);
  assert.match(with1[1]!.content, /=== 这一轮照着改的意见 ===\n- 《律师函\.docx》金额：到账金额留空/);
  const none = addedCheckMessages({ added: [doc], docs: [doc], orders: [], stance: "出借方" })!;
  assert.doesNotMatch(none[0]!.content, /不要叫人改回去/);
  assert.doesNotMatch(none[1]!.content, /照着改的意见/);
});

test("签的那一天才生效的文件，不查“这件事发生过没有”；起诉状照查", () => {
  const said = "本公司于2026年12月30日收到出借方转来的借款本金3200000元。";
  const m = [{ filename: "商务条件.docx", text: "双方商定借款五百万元，期限一年。" }];
  for (const f of ["收款确认书.docx", "股东会决议.docx", "借款合同.docx"]) assert.deepEqual(factsAdded([{ filename: f, text: said }], m), [], f);
  assert.equal(factsAdded([{ filename: "民事起诉状.docx", text: said }], m).length, 1);
});

test("复核叫压短的那一份：少掉的话不逐句报，只留别处都找不到的日期和金额", () => {
  const texts = ["放款说明-致某某.docx\n委托要求“一页说明”，现稿篇幅明显超出一页\n压缩并排版为一页，保留五项结论", "《借款合同.docx》第3.2款\n到期日不闭合\n统一口径"];
  assert.equal(toldShorter("放款说明-致某某.docx", texts), true);
  assert.equal(toldShorter("借款合同.docx", texts), false);
  assert.deepEqual(figuresGone(["虚假名称不改变借款性质。", "厂房估价9000000元。", "名义余值只有3000000元。"], "厂房估价900万元，另见起草说明。"), ["名义余值只有3000000元。"]);
});

test("我方起草、要给对方签的合同也核有没有自曝；内部稿和审查意见不当成整份都给对方的", async () => {
  const { insiderCheckMessages, parseInsiderCheck } = await import("../src/services/insider-facts-check.ts");
  const docs = [{ filename: "借款合同.docx", text: "6.3 发现拟出款资金包含金融机构贷款的，甲方有权不放款且不承担违约责任。\n1.1 借款本金3200000元。" }, { filename: "合同起草说明.docx", text: "内部提醒：资金来源要核。" }];
  const materials = [{ filename: "02-我方内部沟通.docx", text: "账上自有资金3200000元，另有300万元流动资金贷款还没还，出款不能用银行贷款。" }, { filename: "01-商务条件.docx", text: "双方商定借款，一年期。" }];
  const m = insiderCheckMessages({ docs, materials, orders: [] })!;
  assert.match(m[0]!.content, /自曝：/);
  assert.doesNotMatch(m[1]!.content, /合同起草说明/);
  const out = parseInsiderCheck("出款不能用银行贷款｜借款合同.docx｜发现拟出款资金包含金融机构贷款的，甲方有权不放款｜自曝：对方凭它主张转贷、合同无效\n账上自有资金3200000元｜借款合同.docx｜借款本金3200000元｜对方知道我方账上有多少钱", docs, materials);
  assert.equal(out.length, 2);
  assert.equal(out[0]!.must, true);
  assert.match(out[0]!.fix, /不露原因的写法/);
  assert.equal(out[1]!.must, false, "合同总要写本金，只提示");
  // 起诉状、答辩状这些不走“自曝”
  assert.doesNotMatch(insiderCheckMessages({ docs: [{ filename: "民事起诉状.docx", text: "原告出借3200000元。" }], materials, orders: [] })![0]!.content, /自曝：/);
});
