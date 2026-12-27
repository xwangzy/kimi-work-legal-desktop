/** V56 第六轮界面评审（D-583）：抗辩不误报“对不上”；更正掉的收到日期不再催着登记；“其他不动”时别处的意见不自动改；与固定规则相反的意见不当必须改。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { oursProblems, type IssueView } from "../src/services/matter-record.ts";
import { unregisteredDates } from "../src/services/matter-hints.ts";
import { movedDates, type ServedFact } from "../src/services/served-dates.ts";
import { limitedScope, withinScope, yieldToRules } from "../src/executor/review/scope.ts";
import { parseOrderCheck } from "../src/services/lawyer-order-check.ts";
import { reviewNote, type ReviewFinding } from "../src/services/independent-review.ts";
import { extractCitations, unrecognizedRefsAt } from "../src/tools/tools/citations.ts";
import { admissionWords } from "../src/services/delivery-checks.ts";
import { answerAsWords, courtOnly, saidOnProc } from "../src/services/issues.ts";

const base = { proc_key: null, quote: null, document_version_id: null, last_point: null, reason: null, advice: null, evidence: [], scope: null, decision_reason: null, decided_by: null, decided_at: null, author: "u", at: "2026-12-23T00:00:00Z" };
const their = { ...base, issue_id: "t1", type: "opponent", order: 1, text: "判令被告支付尾款 486,000 元", ai: true, choice: "deny" } as unknown as IssueView;
const ours = (text: string) => oursProblems([their, { ...base, issue_id: "o1", type: "ours", order: 1, text, ai: true, choice: "undecided" } as unknown as IssueView]).get("o1") ?? null;

test("我方抗辩里提到对方的金额，不算和“否认”对不上；明确答应给的才算", () => {
  for (const t of [
    "尾款486,000元付款条件尚未成就，答辩人有权拒绝支付且不构成逾期违约",
    "原告未先履行开票义务，答辩人享有先履行抗辩权，486,000元暂不支付",
    "486,000元请求已过诉讼时效",
    "应先从486,000元中扣除逾期违约金24,300元，再支付余额",
    "付款期限未到，486,000元尚未到期",
    "工程未经验收，原告无权要求支付486,000元",
    "486,000元应抵销我方损失后再行结算",
    "尾款486,000元以验收合格为支付前提，待整改完成后再支付",
    "原告主张的486,000元没有结算依据",
    "合同约定验收后三十日内支付尾款486,000元，现验收不合格",
    "486,000元中包含增项60,000元，增项没有签证",
  ]) assert.equal(ours(t), null, t);
  for (const t of ["答辩人同意支付尾款486,000元", "被告应向原告支付尾款486,000元", "公司愿意补足486,000元", "认可欠付486,000元"]) assert.ok(ours(t), t);
});

test("更正掉的收到日期：从头再来的任务照旧带着它，也不催着登记；真没登记过的照样提醒", () => {
  const runs = [{ matter_id: "m", matter_title: "案", title: "答辩状", args: { received_on: "2026-12-16" }, at: "2026-12-23T09:00:00Z" }];
  const reg = { deadlines: [], served: ["2026-12-14"], services: [{ doc_type: "complaint", served_on: "2026-12-14", at: "2026-12-22T09:00:00Z" }] };
  assert.equal(unregisteredDates(runs, () => reg, "2026-12-23").length, 1);
  assert.equal(unregisteredDates(runs, () => ({ ...reg, former: [{ doc_type: "complaint", served_on: "2026-12-16" }] }), "2026-12-23").length, 0);
  assert.equal(unregisteredDates(runs, () => ({ ...reg, former: [{ doc_type: "judgment", served_on: "2026-12-16" }] }), "2026-12-23").length, 1, "更正的是判决，不是这一次");
  const f = { service_id: "s", doc_label: "起诉状", words: /诉状/, served_on: "2026-12-14", was: ["2026-12-16", "2026-12-01"], due_was: [] } as ServedFact;
  assert.deepEqual(movedDates([f], `{"received_on":"2026-12-16"}`), [{ was: "2026-12-16", now: "2026-12-14" }]);
});

const finding = (no: number, where: string, problem: string, fix: string, machine_key?: string): ReviewFinding => ({ no, where, problem, basis: "", fix, must: true, level: "must", ...(machine_key ? { machine_key } : {}) });

test("说了“其他不动”：只有落在这一轮改动上的意见才自动改；没限定的照旧", () => {
  for (const t of ["利率那一段再精简一点，其他不动", "只改第三段的利率", "其余保持不变"]) assert.ok(limitedScope(t), t);
  for (const t of ["把利率算法写清楚", "其他被告也列上", "客户只改了一次地址"]) assert.ok(!limitedScope(t), t);
  const changed = { added: ["利息自起诉之日起按一年期贷款市场报价利率计算。"], replaced: [] };
  const out = withinScope([finding(1, "第（四）部分", "“按一年期贷款市场报价利率计算”没有写明截止日", "补上"), finding(2, "答辩请求二", "“至少扣除 1 日违约金 8,100 元”没有依据", "删掉")], changed);
  assert.deepEqual(out.map((f) => f.must), [true, false]);
  assert.match(out[1]!.problem, /因为你说了别的不动，没有改/);
});

test("复核叫删、固定规则叫写的同一句：照固定规则；系统附的事实对照表不交助手改", () => {
  const rule = finding(1, "清单", "没有问客户", "第一问写“是否同意认可并支付尾款”", "pay-unasked|1");
  const out = yieldToRules([rule, finding(2, "清单第 3 行", "口气太软", "删去“是否同意认可并支付尾款”，改成陈述"), finding(3, "文末事实对照表第 2 行", "日期不对", "改"), finding(4, "正文第 3 段", "金额不对", "改成 100 元")]);
  assert.deepEqual(out.map((f) => f.must), [true, false, false, true]);
});

test("“按争点页写，不留占位”“其他不动”是怎么写的要求，不当成要写进正文的句子", () => {
  const orders = [{ text: "按争点页写，不留占位。其他不动。写明 10 月 8 日已经退场。", at: null }] as never;
  const docs = [{ filename: "民事答辩状.docx", text: "正文。" }];
  const got = parseOrderCheck(["1｜按争点页写｜没写｜无｜x", "1｜不留占位｜没写｜无｜x", "1｜其他不动｜没写｜无｜x", "1｜写明 10 月 8 日已经退场｜没写｜无｜x"].join("\n"), orders, docs);
  assert.deepEqual(got.items.map((i) => i.asked), ["写明 10 月 8 日已经退场"]);
});

test("签发页：同一句里顺着算的条号、合同与证据里的条号不报；真没写哪部法的照报", () => {
  const open = (t: string): number => unrecognizedRefsAt(t, extractCitations(t)).length;
  const cont = "依据《民法典》第七百八十条关于验收的规定，第七百八十二条关于付款的规定，被告暂不付款。";
  assert.equal(open(cont), 0);
  assert.deepEqual(extractCitations(cont).map((c) => c.article), [780, 782], "顺着算的那一条也要核");
  for (const t of ["《民法典》第五百七十七条是违约责任。依同法第二百零三条，期间顺延。", "双方把尾款写入第三条付款期限条款。", "（见证据1第四条）", "《民法典》第五百七十七条有规定，合同约定不明的，第三条约定的期限不适用。"]) assert.equal(open(t), 0, t);
  assert.equal(open("依据第五百八十五条，违约金可以调低。"), 1);
});

test("承认类用词：说“不能推定认可”、写哪天收到发票的，不当成我方承认；真认的照拦", () => {
  for (const t of ["更不能据此推定公司认可了该笔增项。", "9月2日答辩人才确认收到发票。", "沉默不得视为答辩人认可结算金额。"]) assert.deepEqual(admissionWords(t, ["答辩人", "公司", "被告"]), [], t);
  for (const t of ["答辩人确认收到原告交付的展台并已使用。", "公司认可尾款486,000元。"]) assert.notDeepEqual(admissionWords(t, ["答辩人", "公司", "被告"]), [], t);
});

test("独立复核意见一条一段，不排六栏的表；接着做不写成第几次追问", () => {
  const n = reviewNote("答辩状", [{ no: 1, where: "第二部分第 3 段", problem: "金额少扣一天。", basis: "合同第八条", fix: "改成 12,487.50 元", must: true }], "");
  assert.match(n, /### 1\. 必须改｜第二部分第 3 段\n\n金额少扣一天。\n\n\*\*改法\*\*：改成 12,487\.50 元\n\n\*\*依据\*\*：合同第八条/);
  assert.doesNotMatch(n, /\| 序号/);
  assert.doesNotMatch(n, /次追问/);
});

test("提问卡里答过的话也认：只答“不提”的，把问的是哪一件补上；没答清楚的不认", () => {
  const said = (l: string, k: string) => saidOnProc(answerAsWords(l), k)?.choice ?? null;
  assert.equal(said("问：管辖异议提不提？　答：提管辖异议并另出申请书", "jurisdiction"), "raise");
  assert.equal(said("问：反诉要不要提？　答：不提，等客户补材料", "counterclaim"), "waive");
  assert.equal(said("问：要不要提管辖异议？　答：提，另出申请书", "jurisdiction"), "raise");
  assert.equal(said("问：尾款认多少？　答：按合同算", "jurisdiction"), null);
  assert.equal(saidOnProc(["没提管辖异议"], "jurisdiction"), null);
});

test("合同写明由法院管辖、哪份都没有仲裁条款：不用问要不要提仲裁协议异议；有仲裁字样或没看到条款的照问", () => {
  const court = "第十二条 因本合同发生争议的，双方协商解决；协商不成的，向甲方所在地人民法院提起诉讼。";
  assert.equal(courtOnly([court, "验收单"]), true);
  assert.equal(courtOnly([court, "补充协议：争议提交杭州仲裁委员会仲裁。"]), false);
  assert.equal(courtOnly(["第八条 违约责任……", "验收单"]), false);
  assert.equal(courtOnly([]), false);
});
