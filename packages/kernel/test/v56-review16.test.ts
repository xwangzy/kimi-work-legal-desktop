/** V56 第十一轮界面评审 V5、V7、V10 与几条小毛病（只测判断，不起内核）。案情、姓名均为虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { isWritingOrder } from "../src/services/review-cards.ts";
import { lasting } from "../src/services/write-back.ts";
import { alreadyChanged } from "../src/services/reviewer-requests.ts";
import { blanksIn } from "../src/services/placeholders.ts";
import { ruleMatch } from "../src/services/intent-route.ts";
import { claimantSide } from "../src/services/issues.ts";
import { withoutUse } from "../src/services/material-use.ts";
import { suspectedNames } from "../../tokenizer/src/candidates.ts";

test("律师口述里“函里写明……”是要求，不登记成事实；对方文件写明的照登记（V5）", () => {
  const said = "对方欠第二期款 144 万。函里写明我方从未被税务询问过。对方 11 月 6 日来函里写明货已收到。请强调逾期一天算一天。4 月 2 日签的合同。";
  for (const q of ["函里写明我方从未被税务询问过", "我方从未被税务询问过", "请强调逾期一天算一天"]) assert.ok(isWritingOrder(said, q), q);
  for (const q of ["对方欠第二期款 144 万", "对方 11 月 6 日来函里写明货已收到", "货已收到", "4 月 2 日签的合同"]) assert.equal(isWritingOrder(said, q), false, q);
});

test("这一件任务的交代不当成本案指示；夹在里面的长期要求留下（V7）", () => {
  for (const t of ["写一份起诉状告棠屿，要第二期转让款 144 万和违约金", "帮我起草律师函，催对方付尾款。", "出一份答辩状"]) assert.equal(lasting(t), null, t);
  assert.equal(lasting("写一份起诉状，要第二期款 144 万，违约金一律按日万分之五算"), "违约金一律按日万分之五算");
  for (const t of ["起诉状里不要写客户内部说明的内容", "金额一律写到分", "对外都称“转让方”"]) assert.equal(lasting(t), t, t);
});

test("建议类的意见，文书里已经改到的认得出来（V10）", () => {
  const was = "此后被告再未付款，原告多次催告。";
  const now = "此后至2026年12月20日未见被告其他付款入账，原告多次催告。";
  const sq = (t: string): string => t.replace(/[，。]/g, "");
  assert.ok(alreadyChanged(sq(was), sq(now), ["此后至2026年12月20日未见被告其他付款入账"], "改为“此后至2026年12月20日未见被告其他付款入账”"));
  assert.ok(alreadyChanged(sq(was), sq(now), ["此后被告再未付款"], "写得留有余地"), "原句已经没有了");
  assert.equal(alreadyChanged(sq(was), sq(was), ["此后被告再未付款"], "写得留有余地"), false);
  assert.equal(alreadyChanged(sq(was), sq(now), ["原告多次催告"], "补上催告日期"), false, "原句还在");
});

test("当事人栏里的“住所：【待填】”写明是哪一方的；说的是起诉、问的是证据，各认各的", () => {
  const b = (text: string, i: number) => ({ key: `k${i}`, no: i, text });
  const blanks = blanksIn(["原告：栖禾包装有限公司", "住所：【待填】", "被告：青屿食品有限公司", "住所：【待填】", "事实与理由", "合同编号：【待填】"].map(b));
  assert.deepEqual(blanks.map((x) => [x.whose, x.near]), [["原告 栖禾包装有限公司", "住所："], ["被告 青屿食品有限公司", "住所："], [undefined, "合同编号："]]);
  const entries = ["pleading", "issues", "case-law"].map((id) => ({ id, title: id, say: [] })) as any;
  assert.equal(ruleMatch("起诉棠屿，要第二期转让款和违约金", entries)?.id, "pleading");
  assert.equal(ruleMatch("看看还缺什么证据", entries)?.id, "issues");
  assert.equal(ruleMatch("起诉棠屿划算吗？", entries), null);
});

test("读过的材料名带着用途后缀也对得上；说话里的“催款”“违约金如何”不当成人名", () => {
  assert.equal(withoutUse("案情说明（律师口述）2026-12-23.txt · 我方材料"), "案情说明（律师口述）2026-12-23.txt");
  for (const t of ["请生成催款律师函", "合同约定的违约金如何计算"]) assert.deepEqual(suspectedNames(t, { said: true }), [], t);
});

test("立场栏写的不是原告、写的却是起诉状：是我方起诉，不列只有对方才提得出的程序事项（V6）", () => {
  assert.ok(claimantSide("转让方", "民事起诉状"));
  assert.ok(claimantSide("原告"));
  for (const [st, k] of [["被告", "民事起诉状"], ["转让方", "答辩状"], ["转让方", ""], ["受让方", "民事反诉状"]] as const) assert.equal(claimantSide(st, k), false, `${st} ${k}`);
});
