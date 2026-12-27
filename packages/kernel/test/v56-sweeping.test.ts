/** V56（D-581）：没加引号的概括话逐句对材料；律师答提问时说的“由我去说”也管给客户的意见书；没选推荐项不算同意；同数不同款不误报。真实任务的样子，人名公司名都是虚构的。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { noteOwnWords, OWN_WORDS_NOTE } from "../src/executor/kap-agent-client.ts";
import { banCheckMessages, bansIn } from "../src/services/lawyer-ban-check.ts";
import { parseSweeping, sweepingMessages, sweepingSentences } from "../src/services/sweeping-check.ts";
import { checkTwinTexts } from "../src/services/twin-text-check.ts";
import type { AmountDoc } from "../src/services/amount-check.ts";

const BODY = [
  "民事答辩状",
  "两份书面返岗通知书亦载明逾期不到岗按旷工处理的后果。",
  "答辩人始终认可并愿支付该笔加班费。",
  "据后台日志，该商品断货合计仅 47 分钟，未达到累计超过 60 分钟的标准。",
  "原告主张被告长期拖欠货款，没有依据。",
  "《买卖合同》第 5.2 条约定，验收后三十日内付款。",
  "双方于 2026 年 3 月 1 日签订合同。",
].join("\n");

test("挑出概括过头的句子：几份都写了、始终如何、没有到标准；转述对方的话、合同条款、普通事实不挑", () => {
  const s = sweepingSentences([{ filename: "民事答辩状-甲公司.docx", text: BODY }, { filename: "核对清单-甲公司.docx", text: "客户始终没有回复。" }]).map((x) => x.text);
  assert.equal(s.length, 3, s.join("\n"));
  assert.match(s[0]!, /两份书面/);
  assert.match(s[1]!, /始终认可/);
  assert.match(s[2]!, /47 分钟/);
  assert.equal(sweepingMessages({ docs: [{ filename: "民事答辩状.docx", text: "双方于 2026 年 3 月 1 日签订合同。" }], materials: [{ filename: "合同.docx", text: "x" }] }), null);
});

test("审查意见里写着“改成什么样”的几段不挑：那是将来的条款，不是对原件的概括", () => {
  const text = "问题2　第2.2条\n首选修改：2.2 两处仓库均已验收合格并正式上线满一年后5日内，甲方支付剩余5%；每次均显示未达标的扣1%。\n可退让：各期均已确认后付款也可以接受。\n级别：必须改。对方始终没有提供验收标准，付款没有约束。";
  assert.deepEqual(sweepingSentences([{ filename: "审查意见书（内部稿）.docx", text }]).map((x) => x.text), ["对方始终没有提供验收标准，付款没有约束。"]);
});
test("找不到依据、只有一部分、材料写着相反的，各出一条必须改；有依据的不出；胡乱的行不认", () => {
  const m = sweepingMessages({ docs: [{ filename: "民事答辩状.docx", text: BODY }], materials: [{ filename: "返岗通知.docx", text: "请于 3 日内返岗。" }] })!;
  const out = parseSweeping(["1｜只有一部分｜返岗通知：请于 3 日内返岗｜只写第二份通知载明后果", "2｜没有依据｜无｜删掉“始终”", "3｜有相反的｜内部说明：另一款当场断了 35 分钟｜删掉没有到标准的结论", "9｜没有依据｜无｜x", "随便写的一行"].join("\n"), m.points);
  assert.equal(out.length, 3);
  assert.ok(out.every((i) => i.must));
  assert.match(out[0]!.problem, /只有一部分材料这样写/);
  assert.match(out[2]!.problem, /相反的情况.*35 分钟/s);
  assert.deepEqual(parseSweeping("1｜有依据｜通知二：逾期按旷工处理｜无", m.points), []);
});

test("律师说单独提示、由我去跟客户说的：给客户的意见书也要核；写明内部稿的不核", () => {
  const bans = bansIn([{ at: null, text: "这两件事请单独提示我，由我去跟客户沟通，不要写进意见书。" }]);
  assert.ok(bans.length > 0);
  const ask = (f: string) => banCheckMessages({ bans, docs: [{ filename: f, text: "正文。" }], materials: [] });
  assert.ok(ask("法律意见书-甲公司.docx"));
  assert.equal(ask("审查意见书（内部稿）-甲合同.docx"), null);
});

test("律师用自己的话回答、没选任何一项：交给助手的那份加一句推荐项不算同意；选了选项的、没有选项的问题不加", () => {
  const q = { questions: [{ id: "a", options: [{ id: "x" }, { id: "y" }] }, { id: "b" }] } as never;
  const r = noteOwnWords(q, { a: { kind: "other", text: "你先判断哪些站得住" }, b: { kind: "other", text: "随便填" } }) as Record<string, { text: string }>;
  assert.ok(r.a!.text.startsWith("你先判断哪些站得住") && r.a!.text.endsWith(OWN_WORDS_NOTE));
  assert.equal(r.b!.text, "随便填");
  const picked = { a: { kind: "option", option_id: "x" } };
  assert.deepEqual(noteOwnWords(q, picked), picked);
  // 选了选项又补了话：选的那项写在前面，不再说“没有选任何一项”
  const both = { questions: [{ id: "a", options: [{ id: "x", label: "按合同扣减 (Recommended)" }, { id: "y", label: "不扣" }] }] } as never;
  assert.deepEqual(noteOwnWords(both, { a: { kind: "other", text: "只扣五月", option_ids: ["x"] } }), { a: { kind: "other", text: "选“按合同扣减”。律师补充：只扣五月" } });
});

test("同一个数、写着两种款项的，不当成“说没写进正文、其实写了”；款项名字对得上的照报", () => {
  const said = (cell: string, body: string) =>
    checkTwinTexts([
      { kind: "docx", filename: "民事答辩状.docx", paragraphs: [{ where: "", text: body }], rows: [] },
      { kind: "xlsx", filename: "给律师的核对清单.xlsx", paragraphs: [], rows: [{ where: "第 3 行", columns: ["事项"], cells: [cell] }] },
    ] as unknown as AmountDoc[]);
  assert.deepEqual(said("第 5 场投流费 30,000 元没有写进答辩状。", "更换主播应扣款 30,000 元。"), []);
  assert.equal(said("第 5 场投流费 30,000 元没有写进答辩状。", "投流费 30,000 元由原告承担。").length, 1);
});
