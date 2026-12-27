/** V56：开工推演里提醒过的，成稿有没有照做（brief-check.ts）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { briefCheckMessages, briefPoints, parseBriefCheck } from "../src/services/brief-check.ts";
import { DOC_FINDINGS_MAX, docFindings } from "../src/executor/doc-reconcile.ts";

const BRIEF = `【逐项说理】
1. 标的物有质量问题，运行记录写明产能只有约定的七成。
2. 验收单不等于放弃异议。

【不要写进对外文件】

1. 我方 2026 年 4 月 2 日才付第二笔款，比约定晚 3 天。原告可用来说明我方也有迟延。
2. 整改函是我方单方出具，没有对方签收记录。

【别这样写】

1. 不要写“被告对欠款 860,000 元无异议”，否则扣减价款的抗辩会被削弱。
`;
const doc = (filename: string, text: string) => ({ filename, text });
const ANSWER = doc("民事答辩状.docx", "一、原告请求没有依据。\n被告于 2026 年 4 月 2 日支付第二笔货款，较约定时间晚三天。\n二、违约金过高。");
const LIST = doc("提交前核对清单.xlsx", "送达回执：待核对");

test("只取要对的三节，一条一行", () => {
  const pts = briefPoints(BRIEF);
  assert.deepEqual(pts.map((x) => x.kind), ["keep_out", "keep_out", "keep_out"]);
  assert.match(pts[0]!.text, /^我方 2026 年 4 月 2 日才付/);
  assert.deepEqual(briefPoints("【逐问要点】\n1. 甲乙丙丁戊己庚辛\n【该问清楚的】\n1. 通知到底哪天送到？影响回购权还在不在。").map((x) => x.kind), ["ask"]);
  assert.deepEqual(briefPoints("没有分节的一段话"), []);
});

test("写了不该写的：原句在对外正文里找得到才算；编出来的、在内部清单里的不算", () => {
  const m = briefCheckMessages({ body: BRIEF, docs: [ANSWER, LIST], reply: "写好了。", orders: [] })!;
  const out = parseBriefCheck(
    ["1｜写了｜被告于 2026 年 4 月 2 日支付第二笔货款，较约定时间晚三天。｜删掉“较约定时间晚三天”", "2｜写了｜整改函由我方单方制作、没有签收｜删", "3｜写了｜送达回执：待核对｜改", "9｜写了｜一、原告请求没有依据。｜改"].join("\n"),
    m.points,
    [ANSWER, LIST],
  );
  assert.deepEqual(out.map((x) => [x.key, x.must, x.judge, x.filename]), [["brief-out|1", true, true, "民事答辩状.docx"]]);
  assert.match(out[0]!.fix, /删掉/);
});

test("该问没问的只作建议，不强制；律师的交代与答过的一并给核对的人看", () => {
  const op = doc("法律意见书.docx", "你方回购权仍可行使，建议立即发函主张。");
  const m = briefCheckMessages({ body: "【该问清楚的】\n1. 通知到底哪天送到？影响回购权还在不在。", docs: [op], reply: "", orders: [{ at: null, text: "语气平和" }], answers: ["送达日：按 9 月 25 日"] })!;
  assert.match(m.messages[1]!.content, /语气平和/);
  assert.match(m.messages[1]!.content, /按 9 月 25 日/);
  const out = parseBriefCheck("1｜没有｜你方回购权仍可行使，建议立即发函主张。｜写成：如通知在期限内送达，则可以行使", m.points, [op]);
  assert.deepEqual(out.map((x) => [x.must, x.judge]), [[false, true]]);
  assert.deepEqual(parseBriefCheck("1｜有｜……｜无", m.points, [op]), []);
  const f = docFindings(out as never, 5)[0]!;
  assert.match(f.basis, /不是律师的决定/);
  assert.equal(f.hint_key, "brief-ask|1");
});

test("一次报不完的查漏提示：名额外的取得到，不悄悄丢掉", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ key: `h${i}`, filename: "a.docx", where: "", text: "", problem: `p${i}`, fix: "", must: true, judge: true }));
  assert.equal(docFindings(many, 1).length, DOC_FINDINGS_MAX);
  assert.equal(docFindings(many, 1, 40).length, 12);
});

test("V56（D-580）：要律师先知道的风险，清单里没写就补清单；替对方说话的句子不往对外文书里补", async () => {
  const { briefUseMessages, parseBriefUse } = await import("../src/services/brief-check.ts");
  const body = "【逐项说理】\n一、扣款：\n1. 被告十月微信里说过从尾款里扣，双方当时都有到期债务。\n\n【要律师先知道的风险】\n1. 第一项请求要由行政机关办理，法院可能不受理；可以改用违约金施压。\n2. 我方尾款五万元没有付，对方可以拿来抵。";
  const pts = briefPoints(body);
  // 排最前的两条另要求写进最终答复（D-892），这里看的是其余那些
  assert.deepEqual(pts.map((x) => x.kind), ["top", "top"]);
  for (const x of pts) x.kind = "risk";
  const docs = [{ filename: "民事起诉状.docx", text: "被告说过从尾款里扣，原告不同意。" }, { filename: "提交前核对清单.xlsx", text: "对方可以拿五万元尾款来抵" }];
  const got = parseBriefCheck("1｜没有｜无｜第一项请求可能不受理，建议删去并改用违约金\n2｜有｜对方可以拿五万元尾款来抵｜无", pts, docs);
  assert.deepEqual(got.map((x) => [x.filename, x.must, x.judge]), [["提交前核对清单.xlsx", true, true]]);
  assert.match(got[0]!.fix, /加一行：第一项请求可能不受理[\s\S]*不写进对外文书/);
  const m = briefUseMessages({ body, docs, reply: "", orders: [] })!;
  const used = parseBriefUse("1｜抵销的后果｜被告说过从尾款里扣，原告不同意｜该意思表示仍可能被认定发生抵销，如认定抵销，应在范围内核减", m.points, docs);
  assert.equal(used[0]!.filename, "提交前核对清单.xlsx");
  assert.doesNotMatch(used[0]!.fix, /补一句/);
});

test("写给委托人的说明标出来：在那里答了也算答了（真实借款案：四条都写进了给老板的一页说明，仍被判没有答）", () => {
  const m = briefCheckMessages({
    body: "【当事人的愿望与担心】\n1. 想先扣三个月利息 → 办不到，本金只按实际到账算。",
    docs: [doc("借款合同.docx", "借款本金以实际到账为准。"), doc("放款说明-致〔自然人·ABCDEF〕.docx", "预扣利息不能照办。"), doc("起草说明与待定事项.docx", "略")],
    reply: "写好了。",
    orders: [],
  })!;
  const user = m.messages[1]!.content;
  assert.match(user, /《放款说明-致〔自然人·ABCDEF〕\.docx》（写给委托人看的）/);
  assert.doesNotMatch(user, /《起草说明与待定事项\.docx》（写给委托人看的）/);
  assert.match(m.messages[0]!.content, /标着“写给委托人看的”那几份也算/);
});
