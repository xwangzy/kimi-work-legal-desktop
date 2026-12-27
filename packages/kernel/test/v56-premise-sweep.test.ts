/** V56（D-625～D-628）：起草前把材料逐句对每一项的前提；引用某一条的条文一起给；清单逐件说明理由；标了待核而库里有的先查。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openLawdb } from "@zr-legal/lawdb";
import { parseSweep, sweepMessages, sweepsFor } from "../src/services/premise-sweep.ts";
import { briefKindOf, ruleHits, splitRules, splitSweep, startBrief, SWEEP_HEAD, withRules } from "../src/services/argument-brief.ts";
import { briefCheckMessages, briefPoints, parseBriefCheck } from "../src/services/brief-check.ts";
import { reviewMessages } from "../src/services/independent-review.ts";
import { checkPendingLaws } from "../src/services/statute-quote-check.ts";
import { listCheckMessages, listOrders } from "../src/services/lawyer-order-check.ts";
import { checkReviewOpinion } from "../src/services/review-opinion-check.ts";

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url).pathname;
const pub = (JSON.parse(readFileSync(decodeURIComponent(repo("content/keys/content-signing-dev.pub.json")), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const lawdb = openLawdb(decodeURIComponent(repo("content/lawdb/dist/lawdb.sqlite")), { expectedSignerPubPem: pub });
const MAT = [
  { filename: "02-产检单.docx", text: "姓名：甲。就诊日期 2024-11-06，孕 12 周。\n婴儿出生日期：2025年5月20日。" },
  { filename: "03-微信.txt", text: "总经理：车间那5个先签掉，你的回头再说。" },
];
const LINE = "02-产检单.docx｜婴儿出生日期：2025年5月20日｜二倍工资：到期后是不是没有合同｜到期时在孕期，合同续延到哺乳期满｜从 2026-05-21 起算";

test("反查结果：原话在材料里的才留；方头括号换成引号；检索词另取", () => {
  const got = parseSweep(`1. ${LINE}\n2. 04-别的.docx｜材料里没有这句话的｜x｜y｜z\n3. 03-微信.txt｜车间那5个先签掉，你的回头再说｜能不能怪她自己｜【不能】全部归责｜不写“拒签”\n【要查的规则】\n1. 劳动合同期满 续延\n2. 无`, MAT);
  assert.equal(got.lines.length, 2);
  assert.match(got.lines[0]!, /^1\. 二倍工资：到期后是不是没有合同：《02-产检单\.docx》写着“婴儿出生日期：2025年5月20日”。/);
  assert.doesNotMatch(got.lines.join("\n"), /[【】]/);
  assert.deepEqual(got.queries, ["劳动合同期满 续延"]);
  assert.deepEqual(parseSweep("无", MAT).lines, []);
  assert.equal(sweepMessages({ stance: "", jurisdiction: "", asOf: "2026-12-23", goal: "", materials: [] }), null);
});

test("哪些任务查：说理与推演的都查；审合同、函件、保全这类只查前提；合同起草、日常问答不查", () => {
  for (const s of ["agency-statement", "client-advice", "contract-review", "demand-letter"]) assert.ok(sweepsFor(s), s);
  assert.equal(briefKindOf("contract-review"), "contract");
  assert.equal(briefKindOf("corporate-resolutions"), null);
  for (const s of ["contract-draft", "", "intake-notes"]) assert.equal(sweepsFor(s), false, s);
});

test("引用这一条的条文一起带出来：第四十二条带出第四十五条和解释（二）第八条；同名不同法的不混", () => {
  const by = lawdb.articlesCiting("中华人民共和国劳动合同法", 42, 5, "2026-12-23");
  assert.ok(by.some((x) => x.law_name === "中华人民共和国劳动合同法" && x.article_no === 45));
  assert.ok(by.some((x) => /劳动争议案件适用法律问题的解释（二）/.test(x.law_name) && x.article_no === 8));
  assert.deepEqual(lawdb.articlesCiting("没有这部法", 1), []);
  // 离条号最近的是哪部法就算哪部（第十一轮技术评审）：“民法典第一百五十七条和本解释第七条”的第七条不是民法典的
  assert.ok(!lawdb.articlesCiting("中华人民共和国民法典", 7, 50, "2026-12-23").some((x) => /公司法/.test(x.law_name)));
  assert.ok(lawdb.articlesCiting("中华人民共和国行政诉讼法", 26, 9, "2026-12-23").some((x) => /行政诉讼法》的解释/.test(x.law_name)));
  // 公司法第五十二条不会带出别的法里的“第五十二条”
  assert.ok(lawdb.articlesCiting("中华人民共和国公司法", 52, 9, "2026-12-23").every((x) => /公司法/.test(x.law_name)));
  const hits = ruleHits(["孕期 产期 哺乳期"], (q) => lawdb.searchArticles(q, 4, "2026-12-23"), (l, a) => lawdb.articlesCiting(l, a, 2, "2026-12-23"));
  assert.ok(hits.some((h) => h.law === "中华人民共和国劳动合同法" && h.article === 45), JSON.stringify(hits));
});

test("存成一份：反查在最前，截长不丢；分得回三段；说理没做成也留得住反查", async () => {
  let saved = "";
  startBrief("sw-1", async () => ({ text: `【逐项说理】\n${"很长的说理。".repeat(1500)}\n【要查的规则】\n合同期满 续延`, sweep: ["1. 甲：前提"], queries: ["孕期 产期"] }), (t) => (saved = t), (q) => q.map((x) => `【库】${x}`));
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(saved.startsWith(`${SWEEP_HEAD}\n1. 甲：前提`));
  const { notes, rules } = splitRules(saved);
  assert.match(rules, /孕期 产期[\s\S]*合同期满 续延/);
  assert.equal(splitSweep(notes).sweep, "1. 甲：前提");
  assert.match(splitSweep(notes).notes, /^【逐项说理】/);
  let only = "";
  startBrief("sw-2", async () => ({ text: "", sweep: ["1. 乙：前提"], queries: [] }), (t) => (only = t));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(only, `${SWEEP_HEAD}\n1. 乙：前提`);
  assert.deepEqual(splitSweep("【逐项说理】\n甲"), { sweep: "", notes: "【逐项说理】\n甲" });
});

test("复核：每一类任务都先对前提反查；没处理的列必须改，指到与它相反的那句", () => {
  const body = withRules(`${SWEEP_HEAD}\n1. 二倍工资：到期时在孕期，合同续延到 2026-05-20。`, ["《劳动合同法》第45条……"]);
  const msg = reviewMessages({ kind: "review", stance: "甲", jurisdiction: "内地", asOf: "2026-12-23", today: "2026-12-23", goal: "审合同", materials: [], docs: [{ filename: "审查意见书.docx", text: "正文" }], diff: [], inventory: [], reply: "", answers: [], laws: [], argumentNotes: body } as never);
  const all = msg.map((m) => m.content).join("\n");
  assert.match(all, /【前提反查】（开工时把材料/);
  assert.doesNotMatch(all, /【说理参考】（开工时/);
  assert.equal(briefPoints(body)[0]!.kind, "premise");
  const docs = [{ filename: "劳动仲裁答辩书.docx", text: "自该日起依法视为双方已订立无固定期限劳动合同。" }, { filename: "提交前核对清单.xlsx", text: "二倍工资：认 24,000 元" }];
  const m = briefCheckMessages({ body, docs, reply: "", orders: [] })!;
  assert.match(m.messages[1]!.content, /（前提）二倍工资/);
  const [i] = parseBriefCheck("1｜没有｜自该日起依法视为双方已订立无固定期限劳动合同｜从 2026-06-21 起算，重算金额", m.points, docs);
  assert.equal(i!.filename, "劳动仲裁答辩书.docx");
  assert.ok(i!.must && i!.judge);
  assert.match(i!.fix, /2026-06-21/);
  assert.deepEqual(parseBriefCheck("1｜有｜无｜无", m.points, docs), []);
});

test("标了待核而库里有的：列出来先查；库里没有的、说的是事实待核的不报", () => {
  const doc = (text: string) => ({ filename: "法律意见书.docx", kind: "docx" as const, paragraphs: [{ where: "二、分析", text }], rows: [] });
  const hit = checkPendingLaws(lawdb, [doc("依据《最高人民法院关于适用〈中华人民共和国公司法〉时间效力的若干规定》第四条（原文待核），该款溯及适用。")] as never);
  assert.equal(hit.length, 1);
  assert.match(hit[0]!.problem, /时间效力/);
  assert.deepEqual(checkPendingLaws(lawdb, [doc("财政部《关于完善股权激励和技术入股有关所得税政策的通知》规定可以递延（条件原文待核）。"), doc("《中华人民共和国公司法》第四十九条规定足额缴纳；评估报告原件待核。"), doc("依照《中华人民共和国公司法》第四十九条承担责任。")] as never), []);
});

test("一句交代管着好几件事：把委托原话和客户的材料一并给，逐件核；只点名一件的不多给", () => {
  const docs = [{ filename: "提交前核对清单.xlsx", text: "一、管辖" }];
  const many = listOrders([{ at: null, text: "站不住的请求和不该列的被告，不要写进起诉状，在提交前核对清单里说明理由。" }] as never);
  const user = (p: Parameters<typeof listCheckMessages>[0]) => listCheckMessages(p)!.map((m) => m.content).join("\n");
  const got = user({ asks: many, docs, goal: "请求：预期利润 60 万元", materials: [{ filename: "07-客户情况说明（内部）.docx", text: "法定代表人也要告" }, { filename: "01-合同.docx", text: "第一条" }] });
  assert.match(got, /预期利润 60 万元/);
  assert.match(got, /法定代表人也要告/);
  assert.doesNotMatch(got, /第一条/);
  assert.match(got, /缺一件的理由就算没写全/);
  const one = listOrders([{ at: null, text: "管辖异议最晚哪天提请在核对清单里提醒我。" }] as never);
  assert.doesNotMatch(user({ asks: one, docs, goal: "请求：预期利润 60 万元" }), /预期利润/);
});

test("要替换进合同的条文里写着“按设备部排产测算的”：点出来", () => {
  const xlsx = { filename: "问题清单.xlsx", kind: "xlsx" as const, paragraphs: [], rows: [{ where: "问题清单第 31 行", columns: ["序号", "条款", "首选修改"], cells: ["31", "附件二", "按现行分时电价测算，自用电量以按设备部排产测算的 210 万度为准。"] }] };
  const word = { filename: "合同审查意见书.docx", kind: "docx" as const, paragraphs: [{ where: "问题1：附件二", text: "首选修改：双方按实际用量结算。" }], rows: [] };
  const got = checkReviewOpinion([word, xlsx] as never, []);
  assert.ok(got.some((x) => /设备部排产/.test(x.problem)), JSON.stringify(got));
});

test("修改轮新写的句子：括号里的分号不断句；内部稿按承办律师来读；法名条号不当引文（第九轮走查）", async () => {
  const { addedSentences } = await import("../src/services/added-check.ts");
  const was = ["举证期限届满日为2027年1月14日，应当在此之前提交维修记录与付款凭证。"];
  const now = ["维修记录、付款凭证与微信原始载体应于2027-01-14前（不当然因仲裁异议顺延；以法院书面通知为准，需延期的在该日前正式申请）提交。另就鉴定问题单独准备一份说明；同时向厂家书面询问焊缝质量的最终结论。"];
  assert.deepEqual(addedSentences(was, now), ["维修记录、付款凭证与微信原始载体应于2027-01-14前（不当然因仲裁异议顺延；以法院书面通知为准，需延期的在该日前正式申请）提交。", "另就鉴定问题单独准备一份说明；", "同时向厂家书面询问焊缝质量的最终结论。"]);
  const { cutSentences } = await import("../src/services/rewrite-check.ts");
  assert.deepEqual(cutSentences("甲方（下称出租人；乙方按约付款。丙方另行通知。"), ["甲方（下称出租人；", "乙方按约付款。", "丙方另行通知。"], "括号一直没合上的照原来切");
  const { counterReadDocs, counterReadMessages } = await import("../src/services/counter-read.ts");
  const memo = { filename: "案情分析备忘录（内部稿）-设备租赁案.docx", text: "先说结论。" };
  assert.equal(counterReadDocs([memo])!.to, "lawyer");
  assert.equal(counterReadDocs([{ ...memo, filename: "法律意见书（内部稿）.docx" }])!.to, "client", "意见书内部稿最终给客户");
  assert.equal(counterReadDocs([{ ...memo, filename: "租金问题备忘录.docx" }])!.to, "client");
  const sys = counterReadMessages({ docs: [memo], materials: [], orders: [], goal: "看看风险", stance: "被告" })!.messages[0]!.content;
  assert.match(sys, /承办这个案子的律师/);
  assert.doesNotMatch(sys, /、内部的话|- 内部的话/);
});
