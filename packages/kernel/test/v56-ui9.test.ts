/** V56 第九轮界面评审整改：改稿换了金额，争点页的论点旁提示并能一起改；论点卡上的要件跟着进要件页；批准计划前先说还会确认一次论点。内容虚构。 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx } from "@zr-legal/docx-engine";
import { importText, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { FULL_BASIS, putArtifact } from "./v55-helpers.ts";

let k: TestKernel, tenant: string, user: string;
before(async () => {
  k = await makeKernel({}, "ui9-firm");
  const m = (await k.inv("matters.create", { title: "占位（虚构）", stance: "原告" })).matter;
  ({ tenant_id: tenant, created_by: user } = k.kernel.db.get(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [m.matter_id]) as any);
});
after(async () => {
  await k.kernel.close();
});
const matterOf = async (title: string) => (await k.inv("matters.create", { title, stance: "申请人（劳动者）", basis: FULL_BASIS, basis_source: "engagement_terms", basis_ref: "委托代理合同 第 9 条" })).matter.matter_id as string;
const app = (sum: string, extra = "") => createDocx("劳动仲裁申请书", [{ heading: "仲裁请求", paragraphs: [`请求裁决被申请人支付2025年1月至2026年10月期间的加班费差额${sum}。`, `以上请求合计${extra || sum}，请依法裁决支持。`] }]);
const ours = async (mid: string) => (await k.inv("issues.list", { matter_id: mid })).issues.filter((i: any) => i.type === "ours");

test("稿子改了数、论点还是旧数：论点旁写明第几版改成了多少；照着改完就不提了", async () => {
  const mid = await matterOf("加班费（虚构）");
  await k.inv("issues.set", { matter_id: mid, type: "ours", text: "被申请人应当支付加班费差额22,365.52元" });
  await k.inv("issues.set", { matter_id: mid, type: "ours", text: "被申请人未足额支付加班费，申请人有权解除劳动合同" });
  putArtifact(k, mid, app("22,365.52元"), { tenant, user, filename: "劳动仲裁申请书.docx" });
  assert.equal((await ours(mid))[0].moved, undefined, "只有一版，没有改过");
  putArtifact(k, mid, app("14,710.34元"), { tenant, user, filename: "劳动仲裁申请书.docx" });
  const [a, b] = await ours(mid);
  assert.deepEqual(a.moved, [{ was: "22,365.52元", now: "14,710.34元", title: "劳动仲裁申请书", version: 2, after: "被申请人应当支付加班费差额14,710.34元" }]);
  assert.equal(b.moved, undefined);
  await k.inv("issues.set", { matter_id: mid, issue_id: a.issue_id, text: a.text.replace("22,365.52元", "14,710.34元") });
  assert.equal((await ours(mid))[0].moved, undefined);
});

test("稿子里还留着这个数、或说的是另一笔钱的，不提", async () => {
  const mid = await matterOf("加班费二（虚构）");
  await k.inv("issues.set", { matter_id: mid, type: "ours", text: "被申请人应当支付加班费差额22,365.52元" });
  await k.inv("issues.set", { matter_id: mid, type: "ours", text: "被申请人应当返还押金3,000元" });
  await k.inv("issues.set", { matter_id: mid, type: "ours", text: "对方认可的加班费30,000元低于实际应付数" });
  putArtifact(k, mid, app("22,365.52元", "30,000元"), { tenant, user, filename: "劳动仲裁申请书.docx" });
  putArtifact(k, mid, app("22,365.52元", "28,000元"), { tenant, user, filename: "劳动仲裁申请书.docx" });
  assert.ok((await ours(mid)).every((i: any) => i.moved === undefined));
});

test("论点卡上逐条对过的要件跟着论点进要件页：有事实的挂材料，没争议的不用证明，对方举证的记对方", async () => {
  const { submitOutline } = await import("../src/services/argument-outlines.ts");
  const { submitFacts } = await import("../src/services/review-cards.ts");
  const mid = await matterOf("要件（虚构）");
  const doc = (await importText(k.inv, mid, "工资流水.txt", "2026年1月至10月每月发放工资6,000元，未见加班费项目。")).document_version_id;
  await k.inv("materials.role", { matter_id: mid, document_version_id: doc, role: "ours" }).catch(() => undefined);
  const live = liveTaskIdentity(k, mid, "outline");
  const db = k.kernel.db;
  submitFacts({ db, blobs: k.kernel.blobs }, { tenantId: live.tid, matterId: mid, runId: live.rid }, { facts: [{ statement: "2026年1月至10月每月发放工资6,000元", kind: "claimed", document_version_id: doc, quote: "每月发放工资6,000元" }] });
  const fid = (await k.inv("facts.list", { matter_id: mid })).facts[0].fact_id;
  const o = submitOutline({ db }, { tenantId: live.tid, matterId: mid, runId: live.rid }, {
    doc_kind: "劳动仲裁申请书",
    arguments: [{ claim: "被申请人应当支付加班费", basis: [{ law: "劳动法", article: 44, elements: [{ element: "存在加班事实", status: "to_prove" }, { element: "未支付加班费", status: "fact", fact_ids: [fid] }, { element: "存在劳动关系", status: "undisputed" }, { element: "已经支付过的凭证", status: "opponent_burden" }] }], facts: [{ fact_id: fid }], counter: "对方可能说已经结清" }],
  } as any);
  await k.inv("outlines.decide", { matter_id: mid, outline_id: o.outline_id, decisions: [] });
  const [issue] = await ours(mid);
  assert.equal(issue.choice, "lead");
  const els = (await k.inv("analysis.view", { matter_id: mid })).elements.filter((e: any) => e.issue_id === issue.issue_id);
  assert.deepEqual(els.map((e: any) => [e.text, e.burden, e.state, e.evidence.length]), [
    ["存在加班事实", "us", "none", 0],
    ["未支付加班费", "us", "contested", 1],
    ["存在劳动关系", "us", "exempt", 0],
    ["已经支付过的凭证", "them", "none", 0],
  ]);
  assert.match(els[0].basis, /劳动法/);
});
