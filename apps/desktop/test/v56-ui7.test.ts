/** V56 第七轮界面评审：接着上一件事改稿、写明改哪一份。 */
import test from "node:test";
import assert from "node:assert/strict";
import { draftMeant, refersBack, targetLine, wantsEdit } from "../src/lib/matter-ask.ts";
import { quickLead } from "../src/lib/quick-start.ts";
import { preselectDocs, SCENARIOS } from "../src/lib/scenarios.ts";

test("“照这个改稿”指的是上一件事；说的是案子、合同、模板的不算", () => {
  for (const t of ["照这个改稿，只改用到这个数的地方，其他不动", "就按刚才说的写进答辩状", "按你算的改一下", "用这个数重算违约金", "上一版里的第三点删掉", "接着改第二部分", "按上面的口径再出一版", "再精简一点"]) assert.ok(refersBack(t), t);
  for (const t of ["按这个案子的情况起草答辩状", "照这个合同的格式起草一份租赁合同", "审一下这份合同", "帮我查一下对方公司", "按本所模板出一份律师函", "依据合同第五条起草催款函"]) assert.ok(!refersBack(t), t);
});

test("要改哪一份：点了名的那份，没点名的最近那份；点的名对不上的不套", () => {
  const drafts = [{ title: "民事答辩状", version: 4 }, { title: "证据目录", version: 2 }];
  assert.equal(draftMeant("照这个改稿，其他不动", drafts)?.title, "民事答辩状");
  assert.equal(draftMeant("把证据目录第三项删掉", drafts)?.title, "证据目录");
  assert.equal(draftMeant("把答辩状第三点改短", drafts)?.title, "民事答辩状");
  assert.equal(draftMeant("把租赁合同的违约金改低", drafts), null);
  assert.equal(draftMeant("改短一点", []), null);
  assert.equal(targetLine(drafts[0]!), "要改的是《民事答辩状》第 4 版。");
  assert.ok(wantsEdit("把第三点删掉") && !wantsEdit("第三点要不要删掉？") && !wantsEdit("这个数怎么算的"));
});

test("按你的意见修改文书：优先话里点名的那份；开始前写明要改的是哪一份", () => {
  const card = SCENARIOS.find((c) => c.id === "doc-revise")!;
  const docs = [
    { document_version_id: "b", filename: "服务合同B.docx" },
    { document_version_id: "a", filename: "冷水机组租赁合同.docx" },
    { document_version_id: "s", filename: "起诉状.docx" },
  ];
  assert.deepEqual(preselectDocs(card, docs, "把租赁合同里的违约金改低"), ["a"]);
  assert.deepEqual(preselectDocs(card, docs, "起诉状第二项请求删掉"), ["s"]);
  assert.deepEqual(preselectDocs(card, docs, "改短一点"), ["b"]);
  assert.match(quickLead(card, ["冷水机组租赁合同.docx"]), /^要改的是《冷水机组租赁合同》/);
});

test("争点页：已定的、离期限还远的程序性事项收成一行；有线索的、快到期的、要先登记送达日的才直接列", async () => {
  const { proceduralFront, proceduralRest } = await import("../src/lib/issues-page.ts");
  const now = Date.parse("2026-12-15T00:00:00Z");
  const row = (o: Record<string, unknown>): any => ({ issue_id: "x", type: "procedural", order: 1, choice: "undecided", reason: null, due: null, proc: { must: true, due: "hearing" }, ...o });
  assert.equal(proceduralFront(row({}), now), false, "挂在开庭日上、没有线索的先收着");
  assert.equal(proceduralFront(row({ reason: "合同有仲裁条款" }), now), true);
  assert.equal(proceduralFront(row({ said: { choice: "waive", quote: "管辖异议不提" } }), now), true);
  assert.equal(proceduralFront(row({ due: { name: "", due: "2026-12-20" } }), now), true);
  assert.equal(proceduralFront(row({ due: { name: "", due: "2026-12-10" } }), now), true, "过期的照样列");
  assert.equal(proceduralFront(row({ due: { name: "", due: "2027-03-01" } }), now), false);
  assert.equal(proceduralFront(row({ proc: { must: true, due: "calc" } }), now), true, "要先登记送达日才算得出截止日");
  assert.equal(proceduralFront(row({ choice: "waive", reason: "合同有仲裁条款" }), now), false, "定了就收起来");
  assert.equal(proceduralFront(row({ choice: "later", due: { name: "", due: "2026-12-20" } }), now), true, "说好开庭前再定的，快到了要重新列出来");
  assert.equal(proceduralRest([row({ choice: "waive" }), row({}), row({ proc: { must: false, due: "doc" } })]), "已定 1 项 · 还没到时候 2 项（其中 1 项签发前要定）");
});

test("成果页：只答了一句、没有出文件的任务不列", async () => {
  const { withoutAnswers } = await import("../src/lib/deliverables.ts");
  const rows = [{ run_id: "a", kind: "a1_reply" }, { run_id: "b", kind: "a1_docx" }, { run_id: "b", kind: "a1_reply" }];
  const { PROCESS_KINDS } = await import("../src/lib/deliverables.ts");
  const [answer] = [...PROCESS_KINDS];
  assert.deepEqual(withoutAnswers(rows.map((r) => ({ ...r, kind: r.kind === "a1_reply" ? answer! : r.kind }))).map((r) => r.run_id), ["b", "b"]);
});

test("新建事项的立场：把我们客户告了、我们是乙方、房客欠租写起诉状、员工要赔偿帮单位答辩，都认得出；说不准的留空", async () => {
  const { suggestStance } = await import("../src/lib/matter-place.ts");
  const S = ["原告", "被告", "上诉人", "被上诉人", "申请人", "被申请人", "第三人", "用人单位", "劳动者", "买方", "卖方", "受让方", "转让方", "出租人", "承租人", "出借人", "借款人", "委托方", "服务方", "发包人", "承包人"];
  const is = (t: string): string | null => suggestStance(t, S);
  assert.equal(is("柏澜把我们客户岚桥酒店告了，要租金，帮我写答辩状"), "被告");
  assert.equal(is("审一下这份设备采购合同，我们是乙方"), "卖方");
  assert.equal(is("看看这份租赁合同，我们是乙方"), "承租人");
  assert.equal(is("我们是乙方，看看这份合同"), null, "看不出是哪种合同的不猜");
  assert.equal(is("房客欠租三个月，写一份起诉状"), "原告");
  assert.equal(is("员工要赔偿金，帮单位写仲裁答辩"), "用人单位");
  assert.equal(is("对方写了一份答辩状，帮我看看漏洞"), null);
  assert.equal(is("收到对方的起诉状副本，整理一下案情"), "被告");
  assert.equal(is("我们要把供应商告了，写起诉状"), "原告");
});

test("思考过程、提问卡里不露程序名：工具连接、内部拒绝原因、编号都换成律师看得懂的话", async () => {
  const { lawyerWords } = await import("../src/lib/lawyer-words.ts");
  const s = lawyerWords("先调用 mcp__legal__authenticate，再用 calc.ledger 算；宿主策略拒绝：chat_read_only。记录 psv_0123456789ab。");
  assert.ok(!/mcp__|chat_read_only|calc\.ledger|psv_|宿主策略/.test(s), s);
});
