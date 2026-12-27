/** V56 产品评审 P1-3、P1-4、P1-11、P1-12：签发拦截的对应与说法、当事人地位换算、给律师看的建议。案情与名称全部虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { exportChecks, litigationRole, ourRolesOf, overScope, runDeliveryChecks, scopeQuantitiesOf, type CheckBlock } from "../src/services/delivery-checks.ts";
import { orderIssues } from "../src/services/lawyer-order-check.ts";
import { fixForModel, forLawyer } from "../src/services/lawyer-words.ts";
import type { IssueView } from "../src/services/matter-record.ts";

const issue = (order: number, o: Partial<IssueView> = {}): IssueView => ({ issue_id: `i${order}`, type: "opponent", order, text: `主张${order}`, proc_key: null, quote: null, document_version_id: null, last_point: null, reason: null, ai: true, advice: null, evidence: [], track: null, told_by: null, author: "u", at: "", choice: "undecided", scope: null, decision_reason: null, decided_by: null, decided_at: null, ...o });
let n = 0;
const block = (kind: string, text: string, issues: string[] | null = null): CheckBlock => ({ key: `b${++n}`, no: n, kind, text, section: "", issues, inferred: issues === null });
const run = (blocks: CheckBlock[], issues: IssueView[], calc: number[] = []) => runDeliveryChecks({ docType: "answer", refsKnown: true, ourRoles: ["被申请人", "答辩人"], blocks, issues, calc: new Set(calc) }).filter((f) => f.kind === "admission" || f.kind === "partial_number");

const DIFF = issue(2, { text: "申请人请求补足经济补偿差额51,861.42元。", choice: "partial", scope: "认可一部分。应按应得工资重算，差额公司同意补足，写出具体差额。不认可用病前7,420元作基数。" });
const SICK = issue(4, { text: "申请人请求支付病假工资差额16,193.19元。", choice: "partial", scope: "医疗期届满以前确实少发了，同意按手册60%的标准补足，金额逐月算清楚写进正文。计算基数是5,600元，不是7,420元。" });
const NINE = issue(6, { text: "申请人主张医疗期应为九个月。", choice: "admit" });

test("律师选过承认的：小标题、表格格子、写明“第几项请求”的句子，不再说律师没有选承认", () => {
  const blocks = [
    block("h1", "答辩请求"),
    block("p", "二、对第二项请求，答辩人认可经济补偿差额10,667.47元，超出部分请求驳回。"),
    block("p", "四、对第四项病假工资差额请求，答辩人认可4,007.41元，超出部分请求驳回。"),
    block("h1", "答辩意见"),
    block("h2", "（一）医疗期：认可九个月医疗期，但不认可重新起算"),
    block("p", "双方对入职时间没有争议，医疗期按九个月计算。", ["i6"]),
    block("h2", "（四）经济补偿差额：按应得工资重算，认可差额10,667.47元"),
    block("p", "答辩人同意按应得工资重算，并将本次认可补发的病假工资4,007.41元计入。", ["i2"]),
    block("cell", "原台账应发合计42,193.78元＋本次认可补发病假工资4,007.41元"),
  ];
  assert.deepEqual(run(blocks, [DIFF, SICK, NINE], [1066747, 400741, 4219378]).map((x) => x.title), []);
});

test("真问题照拦：照写了对方要的全额；工具没算过的数；那一项定的是否认；小标题替我方认了否认的事", () => {
  const all = run([block("p", "答辩人同意补足经济补偿差额51,861.42元。", ["i2"])], [DIFF], [5186142]);
  assert.equal(all.length, 1);
  assert.match(all[0]!.title, /照写了对方主张里的“51,861\.42元”/);
  assert.equal(run([block("p", "答辩人同意补足经济补偿差额9,999.00元。", ["i2"])], [DIFF], []).length, 1);
  const deny = issue(3, { text: "申请人主张公司强迫带病工作。", choice: "deny" });
  const d = run([block("p", "答辩人认可上述事实。", ["i3"])], [deny, NINE]);
  assert.match(d[0]!.title, /第 3 项（定的是“否认”）/);
  assert.equal(run([block("h2", "（二）答辩人认可强迫带病工作"), block("p", "通知写明可以书面说明情况。", ["i3"])], [deny]).length, 1, "小标题不再跳过");
});

test("没认出在说哪一项：不说律师没选，说系统没认出；同一句出现两次只列一条", () => {
  const s = "答辩人对上述情况予以认可。";
  const r = run([block("p", s), block("p", s)], [NINE]);
  assert.equal(r.length, 1);
  assert.match(r[0]!.title, /系统没认出在说哪一项/);
  assert.doesNotMatch(r[0]!.title, /没有选/);
});

test("立场是用人单位、劳动者、买方、卖方：按文书换算诉讼地位；判不出的返回空", () => {
  const role = (stance: string, docType: any, filename: string, text = "", o = {}) => litigationRole({ stance, docType, filename, text, ...o });
  assert.equal(role("用人单位", "answer", "劳动仲裁答辩书.docx"), "被申请人");
  assert.equal(role("劳动者", "complaint", "劳动仲裁申请书.docx"), "申请人");
  assert.equal(role("用人单位", "complaint", "民事起诉状.docx", "不服劳动争议仲裁裁决"), "原告");
  assert.equal(role("卖方", "answer", "民事答辩状.docx"), "被告");
  assert.equal(role("买方", "complaint", "民事起诉状.docx"), "原告");
  assert.equal(role("承租人", "complaint", "民事上诉状.docx"), "上诉人");
  assert.equal(role("用人单位", "statement", "代理意见.docx", "受甲辰精密有限公司（被申请人）的委托，担任代理人", { client: "甲辰精密有限公司" }), "被申请人");
  assert.equal(role("用人单位", "statement", "代理意见.docx", "", { title: "某某劳动争议案（被申请人答辩）" }), "被申请人");
  assert.equal(role("用人单位", "statement", "代理意见.docx"), null);
  assert.equal(role("被告（反诉原告）", "answer", "答辩状.docx"), "被告");
  assert.deepEqual(ourRolesOf({ stance: "常年顾问", docType: "answer", filename: "答辩状.docx", text: "" }), []);
});

test("导出检查：劳动仲裁答辩书的首部能核了；写反了拦下；判不出时说系统没能判断，不说律师没填", () => {
  const A = "甲辰精密有限公司";
  const B = "沈小川";
  const st = (text: string, o: Partial<Parameters<typeof exportChecks>[0]> = {}) => exportChecks({ docType: "answer", filename: "劳动仲裁答辩书.docx", stance: "用人单位", client: A, counterparty: B, text, ...o }).find((x) => x.key === "parties")!;
  assert.equal(st(`答辩人（被申请人）：${A}\n被答辩人（申请人）：${B}`).state, "ok");
  const bad = st(`申请人：${A}\n被申请人：${B}`);
  assert.equal(bad.state, "fail");
  assert.match(bad.detail!, /我方当事人/);
  const na = st("代理意见", { docType: "statement", filename: "代理意见.docx" });
  assert.equal(na.state, "na");
  assert.match(na.detail!, /系统没能判断我方在这份文书里是哪一方/);
  assert.doesNotMatch(na.detail!, /没有填/);
  assert.match(st("答辩书", { client: null, counterparty: null }).detail!, /没有填客户和相对方/);
});

test("给律师的建议与给模型的做法分开；旧数据里的工具名和修改流程在显示前拿掉", () => {
  const doc = { filename: "答辩状.docx", text: "正文" } as any;
  const i = orderIssues([{ order: 1, asked: "医疗期已满", met: false, gap: "补在第二段说理之后" } as any], [{ at: null, text: "医疗期已满" } as any], [doc])[0]!;
  assert.equal(i.fix, "补在第二段说理之后");
  assert.match(i.how!, /docx\.edit_draft/);
  assert.match(fixForModel(i), /补在第二段说理之后（先看/);
  const old = "建议：补在（一）第二段医疗期计算部分，写明“十五个月内累计”。（先看这句话说的是哪一笔钱、哪件事；逐处补上，用 docx.edit_draft，不整份重出；相抵的不补，在答复里写明请律师定）";
  assert.equal(forLawyer(old), "建议：补在（一）第二段医疗期计算部分，写明“十五个月内累计”。");
  assert.equal(forLawyer("届满日改为 2027-01-04：用 calc.deadline 以起算日 2026-12-17、期间 15 日重算，计算过程一并改正。"), "届满日改为 2027-01-04：计算过程一并改正。");
  // 第 56 批之前存下的修改轮指令（UI 评审第 2 条稿子页原样露出）
  const stored = "建议：补在第二段医疗期部分。先看这句话说的是哪一笔钱、哪件事，补进讲那件事的段落，补完读上下两句有没有相抵，相抵的不补、在答复里请律师定；逐处补上，用 docx.edit_draft，不整份重出；只写律师交代的内容。";
  assert.equal(forLawyer(stored), "建议：补在第二段医疗期部分。");
  assert.equal(forLawyer("按银行流水改成 3,000 元（见附件第 2 页）。"), "按银行流水改成 3,000 元（见附件第 2 页）。", "没有的不动");
});

test("承认的范围：只看写了承认的那句；“不认可”的半句不算；同段另一项承认的数也算在内；“十个半月”就是 10.5 个月", () => {
  const roles = ["被申请人", "答辩人"];
  const set = new Set<number>();
  const a = issue(4, { text: "申请人请求病假工资差额16,193.19元。", choice: "partial", scope: "按十个半月计算，同意补足4,007.41元" });
  const b = issue(15, { text: "申请人请求年休假工资15,351.72元。", choice: "partial", scope: "同意支付7天" });
  assert.deepEqual(scopeQuantitiesOf("十个半月").map((q) => q.norm), scopeQuantitiesOf("10.5个月").map((q) => q.norm));
  assert.deepEqual(overScope("答辩人认可按10.5个月计算，补足4,007.41元，不认可申请人主张的16,193.19元。", [a, b], roles, set).map((x) => x.raw), []);
  assert.deepEqual(overScope("答辩人同意补足4,007.41元，并同意支付7天年休假工资。", [a, b], roles, set).map((x) => x.raw), []);
  assert.deepEqual(overScope("申请人主张的16,193.19元没有依据。", [a, b], roles, set), [], "没有写承认的句子不查");
  assert.deepEqual(overScope("答辩人同意补足16,193.19元。", [a, b], roles, set).map((x) => [x.raw, x.off, x.issue.order]), [["16,193.19元", "claimed", 4]]);
});
