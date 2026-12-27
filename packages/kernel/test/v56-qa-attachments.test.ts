// V56（D-500）：问答附件——本机读字、核对当事人与在册材料，命中就不收；只发换过代号的文字，留在这个问答里供追问。
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { makeKernel } from "./helpers.ts";
import { QaChatService } from "../src/services/qa-chat.ts";

const k = await makeKernel({}, "qa-att-firm");
after(() => k.kernel.close());
const TID = "ten_qa-att-firm";
const UID = "usr_qa-att-firm_test-lawyer";
const dir = mkdtempSync(join(tmpdir(), "kwl-qa-att-"));
const file = (name: string, text: string) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return { path: p, filename: name };
};
const service = (partiesIn: (mid: string, t: string) => string[], asked: any[]) =>
  new QaChatService({ db: k.kernel.db, tokens: { partiesIn } as any, readPdf: async () => ({ text: "", unreadablePages: 3 }), ask: async (i) => (asked.push(i.messages), "好的") });

test("附件文字随问题发出：手机号换成代号；追问时还带着；界面只拿到名字与字数", async () => {
  const asked: any[] = [];
  const qa = service(() => [], asked);
  const s = await qa.attachments.stage(file("办法.txt", "第一条 咨询电话13800138000。"), TID, UID);
  const r = await qa.send({ text: "这份办法第一条写了什么？", stageIds: [s.stage_id] }, TID, UID);
  const sent = asked[0].at(-1).content as string;
  assert.match(sent, /【附件 1：办法\.txt】\n第一条/);
  assert.ok(!sent.includes("13800138000") && /〔电话·/.test(sent));
  assert.deepEqual(r.messages[0]!.attachments, [{ name: "办法.txt", chars: s.chars }]);
  assert.equal(r.messages[0]!.text, "这份办法第一条写了什么？");
  const raw = k.kernel.db.get<{ attachments: string }>(`SELECT attachments FROM qa_messages WHERE conversation_id = ? AND seq = 1`, [r.conversation_id])!.attachments;
  assert.ok(!raw.includes("13800138000"), "本机存的也是换过代号的");
  await qa.send({ conversationId: r.conversation_id, text: "第二条呢？" }, TID, UID);
  assert.ok(asked[1].some((m: any) => m.content.includes("【附件 1：办法.txt】")), "追问仍带着附件");
  // 用过的暂存编号不能再用；别人的也不能用
  await assert.rejects(qa.send({ text: "再问", stageIds: [s.stage_id] }, TID, UID), /已过期/);
  const other = await qa.attachments.stage(file("b.txt", "公开资料"), TID, UID);
  await assert.rejects(qa.send({ text: "偷看", stageIds: [other.stage_id] }, TID, "usr_someone"), /已过期/);
  assert.equal(asked.length, 2);
});

test("案件材料不收：正文或文件名出现当事人、内容与在册材料相同；图片与读不出字的也不收", async () => {
  const asked: any[] = [];
  const { matter } = await k.inv("matters.create", { title: "附件测试事项", stance: "受让方", consent_status: "not_required" });
  const mid = matter.matter_id;
  const qa = service((id, t) => (id === mid && t.includes("晨光机电") ? ["晨光机电"] : []), asked);
  const blocked = (e: any) => e.code === "qa_blocked" && e.detail.matters[0].matter_id === mid;
  await assert.rejects(qa.attachments.stage(file("c.txt", "甲方：晨光机电"), TID, UID), blocked);
  await assert.rejects(qa.attachments.stage(file("晨光机电合同.txt", "甲方"), TID, UID), blocked);
  await k.inv("materials.import", { matter_id: mid, data_base64: Buffer.from("在册材料正文").toString("base64"), filename: "x.txt", mime: "text/plain" });
  await assert.rejects(qa.attachments.stage(file("改了名.txt", "在册材料正文"), TID, UID), blocked);
  await assert.rejects(qa.attachments.stage(file("d.png", "x"), TID, UID), (e: any) => e.detail.reason === "type");
  await assert.rejects(qa.attachments.stage(file("e.pdf", "x"), TID, UID), (e: any) => e.detail.reason === "no_text");
  assert.equal(asked.length, 0);
});

test("暂存之后才有的当事人：发出前再核对一遍，不发", async () => {
  const asked: any[] = [];
  let known = false;
  const qa = service((_id, t) => (known && t.includes("星河贸易") ? ["星河贸易"] : []), asked);
  const s = await qa.attachments.stage(file("f.txt", "星河贸易的章程"), TID, UID);
  known = true;
  const r = await qa.send({ text: "这份章程有什么问题？", stageIds: [s.stage_id] }, TID, UID);
  assert.equal(r.blocked?.reason, "matter_party");
  assert.equal(asked.length, 0);
});

test("材料另存、节选后仍认得出；公开文件碰巧有几句相同的照收", async () => {
  const { matter } = await k.inv("matters.create", { title: "压力机采购事项", stance: "受让方", consent_status: "not_required" });
  const body = "第一条 供方应于三十日内交付十二台压力机，单价八十六万元。\n第二条 合同总价一千零三十二万元，逾期每日按万分之五计算违约金。\n第三条 验收以试运行七十二小时无故障为准。\n第四条 质保期自验收合格之日起二十四个月。";
  await k.inv("materials.import", { matter_id: matter.matter_id, data_base64: Buffer.from(body).toString("base64"), filename: "合同.txt", mime: "text/plain" });
  const qa = service(() => [], []);
  const same = (e: any) => e.code === "qa_blocked" && e.detail.matters[0].matter_id === matter.matter_id;
  await assert.rejects(qa.attachments.stage(file("另存.txt", `${body}\n`), TID, UID), same);
  await assert.rejects(qa.attachments.stage(file("节选.txt", body.split("\n").slice(1, 3).join("  ").replace(/，/g, ",")), TID, UID), same);
  const ok = await qa.attachments.stage(file("行业通知.txt", `关于规范压力机采购的通知。各单位应当先行比价并留存比价记录。采购结果应当公示不少于五个工作日。质保期自验收合格之日起二十四个月。`), TID, UID);
  assert.ok(ok.stage_id);
});

test("一个问答里附件有总量上限；每人暂存有份数上限；空会话启动时清掉", async () => {
  const asked: any[] = [];
  const qa = service(() => [], asked);
  const big = (n: number) => Array.from({ length: 3500 }, (_, i) => `资料${n}第${i}段说明文字若干`).join("。").slice(0, 50_000);
  const up = async (n: number) => (await qa.attachments.stage(file(`大${n}.txt`, big(n)), TID, UID)).stage_id;
  const r = await qa.send({ text: "看看", stageIds: [await up(1), await up(2)] }, TID, UID);
  await assert.rejects(qa.send({ conversationId: r.conversation_id, text: "再加一份", stageIds: [await up(3)] }, TID, UID), /超过 12 万字/);
  assert.equal(asked.length, 1);
  const first = (await qa.attachments.stage(file("s.txt", "公开资料一份"), TID, UID)).stage_id;
  for (let i = 0; i < 20; i++) await qa.attachments.stage(file(`s${i}.txt`, `公开资料第${i}份`), TID, UID);
  await assert.rejects(qa.send({ text: "最早的", stageIds: [first] }, TID, UID), /已过期/);
  k.kernel.db.run(`INSERT INTO qa_conversations (conversation_id, tenant_id, user_id, title, token_key_b64) VALUES ('qac_empty', ?, ?, '改方法', 'eA==')`, [TID, UID]);
  assert.ok(!qa.list(TID, UID).some((c) => c.conversation_id === "qac_empty"));
  service(() => [], []);
  assert.equal(k.kernel.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM qa_conversations WHERE conversation_id = 'qac_empty'`)!.n, 0);
});

test("附的时候没问题、后来成了案件材料（或提到的人成了当事人）：追问不再发，指到那个事项（D-525）", async () => {
  const asked: any[] = [];
  let party = "";
  let mid = "";
  const qa = service((id, t) => (party && id === mid && t.includes(party) ? [party] : []), asked);
  const body = "公司注册资本一千万元，由三名股东按各自认缴的比例出资。股东会由全体股东组成，每年召开一次定期会议。";
  const s = await qa.attachments.stage(file("章程.txt", body), TID, UID);
  const first = await qa.send({ text: "这份章程有什么问题？", stageIds: [s.stage_id] }, TID, UID);
  const other = await qa.send({ text: "启明纺织这类公司怎么算增值税？" }, TID, UID);
  assert.equal(asked.length, 2);
  // 随后接了案子，文件入了卷
  mid = (await k.inv("matters.create", { title: "章程争议（虚构）", stance: "受让方", consent_status: "not_required" })).matter.matter_id;
  await k.inv("materials.import", { matter_id: mid, data_base64: Buffer.from(`${body}\n第三条另行约定。`).toString("base64"), filename: "公司章程.txt", mime: "text/plain" });
  const r = await qa.send({ conversationId: first.conversation_id, text: "第二条呢？" }, TID, UID);
  assert.match(r.blocked!.message, /前面附的“章程\.txt”现在和你的事项有关/);
  assert.equal(r.blocked!.matters![0]!.matter_id, mid);
  assert.equal(r.messages.length, 2, "这一问没有写进去");
  // 前面问过的人成了当事人
  assert.equal((await qa.send({ conversationId: other.conversation_id, text: "小规模纳税人呢？" }, TID, UID)).blocked, undefined);
  party = "启明纺织";
  assert.match((await qa.send({ conversationId: other.conversation_id, text: "再说细一点" }, TID, UID)).blocked!.message, /前面问过的内容/);
  assert.equal(asked.length, 3);
});
