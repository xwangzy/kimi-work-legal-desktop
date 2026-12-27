/**
 * V57 第十八轮律师评审里能由程序逐字核出来的三样：引号里的话从半中间引起、丢了主语；客户说的底线数写进了给对方签的文件；
 * “按某某本金算出来的”那个数，其实是按另一个本金算的。另有：开头几条不把代号切成半截、改法里不写怎么核对。全部虚构。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { headDropped } from "../src/services/half-quote-check.ts";
import { checkInsiderFacts } from "../src/services/insider-facts-check.ts";
import { baseSlips } from "../src/services/unchecked-amounts.ts";
import { clip } from "../src/services/lawyer-words.ts";
import { reviewNote } from "../src/services/independent-review.ts";
import { MUST_CHECK_TOPICS } from "../src/services/must-check-topics.ts";

test("引的话丢了前面的主语：谁欠的变了样，必须改；整句引、只丢语气词、本来就在引号里的不提", () => {
  const chat = { filename: "02-聊天记录.docx", text: "2025-11-02 21:14 贺云舟：砚秋欠你的先还五万，剩下的我们慢慢来。\n2025-11-03 09:02 贺云舟：那下个月我再转你三万。\n贺云舟说：“她说过‘年底之前一定结清’，我记得。”" };
  const at = (q: string) => headDropped([{ filename: "民事起诉状.docx", text: `被告贺云舟在聊天中称“${q}”。` }], [chat]);
  const [hit] = at("欠你的先还五万，剩下的我们慢慢来");
  assert.equal(hit!.must, true);
  assert.match(hit!.problem, /少了开头的“砚秋”/);
  assert.deepEqual(at("砚秋欠你的先还五万，剩下的我们慢慢来"), []);
  assert.deepEqual(at("剩下的我们慢慢来"), [], "从一小句开头引起");
  assert.deepEqual(at("下个月我再转你三万"), [], "只丢了“那”");
  assert.deepEqual(headDropped([{ filename: "给委托人的说明.docx", text: "他说“欠你的先还五万，剩下的我们慢慢来”。" }], [chat]), [], "不是交出去的文书不看");
  // 合同、表格里“甲方：……”不是有人在说话
  assert.deepEqual(headDropped([{ filename: "民事起诉状.docx", text: "合同写明“某某路十八号仓库一层”。" }], [{ filename: "合同.docx", text: "地址：甲市某某路十八号仓库一层" }]), []);
});

test("客户说只能告诉律师的底线数，写进了给对方签的确认书：必须改；数不一样、对方早就知道的不提", () => {
  const talk = { filename: "04-陆晚晴的话.docx", content: "银行的贷款二月到期，我们最少要拿回两百五十万才过得去。\n这话别让他们知道。" };
  const doc = (sum: string) => [{ filename: "付款安排确认书.docx", kind: "docx", paragraphs: [{ where: "第1条", text: `甲方应于本确认书盖章之日起三日内向乙方支付${sum}元，冲抵已到期工程款。` }] }] as any;
  const got = (sum: string, more: any[] = [], decided = "") => checkInsiderFacts(doc(sum), [talk, ...more] as any, decided, {}).filter((i) => i.key.startsWith("insider-bottom"));
  assert.equal(got("2,500,000").length, 1);
  assert.match(got("2,500,000")[0]!.problem, /底/);
  assert.equal(got("2,901,020").length, 0);
  assert.equal(got("2,500,000", [{ filename: "对方付款计划.docx", content: "我公司拟先付 2,500,000 元。" }]).length, 0, "对方自己提过的数");
  assert.equal(got("2,500,000", [], "底线两百五十万，别让对方知道").length, 1, "律师在委托里转述的底线，不算已经公开");
});

test("按 62 万本金算出来的数，算它的那次计算本金是 47 万：前提和数对不上；对得上的、没有零头的不提", () => {
  const calc = [new Set([47_000_000, 83_635_530, 2_216_400]), new Set([62_000_000, 90_520_000, 11_330_045])];
  const at = (t: string) => baseSlips([{ filename: "", text: t }], calc);
  const [hit] = at("若按62万元本金、月息二分主张，账面虽为836,355.30元，但会被调减。");
  assert.match(hit!.problem, /620,000 元.*836,355\.30 元/);
  assert.equal(hit!.where, "最终答复");
  assert.deepEqual(at("若按47万元本金主张，合计836,355.30元。"), []);
  assert.deepEqual(at("按620,000元本金计算，利息为113,300.45元。"), []);
  assert.deepEqual(at("若按62万元本金主张，合计836,355.31元。"), [], "没有算过的数归另一道核对");
  assert.deepEqual(at("按47万元本金、62万元本金分别计算，为836,355.30元。"), [], "一句里两个本金，分不清");
});

test("裁短的时候代号整个留或整个去掉；开头写全了的意见，下面只写依据", () => {
  assert.equal(clip("请先问清楚〔自然人·EVB2QK〕有没有签过字", 10), "请先问清楚……");
  assert.match(clip("〔自然人·EVB2QK〕有没有签过字，要先问", 6), /……$/);
  const f = { no: 1, must: true, where: "《意见书》第2条", problem: "期限没有写起算日", basis: "第4.1条原句：“十五日内付款”", fix: "补上起算日" } as any;
  const first = "## 要你定的\n\n1. **还没改好**｜《意见书》第2条：期限没有写起算日 改法：补上起算日（下面第 1 条）\n";
  const note = reviewNote("意见书", [f], "", true, 0, [], [], false, first);
  assert.equal(note.split("期限没有写起算日").length, 2, "同一句话只写一遍");
  assert.match(note, /问题和改法见开头。/);
  assert.match(note, /第4\.1条原句/);
  const long = { ...f, problem: "这一段的期限没有写从哪一天起算，".repeat(14) };
  assert.doesNotMatch(reviewNote("意见书", [long], "", true, 0, [], [], false, first), /见开头/, "开头放不下全文的照旧写全");
});

test("担保过期、房子要转走：必查项写明怎么跟委托人说、今天就定要不要先保全", () => {
  const notes = (id: string) => MUST_CHECK_TOPICS.find((t) => t.id === id)!.notes!.join("\n");
  assert.match(notes("guarantee"), /不能只写“可以”/);
  assert.match(notes("spouse-debt"), /请律师今天就定要不要先申请诉前保全/);
});
