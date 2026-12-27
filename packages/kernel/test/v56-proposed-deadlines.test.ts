/** V56 评审 P1-6：算得出的期限送到律师眼前，一键登记；提醒两次、避开休息日。人名机构名均为虚构。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { importText, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";
import { proposeDeadlines, servedTypeOf } from "../src/services/proposed-deadlines.ts";
import { workdayLead } from "../src/services/reminders.ts";
import { localToday } from "../src/services/local-date.ts";

let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "proposed-firm");
});
after(async () => {
  await k.kernel.close();
});
const plus = (n: number): string => new Date(Date.parse(`${localToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const cn = (d: string): string => d.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日");
const none = { deadlines: [], served: [], services: [] };
const hint = (o: Record<string, unknown>) => ({ key: `m|${o.name}|${o.date}`, matter_id: "m", matter_title: "虚构案", run_title: "劳动仲裁答辩书", ...o }) as never;

test("收到日推出答辩期，举证“收到后三十日”按收到日算，开庭照写明的列；已过去的、登记过的不列", () => {
  const i = {
    matter: { stance: "用人单位", stage: "arbitration" },
    hints: [hint({ name: "收到诉状、申请书的日期", date: "2026-12-10", kind: "served" })],
    docs: [{ document_version_id: "d1", filename: "应诉通知书.pdf", doc_type: "labor_application", case_no: null, stated: [{ name: "开庭", date: "2027-01-26", text: "" }, { name: "举证期限", date: null, text: "你方应在收到本通知之日起三十日内提交证据，逾期视为放弃举证期限利益" }] }],
    registered: none,
    today: "2026-12-18",
  };
  const r = proposeDeadlines(i);
  assert.deepEqual(r.map((x) => [x.name.slice(0, 2), x.due]), [["劳动", "2026-12-21"], ["举证", "2027-01-11"], ["开庭", "2027-01-26"]].map((x, n) => [r[n]!.name.slice(0, 2), x[1]]));
  assert.match(r[0]!.from, /按你填的收到日期 2026-12-10/);
  assert.equal(proposeDeadlines({ ...i, registered: { ...none, deadlines: [{ name: "开庭", due: "2027-01-26" }] } }).some((x) => x.name === "开庭"), false);
  assert.equal(proposeDeadlines({ ...i, today: "2027-02-01" }).length, 0);
  assert.equal(servedTypeOf("收到诉状、申请书的日期", { stance: "被申请人", stage: "arbitration" }, []), null, "说不准是哪类仲裁的不猜");
});

test("新建事项填的收到日期直接列成待登记，一次登记全部，再来一次不重复；首页说清哪天届满", async () => {
  const served = plus(-2);
  const M = await newMatter(k, { title: "货款案（虚构）", stance: "被告", client_name: "星澜精密仪器有限公司", template_id: "lit-contract-defendant", template_start: served });
  await importText(k.inv, M, "应诉通知书.txt", `某某区人民法院\n应诉通知书\n（2026）某0101民初1234号\n本院定于${cn(plus(40))}9时在第三法庭开庭审理。`);
  await importText(k.inv, M, "起诉状副本.txt", "民事起诉状\n原告：石桥重工有限公司\n诉讼请求：支付货款。");
  const p = await k.inv("deadlines.proposed", { matter_id: M });
  assert.ok(p.items.some((x: any) => /答辩期/.test(x.name) && x.due > localToday()));
  assert.ok(p.items.some((x: any) => x.name === "开庭" && x.due === plus(40)));
  assert.equal((await k.inv("services.suggest", { matter_id: M })).items.length, 0, "已列进待登记的，送达登记那里不再催一次");
  const home = (await k.inv("home.inbox", {})).dates.filter((x: any) => x.matter_id === M);
  assert.ok(home.some((x: any) => x.kind === "date" && /答辩期/.test(x.text) && x.due), "首页写的是届满日，不是“日期还没登记”");
  const b = await k.inv("deadlines.accept", { matter_id: M, keys: p.items.map((x: any) => x.key) });
  assert.equal(b.added, b.deadlines.length);
  assert.equal(b.services.length, 1);
  assert.deepEqual([b.services[0].served_to, b.services[0].served_how], ["星澜精密仪器有限公司", "方式待补"]);
  assert.equal((await k.inv("deadlines.proposed", { matter_id: M })).items.length, 0);
  assert.equal((await k.inv("services.suggest", { matter_id: M })).items.length, 0, "同次送达的起诉状副本不再催登记");
  await assert.rejects(k.inv("deadlines.accept", { matter_id: M, keys: p.items.map((x: any) => x.key) }), /已经登记过/);
  await assert.rejects(k.inv("services.set", { matter_id: M, doc_type: "complaint", served_on: served, served_to: "星澜精密仪器有限公司", served_how: "直接送达" }), /已经登记过/);
  const rem = k.kernel.db.all<{ deadline_id: string; n: number }>(`SELECT deadline_id, COUNT(*) AS n FROM reminders WHERE matter_id = ? AND status = 'active' GROUP BY deadline_id`, [M]);
  assert.equal(rem.length, b.deadlines.length);
  assert.ok(rem.every((x) => x.n === 2), "每项提醒两次");
});

test("提醒落在休息日的往前挪到工作日", () => {
  // 2027-01-04 周一届满：前一天是周日，元旦假期 1 月 1～3 日 → 2026-12-31
  assert.equal(workdayLead("2027-01-04", 1), 4);
  assert.equal(workdayLead("2026-12-24", 1), 1);
});

test("管辖异议的依据另引民诉法第一百三十条第一款（V56 产品评审 P2-2）", async () => {
  const { deriveDeadlines } = await import("../src/services/served-documents.ts");
  const j = deriveDeadlines({ doc_type: "complaint", served_on: "2026-12-10" }).find((d) => d.proc_key === "jurisdiction")!;
  assert.match(j.basis, /第一百二十八条第一款/);
  assert.match(j.basis, /民事诉讼法》第一百三十条第一款/);
});

test("新增事项类型都在；行政诉讼按六个月推出直接起诉期限，刑事等不推算（V56 产品评审 P2-3）", async () => {
  const { planTemplate, MATTER_TEMPLATES } = await import("../src/services/matter-templates.ts");
  const ids = MATTER_TEMPLATES.map((t) => t.id);
  for (const id of ["arbitration-commercial-respondent", "lit-tort", "lit-corporate", "lit-family", "lit-administrative", "criminal"]) assert.ok(ids.includes(id), id);
  assert.equal(planTemplate("lit-administrative", "2026-03-02", "原告")!.key_dates["直接起诉期限届满"], "2026-09-02");
  assert.equal(planTemplate("criminal", null, "其他")!.deadline, null);
});

test("劳动仲裁答辩期：写明按自然日算、取早的，按工作日算是哪天；只有一种算法的不多说", () => {
  const base = { docs: [], registered: none, today: "2026-12-14" };
  const labor = proposeDeadlines({ ...base, matter: { stance: "用人单位", stage: "arbitration" }, hints: [hint({ name: "收到诉状、申请书的日期", date: "2026-12-14", kind: "served" })] }).find((x) => /答辩/.test(x.name))!;
  assert.equal(labor.due, "2026-12-24");
  assert.match(labor.from, /^按你填的收到日期 2026-12-14 算出（按自然日算，取早的；按工作日算是 12 月 28 日）$/);
  const civil = proposeDeadlines({ ...base, matter: { stance: "被告", stage: "first_instance" }, hints: [hint({ name: "收到诉状、申请书的日期", date: "2026-12-14", kind: "served" })] }).find((x) => /答辩/.test(x.name))!;
  assert.doesNotMatch(civil.from, /自然日/);
});

test("改收到日期：同一次收到的几项一起重算，包括“收到后 n 日”；改在没勾选的项上也算数；看到哪天就登记哪天", async () => {
  const served = plus(-2);
  const M = await newMatter(k, { title: "货款二案（虚构）", stance: "被告", client_name: "星澜精密仪器有限公司", template_id: "lit-contract-defendant", template_start: served });
  await importText(k.inv, M, "应诉通知书.txt", "某某区人民法院\n应诉通知书\n（2026）某0101民初2234号\n你方应当在收到本通知书后三十日内向本院提交证据。");
  await importText(k.inv, M, "起诉状副本.txt", "民事起诉状\n原告：石桥重工有限公司\n诉讼请求：支付货款。");
  const { items } = (await k.inv("deadlines.proposed", { matter_id: M })) as any;
  const reply = items.find((x: any) => /答辩期/.test(x.name));
  const proof = items.find((x: any) => x.as.kind === "after");
  assert.ok(reply && proof, JSON.stringify(items.map((x: any) => [x.name, x.as.kind])));
  assert.equal(reply.receipt, proof.receipt, "同一次收到");
  const real = plus(-6);
  const seen = ((await k.inv("deadlines.proposed", { matter_id: M, dates: { [reply.key]: real } })) as any).items;
  const at = (xs: any[], key: string) => xs.find((x) => x.key === key);
  assert.equal(at(seen, proof.key).as.served_on, real, "举证期限跟着收到日期走");
  assert.notEqual(at(seen, proof.key).due, proof.due);
  assert.match(at(seen, proof.key).from, new RegExp(real));
  // 同一次收到填了两个日期：不猜哪个对
  await assert.rejects(k.inv("deadlines.accept", { matter_id: M, keys: [reply.key, proof.key], dates: { [reply.key]: real, [proof.key]: plus(-4) } }), /只有一个收到日期/);
  // 界面上看到的与算出来的不同：不登记
  await assert.rejects(k.inv("deadlines.accept", { matter_id: M, keys: [proof.key], dates: { [reply.key]: real }, expect: { [proof.key]: proof.due } }), /和你看到的不一样/);
  assert.equal(((await k.inv("deadlines.proposed", { matter_id: M })) as any).items.length, items.length, "没有登记任何一项");
  // 只勾举证期限，日期改在没勾选的答辩期上
  const b = (await k.inv("deadlines.accept", { matter_id: M, keys: [proof.key], dates: { [reply.key]: real }, expect: { [proof.key]: at(seen, proof.key).due } })) as any;
  assert.deepEqual(b.deadlines.map((x: any) => x.due), [at(seen, proof.key).due]);
});

test("一次收到、几项一起登记：只记一次送达，登记出的日期与预览逐项相同", async () => {
  const M = await newMatter(k, { title: "货款三案（虚构）", stance: "被告", client_name: "星澜精密仪器有限公司", template_id: "lit-contract-defendant", template_start: plus(-2) });
  await importText(k.inv, M, "应诉通知书.txt", "某某区人民法院\n应诉通知书\n（2026）某0101民初3234号\n你方应当在收到本通知书后三十日内向本院提交证据。");
  await importText(k.inv, M, "起诉状副本.txt", "民事起诉状\n原告：石桥重工有限公司\n诉讼请求：支付货款。");
  const first = ((await k.inv("deadlines.proposed", { matter_id: M })) as any).items;
  const edited = first.find((x: any) => x.as.kind === "service");
  const dates = { [edited.key]: plus(-7) };
  const seen = ((await k.inv("deadlines.proposed", { matter_id: M, dates })) as any).items;
  const keep = seen.filter((x: any) => x.due > localToday());
  const b = (await k.inv("deadlines.accept", { matter_id: M, keys: keep.map((x: any) => x.key), dates, expect: Object.fromEntries(keep.map((x: any) => [x.key, x.due])) })) as any;
  assert.equal(b.services.length, 1);
  assert.equal(b.services[0].served_on, plus(-7));
  for (const x of keep) assert.ok(b.deadlines.some((y: any) => y.due === x.due), `${x.name} ${x.due}`);
});

test("更正收到日期：举证“收到后三十日”跟着重算，旧日期不留、不再当成没登记（V56 第四轮界面评审 N2）", async () => {
  const served = plus(-3);
  const fixed = plus(-6);
  const M = await newMatter(k, { title: "更正收到日期（虚构）", stance: "被告", client_name: "星澜精密仪器有限公司", template_id: "lit-contract-defendant", template_start: served });
  await importText(k.inv, M, "应诉通知书.txt", "某某区人民法院\n应诉通知书\n（2026）某0101民初5678号\n你方应在收到本通知书之日起三十日内向本院提交证据。");
  const items = (await k.inv("deadlines.proposed", { matter_id: M })).items;
  const proof = items.find((x: any) => x.as.kind === "after");
  assert.ok(proof, "举证期限列在待登记里");
  let b = await k.inv("deadlines.accept", { matter_id: M, keys: items.map((x: any) => x.key) });
  const svc = b.services[0];
  const row = b.deadlines.find((x: any) => /举证/.test(x.name));
  assert.deepEqual([row.due, row.service_id, row.after_days], [proof.due, svc.service_id, 30]);
  const { afterReceipt } = await import("../src/services/deadline-board.ts");
  // 更正之前先看：弹窗里列出举证期限的新日期
  const facts = { doc_type: svc.doc_type, served_on: fixed, foreign: false, simple: false, institution: null };
  const shown = (await k.inv("services.preview", { matter_id: M, service_id: svc.service_id, ...facts })).deadlines;
  assert.equal(shown.find((x: any) => /举证/.test(x.name))?.due, afterReceipt(fixed, 30));
  b = await k.inv("services.set", { matter_id: M, service_id: svc.service_id, ...facts, served_to: svc.served_to, served_how: "直接送达" });
  const proofs = b.deadlines.filter((x: any) => /举证/.test(x.name));
  assert.deepEqual(proofs.map((x: any) => [x.due, x.registered_due]), [[afterReceipt(fixed, 30), proof.due]], "只剩一条，写明原来是哪天");
  assert.equal((await k.inv("deadlines.proposed", { matter_id: M })).items.some((x: any) => /举证/.test(x.name)), false);
  const rem = k.kernel.db.all<{ due_date: string }>(`SELECT DISTINCT due_date FROM reminders WHERE matter_id = ? AND deadline_id = ? AND status = 'active'`, [M, row.deadline_id]);
  assert.deepEqual(rem.map((x) => x.due_date), [afterReceipt(fixed, 30)], "提醒也按新日期");
  // 律师自己改过日期的，以律师写的为准，不再跟着送达走
  const own = plus(20);
  b = await k.inv("deadlines.save", { matter_id: M, deadline_id: row.deadline_id, name: row.name, due: own });
  b = await k.inv("services.set", { matter_id: M, service_id: svc.service_id, ...facts, served_on: served, served_to: svc.served_to, served_how: "直接送达" });
  assert.equal(b.deadlines.find((x: any) => x.deadline_id === row.deadline_id).due, own);
});

test("写了周几、是不是工作日的，和日历对一遍（V56 真实任务把周日写成工作日）", async () => {
  const { checkDeadlines } = await import("../src/services/deadline-check.ts");
  const hit = (text: string) => checkDeadlines([{ filename: "尽调报告.docx", kind: "docx", paragraphs: [{ where: "第 1 段", text }], rows: [] } as never]).filter((x) => x.key.startsWith("deadline-weekday")).map((x) => x.problem);
  assert.match(hit("劳动合同于2026-11-15到期，该日为工作日，无需顺延判断。")[0] ?? "", /2026-11-15 是周日/);
  assert.match(hit("届满日为2026年11月18日（周四）。")[0] ?? "", /2026-11-18 是周三/);
  for (const ok of ["届满日为2026年11月18日（周三），该日为工作日。", "2026年11月15日为周日，顺延至2026年11月16日（周一）。", "2026年11月15日届满，次日为工作日。", "2026年11月18日前付清，逾期按日计息，遇休息日顺延。"]) assert.deepEqual(hit(ok), [], ok);
});
