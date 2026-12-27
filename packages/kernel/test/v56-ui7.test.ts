/** V56 第七轮界面评审（D-598、D-599）：签发页不该拦的不拦、同一处意见合成一条、“其他不动”的范围判断。人名、公司名全部虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedThisRound, limitedScope, withinScope, yieldToRules } from "../src/executor/review/scope.ts";
import type { ReviewFinding } from "../src/services/independent-review.ts";
import { NO_CHANGE } from "../src/services/brief-check.ts";
import { admissionWords, limitationWarning } from "../src/services/delivery-checks.ts";
import type { IssueView } from "../src/services/matter-record.ts";
import { sameSpot } from "../src/services/reviewer-requests.ts";
import { extractCitations, unrecognizedRefsAt } from "../src/tools/tools/citations.ts";

const OURS = ["被告", "答辩人", "被上诉人"];

test("承认类：说对方的、否认的不拦；我方认账的照拦", () => {
  for (const t of ["被答辩人财务人员已于当日通过微信确认收到上述款项。", "被答辩人方亦已确认收款。", "双方从未就该批设备完成共同检测确认。"]) assert.deepEqual(admissionWords(t, OURS), [], t);
  for (const t of ["答辩人确认尚欠货款486,000元。", "对应付货款予以确认。", "被告对该笔款项不持异议。", "该对账单已由双方共同签字确认。"]) assert.ok(admissionWords(t, OURS).length > 0, t);
});

test("“第几条”：引合同条款、同一句前面已写法名的不算认不出；没头没尾的照报", () => {
  const n = (t: string) => unrecognizedRefsAt(t, extractCitations(t)).length;
  assert.equal(n("《冷水机组租赁合同》约定了月租金、停机扣减（第五条）、违约金标准及上限（第六条）。"), 0);
  assert.equal(n("依据《中华人民共和国民法典》第五百八十五条第二款，当事人另有约定的除外，并参照第五百八十四条。"), 0);
  assert.ok(n("原告的请求违反第二十三条的规定，应予驳回。") > 0);
});

test("时效与承认：承认的是“欠多少、同意付”才提示；认签过合同、认租金标准的不提", () => {
  const issue = (o: Partial<IssueView>): IssueView => ({ issue_id: "i", type: "opponent", text: "", choice: "undecided", scope: null, order: 1, ...o }) as IssueView;
  const lim = issue({ issue_id: "l", type: "procedural", proc_key: "limitation", choice: "later" } as Partial<IssueView>);
  assert.equal(limitationWarning([lim, issue({ order: 6, text: "双方签订租赁合同，月租金标准为 88,000 元", choice: "admit" })]), null);
  assert.equal(limitationWarning([lim, issue({ order: 6, text: "被告尚欠租金", choice: "partial", scope: "只认可签过合同和月租标准" })]), null);
  assert.equal(limitationWarning([lim, issue({ order: 4, text: "被告尚欠货款", choice: "partial", scope: "200万元" })])?.order, 4);
  assert.equal(limitationWarning([lim, issue({ order: 5, text: "被告应付货款", choice: "partial", scope: "认可尚欠 30 万元" })])?.order, 5);
});

test("复核意见：说同一处的认得出来，不同的不并；“无需修改”的不列", () => {
  assert.ok(sameSpot("正文写“未扣减停机租金30,193.55元”，前后已改成 26,838.71 元。", "第（三）部分仍是30,193.55元，应为26,838.71元。"));
  assert.ok(sameSpot("异议申请书写了“已另行提交仲裁协议异议申请书”，材料里没有。", "“已另行提交仲裁协议异议申请书”没有出处。"));
  assert.ok(!sameSpot("第 7 项把对方主张的 9,107.07 元写成承认。", "第 6 项把对方主张的 9,107.07 元写成承认。"));
  assert.ok(!sameSpot("违约金 9,107.07 元的算法没有写。", "租金 88,000.00 元的出处没有写。"));
  for (const t of ["无需修改。", "保持原样即可", "不需要改动，提示律师留意。"]) assert.ok(NO_CHANGE.test(t), t);
  for (const t of ["改成 26,838.71 元。", "删去“不需要修改”这几个字。"]) assert.ok(!NO_CHANGE.test(t), t);
});

test("点了哪一处、又说其他不变：只动那一处；让写进文书的“其他条款不变”不算", () => {
  for (const t of ["把第三条的违约金改成日万分之三，其他条款不变", "第（三）部分第三点精简到三句以内，其他不动", "照这个改稿，只改用到这个数的地方，其他不动"]) assert.ok(limitedScope(t), t);
  for (const t of ["起草一份补充协议，第三条改为月付，其他条款不变", "补充协议里写明：原合同其他条款不变"]) assert.ok(!limitedScope(t), t);
});

test("“其他不动”：换掉的旧数别处还剩着，仍算要改的；别处的意见列成建议", () => {
  const f = (o: Partial<ReviewFinding>): ReviewFinding => ({ no: 1, level: "must", must: true, where: "", problem: "", fix: "", basis: null, ...o }) as ReviewFinding;
  const change = { added: ["停机八日应扣减租金26,838.71元，净额为225,161.29元。"], replaced: ["30193.55元"] };
  const [left, other] = withinScope([
    f({ where: "第（三）部分第二点", problem: "仍写“未扣减停机租金30,193.55元”，与前文 26,838.71 元不一致", fix: "改成 26,838.71 元" }),
    f({ no: 2, where: "答辩请求", problem: "“请求驳回原告全部诉讼请求”写得过满", fix: "改窄" }),
  ], change);
  assert.equal(left!.must, true);
  assert.equal(other!.must, false);
  assert.match(other!.problem, /因为你说了别的不动，没有改/);
  assert.equal(typeof changedThisRound, "function");
});

test("固定规则叫写的一句、复核叫删：按固定规则；规则里说“不要写成”的那句不算叫写", () => {
  const f = (o: Partial<ReviewFinding>): ReviewFinding => ({ no: 1, level: "must", must: true, where: "", problem: "", fix: "", basis: null, ...o }) as ReviewFinding;
  const r = yieldToRules([
    f({ machine_key: "k", fix: "不要写成“双方已经结清全部款项”，改成“双方对款项是否结清说法不一”。" } as Partial<ReviewFinding>),
    f({ no: 2, problem: "“双方已经结清全部款项”没有依据", fix: "删去“双方已经结清全部款项”" }),
    f({ no: 3, problem: "“双方对款项是否结清说法不一”多余", fix: "删去“双方对款项是否结清说法不一”" }),
  ]);
  assert.deepEqual(r.map((x) => x.must), [true, true, false]);
});

test("只在文件名里见过的姓名，材料里也认出来以后，全案都换（D-597）", async () => {
  const { makeKernel } = await import("./helpers.ts");
  const { MatterTokenStore } = await import("../src/egress/matter-tokens.ts");
  const k = await makeKernel({ ZR_KERNEL_TCP: "off" }, "v56-ui7");
  try {
    const { matter } = await k.inv("matters.create", { title: "文件名里的姓名", stance: "出借人", consent_status: "not_required" });
    const M = matter.matter_id;
    const store = new MatterTokenStore(k.kernel.db);
    const once = (text: string): string => {
      const t = store.tokenizer(M);
      const out = t.tokenize(text).text;
      store.persist(M, t.table());
      t.dispose();
      return out;
    };
    const source = () => k.kernel.db.get<{ source: string }>(`SELECT source FROM matter_tokens WHERE matter_id = ? AND value = '安子墨'`, [M])?.source;
    assert.match(once("附件：安子墨身份证复印件.pdf"), /〔自然人·/);
    assert.equal(source(), "file_name");
    assert.match(once("安子墨家具厂的报价"), /安子墨/, "只凭文件名，别处不换");
    assert.ok(!once("被告安子墨，男，1981年生。").includes("安子墨"));
    assert.notEqual(source(), "file_name");
    assert.ok(!once("后来安子墨没有到庭。").includes("安子墨"), "换一个任务也照全案换");
  } finally {
    await k.kernel.close();
  }
});

test("同一天换了写法不算换掉日期；换了日子的照样列", async () => {
  const { changedFigures } = await import("../src/services/rewrite-check.ts");
  const a = "被答辩人于2026年7月6日向答辩人发出书面催告通知，要求十日内付清全部租金。";
  assert.deepEqual(changedFigures([a], [a.replace("2026年7月6日", "7月6日")]), []);
  assert.equal(changedFigures([a], [a.replace("2026年7月6日", "2026年7月9日")]).length, 1);
});

test("问的是手上文件写了什么：不送去不读材料的问答", async () => {
  const { asksFile } = await import("../src/services/intent-route.ts");
  assert.equal(asksFile("合同第六条违约金上限是多少"), true);
  assert.equal(asksFile("租约里押金是多少"), true);
  assert.equal(asksFile("什么是表见代理"), false);
  assert.equal(asksFile("违约金上限一般是多少"), false);
});

test("正文换了数，清单还写着旧的：点出来；交代“原为多少”的那行不算", async () => {
  const { staleAmounts } = await import("../src/services/rewrite-check.ts");
  const changed = [{ filename: "民事起诉状.docx", changed: [{ was: "", now: "", from: ["841482.90元"], to: ["838433.10元"] }] }];
  const docs = [
    { filename: "民事起诉状.docx", text: "请求判令被告支付 838,433.10 元。" },
    { filename: "提交前核对清单.docx", text: "第17项\t按 838,433.10 元算\t诉讼请求金额合计841,482.90元\n第18项\t原为 841,482.90 元，已改" },
    { filename: "说明.docx", text: "原按 841,482.90 元计，改为 838,433.10 元" },
  ];
  const r = staleAmounts(changed, docs);
  assert.equal(r.length, 1);
  assert.equal(r[0]!.filename, "提交前核对清单.docx");
  assert.match(r[0]!.line, /第17项/);
  assert.deepEqual(staleAmounts(changed, [{ ...docs[0]!, text: `${docs[0]!.text}其中 841,482.90 元……` }, docs[1]!]), [], "正文里还有这个数的不算旧数");
});

test("一句里改了几个数：各配各的；不是同一笔钱、引合同原文的不叫助手改（D-615）", async () => {
  const { changedFigures, staleAmounts } = await import("../src/services/rewrite-check.ts");
  const run = (before: string, after: string, other: string) => staleAmounts([{ filename: "起诉状.docx", changed: changedFigures([before], [after]) }], [{ filename: "起诉状.docx", text: after }, { filename: "清单.docx", text: other }]);
  const r = run("一、判令被告支付货款 800000 元、违约金 41482.90 元，合计 841482.90 元；", "一、判令被告支付货款 800000 元、违约金 38433.10 元，合计 838433.10 元；", "依据一：诉讼请求合计 841482.90 元\n依据二：违约金 41482.90 元");
  assert.deepEqual(r.map((x) => [x.old, x.now, x.sure]), [["41482.9元", "38433.1元", true], ["841482.9元", "838433.1元", true]]);
  assert.deepEqual(run("被告应支付违约金 50000 元。", "被告应支付违约金 30000 元。", "5；银行回单；2024年3月1日原告支付定金 50000 元"), []);
  assert.deepEqual(run("逾期付款违约金为 100000 元，请求判令被告支付。", "逾期付款违约金为 60000 元，请求判令被告支付。", "《采购合同》第八条：违约金上限 100000 元").map((x) => x.sure), [false]);
});
