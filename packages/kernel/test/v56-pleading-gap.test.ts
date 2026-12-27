/** 新案评分查出、复核没拦住的几处（D-547）。 */
import test from "node:test";
import assert from "node:assert/strict";
import { checkDeliverable } from "../src/services/deliverable-check.ts";
import { checkPleadingGaps, sideOf } from "../src/services/pleading-gap-check.ts";
import type { AmountDoc } from "../src/services/amount-check.ts";

const doc = (filename: string, ...paras: string[]): AmountDoc => ({ filename, kind: "docx", paragraphs: paras.map((text, i) => ({ where: `第 ${i + 1} 段`, text })) }) as never;
const sheet = (filename: string, ...rows: string[][]): AmountDoc => ({ filename, kind: "xlsx", rows: rows.map((cells, i) => ({ where: `第 ${i + 1} 行`, cells })) }) as never;
const keys = (docs: AmountDoc[], materials: { filename: string; content: string }[] = []): string[] => checkPleadingGaps(docs, materials).map((i) => i.key.split("|")[0]!);
const RECORD = { filename: "05-庭审笔录.docx", content: "庭审笔录\n原告委托诉讼代理人：钟某，某某律师事务所律师\n审判员：双方还有什么意见？\n原告代理人：司机超速、疲劳驾驶，被告还擅自转包，属于重大过失。\n被告代理人：这是不可抗力。" };

test("我方当庭说过的主张不见了：点名；写了、清单请律师定了、或那是对方说的，不报", () => {
  const head = "某某律师事务所接受原告某公司的委托，指派某律师担任诉讼代理人。";
  assert.equal(sideOf(doc("代理词.docx", head)), "原告");
  const out = checkPleadingGaps([doc("代理词.docx", head, "被告应当赔偿。")], [RECORD]);
  assert.deepEqual(out.map((i) => [i.key, i.judge]), [["court-claim-gone|代理词.docx", true]]);
  assert.match(out[0]!.problem, /重大过失/);
  assert.doesNotMatch(out[0]!.problem, /不可抗力/, "对方说的不算");
  assert.deepEqual(keys([doc("代理词.docx", head, "被告的行为属于重大过失。")], [RECORD]), []);
  assert.deepEqual(keys([doc("代理词.docx", head), sheet("提交前核对清单.xlsx", ["1", "当庭主张的重大过失要不要写，请律师定"])], [RECORD]), []);
});

test("笔录首部写明了我方律师：正文不留【待填】；笔录没写的照留", () => {
  const p = "【待填】律师事务所接受原告某公司的委托，指派【待填】律师担任诉讼代理人。被告构成重大过失。";
  assert.deepEqual(keys([doc("代理词.docx", p)], [RECORD]), ["agent-known"]);
  assert.deepEqual(keys([doc("代理词.docx", p)], [{ filename: "庭审笔录.docx", content: "庭审笔录\n原告：某公司" }]), []);
});

test("合同约定可以少付的钱只当反诉备选，正文却认了欠款：交复核；正文写了这笔、或没认欠款的不报", () => {
  const list = sheet("提交前核对清单.xlsx", ["3", "不提反诉。反诉备选：合同第7.2条按停业天数减租，8天×1,560元＝12,480元"]);
  assert.deepEqual(keys([doc("民事答辩状.docx", "抵充后尚应支付租金4,680元。"), list]), ["own-offset"]);
  const base = sheet("提交前核对清单.xlsx", ["3", "反诉备选：合同第7.2条按停业天数减租，8天×（46,800÷30＝1,560元）＝12,480元"]);
  assert.deepEqual(keys([doc("民事答辩状.docx", "每月租金46,800元，抵充后尚应支付租金4,680元。"), base]), ["own-offset"], "月租是算的基数，正文有不算提过这笔");
  assert.deepEqual(keys([doc("民事答辩状.docx", "应减租金12,480元，抵充后尚应支付租金4,680元。"), list]), []);
  assert.deepEqual(keys([doc("民事答辩状.docx", "答辩人不欠租金。"), list]), []);
});

test("交给法庭的文书写着“原文待核”：必改，对方援引的给出换法；内部清单可以写；意见书逐处标的合并成一张表", () => {
  const out = checkPleadingGaps([doc("代理词.docx", "被告主张《汽车货物运输规则》（原文待核）对未保价货物限额赔偿。")], []);
  assert.deepEqual(out.map((i) => [i.key.split("|")[0], i.judge ?? false]), [["unverified-outward", false]]);
  assert.match(out[0]!.fix, /对方没有说明该规则/);
  assert.deepEqual(keys([sheet("提交前核对清单.xlsx", ["1", "《汽车货物运输规则》（原文待核）"])]), []);
  assert.deepEqual(keys([doc("顾问答复.docx", ...Array.from({ length: 6 }, () => "依《广告法》（原文待核）处理。"))]), ["unverified-many"]);
  assert.deepEqual(keys([doc("顾问答复.docx", "依《广告法》（原文待核）处理。")]), []);
});

test("请求写成区间、写给助手的话进了正文、不可能的时刻", () => {
  assert.deepEqual(keys([doc("代理词.docx", "备位请求为判令被告赔偿503,040元至512,920元。")]), ["claim-range"]);
  // 起诉状自己写出更低的数：只留道理。答辩状里退一步的算法照常（V57 律师第九轮）
  assert.deepEqual(keys([doc("民事起诉状.docx", "退而言之，即使顺延成立，被告仍应支付违约金25,064.61元。")]), ["claim-fallback"]);
  assert.deepEqual(keys([doc("民事起诉状.docx", "退一步说，即使顺延，也只是交付日推迟，不免除被告的责任。")]), []);
  assert.deepEqual(keys([doc("民事答辩状.docx", "退一步说，即使应当调减，被告亦应支付25,064.61元。")]), []);
  assert.deepEqual(keys([doc("代理词.docx", "按百分之十至百分之二十扣减，余额不低于503,040元。请求判令被告赔偿522,800元。")]), []);
  assert.deepEqual(keys([doc("劳动仲裁答辩书.docx", "其余4,392.92元（24,196.20元－19,803.28元）请求驳回。")]), [], "减号不是区间");
  assert.deepEqual(keys([doc("代理词.docx", "关于付款凭证，原告的立场是：付款凭证庭后补交，是否组织质证由法庭定。")]), ["told-as-text"]);
  assert.deepEqual(keys([doc("民事答辩状.docx", "答辩人于2026年4月8日9时26日报修。")]), ["odd-time"]);
  assert.deepEqual(keys([doc("民事答辩状.docx", "答辩人于2026年4月8日9时26分报修，2026年2月28日付款，13时5分到场。")]), []);
  assert.deepEqual(keys([doc("民事答辩状.docx", "回单写着“9时26日”。")], [{ filename: "回单.docx", content: "9时26日" }]), [], "材料原文就这么写的不算");
});

test("引了材料里合同没有的条号：交复核；有这一条的、材料里没有这份合同的不报", () => {
  const m = [{ filename: "02-经销合同摘录.docx", content: "经销合同（摘录）\n4.1 价格\n4.2 区域\n第十一条 解除\n14.1 违约" }];
  assert.deepEqual(keys([doc("顾问答复.docx", "依《经销合同》第3条，应当返还。")], m), ["clause-missing"]);
  assert.deepEqual(keys([doc("顾问答复.docx", "依《经销合同》第4条、《经销合同》第十一条处理；《采购合同》第3条另论。")], m), []);
});

test("笔录写简称“原代：”的也认", () => {
  const head = "某某律师事务所接受原告某公司的委托，指派某律师担任诉讼代理人。";
  assert.deepEqual(keys([doc("代理词.docx", head)], [{ filename: "笔录.docx", content: "原代：被告擅自转包，属于重大过失。\n被代：属于不可抗力。" }]), ["court-claim-gone"]);
});

test("加引号的原话改了字：必改；逐字的、用省略号的、材料里根本没有的（交给别的规则）不报", () => {
  const m = [{ filename: "03-微信聊天记录.txt", content: "邵某 15:06　收到，谢谢祝经理！浔江厅给你们留得好好的，菜单我让餐饮部先排着" }];
  const one = (q: string) => keys([doc("民事起诉状.docx", `被告回复“${q}”。`)], m);
  assert.deepEqual(one("收到，谢谢！浔江厅给你们留得好好的"), ["quote-altered"]);
  assert.deepEqual(one("收到，谢谢祝经理！浔江厅给你们留得好好的"), []);
  assert.deepEqual(one("收到……浔江厅给你们留得好好的，菜单我让餐饮部先排着"), []);
  assert.deepEqual(one("我们已经安排别的客人入住这几天没有房间"), []);
  assert.deepEqual(one("收到，谢谢〔自然人·K7Q2MX〕！浔江厅给你们留得好好的"), [], "代号处切开比");
});

test("判决点名说过的理由没有回应：交复核；只抄在对照表里不算回应；正文回应了的不报", () => {
  const m = [{ filename: "01-一审民事判决书.docx", content: "本院认为，借据载明的金额一般认定为本金。被告当庭亦认可同意支付该款，故借款本金认定为600,000元。判决如下：一、……" }];
  const table = sheet("上诉理由与一审认定对照表.xlsx", ["8", "被告当庭亦认可同意支付该款，故借款本金认定为600,000元"]);
  assert.deepEqual(keys([doc("民事上诉状.docx", "一审认定次日付息错误。"), table], m), ["judgment-reason"]);
  assert.deepEqual(keys([doc("民事上诉状.docx", "一审以被告当庭亦认可同意支付该款为由认定本金，该理由不能成立。"), table], m), []);
});

test("整理件的名称、行号写进对外文书：必改；证据本来的名称不报；意见书结论一段太长", () => {
  const m = [{ filename: "03-借条、银行流水及经营部登记信息.docx", content: "x" }, { filename: "01-会议服务合同.docx", content: "x" }];
  assert.deepEqual(keys([doc("民事上诉状.docx", "见《借条、银行流水及经营部登记信息》。")], m), ["source-name"]);
  assert.deepEqual(keys([doc("民事上诉状.docx", "银行流水第二部分第1—2行载明。")], m), ["source-name"]);
  assert.deepEqual(keys([doc("民事起诉状.docx", "双方签订《会议服务合同》。")], m), []);
  const opinion = { filename: "法律意见书.docx", kind: "docx", paragraphs: [{ where: "简要结论 第 1 段", text: "可以。".repeat(120) }] } as never as AmountDoc;
  assert.deepEqual(keys([opinion]), ["long-conclusion"]);
  // 五个问题各有一段“结论”：一次列全，写出每段开头的字（真实任务里只报第一处，两轮改稿改了别的问题）
  const two = checkPleadingGaps([{ ...opinion, paragraphs: [...opinion.paragraphs!, { where: "（二）结论 第 1 段", text: "年底前办不完。".repeat(60) }] }], []);
  assert.match(two.find((i) => i.key.startsWith("long-conclusion"))!.problem, /这 2 段结论都太长.*年底前办不完/s);
});

test("计算与材料处理的过程话不写进文件；软件合同里的命令行、Python 不报", () => {
  const hit = (t: string) => /改用律师的说法：算出来的数写算式/.test(JSON.stringify(checkDeliverable("提交前核对清单", [{ heading: "核对", paragraphs: [t] }])));
  assert.equal(hit("该差额由命令行Python按差额算出。"), true);
  assert.equal(hit("Word 文本未分页，见第3条。"), true);
  assert.equal(hit("祝砚舟（邮件中以称呼祝总指代）同意付款。"), true);
  assert.equal(hit("软件应提供命令行工具供甲方调用，接口使用Python开发。"), false);
});
