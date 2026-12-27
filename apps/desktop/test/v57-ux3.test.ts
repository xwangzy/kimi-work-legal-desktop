/** V57 界面评审第三批：依据并行、条号、材料排序。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { byFilename } from "../src/lib/material-folder.ts";
import { matterChoices } from "../src/lib/matter-choices.ts";
import { flowLead } from "../src/lib/flow-lead.ts";
import { shortIssue } from "../src/lib/workbench.ts";
import { articleNo, lawLines } from "../src/lib/recorded.ts";
import { readable } from "../src/lib/activity.ts";
import { thoughtWords } from "../src/lib/lawyer-words.ts";
import { unseenLine } from "../src/lib/signoff-page.ts";

test("条号：中文数字换成阿拉伯数字；认不出的返回 null", () => {
  assert.deepEqual(["五百零九", "一千一百六十五", "十", "二十五", "一百", "577", "〇", "某"].map(articleNo), [509, 1165, 10, 25, 100, 577, null, null]);
});

test("采用的依据：同一部法并成一行、按条号排；款项照写；案例和整部规定各自一行", () => {
  const a = (id: string, name: string) => ({ id, name, quote: null, source: null });
  const { laws, rest } = lawLines([a("1", "《民法典》第五百二十五条"), a("2", "《中华人民共和国民法典》第五百零九条"), a("3", "《民法典》第五百八十五条第二款"), a("4", "（2023）某民终 1 号"), a("5", "《民事诉讼法》第 238 条")]);
  assert.deepEqual(laws.map((l) => [l.law, l.items.map((x) => x.no)]), [["民法典", ["509", "525", "585第二款"]], ["民事诉讼法", ["238"]]]);
  assert.deepEqual(rest.map((x) => x.id), ["4"]);
});

test("材料按文件名自然排序：2 在 10 前面", () => {
  assert.deepEqual(byFilename([{ filename: "10-发票.pdf" }, { filename: "2-合同.docx" }, { filename: "01-起诉状.docx" }]).map((d) => d.filename), ["01-起诉状.docx", "2-合同.docx", "10-发票.pdf"]);
});

test("收起的意见卡写短标题：去掉前缀，取第一个冒号前的话；太短的不截", () => {
  assert.equal(shortIssue("【权利义务】预付款 60%（5,916,000 元）超出委托确定的 30% 底线：签订后 3 日内即须支付"), "预付款 60%（5,916,000 元）超出委托确定的 30% 底线");
  assert.equal(shortIssue("风险：卖方可以随时取回设备"), "风险：卖方可以随时取回设备");
});

test("选事项：最近动过的在前；名称、客户、相对方都能搜到", () => {
  const ms = [
    { title: "甲案", client_name: "云州公司", created_at: "2026-01-01" },
    { title: "乙案", counterparty: "禾川公司", created_at: "2026-02-01" },
    { title: "丙案", created_at: "2026-01-02", activity: { last_at: "2026-03-01" } },
  ];
  assert.deepEqual(matterChoices(ms, "").map((m) => m.title), ["丙案", "乙案", "甲案"]);
  assert.deepEqual(matterChoices(ms, "禾川").map((m) => m.title), ["乙案"]);
});

test("数据去向头一句：只写这次实际换掉的几类；什么都没发时照实说", () => {
  const base = { model: { requests: 0, tokens_present: {} }, search: { sent: 0 }, databases: { sent: 0 }, fetch: { pages: 0 } } as unknown as Parameters<typeof flowLead>[0];
  assert.equal(flowLead(base), "这次没有内容离开这台电脑。");
  assert.match(flowLead({ ...base, model: { ...base.model, requests: 3, tokens_present: { PERSON: 4 } } }), /^文字发给 AI 之前，.+已换成代号；原件和成果文件没有发出。$/);
  assert.match(flowLead({ ...base, model: { ...base.model, requests: 3 } }), /没有要换成代号的当事人信息/);
});

test("思考过程只留给律师看得懂的句子：讲工具、讲规则的和英文速记略去；还在想的最后半句先不给", () => {
  const t = "指令说 answers 空且 dismissed 表示用户选择不回答。尾款条件是全部设备验收合格，第二批还没验收。Now prepare risk cards with anchors.";
  assert.equal(thoughtWords(t), "尾款条件是全部设备验收合格，第二批还没验收。");
  assert.equal(thoughtWords("但工具必须选项。"), "");
  assert.equal(thoughtWords("先看付款条件。再看第二批有没", true), "先看付款条件。");
});

test("过程里全略去的思考、和前面一字不差的思考不出现", () => {
  const think = (key: string, text: string) => ({ key, thought: { text } });
  const items = [
    { kind: "activity", steps: [think("1", "到货款 96 万只付了 88 万。"), think("2", "工具必须给选项。")] },
    { kind: "activity", steps: [think("3", "到货款 96 万只付了 88 万。")] },
    { kind: "activity", steps: [{ key: "4", title: "读了 3 份材料" }] },
  ] as never;
  assert.deepEqual(readable(items).map((x) => (x as { steps: { key: string }[] }).steps.map((s) => s.key)), [["1"], ["4"]]);
});

test("没有分节的稿子没看过，只说一句", () => {
  assert.equal(unseenLine([{ key: "a", title: "全文", no: 1 }]), "这份稿子你还没从头看过。");
  assert.equal(unseenLine([{ key: "a", title: "一、事实", no: 1 }]), "你还没打开过的节（1）：一、事实");
});
