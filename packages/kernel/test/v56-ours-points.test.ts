/** V56 产品评审 P1-5：“我方可以打的点”只收对我方有利的；认对方主张的、和律师已定回应冲突的、已过时的标出来、不能设主打、不给模型。案情虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { matterBrief, oursProblems, recordBlock, type IssueView } from "../src/services/matter-record.ts";
import { forAgent } from "../src/services/issues.ts";
import { writeRecord } from "../src/services/work-records.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { depsOf, newMatter } from "./v55-helpers.ts";

const iv = (id: string, type: "ours" | "opponent", order: number, text: string, o: Partial<IssueView> = {}): IssueView => ({ issue_id: id, type, order, text, ai: true, choice: "undecided", scope: null, ...o }) as IssueView;

test("认对方主张的、和已定回应冲突的、已过时的分开说；对我方有利的、律师自己加的、律师定过主打的不动", () => {
  const issues = [
    iv("o2", "opponent", 2, "申请人请求补足经济补偿差额51,861.42元。", { choice: "partial", scope: "按应得工资重算，差额10,667.47元" }),
    iv("o4", "opponent", 4, "申请人请求支付病假工资差额16,193.19元。"),
    iv("o5", "opponent", 5, "申请人请求支付未休年休假工资3,862.07元。", { choice: "deny" }),
    iv("a", "ours", 1, "同意补足经济补偿差额51,861.42元。"),
    iv("b", "ours", 2, "答辩人同意补足病假工资差额16,193.19元。"),
    iv("c", "ours", 3, "公司应支付年休假工资3,862.07元。"),
    iv("d", "ours", 4, "解除前已履行工会程序，解除合法。"),
    iv("e", "ours", 5, "申请人主张的3,862.07元不应支付，其病假累计超过三个月。"),
    iv("f", "ours", 6, "同意补足经济补偿差额51,861.42元。", { ai: false }),
    iv("g", "ours", 7, "答辩人认可医疗期为九个月。", { choice: "lead" }),
    iv("h", "ours", 8, "申请人亦认可已收到经济补偿29,758.58元。"),
  ];
  const p = oursProblems(issues);
  assert.equal(p.get("a")?.kind, "conflict");
  assert.match(p.get("a")!.text, /对方第 2 项定的“部分承认/);
  assert.equal(p.get("b")?.kind, "concede");
  assert.equal(p.get("c")?.kind, "conflict");
  assert.deepEqual(["d", "e", "f", "g", "h"].map((x) => p.get(x)?.kind ?? null), [null, null, null, null, null]);
  // 律师在对方第 4 项里定了，认它的那一条过时
  const later = oursProblems(issues.map((i) => (i.issue_id === "o4" ? { ...i, choice: "partial", scope: "按 60% 补足，差额16,193.19元中认可4,007.41元，写进正文16,193.19" } : i)));
  assert.equal(later.get("b")?.kind, "stale");
});

test("复述对方要求再反驳的不是在答应给钱（第五轮界面评审 P5）；真答应的照样指出来", () => {
  const opp = [iv("p1", "opponent", 1, "原告请求支付剩余货款860,000元。", { choice: "deny" }), iv("p2", "opponent", 2, "原告请求按日万分之五支付违约金102,340.00元。", { choice: "deny" })];
  const said = (t: string) => oursProblems([...opp, iv("o", "ours", 1, t)]).get("o")?.kind ?? null;
  for (const t of [
    "付款条件未全部成就，原告请求支付860,000元缺乏依据。",
    "原告请求支付860,000元，因付款条件尚未成就，不能成立。",
    "对方要求给付860,000元的主张应予驳回。",
    "支付860,000元尾款的条件尚未成就。",
    "被告辩称应支付860,000元一节与合同不符。",
    "关于原告主张支付违约金102,340.00元，标准过高且起算日有误。",
  ]) assert.equal(said(t), null, t);
  for (const t of ["被告应支付剩余货款860,000元。", "同意支付原告主张的860,000元。", "原告主张的违约金过高，我方愿意支付货款860,000元。"]) assert.equal(said(t), "conflict", t);
});

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "ours-firm");
});
after(async () => {
  await k.kernel.close();
});

test("事项里：争点页标出来、不能设主打；给模型的事项记录与清单里没有它们", async () => {
  const M = await newMatter(k, { stance: "用人单位" });
  const u = k.kernel.db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const deps = depsOf(k, u.tenant_id, u.created_by);
  const put = (id: string, body: Record<string, unknown>) => k.kernel.db.tx(() => writeRecord(deps, { matterId: M, kind: "issue.set", subjectId: id, author: u.created_by, body }));
  put("wi_v56o2", { type: "opponent", order: 2, text: "申请人请求补足经济补偿差额51,861.42元。", ai: true });
  put("wi_v56a", { type: "ours", order: 1, text: "同意补足经济补偿差额51,861.42元。", ai: true });
  put("wi_v56d", { type: "ours", order: 2, text: "解除前已履行工会程序，解除合法。", ai: true });
  await k.inv("issues.decide", { matter_id: M, issue_id: "wi_v56o2", choice: "partial", scope: "按应得工资重算，差额10,667.47元" });
  const v = await k.inv("issues.list", { matter_id: M });
  const a = v.issues.find((i: any) => i.issue_id === "wi_v56a");
  assert.equal(a.problem.kind, "conflict");
  assert.equal(v.issues.find((i: any) => i.issue_id === "wi_v56d").problem, undefined);
  await assert.rejects(k.inv("issues.decide", { matter_id: M, issue_id: "wi_v56a", choice: "lead" }), /不能设为主打/);
  await k.inv("issues.decide", { matter_id: M, issue_id: "wi_v56d", choice: "lead" });
  for (const t of [matterBrief(deps, M), recordBlock(deps, M)]) {
    assert.doesNotMatch(t, /同意补足经济补偿差额51,861\.42元/);
    assert.match(t, /解除合法/);
  }
  assert.deepEqual(forAgent(deps, M).our_points.map((x) => x.text), ["解除前已履行工会程序，解除合法。"]);
});

test("冲突、过时指到真正对应的那一项：好几项都写着同一个月工资的，按最少见的那个数认", () => {
  const mk = (id: string, type: "opponent" | "ours", order: number, text: string, choice: string, scope: string | null = null) => ({ issue_id: id, type, order, text, choice, scope, ai: true, proc_key: null, quote: null, document_version_id: null, last_point: null, reason: null, advice: null, evidence: [], track: null, told_by: null, author: "u", at: "", decision_reason: null, decided_by: null, decided_at: null }) as unknown as IssueView;
  const list = [
    mk("p1", "opponent", 1, "请求违法解除赔偿金163,240.00元（7,420元×11个月×2倍）", "deny"),
    mk("p2", "opponent", 2, "请求补足经济补偿差额51,861.42元（7,420元×11个月）", "partial", "按应得工资重算，认可10,667.47元"),
    mk("o3", "ours", 3, "对补偿差额同意补足51,861.42元，算式为7,420元×11个月－29,758.58元", "undecided"),
  ];
  assert.deepEqual([oursProblems(list).get("o3")!.kind, oursProblems(list).get("o3")!.with], ["conflict", 2]);
});

test("我方是要钱的一方：以对方开头的那一句说的是他该付，不当成我方答应给钱（错汇款案，主打都定不了）", () => {
  const opp = { ...iv("p1", "opponent", 1, "棠岩包装主张从其应返还的860,000元误汇款中扣除尾款42,000元。"), choice: "deny" };
  const said = (t: string) => oursProblems([opp, iv("o", "ours", 1, t)]).get("o")?.kind ?? null;
  assert.equal(said("棠岩包装无法律根据取得860,000元，构成不当得利，应返还并自收款次日起赔偿资金占用损失。"), null);
  assert.equal(said("棠岩包装收款当日认可860,000元不是它的钱，应返还。"), null);
  assert.equal(said("我方同意从860,000元中扣除42,000元尾款。"), "conflict", "我方自己认的照样提醒");
  assert.equal(said("棠岩包装请求扣除尾款，我方愿意支付42,000元。"), "conflict");
});
