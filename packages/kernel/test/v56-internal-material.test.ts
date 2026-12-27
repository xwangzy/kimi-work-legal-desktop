/** V56 产品评审 P1-7：材料可以标“内部，不提交”；不进证据页、证据清单与导出，试填排在最后；用途先给初判。材料名称虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { guessRole, triageText } from "../src/services/material-triage.ts";
import { makeKernel, importText, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

test("用途初判：像内部材料的先认出来；对方提的申请书按立场认；合同、函件不猜", () => {
  const g = (filename: string, head: string, stance: string) => guessRole(filename, head, triageText(filename, head, head.length, null).kind, stance);
  assert.deepEqual(g("06-人力资源部情况说明.docx", "关于申请人病假情况的说明\n致：公司法务部、外聘律师", "用人单位")?.role, "internal");
  assert.match(g("06-人力资源部情况说明.docx", "", "用人单位")!.why, /文件名写着“情况说明”/);
  assert.equal(g("01-劳动仲裁申请书.pdf", "劳动人事争议仲裁申请书\n申请人：沈小川", "用人单位")?.role, "theirs");
  assert.equal(g("01-劳动仲裁申请书.pdf", "劳动人事争议仲裁申请书", "劳动者")?.role, "ours");
  assert.equal(g("民事答辩状.docx", "民事答辩状", "原告")?.role, "theirs");
  assert.equal(g("一审判决书.pdf", "某某区人民法院\n民事判决书", "被告")?.role, "reference");
  assert.equal(g("采购合同.docx", "采购合同\n甲方：某某公司", "被告"), null);
  assert.equal(g("01-劳动仲裁申请书.pdf", "劳动人事争议仲裁申请书", ""), null);
  // 劳动争议：谁手里的材料多半看得出来（V56 产品评审：材料归边是空的）
  assert.equal(g("员工手册（节选）.pdf", "员工手册", "用人单位")?.role, "ours");
  assert.equal(g("工资台账.xlsx", "", "用人单位")?.role, "ours");
  assert.equal(g("解除劳动合同通知书.pdf", "", "劳动者")?.role, "theirs");
  assert.equal(g("门诊病历.pdf", "", "用人单位")?.role, "theirs");
  assert.match(g("工资台账.xlsx", "", "用人单位")!.why, /一般由用人单位出具/);
  // 解除通知两边都会发：看抬头写给谁（第九轮界面评审 T10）
  const toFirm = "被迫解除劳动合同通知书\n江州云帆科技有限公司：\n本人沈小川，于2023年3月1日入职。因公司拖欠工资，现通知解除劳动合同。";
  const toWorker = "解除劳动合同通知书\n沈小川先生：\n因您连续旷工，经公司研究决定，自2026年8月1日起与您解除劳动合同。";
  assert.equal(g("05-解除劳动合同通知书.docx", toFirm, "劳动者")?.role, "ours");
  assert.equal(g("05-解除劳动合同通知书.docx", toFirm, "用人单位")?.role, "theirs");
  assert.equal(g("05-解除劳动合同通知书.docx", toWorker, "劳动者")?.role, "theirs");
  assert.equal(g("05-解除劳动合同通知书.docx", toWorker, "用人单位")?.role, "ours");
  assert.equal(g("05-解除劳动合同通知书.docx", "解除劳动合同通知书\n（空白模板）", "劳动者"), null, "看不出谁发的不猜");
  assert.equal(g("员工手册.pdf", "", "被告"), null, "不是劳动争议的不按这个猜");
});

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "internal-firm");
});
after(async () => {
  await k.kernel.close();
});

test("标了内部：证据页不列；证据清单表不列；别的表标出来、导出不带", async () => {
  const M = await newMatter(k, { stance: "用人单位", title: "劳动争议（虚构）" });
  const a = (await importText(k.inv, M, "06-人力资源部情况说明.txt", "关于申请人病假情况的说明\n致：公司法务部、外聘律师\n按六个月处理。")).document_version_id;
  const b = (await importText(k.inv, M, "02-考勤记录.txt", "考勤记录\n2026年5月全月病假。")).document_version_id;
  const tri = (await k.inv("materials.triage", { matter_id: M })).items;
  assert.equal(tri.find((x: any) => x.document_version_id === a).role_guess.role, "internal");
  await k.inv("materials.set_role", { document_version_id: a, role: "internal" });
  const ev = (await k.inv("analysis.view", { matter_id: M })).evidence.map((e: any) => e.document_version_id);
  assert.deepEqual(ev, [b], "证据页不列内部材料");
  const evTable = (await k.inv("tables.create", { matter_id: M, template: "evidence_list", document_version_ids: [a, b] })).table;
  assert.deepEqual((await k.inv("tables.get", { matter_id: M, table_id: evTable.table_id })).docs.map((d: any) => d.document_version_id), [b]);
  const other = (await k.inv("tables.create", { matter_id: M, template: "dd_contract_summary", document_version_ids: [a, b] }).catch((e: any) => ({ err: e }))) as any;
  assert.ok(other.table, JSON.stringify(other.err?.message));
  {
    const t = await k.inv("tables.get", { matter_id: M, table_id: other.table.table_id });
    assert.deepEqual(t.docs.map((d: any) => [d.document_version_id, !!d.internal]), [[a, true], [b, false]]);
  }
});

test("证据页：没定是谁提交的给建议，标了内部的只报份数；律师标过的不再给建议", async () => {
  const M = await newMatter(k, { stance: "用人单位", title: "劳动争议二（虚构）" });
  const h = (await importText(k.inv, M, "员工手册（节选）.txt", "员工手册\n病假工资按百分之六十发放。")).document_version_id;
  const x = (await importText(k.inv, M, "人力资源部情况说明.txt", "内部说明，不提交。")).document_version_id;
  const view = async () => k.inv("analysis.view", { matter_id: M });
  let v = await view();
  assert.equal(v.evidence.find((e: any) => e.document_version_id === h).guess.role, "ours");
  assert.equal(v.evidence.find((e: any) => e.document_version_id === x).guess.role, "internal");
  assert.equal(v.internal, 0);
  await k.inv("materials.set_role", { document_version_id: h, role: "ours" });
  await k.inv("materials.set_role", { document_version_id: x, role: "internal" });
  v = await view();
  assert.deepEqual(v.evidence.map((e: any) => [e.document_version_id, e.party, e.guess]), [[h, "ours", undefined]]);
  assert.equal(v.internal, 1);
});
