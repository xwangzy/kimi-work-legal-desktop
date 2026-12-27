/** 第十轮律师评审（二手房、工伤、火灾保险、借款）与真实任务暴露的通病（D-945～D-949）。名称、数字均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lawyerJargon, weakLetter } from "../src/services/reader-check.ts";
import { claimTotalOff } from "../src/services/sheet-check.ts";
import { pageLimitTarget } from "../src/services/page-limit.ts";
import { parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { clip } from "../src/services/lawyer-words.ts";
import type { AmountDoc } from "../src/services/amount-check.ts";

const docx = (filename: string, ...lines: string[]): AmountDoc => ({ filename, kind: "docx", paragraphs: lines.map((text, i) => ({ where: `第 ${i + 1} 段`, text })) });
const xlsx = (filename: string, ...rows: (string | number)[][]): AmountDoc => ({ filename, kind: "xlsx", rows: rows.map((cells, i) => ({ where: `汇总 第 ${i + 2} 行`, cells })) });

test("律师函没有说对方违约、没有写算好的违约金：列出来；说了的、回函、只援引责任条款的不混", () => {
  const calc = xlsx("计算明细.xlsx", ["违约金（元）320,000.00元", 320000]);
  const ask = "请您在收到本函之日起三日内还清贷款并注销抵押。";
  const soft = docx("律师函.docx", "上述房屋抵押尚未注销。", ask, "依合同第八条，违约方应当承担违约责任，委托人有权选择适用违约金或定金条款。");
  const [i] = weakLetter([soft, calc]);
  assert.match(i!.problem, /没有一句直接说对方已经违约.*没有写约定的违约金/);
  assert.match(i!.fix, /已经构成违约[\s\S]*不要整个不提[\s\S]*不替对方算逾期/);
  assert.deepEqual(weakLetter([docx("催告函.docx", "第一批、第二批已逾期105日、65日，依第八条应付违约金12,000元。"), calc]), []);
  assert.deepEqual(weakLetter([docx("律师函.docx", "贵司的上述行为已构成侵权。", ask)]), [], "没有算过钱的只看有没有说");
  assert.deepEqual(weakLetter([docx("律师函.docx", "公司解除前已将理由通知工会并收到回复。")]), [], "不向对方提要求的函不管");
  assert.deepEqual(weakLetter([{ ...soft, filename: "回函.docx" }, calc]), []);
});

test("给委托人本人看的意见满篇行话：提醒换成平常话；给律师的清单、起草说明不管", () => {
  const lines = ["建议要房主位、赔偿备位。", "按较高口径计算，敞口约五十万元；按较低口径，敞口二十万元。"];
  assert.match(lawyerJargon([docx("顾问答复-要房还是要钱.docx", ...lines)])[0]!.problem, /“主位”、“备位”、“口径”、“敞口”.*6 处/);
  assert.deepEqual(lawyerJargon([docx("起草说明与待定事项.docx", ...lines), docx("顾问答复.docx", "先要房，要不到再要钱。")]), []);
});

test("诉状的请求合计在计算表里没有一栏：列必须改；减去利息对得上的、表里别处有这个数的不报", () => {
  const claim = docx("民事起诉状.docx", "以上诉讼请求金额暂合计126,860.74元（43,400.00元＋83,160.00元＋300.74元＝126,860.74元）。");
  const sheet = (...t: number[]) => xlsx("计算明细-逾期交付.xlsx", ["利息（元）", 300.74], ["合计（元）", ...t]);
  const [i] = claimTotalOff([claim, sheet(112718.32, 108525.35)]);
  assert.match(i!.problem, /126,860\.74 元，计算表的合计是 112,718\.32、108,525\.35 元，没有一栏对得上/);
  assert.match(i!.fix, /诉状采用的那一套放在第一栏/);
  assert.deepEqual(claimTotalOff([claim, sheet(112718.32, 126860.74)]), []);
  assert.deepEqual(claimTotalOff([docx("民事起诉状.docx", "以上第一、二项合计126,560.00元。"), sheet(126860.74)]), []);
  assert.deepEqual(claimTotalOff([claim]), []);
});

test("“写一页内部意见给某董”“再写一页给某总的意见”：认得出一页说的是哪一份；对方写的一页不算", () => {
  const t = (goal: string, files: string[]): string => ((x) => (x ? `${x.filename ?? "认不出"}:${x.limit}` : "不核"))(pageLimitTarget(goal, files));
  assert.equal(t("请起草民事起诉状和证据目录；另外写一页内部意见给郁董：他说的几点行不行。", ["民事起诉状.docx", "内部意见-保险拒赔（致郁某）.docx"]), "内部意见-保险拒赔（致郁某）.docx:1");
  assert.equal(t("起草一份和解协议，再写一页给裘总的意见：6 万行不行。", ["工伤待遇和解协议.docx", "起草说明与待定事项-和解协议.docx", "顾问答复-工伤和解.docx"]), "顾问答复-工伤和解.docx:1");
  assert.equal(t("请起草借款合同，另外写一页说明给蒙总：哪些不能照办。", ["借款合同.docx", "保证合同.docx", "给蒙总的说明.docx"]), "给蒙总的说明.docx:1");
  assert.equal(t("请起草民事起诉状；另外写一页内部意见给郁董。", ["民事起诉状.docx"]), "认不出:1", "短文还没写出来时，不往起诉状头上套");
  assert.equal(t("对方写了一页说明，请写一份回函。", ["回函.docx"]), "不核");
  assert.equal(t("他们出了一页情况说明，写一份法律意见书", ["法律意见书.docx"]), "不核");
});

test("内部稿只说没有原件、经过见于我方材料：不算“没有依据”；同一句内部话对着几处，只列一条", () => {
  const suit = docx("民事起诉状.docx", "2026年7月22日9时，原告电话向被告报案。被告当天到场查勘并完成定损。");
  const text = suit.paragraphs!.map((p) => p.text).join("\n");
  const list = "案卷中未见报案通话记录与查勘记录实物，报案与查勘经过仅见于《02-事故与损失》。损失原因尚未核实，没有直接证据。";
  const docs = [{ filename: "民事起诉状.docx", text }, { filename: "提交前核对清单.xlsx", text: list }];
  const row = (told: string, said: string) => `没核｜${told}｜民事起诉状.docx｜${said}｜删去这一句`;
  assert.deepEqual(parseInsiderClash(row("案卷中未见报案通话记录与查勘记录实物，报案与查勘经过仅见于《02-事故与损失》", "原告电话向被告报案"), docs, []), []);
  const got = parseInsiderClash([row("损失原因尚未核实，没有直接证据", "被告当天到场查勘并完成定损"), row("损失原因尚未核实，没有直接证据", "2026年7月22日9时，原告电话向被告报案")].join("\n"), docs, []);
  assert.equal(got.length, 1);
  assert.match(got[0]!.problem, /同样写成事实的还有“2026年7月22日9时/);
});

test("改法太长时截在一句话的末尾，不截断数字", () => {
  assert.equal(clip("总价3,600,000元，余款2,400,000元", 18), "总价3,600,000元……");
  assert.equal(clip("第一句写满了十个字左右。第二句很长很长很长", 16), "第一句写满了十个字左右。");
  assert.equal(clip("短", 5), "短");
});
