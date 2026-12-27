/** V57 律师评审：修订痕迹要看得出哪些没动、原条文改在原处、空格跟着原件。例子全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { changeHunks } from "../../docx-engine/src/revise.ts";
import { misplacedIn } from "../src/services/revise-placement.ts";
import { matchSpacing, spacingHabit } from "../src/services/spacing.ts";

const show = (a: string, b: string): string => {
  let out = "";
  let at = 0;
  for (const h of changeHunks(a, b)) {
    out += a.slice(at, h.a0) + (h.a1 > h.a0 ? `[-${a.slice(h.a0, h.a1)}-]` : "") + (h.added ? `[+${h.added}+]` : "");
    at = h.a1;
  }
  return out + a.slice(at);
};
const accept = (a: string, b: string): string => {
  let out = "";
  let at = 0;
  for (const h of changeHunks(a, b)) {
    out += a.slice(at, h.a0) + h.added;
    at = h.a1;
  }
  return out + a.slice(at);
};

test("整款大改时，没动过的那一期、那个分句留着不删；接受后与新文字一字不差", () => {
  const a = "2.2 合同签订后 5 日内，甲方支付实施费的 50%，计 500,000 元；系统部署完成后 5 日内支付实施费的 45%，计 450,000 元；上线满一年后支付剩余 5%，计 50,000 元。";
  const b = "2.2 合同签订后 5 日内，甲方支付实施费的 20%，计 200,000 元；两处仓库部署完成并提交验收申请后 5 日内支付实施费的 45%，计 450,000 元；两处仓库验收合格后 5 日内支付实施费的 30%，计 300,000 元；上线满一年后支付剩余 5%，计 50,000 元，各期款项以甲方收到等额发票为前提，未开票导致的迟延不算甲方违约。";
  const s = show(a, b);
  assert.match(s, /\] 日内支付实施费的 45%，计 450,000 元；|5 日内支付实施费的 45%，计 450,000 元；/, s);
  assert.doesNotMatch(s, /\[-[^\]]*45%/, `45% 那一期没动，不该删掉重写：${s}`);
  assert.equal(accept(a, b), b);
});

test("零碎的相同字不留：真正整句重写的仍是一句换一句", () => {
  const a = "为持续改进产品，乙方可对甲方业务数据进行加工、分析和使用。";
  const b = "乙方只能为履行本合同处理甲方数据，不得用于训练模型或者向第三方提供。";
  assert.equal(changeHunks(a, b).length, 1, show(a, b));
  for (const [x, y] of [[a, b], ["第一条", "第二条"], ["", "新增一款"], ["价款10万元；工期30日。", "工期30日；价款12万元。"]] as const) assert.equal(accept(x, y), y);
});

test("空格跟着原件：原件写“5 日内”，新条文不写成“5日内”；段首编号与没有习惯的不动", () => {
  const spaced = spacingHabit(["3.1 乙方应于 30 日内交付。", "3.2 逾期 15 日的，按 2% 计。", "3.3 保修期 12 个月。", "3.4 满 6 个月后支付。", "3.5 共 3 份。"]);
  assert.deepEqual(spaced, { before: true, after: true });
  assert.equal(matchSpacing("3.6 验收后5日内，支付200,000元。", spaced), "3.6 验收后 5 日内，支付 200,000 元。");
  const tight = spacingHabit(["1.1 乙方应于30日内交付。", "1.2 逾期15日的，按2%计。", "1.3 保修期12个月。", "1.4 满6个月后支付。", "1.5 共3份。"]);
  assert.deepEqual(tight, { before: false, after: false });
  assert.equal(matchSpacing("1.5 验收后 5 日内付款。\n1.6 保修 24 个月。", tight), "1.5 验收后5日内付款。\n1.6 保修24个月。");
  assert.deepEqual(spacingHabit(["共 3 份。"]), { before: null, after: null }, "例子太少不算习惯");
});

test("原条文改写成不相干的内容、原意写到别条里：点名；正常的大改与新增不点", () => {
  const p = [
    { anchor: "第二条 本制度自 2025 年 1 月 1 日起施行", proposed_text: "第二条 所称生成合成内容，是指利用人工智能技术生成、合成的文本、图片、音频和视频" },
    { anchor: "第三条 使用生成的图片，应当在图片下方标注", proposed_text: "第三条 使用生成的图片、音频的，应当在图片下方或音频开头标注" },
    { anchor: "第九条 违反本制度的，由所在部门处理", proposed_text: "第十条 本制度自2025年1月1日起施行，本次修订自公布之日起施行。", insert_after: true },
  ];
  assert.deepEqual(misplacedIn(p), [{ index: 1, text: "本制度自 2025 年 1 月 1 日起施行", now_in: 3 }]);
  assert.deepEqual(misplacedIn(p.slice(1)), []);
  assert.deepEqual(misplacedIn([{ anchor: "", proposed_text: "x" }, {}]), []);
});

test("空格只调新写的：原文里就那么写的、案号文号照原样（架构复评 A2）", () => {
  const habit = { before: true, after: true };
  const original = "收款账户：云州银行，户名见（2026）云01民初123号判决，尾号3301，期限 5 日。";
  assert.equal(matchSpacing(original.replace("3301", "3302"), habit, original), original.replace("3301", "3302"));
  assert.equal(matchSpacing("逾期7日的，按（2026）云01民初9号执行", habit, original), "逾期 7 日的，按（2026）云01民初9号执行");
});
