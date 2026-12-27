/** V56 P4：登记的收到日期是唯一口径——更正之后，稿子、签发页、争点页、给助手的说明都跟着变。人名机构名虚构。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { newMatter, putArtifact } from "./v55-helpers.ts";
import { saidOnProc } from "../src/services/issues.ts";
import { servedFacts, servedPromptBlock, staleDates, staleIn, type ServedFact } from "../src/services/served-dates.ts";

const F: ServedFact[] = [{ service_id: "s1", doc_label: "起诉状副本", words: /起诉状|应诉通知/, served_on: "2026-12-11", was: ["2026-12-14"], due_was: [{ name: "答辩期", was: "2026-12-29", now: "2026-12-28" }] }];
test("一句话里是不是按旧日期写的", () => {
  assert.match(staleIn("答辩人于2026年12月14日收到贵院送达的起诉状副本。", F)!.title, /收到起诉状副本的日期写的是 2026年12月14日，登记的是 2026-12-11/);
  assert.match(staleIn("起诉状副本 12 月 14 日收到，尚在答辩期内。", F)!.title, /12月14日/);
  assert.match(staleIn("答辩期于 2026-12-29 届满。", F)!.title, /答辩期写的是 2026-12-29，那是按旧的收到日期算的，现在是 2026-12-28/);
  for (const ok of [
    "答辩人于2026年12月11日收到起诉状副本。",
    "2026年12月14日，双方在微信中确认了对账单。", // 同一天的别的事
    "对方于2026年12月14日收到我方的起诉状答复函。",
    "起诉状副本实际于2026年12月11日收到，原登记的2026年12月14日有误。", // 说明更正
    "2025年12月14日收到起诉状副本。", // 年份不同
    "按合同，买方应于2026年12月29日前付清尾款。",
  ]) assert.equal(staleIn(ok, F), null, ok);
  assert.deepEqual(staleDates(["首部", "答辩人于2026年12月14日收到起诉状副本。其余从略。"], F).map((h) => h.at), [1]);
  assert.equal(staleDates(["答辩人于2026年12月14日收到起诉状副本。"], [{ ...F[0]!, was: [] }]).length, 0);
});

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "served-firm");
});
after(async () => {
  await k.kernel.close();
});
test("更正收到日期：期限页列出旧日期的稿子，签发页拦下，争点说明标出来，给助手的说明写新日期", async () => {
  const M = await newMatter(k);
  const day = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const cn = (d: string): string => `${Number(d.slice(0, 4))}年${Number(d.slice(5, 7))}月${Number(d.slice(8))}日`;
  const deps = (k.kernel as any).workDeps("ten_served-firm");
  assert.equal(servedPromptBlock(deps, M), "", "没登记过的不写");
  const r = await k.inv("services.set", { matter_id: M, doc_type: "complaint", served_on: day(3), served_to: "代理人", served_how: "直接送达" });
  const id = putArtifact(k, M, createDocx("民事答辩状", [{ heading: "一、程序", paragraphs: [`答辩人于${cn(day(3))}收到贵院送达的起诉状副本，现答辩如下。`, "请求驳回原告的全部诉讼请求。"] }]), { tenant: "ten_served-firm", user: k.kernel.identity.userId, filename: "民事答辩状.docx" });
  assert.deepEqual(r.stale_docs, []);
  const r2 = await k.inv("services.set", { matter_id: M, service_id: r.service_id, doc_type: "complaint", served_on: day(6), served_to: "代理人", served_how: "直接送达" });
  assert.deepEqual(r2.stale_docs.map((x: any) => [x.artifact_version_id, x.count]), [[id, 1]]);
  // 表格里的写明是第几行（V56 第七轮界面评审 Q3）
  putArtifact(k, M, createXlsx([{ name: "清单", rows: [["事项", "说明"], ["答辩状", `我方于${cn(day(3))}收到起诉状副本`]] }]), { tenant: "ten_served-firm", user: k.kernel.identity.userId, filename: "提交前核对清单.xlsx" });
  const withSheet = (await k.inv("deadlines.board", { matter_id: M })).stale_docs.find((x: any) => /核对清单/.test(x.filename));
  assert.equal(withSheet?.places?.[0]?.at, "第 2 行", JSON.stringify(withSheet));
  assert.deepEqual(servedFacts(deps, M)[0]!.was, [day(3)]);
  const brief = servedPromptBlock(deps, M);
  assert.match(brief, new RegExp(`收到起诉状副本：${day(6)}；届满日：.*更正过：${day(3)} 是旧日期`));
  const v = await k.inv("signoff.view", { artifact_version_id: id });
  const row = v.checked.find((c: any) => c.kind === "served_date");
  assert.match(row.title, /日期没跟着更正/);
  assert.ok(v.blockers.some((b: any) => b.code === "check_open"));
});

test("律师交代里说过提不提的程序事项：替他列出来，点一下才算定（P18）", async () => {
  const T = ["管辖异议不提，不反诉。违约金重新算一遍。"];
  assert.equal(saidOnProc(T, "jurisdiction")!.choice, "waive");
  assert.equal(saidOnProc(T, "counterclaim")!.choice, "waive");
  assert.equal(saidOnProc(T, "limitation"), null);
  assert.equal(saidOnProc(["我们要提反诉，把整改费用算进去"], "counterclaim")!.choice, "raise");
  assert.equal(saidOnProc(["要不要提管辖异议？"], "jurisdiction"), null, "在问，不是在定");
  assert.equal(saidOnProc(["对方可能申请鉴定"], "appraisal"), null);
  const M = await newMatter(k);
  await k.inv("issues.seed", { matter_id: M });
  await k.inv("matter.instruction", { matter_id: M, text: T[0] });
  const v = await k.inv("issues.list", { matter_id: M });
  assert.deepEqual(v.issues.filter((i: any) => i.said).map((i: any) => i.proc_key).sort(), ["counterclaim", "jurisdiction"]);
  assert.ok(v.issues.every((i: any) => i.type !== "procedural" || i.choice === "undecided"), "没有替他定");
});
