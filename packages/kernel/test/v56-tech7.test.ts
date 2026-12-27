/** V56 第七轮安全评审“应该改”：追问范围、固定要求、我方认账、程序事项的答复（D-592）。均为虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { limitedScope, withinScope, yieldToRules } from "../src/executor/review/scope.ts";
import { answerAsWords, courtOnly, saidOnProc } from "../src/services/issues.ts";
import { oursProblems, type IssueView } from "../src/services/matter-record.ts";
import type { ReviewFinding } from "../src/services/independent-review.ts";

const f = (where: string, problem: string, fix: string, key?: string): ReviewFinding => ({ no: 1, where, problem, basis: "", fix, must: true, level: "must", ...(key ? { machine_key: key } : {}) }) as ReviewFinding;

test("“原合同其他条款不变”是要写进文书的话，不当成“别处不动”", () => {
  for (const t of ["补充协议里写明：原合同其他条款不变", "把违约金改成日万分之五，写明其他约定不变", "除付款期限外，其他条款照旧，请起草补充协议"]) assert.equal(limitedScope(t), false, t);
  for (const t of ["把利率写清楚，其他不动", "第二条改一下，其它部分请保持原文", "只动第三条"]) assert.equal(limitedScope(t), true, t);
});

test("说“别处别动”的各种说法都认；叫助手另写一份、写进文书的不算（D-613）", () => {
  for (const t of ["违约金改成日万分之五，其他约定不变", "管辖改成苏州仲裁，其余约定不变。", "在第二条加一句“以发票为准”，其他内容不变。", "补一句保密期限，其余不变。", "除第三条外都别动。", "就改第三条，别的先别碰。", "其他部分维持原样。", "第三条以外的不要动。", "我只要你改第三条。", "只需修改管辖条款。", "限于第三条，不要扩大。", "把第三条改一下。其他条款保持不变。"])
    assert.equal(limitedScope(t), true, t);
  for (const t of ["起草补充协议，把交货期顺延 30 日，其他不变", "起草一份通知，告诉对方价格调整，其他合作条件不变。", "帮我拟一份续租协议，租金涨 5%，其他条件不变。", "续签一年，其他条件不变，重新出一份合同。", "变更协议里要有“其他条款不变”这一条。", "加一条：未变更的部分，其他约定照旧。", "原告只改了一次诉讼请求，请补充说明", "其他证据还需要补哪些？"])
    assert.equal(limitedScope(t), false, t);
});

test("限定范围时：没引原句但说的是改过的那句，仍是必须改；不知道动了哪里的不动手", () => {
  const changed = { added: ["违约金按未付款项的日万分之五计算。"], replaced: [] };
  assert.equal(withinScope([f("第三条第二款", "违约金标准写成日万分之五，与委托人要求的日千分之一不符", "改成日千分之一")], changed)[0]!.must, true);
  const far = withinScope([f("第八条", "引用的《合同法》已经废止", "改引民法典")], changed)[0]!;
  assert.equal(far.must, false);
  assert.doesNotMatch(far.problem, /因为你说了别的不动，没有改/);
  assert.match(withinScope([f("第八条", "“争议提交仲裁委员会仲裁”没有写明机构", "写明机构")], changed)[0]!.problem, /因为你说了别的不动，没有改/);
  // 律师已经说了别的不动，比不出这一轮动了哪里、或意见说的不是动过的地方，都留给他定（V57 第九轮界面评审：原来不降级，等于全部照改）
  for (const c of [null, { added: [], replaced: [] }]) assert.equal(withinScope([f("计算表 C5", "“应付利息合计 36,000 元”加错了", "改成 63,000")], c)[0]!.must, false);
  assert.equal(withinScope([f("计算表 C5", "“应付利息合计 36,000 元”加错了", "改成 63,000")], { added: ["应付利息合计 36,000 元"], replaced: [] })[0]!.must, true, "这一轮改的正是这一格");
});

test("固定要求叫写的那句才让；它自己也叫删、叫改的不算相反", () => {
  const drop = f("二", "“原告至今没有交付货物”与送货单不符", "删去“原告至今没有交付货物”");
  assert.equal(yieldToRules([f("二", "同一句写了两遍", "删去重复的“原告至今没有交付货物”", "repeat|1"), drop])[1]!.must, true);
  assert.equal(yieldToRules([f("二", "少一句", "补上“原告至今没有交付货物”", "say|1"), drop])[1]!.must, false);
});

const base = { proc_key: null, quote: null, document_version_id: null, last_point: null, reason: null, advice: null, evidence: [], scope: null, decision_reason: null, decided_by: null, decided_at: null, author: "u", at: "2026-12-23T00:00:00Z" };
const ours = (text: string) => oursProblems([{ ...base, issue_id: "t1", type: "opponent", order: 1, text: "判令被告支付尾款 486,000 元", ai: true, choice: "deny" }, { ...base, issue_id: "o1", type: "ours", order: 1, text, ai: true, choice: "undecided" }] as unknown as IssueView[]).get("o1");
test("认了要付钱的话照样提醒；抗辩的话不提醒", () => {
  for (const t of ["尾款486,000元被告应当支付，利息不认可", "尾款486,000元确实未付，应当支付", "被告应支付尾款486,000元，但请求分期", "愿在2027年1月31日前付清486,000元"]) assert.ok(ours(t), t);
  for (const t of ["付款条件尚未成就，有权拒绝支付尾款486,000元", "尾款486,000元应先扣除违约金，不应支付", "原告应当返还已收的486,000元"]) assert.equal(ours(t), undefined, t);
});

test("程序事项：做过的、以后再说的不当成“要提”", () => {
  const read = (l: string, k: string) => saidOnProc(answerAsWords(l), k)?.choice ?? null;
  assert.equal(read("问：是否提管辖异议？　答：提交答辩状前再说", "jurisdiction"), null);
  assert.equal(read("问：要不要提管辖异议？　答：提过了，被驳回", "jurisdiction"), null);
  assert.equal(read("问：要不要申请鉴定？　答：申请费太高，先不做", "appraisal"), null);
  for (const a of ["不用提了", "不需要提", "不提"]) assert.equal(read(`问：管辖异议要不要提？　答：${a}`, "jurisdiction"), "waive", a);
  assert.equal(read("问：反诉要不要提？　答：要提反诉", "counterclaim"), "raise");
});

test("写“按杭仲规则处理”也算有仲裁条款", () => {
  assert.equal(courtOnly(["争议按杭仲规则处理。", "争议向人民法院提起诉讼解决"]), false);
  assert.equal(courtOnly(["争议向甲方所在地人民法院起诉。劳动争议先经劳动仲裁。"]), true);
});

test("第十轮评审的说法：“其余勿改”“别动其他地方”算；转述、问句、“不够”不算（D-615）", () => {
  for (const t of ["其他部分请不要修改", "改一下第六条的通知地址，其它勿动", "其他内容不作修改", "仅对第十条作修改", "改这一处就行", "别动其他地方", "不要改别的地方", "其他条款无需改动", "只把第八条的 30 天改成 15 天", "这样不行，只改第三条，其他别动"]) assert.equal(limitedScope(t), true, t);
  for (const t of ["对方说其他条款不变，是真的吗", "按新租金重算，其他口径不变", "利率换成 LPR，其他参数不变，重新算一遍", "仅限于第三条的修改是不够的，请全面审一遍", "除名外的处理方式不变更", "本次修改限于第三条是对方的说法，我们要全面改"]) assert.equal(limitedScope(t), false, t);
});

test("第十一轮评审的说法：“正文不用改”“除此之外都保留”“原封不动”算；转述对方、自己不同意的不算", () => {
  for (const t of ["落款日期改成今天，正文不用改", "违约责任重写一下，除此之外都保留", "把附件二的表头改成中文，正文部分原封不动"]) assert.equal(limitedScope(t), true, t);
  for (const t of ["他们说其他条款不变，但我觉得不对，查一下", "正文写得太短，全面改一下"]) assert.equal(limitedScope(t), false, t);
});
