/** V56 产品评审 P1-4：签发确认里程序性事项看完可以一起点，每一项各记一条；承认、部分承认要单独点，变过的整批不收；系统拦下的同一种情况一起放行。案情虚构。 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { writeRecord } from "../src/services/work-records.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { createDocx } from "@zr-legal/docx-engine";
import { depsOf, newMatter, putArtifact } from "./v55-helpers.ts";

const draft = (): Buffer =>
  createDocx("答辩状", [
    { heading: "一、关于第1项", paragraphs: ["关于原告第一项主张，原告主张已交付全部货物，被告认可原告交付了一部分货物，其余货物未交付。"] },
    { heading: "二、关于第2项", paragraphs: ["关于原告第二项违约金主张，被告认可合同约定了违约金，不认可标准；该标准过高，应予调减。"] },
    { heading: "三、关于第3项", paragraphs: ["合同第5.2条约定验收后三十日内付款。"] },
  ]);
let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "batch-firm");
});
after(async () => {
  await k.kernel.close();
});

test("承认、部分承认逐项点；程序性事项可以一起确认；变过的整批不收", async () => {
  const M = await newMatter(k);
  const u = k.kernel.db.get<any>(`SELECT tenant_id, created_by FROM matters WHERE matter_id = ?`, [M]);
  const deps = depsOf(k, u.tenant_id, u.created_by);
  const put = (id: string, order: number, text: string) => k.kernel.db.tx(() => writeRecord(deps, { matterId: M, kind: "issue.set", subjectId: id, author: u.created_by, body: { type: "opponent", order, text, ai: false } }));
  put("wi_b1", 1, "原告主张已交付全部货物。");
  put("wi_b2", 2, "原告主张违约金按日万分之五计算。");
  put("wi_b3", 3, "原告主张合同第5.2条约定验收后三十日内付款。");
  put("wi_b4", 4, "原告主张被告曾书面确认逾期。");
  await k.inv("issues.decide", { matter_id: M, issue_id: "wi_b4", choice: "partial", scope: "认可收到过催款函" });
  await k.inv("issues.decide", { matter_id: M, issue_id: "wi_b1", choice: "partial", scope: "认可交付了一部分，其余未交付" });
  await k.inv("issues.decide", { matter_id: M, issue_id: "wi_b2", choice: "partial", scope: "认可约定了违约金，不认可标准" });
  await k.inv("issues.decide", { matter_id: M, issue_id: "wi_b3", choice: "admit" });
  const A = putArtifact(k, M, draft(), { tenant: u.tenant_id, user: u.created_by });
  const v = await k.inv("signoff.view", { artifact_version_id: A });
  const row = (id: string) => v.confirm.find((c: any) => c.issue_ids.includes(id));
  assert.equal(row("wi_b1").alone, true, "部分承认也是承认，单独点");
  assert.equal(row("wi_b3").alone, true, "承认要单独点");
  assert.ok(row("wi_b1").quotes.every((q: any) => q.admits), JSON.stringify(row("wi_b1").quotes));
  // 定了承认、稿子里却没有这样写：不给“一起点”，也不能不说在哪就确认（V56 产品评审 M1）
  assert.equal(row("wi_b4").unfound, true, JSON.stringify(row("wi_b4").quotes));
  await assert.rejects(k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", item: row("wi_b4").item, state: row("wi_b4").state }), /写明在哪一段/);
  const n = () => k.kernel.db.get<any>(`SELECT COUNT(*) AS n FROM work_records WHERE matter_id = ? AND kind = 'signoff.confirm'`, [M]).n;
  const pick = (ids: string[]) => ids.map((i) => ({ item: row(i).item, state: row(i).state }));
  await assert.rejects(k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", items: pick(["wi_b1", "wi_b2"]) }), /要单独确认/);
  assert.equal(n(), 0, "整批不收");
  await k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", ...pick(["wi_b1"])[0]! });
  const after1 = await k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", ...pick(["wi_b2"])[0]! });
  assert.equal(n(), 2, "每一项各记一条");
  assert.deepEqual(after1.confirm.filter((c: any) => c.kind === "partial").map((c: any) => !!c.confirmed), [true, true, false]);
  // 程序性事项：两项一起确认，各记一条；其中一项刚变过的整批不收
  const seeded = await k.inv("issues.seed", { matter_id: M, track: "litigation" });
  const proc = seeded.issues.filter((i: any) => i.type === "procedural").slice(0, 2);
  for (const i of proc) await k.inv("issues.decide", { matter_id: M, issue_id: i.issue_id, choice: "waive", reason: "与本案无关" });
  const now = await k.inv("signoff.view", { artifact_version_id: A });
  const two = proc.map((i: any) => now.confirm.find((c: any) => c.issue_ids.includes(i.issue_id)));
  assert.deepEqual(two.map((c: any) => c.alone), [false, false]);
  await assert.rejects(k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", items: [{ item: two[0].item, state: "旧的" }, { item: two[1].item, state: two[1].state }] }), /刚刚变过/);
  assert.equal(n(), 2);
  await k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", items: two.map((c: any) => ({ item: c.item, state: c.state })) });
  assert.equal(n(), 4);
  const b4 = after1.confirm.find((c: any) => c.issue_ids.includes("wi_b4"));
  const after2 = await k.inv("signoff.confirm", { artifact_version_id: A, action: "confirm", item: b4.item, state: b4.state, note: "正文没写，口头说明，不写进答辩状" });
  assert.ok(after2.confirm.find((c: any) => c.issue_ids.includes("wi_b4")).confirmed);
  await assert.rejects(k.inv("signoff.confirm", { artifact_version_id: A, action: "return", items: pick(["wi_b1"]) }), /只有确认/);
});
