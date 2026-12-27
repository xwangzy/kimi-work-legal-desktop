/**
 * V57 第七轮律师评审（D-899～D-903）：公司字号里带“和”的不拆出一个人名；修订稿不许改当事人的名称；成果里公司名少了字要报；
 * 新条款引用的附件没有稿、替对方封顶、违约金没写条件，写入当时就说；请律师定的事不能只列题目；审合同也先想一遍。公司名全部虚构。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createStyledDocx } from "@zr-legal/docx-engine";
import { recognizeNames } from "@zr-legal/tokenizer";
import { briefKindOf, briefMessages } from "../src/services/argument-brief.ts";
import { orgNamesIn } from "../src/services/intent-route.ts";
import { checkPartyNames, labelledNames, nameCut, nameEdits } from "../src/services/party-name-check.ts";
import { splitPreamble } from "../src/services/reply-handling.ts";
import { barePenalty, cappedHelp, missingAnnexes } from "../src/services/revise-notes.ts";
import { bareDecisions, decisionIssues } from "../src/services/reply-decisions.ts";
import { repeatIssues } from "../src/services/repeat-check.ts";
import { sweepingSentences, parseSweeping } from "../src/services/sweeping-check.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { mintTaskToken } from "../src/identity.ts";
import { importBytes, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";

const FULL = "云溪和济门诊管理有限公司";
const CUT = "和济门诊管理有限公司";

test("字号里带“和、同”的公司不拆出一个人；人和一家公司并列的照样认出那个人", () => {
  for (const t of [`甲方（客户）：${FULL}\n甲方（盖章）：${FULL}`, "甲方：安泰和盛贸易有限公司", "卖方：许昌和顺机械有限公司", "申请人：林安和泰餐饮管理有限公司", "买方：江涛同创科技有限公司"])
    assert.deepEqual([...recognizeNames(t)], [], t);
  assert.ok(recognizeNames("2026年3月，王建国和云州澄屿信息技术有限公司签订了借款合同。王建国随后付款。").has("王建国"));
  assert.ok(recognizeNames("甲方：王建国和云州澄屿信息技术有限公司共同承担责任。").has("王建国"));
  assert.ok(recognizeNames("原告张云溪与和济门诊管理有限公司劳动争议一案").has("张云溪"));
  // 指代、区划、序号的字不是字号：前面的是人，整份材料里都要换（架构第六轮 C1）
  for (const w of ["该", "其", "原", "本", "某", "新", "另", "两", "甲"]) {
    assert.ok(recognizeNames(`原告：刘芳，女，汉族。\n刘芳与${w}餐饮管理公司解除劳动合同。`).has("刘芳"), w);
  }
  assert.ok(recognizeNames("证人陈志强和该贸易公司没有关系，陈志强只是送货司机。").has("陈志强"));
  // 有一处像在说人，就按人换
  assert.ok(recognizeNames("委托代理人：林云溪，律师。\n林云溪和济贸易有限公司的经办人见了面，林云溪回来写了记录。").has("林云溪"));
  // 查工商时也是同一家
  assert.deepEqual(orgNamesIn(`查一下${FULL}的股东`), [FULL]);
});

test("修订稿改当事人名称：少了字、换了一家都不写入；原件另一处、律师、登记里就这么写的放行；别的地方照改", () => {
  const paras = [`甲方（客户）：${FULL}`, "乙方（服务商）：云州澄屿信息技术有限公司", "1.1 乙方按本合同提供服务。", `甲方（盖章）：${FULL}`];
  assert.deepEqual(labelledNames(paras[0]!), [{ label: "甲方", name: FULL }]);
  assert.deepEqual(labelledNames("甲方（客户）：________，统一社会信用代码：【待填】"), []);
  assert.deepEqual(nameEdits(paras, [{ index: 3, anchor: `甲方（客户）：${FULL}`, proposed: `甲方（客户）：${CUT}，统一社会信用代码：【待填】，住所：【待填】。` }], [`甲方是${FULL}，帮我审一下`]), [{ index: 3, label: "甲方", was: FULL, now: CUT }]);
  assert.deepEqual(nameEdits(paras, [{ index: 1, anchor: "云溪和济", proposed: "和济" }], []).map((x) => x.now), [CUT]);
  assert.equal(nameEdits(paras, [{ index: 1, anchor: `甲方（客户）：${FULL}`, proposed: `甲方（客户）：${FULL}，统一社会信用代码：【待填】` }], []).length, 0, "只补信息，名称没动");
  assert.equal(nameEdits(paras, [{ index: 1, anchor: "提供服务", proposed: "于2027年2月1日前上线并提供服务" }], []).length, 0);
  // 首部与盖章处不一致，统一成其中一个
  const two = [`甲方：云溪和济门诊有限公司`, `甲方（盖章）：${FULL}`];
  assert.equal(nameEdits(two, [{ index: 1, anchor: "云溪和济门诊有限公司", proposed: FULL }], []).length, 0);
  // 律师说了改成什么
  assert.equal(nameEdits(paras, [{ index: 1, anchor: FULL, proposed: "云溪康宁门诊管理有限公司" }], ["甲方已经更名为云溪康宁门诊管理有限公司，合同里改过来"]).length, 0);
  assert.equal(nameEdits(paras, [{ index: 1, anchor: FULL, proposed: "云溪康宁门诊管理有限公司" }], []).length > 0, true);
  // 写在表格一格里的
  assert.deepEqual(nameEdits(["甲方", FULL, "乙方", "云州澄屿信息技术有限公司"], [{ index: 2, anchor: FULL, proposed: CUT }], []), [{ index: 2, label: "这家公司", was: FULL, now: CUT }]);
});

/** 一份只有一段的内部稿。 */
const d = (text: string) => [{ filename: "审查意见书（内部稿）.docx", kind: "docx" as const, paragraphs: [{ where: "问题1", text }], rows: [], tables: [] } as any];

test("成果里的公司名比材料里少了字：报；材料里确有那一家、全称照写的不报", () => {
  const src = [`甲方（客户）：${FULL}\n乙方：云州澄屿信息技术有限公司`];
  const [hit] = checkPartyNames(d(`首选修改：甲方（客户）：${CUT}，统一社会信用代码：【待填】。`), src);
  assert.match(hit!.problem, new RegExp(`${FULL}.*${CUT}`));
  assert.equal(hit!.must, true);
  assert.equal(checkPartyNames(d(`甲方：${FULL}。乙方：云州澄屿信息技术有限公司。`), src).length, 0);
  assert.equal(checkPartyNames(d(`另一家是${CUT}。`), src).length, 0, "左边接着别的字，断不开的不报");
  assert.equal(checkPartyNames(d(`甲方：${CUT}`), [...src, `关联方：${CUT}`]).length, 0, "材料里确有这一家");
});

test("写入当时的三种提醒：附件没有稿、替对方封顶、违约金没写条件", () => {
  assert.deepEqual(missingAnnexes(["验收标准见附件一，个人信息处理要求见附件二。"], ["附件一：验收标准", "正文"], []), ["附件二"]);
  assert.deepEqual(missingAnnexes(["个人信息处理要求见附件二。"], ["正文"], ["附件二-个人信息委托处理要求.docx"]), []);
  assert.equal(cappedHelp("合同终止后乙方提供不超过三十日的过渡协助，费用已包含在合同总价中。").length, 1);
  assert.equal(cappedHelp("乙方应继续提供不少于三十日的过渡协助。").length, 0);
  assert.equal(cappedHelp("乙方应在不超过两小时内恢复服务。").length, 0, "恢复越快越好，写上限是对的");
  assert.equal(barePenalty("乙方应按当月服务费的5%向甲方支付违约金；当月可用率低于99%的，按10%支付违约金。").length, 1);
  assert.equal(barePenalty("当月可用率低于99.9%的，乙方应按当月服务费的5%向甲方支付违约金。").length, 0);
  assert.equal(barePenalty("4.2.1 乙方逾期上线的，每日应向甲方支付3,000元违约金。").length, 0);
});

test("请律师定的事只列题目的报；每项带建议的不报", () => {
  const bare = "**需公司决定的8项**\n1. 上线迟延违约金及解除门槛。\n2. 续期方式及续期价格。\n3. 责任上限档次。\n\n修订稿写好了。";
  assert.equal(bareDecisions(bare)!.items.length, 3);
  assert.match(decisionIssues(bare)[0]!.problem, /3 项只写了题目/);
  assert.equal(decisionIssues("**要你定的事**\n1. 上线迟延违约金：建议每日 3,000 元，最低可以让到 1,500 元，再低就补不回手工挂号的人工。\n2. 续期：建议期满另签，可以让到按原价续一年。").length, 0);
  assert.equal(decisionIssues("**主要风险**\n1. 责任上限。\n2. 续期方式。").length, 0, "不是请律师定的那一节");
});

test("复核少误报：首部甲乙两行不是写了两遍；意见书里的替换条文不是对材料的概括；内部稿没写出处的不记必须改", () => {
  assert.equal(repeatIssues([{ where: "a", text: "首选修改：甲方（客户）：某某门诊管理有限公司，统一社会信用代码：【待填】，住所：【待填】。" }, { where: "b", text: "乙方（服务商）：云州澄屿信息技术有限公司，统一社会信用代码：【待填】，住所：【待填】。" }]).length, 0);
  const doc = [{ filename: "审查意见书（内部稿）.docx", text: "首选修改：当月可用率不低于99.9%。\n连续两个月未达到99.9%或单月低于98%的，甲方有权解除合同并要求退还未履行期间服务费。\n两份文件均写明一次付清。" }];
  assert.deepEqual(sweepingSentences(doc).map((x) => x.text), ["两份文件均写明一次付清。"]);
  const pt = [{ filename: "审查意见书（内部稿）.docx", text: "两份文件均写明一次付清。" }];
  assert.equal(parseSweeping("1｜没有依据｜无｜删掉", pt)[0]!.must, false);
  assert.equal(parseSweeping("1｜有相反的｜合同.docx：分两次付清｜改", pt)[0]!.must, true);
  assert.equal(parseSweeping("1｜没有依据｜无｜删掉", [{ filename: "律师函.docx", text: "两份文件均写明一次付清。" }])[0]!.must, true);
});

test("审合同也先想一遍：停不得的那一天、先付的钱、行业规定、附件；患者信息一类有专门的必查", () => {
  for (const s of ["contract-review", "contract-redline", "redraft-review", "contract-draft"]) assert.equal(briefKindOf(s), "contract", s);
  const sys = briefMessages({ stance: "甲方", jurisdiction: "中国大陆", asOf: "2026-12-24", goal: "审一下", materials: [{ filename: "合同.docx", text: "正文" }] }, "contract")[0]!.content;
  for (const w of ["停不得的那一天", "钱先付出去的", "委托人在哪一行", "附件", "【该问清楚的】", "【要查的规则】", "不写法条编号"]) assert.ok(sys.includes(w), w);
  assert.ok(topicsOf("审一下这份云预约系统合同，六家门诊用", [{ filename: "合同.docx", text: "患者预约、挂号、健康档案" }]).some((t) => t.id === "patient-data"));
  assert.ok(!topicsOf("审一下这份设备采购合同", [{ filename: "合同.docx", text: "设备、验收、付款" }]).some((t) => t.id === "patient-data"));
});

let tk: TestKernel;
before(async () => {
  tk = await makeKernel({}, "v57-names");
});
after(async () => {
  await tk.kernel.close();
});

test("修订工具：改了名称的整单不写入、说清哪一条；去掉那一条就写入，并提醒附件没有稿", async () => {
  const p = (t: string) => ({ kind: "p" as const, runs: [{ text: t }] });
  const buf = createStyledDocx([{ kind: "title", text: "系统服务合同" }, p(`甲方（客户）：${FULL}`), p("乙方（服务商）：云州澄屿信息技术有限公司"), p("1.1 乙方按本合同提供预约系统服务。"), p("5.2 合同终止后，乙方删除数据。"), p(`甲方（盖章）：${FULL}`)], undefined, null, { mark: false });
  const { matter: m } = await tk.inv("matters.create", { title: "预约系统合同（虚构）", client_name: FULL, counterparty: "云州澄屿信息技术有限公司", stance: "甲方", consent_status: "agreed" });
  const doc = await importBytes(tk.inv, m.matter_id, "合同.docx", buf, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const { Agent, fetch } = await import("undici");
  const live = liveTaskIdentity(tk, m.matter_id, "names");
  const token = mintTaskToken({ tid: live.tid, uid: live.uid, mid: live.mid, rid: live.rid, aid: live.aid, fen: live.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
  const agent = new Agent({ connect: { socketPath: tk.kernel.pipePath } });
  const call = async (args: unknown): Promise<any> => {
    const r = (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "docx.revise", arguments: args } }), dispatcher: agent }).then((x) => x.json())) as any;
    assert.equal(r.result?.isError, false, JSON.stringify(r));
    return r.result.structuredContent;
  };
  try {
    const bad = { anchor: `甲方（客户）：${FULL}`, proposed_text: `甲方（客户）：${CUT}，统一社会信用代码：【待填】` };
    const good = { anchor: "5.2 合同终止后，乙方删除数据。", proposed_text: "5.2 合同终止后，乙方提供不超过三十日的过渡协助，具体事项见附件二；完成后删除数据。" };
    const no = await call({ document_version_id: doc.document_version_id, patches: [bad, good] });
    assert.equal(no.status, "not_applied");
    assert.equal(no.reason, "party_name_changed");
    assert.deepEqual(no.conflicts.map((c: any) => c.index), [1]);
    assert.equal(tk.kernel.db.all(`SELECT 1 FROM artifact_versions WHERE matter_id = ? AND kind = 'revision_draft'`, [m.matter_id]).length, 0);
    const ok = await call({ document_version_id: doc.document_version_id, amend: { remove: [1] } });
    assert.equal(ok.status, "applied", JSON.stringify(ok).slice(0, 400));
    assert.deepEqual(ok.annexes_missing, ["附件二"]);
    assert.equal(ok.capped_help[0].index, 1);
    const row = tk.kernel.db.get<any>(`SELECT storage_uri FROM artifact_versions WHERE artifact_version_id = ?`, [ok.revision.artifact_version_id])!;
    assert.ok(row.storage_uri);
  } finally {
    await agent.close();
  }
});

test("名称核对少误报：句子里取到的不当全称；律师说过的算有依据；补全称照写；岗位后面写着谁做的不是名称（架构第六轮 C2）", () => {
  const right = "泓屿精密部件（宁波）有限公司";
  assert.equal(checkPartyNames(d(`标的公司：${right}`), [`鉴于：\n转让方持有${right}100%的股权，现转让给受让方。`]).length, 0);
  assert.equal(checkPartyNames(d(`乙方：${right}`), [`甲方将工程交由承包人${right}施工。`]).length, 0);
  assert.equal(checkPartyNames(d(`甲方：${CUT}`), [`甲方（客户）：${FULL}`]).length, 1, "真少了字的照报");
  assert.equal(checkPartyNames(d(`甲方：${CUT}`), [`甲方（客户）：${FULL}`], [`客户现在叫${CUT}，按这个写`]).length, 0, "律师说过的不报");
  const paras = [`甲方：云溪和济`, "验收方：甲方"];
  const add = nameEdits(paras, [{ index: 1, anchor: "甲方：云溪和济", proposed: "甲方：云溪和济门诊管理有限公司" }], []);
  assert.equal(add.length, 1);
  assert.equal(nameCut(add[0]!), false, "简称补成全称：照写，提醒一句");
  assert.equal(nameEdits(paras, [{ index: 1, anchor: "验收方：甲方", proposed: "验收方：甲方和乙方" }], []).length, 0);
});

test("只列题目：写明请谁定的才算；股东会决定的事、叫人带原件的不算（架构第六轮 C3）", () => {
  const list = "\n1. 续期方式。\n2. 违约金档位。\n3. 解除门槛。";
  for (const h of ["## 需要你定的事", "**待决定事项**", "需公司决定的3项", "请律师定夺的问题"]) assert.equal(decisionIssues(`写好了。\n\n${h}${list}`).length, 1, h);
  for (const h of ["**须由股东会决定的事项**", "**请选择以下材料原件带到庭上**", "**已决定事项**", "**需要确定管辖的案件**"]) assert.equal(decisionIssues(`写好了。\n\n${h}${list}`).length, 0, h);
});

test("开头那段带着没做完的事，不搬走；对外文书里说材料都读过的照样核；附件一与附件1是同一份；写了“时”的违约金有条件", () => {
  const body = "起诉状写好了。";
  for (const p of ["六条意见都已处理好，第三条没有改。", "意见都已落实，还缺一份送达回证。", "复核意见均已处理，但第二条先不要发。"]) assert.equal(splitPreamble(`${p}\n\n${body}`).aside, null, p);
  assert.ok(splitPreamble(`复核提的六条意见都已改好，附件检查通过。\n\n${body}`).aside);
  const t = "合同全部附件均已由被告审阅，被告从未提出异议。";
  assert.equal(sweepingSentences([{ filename: "起诉状.docx", text: t }]).length, 1);
  assert.equal(sweepingSentences([{ filename: "审查意见书（内部稿）.docx", text: t }]).length, 0);
  assert.deepEqual(missingAnnexes(["见附件一。", "见附件2。", "见附件十二。"], ["附件1：验收标准", "合同附件二 服务清单"], []), ["附件十二"]);
  assert.equal(barePenalty("发生数据泄露时，乙方应向甲方支付违约金50万元。").length, 0);
  assert.equal(barePenalty("乙方应依据第八条向甲方支付违约金。").length, 0);
});
