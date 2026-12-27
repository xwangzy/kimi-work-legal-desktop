/** V57 架构第十六轮：几处“看字面就下结论”的判据收紧——不是否定的不当保密、说得出别的理由的照改、缺的是附件不是文件、同一句两件事都能做的不算相反。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { forWholeCase } from "../src/services/lawyer-orders.ts";
import { dropAbsent, keepAnswered, settleSameRound } from "../src/services/review-guard.ts";
import type { ReviewFinding } from "../src/services/independent-review.ts";

const f = (no: number, problem: string, fix: string, extra: Partial<ReviewFinding> = {}): ReviewFinding => ({ no, where: "《民事答辩状.docx》正文", problem, basis: "", fix, must: true, level: "must", ...extra });

test("不能让对方知道的事管整个案子；“先”“不要求”“保密条款”说的不是保密", () => {
  for (const t of ["监控的事先别说出去", "不要让他们察觉我们在查账", "暂不向对方透露我们找到了证人", "这份评估别给对方看到", "报价底数要保密"]) assert.equal(forWholeCase(t), true, t);
  for (const t of ["先告诉对方逾期不付的后果", "不要求对方公开道歉", "保密条款照对方的写法", "保密义务期限改成两年", "不向对方主张违约金"]) assert.equal(forWholeCase(t), false, t);
});

test("照律师的话新写的句子：只嫌写多了、写得不好看的才留给律师；说得出别的理由的照改", () => {
  const said = "被答辩人于2026年6月自行更换了承租场地的门锁，答辩人此后无法进场。";
  const cut = (why: string): boolean => keepAnswered([f(1, `${why}：“${said}”`, "删去这句")], [said])[0]!.must;
  for (const why of ["与物业登记表记的时间对不上", "说话的人是谁没有交代，法庭会追问", "和第三段的陈述前后打架"]) assert.equal(cut(why), true, why);
  for (const why of ["和上一段意思重复", "这句可以更精简", "与本案争点关系不大", "语气过于情绪化"]) assert.equal(cut(why), false, why);
});

test("缺的是文件的附件、原件、送达证明，不当成“说没有这份文件”", () => {
  const names = ["解除催告函.docx", "解除通知书.docx"];
  const kept = (p: string): boolean => dropAbsent([f(1, p, "补上")], names).kept.length === 1;
  for (const p of ["没有附《解除催告函》的寄送凭证", "缺少《解除通知书》原件的核对记录", "没有写明《解除催告函》哪天签收"]) assert.equal(kept(p), true, p);
  for (const p of ["没有起草《解除催告函》", "缺少《解除催告函》和《解除通知书》", "本次没有交《解除通知书》，对方无从知晓"]) assert.equal(kept(p), false, p);
});

test("一条叫删重复的那遍、一条叫往同一句补起算日：两件都能做，不算正好相反", () => {
  const line = "被告应自2026年3月1日起按日支付逾期付款违约金";
  const r = settleSameRound([f(1, `这句没写计算到哪天：“${line}”`, "补上“至实际付清之日止”"), f(2, `这句前后写了两遍：“${line}”`, "删去后一处")]);
  assert.deepEqual(r.map((x) => x.must), [true, true]);
});
