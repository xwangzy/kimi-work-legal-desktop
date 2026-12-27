/** 第十六轮律师评审：真问题排在放不下里、没到手的证据被叫撤、答复的条数差一条、几份文件的日子打架、起草说明没写不能外发。 */
import test from "node:test";
import assert from "node:assert/strict";
import { extractParagraphs } from "@zr-legal/docx-engine";
import { absorbSame, leftoverOf, type DocIssue } from "../src/executor/doc-reconcile.ts";
import { addedCheckMessages, datedElsewhere } from "../src/services/added-check.ts";
import { EXHIBIT_ABSENT, parseExhibitCheck } from "../src/services/exhibit-check.ts";
import { followUpSection, patchUpPrompt, type ReviewFinding } from "../src/services/independent-review.ts";
import { topicsOf } from "../src/services/must-check.ts";
import { saidDone, splitHandling } from "../src/services/reply-handling.ts";
import { docxRenderReport, OURS_ONLY } from "../src/tools/tools/docx.ts";
import { isToSign } from "../src/services/outbound.ts";

const suit = { filename: "民事起诉状.docx", text: "被告二在商业三者险限额内赔偿（证据3）。" };
const mats = [{ filename: "01-事故与伤情.docx", text: "交强险投在某财险中心支公司，且在保险期内。" }, { filename: "身份证.jpg", text: "身份证" }];
const keysOf = (catalog: string, answer: string, list = "", seen: Parameters<typeof parseExhibitCheck>[3] = null): string[] =>
  parseExhibitCheck(`有｜身份证｜身份证.jpg\n${answer}`, [suit, { filename: "证据目录.xlsx", text: catalog }, ...(list ? [{ filename: "提交前核对清单.xlsx", text: list }] : [])], mats, seen).map((i) => i.key.split("|")[0]!).filter((k) => /absent|fetch/.test(k));

test("没到手的证据：目录写明在谁手里、怎么取的照列；只写“待补”、别的行写的、说案情的都不算", () => {
  const asked = "没有｜商业三者险保单｜无";
  const row = (note: string): string => `序号 | 证据名称 | 证明目的 | 备注\n1 | 身份证 | 证明身份 | \n2 | 商业三者险保单 | 证明保险限额 | ${note}\n3 | 收据 | 证明付款 | `;
  for (const note of ["原件由被告二持有，申请法院责令提交", "还没拿到，向保险公司索取", "向某财险中心支公司调取", "待补，立案后申请法院责令被告提交", "原件在被告公司处"]) assert.deepEqual(keysOf(row(note), asked), ["exhibit-fetch"], note);
  for (const note of ["", "待补", "原件待补", "复印件", "已核对"]) assert.deepEqual(keysOf(row(note), asked), ["exhibit-absent"], note);
  // 证明目的说的是案情
  assert.deepEqual(keysOf("1 | 身份证 | 证明身份\n2 | 商业三者险保单 | 证明车辆在被告处保管，原告到医院开具诊断", asked), ["exhibit-absent"]);
  // 写在别的一行上
  assert.deepEqual(keysOf("1 | 身份证 | 原件由被告持有，申请法院责令提交\n2 | 商业三者险保单 | 证明保险限额", asked), ["exhibit-absent"]);
  // Word 目录一格一行
  assert.deepEqual(keysOf("1\n身份证\n证明身份\n2\n商业三者险保单\n证明保险限额\n原件由被告二持有，申请法院责令提交\n3\n收据", asked), ["exhibit-fetch"]);
  assert.deepEqual(keysOf("1\n身份证\n2\n商业三者险保单\n证明保险限额\n3\n收据\n向银行调取", asked), ["exhibit-absent"]);
});

test("改过一轮以后，清单里逐份写明向谁要的，不再叫撤；第一次复核仍叫写进目录", () => {
  const catalog = "1 | 身份证 | 证明身份\n2 | 商业三者险保单 | 证明保险限额";
  const list = "33 | 商业三者险保单：案卷里没有见过 | 向保险公司调取，或者申请法院责令提交";
  const asked = "没有｜商业三者险保单｜无";
  assert.deepEqual(keysOf(catalog, asked, list), ["exhibit-absent"]);
  assert.deepEqual(keysOf(catalog, asked, list, { before: "身份证", told: "“商业三者险保单”（案卷里没有）" }), ["exhibit-fetch"]);
  const [issue] = parseExhibitCheck(`有｜身份证｜身份证.jpg\n${asked}`, [suit, { filename: "证据目录.xlsx", text: catalog }], mats).filter((i) => i.key === EXHIBIT_ABSENT);
  assert.match(issue!.fix, /二选一[\s\S]*备注栏写明原件在谁手里[\s\S]*从证据目录里撤下/);
});

const F = (no: number, more: Partial<ReviewFinding> = {}): ReviewFinding => ({ no, where: `《合同.docx》第${no}条`, problem: `问题${no}`, basis: "依据", fix: "改法", must: false, ...more });

test("放不下的：复核人自己提的先带，系统提示跟在后面；补改的提示写明是上次没轮到的", () => {
  const dropped = [F(1), F(2), ...Array.from({ length: 12 }, (_, i) => F(10 + i, { must: true, hint_key: `brief-use|${i}` })), F(30, { must: true, machine_key: "eq|1" })];
  const got = leftoverOf(dropped);
  assert.deepEqual(got.map((f) => f.no), [1, 2, 10, 11, 12, 13, 14, 15, 16, 17]);
  const p = patchUpPrompt("draft", [F(3, { must: true }), got[0]!], "");
  assert.match(p, /标着“上次没轮到”的/);
  assert.match(p, /【1】上次没轮到｜/);
  assert.doesNotMatch(p, /【3】上次没轮到/);
  assert.match(p, /哪天办、几日内办、谁先谁后/);
  assert.doesNotMatch(patchUpPrompt("draft", [F(3, { must: true })], ""), /没轮到/);
});

const issue = (key: string, text: string, more: Partial<DocIssue> = {}): DocIssue => ({ key, filename: "形象授权合同.docx", where: "正文", text, problem: `这句话读不通：“${text}”。前后不一`, fix: "改成一致", must: true, judge: true, ...more });

test("两道核对点到同一句：并进复核人那一条；句子不同、文件不同、复核人只是建议的不并", () => {
  const said = "乙方不享有第13.2条清仓期，应于合同解除后30日内停止销售";
  const own = [F(4, { must: true, where: "形象授权合同.docx第13.4条", basis: `第13.4条：“${said}”` }), F(5, { where: "形象授权合同.docx第2条", problem: "“授权期限自2027年2月1日起算两年”与附件不同" })];
  const same = issue("counter|a", `${said}。`);
  const other = issue("counter|b", "乙方应当在每个自然季度结束后十五日内提交报表");
  const elsewhere = issue("counter|c", said, { filename: "给客户的说明.docx" });
  const light = issue("counter|d", "授权期限自2027年2月1日起算两年");
  const r = absorbSame(own, [same, other, elsewhere, light]);
  assert.deepEqual(r.issues.map((i) => i.key), ["counter|b", "counter|c", "counter|d"]);
  assert.equal(r.reviewer[0]!.also_key, "counter|a");
  assert.match(r.reviewer[0]!.problem, /另一道核对也点到这句/);
  assert.match(r.reviewer[0]!.fix, /两件事都要处理：一、改法；二、改成一致/);
  // 依据里引的是材料原话，碰巧一样的不并（架构第二十五轮）
  assert.equal(absorbSame([F(6, { must: true, where: "形象授权合同.docx第13.4条", basis: `条款清单：“${said}”` })], [same]).issues.length, 1);
  assert.equal(own[0]!.also_key, undefined, "不改传进来的那份");
  // 系统判得出对错的、没核成的不并
  assert.equal(absorbSame(own, [issue("eq|1", said, { judge: false })]).issues.length, 1);
  assert.equal(absorbSame(own, [issue("counter-unchecked", said)]).issues.length, 1);
});

test("答复里的条数：助手接着编的“改稿时少了的那几句”不算一条意见（真实两件：15 条实为 16，19 条实为 20）", () => {
  const nos = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  // 交通事故那件：22 条意见，第 6 条没改好，5、9、14、17、18 未改，其余已改，23 是接着编的
  const not = new Set([5, 6, 9, 14, 17, 18]);
  const road = `结论。\n\n## 独立复核处理情况\n${nos(1, 23).map((n) => `- ${n}｜**${n === 23 ? "未加回" : not.has(n) ? "未改" : "已改"}**：说明`).join("\n")}`;
  const asked = nos(1, 15);
  const r = splitHandling(road, { asked, open: [6], settled: nos(1, 22).filter((n) => n !== 6), total: 22, listed: nos(1, 22) });
  assert.match(r.reply, /提了 22 条意见（其中 7 条是改稿以后系统补列的，见那份文件），改了 16 条；第 6 条核对下来还没改好；第 5 条/);
  assert.doesNotMatch(r.reply, /第 23 条/);
  assert.ok(r.items.some((x) => /^- 改稿时少了的那几句｜未加回/.test(x)) && !r.items.some((x) => /23/.test(x)));
  // 形象授权那件：21 条，只有第 20 条未改，22 是接着编的
  const lic = `结论。\n\n## 独立复核处理情况\n${nos(1, 22).map((n) => `- ${n}｜${n === 22 ? "不加回" : n === 20 ? "未改" : "已改"}：说明`).join("\n")}`;
  const l = splitHandling(lic, { asked, settled: nos(1, 21), total: 21, listed: nos(1, 21) });
  assert.match(l.reply, /提了 21 条意见（其中 6 条[^）]*），改了 20 条；第 20 条，未改/);
  // 没有记录条号的（旧任务）照原来的数
  assert.match(splitHandling(lic, { asked, settled: nos(1, 21), total: 21 }).reply, /第 22 条，不加回/);
});

test("回看说“不照改有道理”、助手又改了一部分的，写成改了一部分；一个字没改的仍写未改", () => {
  const done = saidDone("## 独立复核处理情况\n- 9｜已改：补了一句核实催告\n- 20｜未改：与授权期限相反\n- 21｜暂未改，等律师定");
  assert.deepEqual([...done], [9]);
  const t = followUpSection([{ no: 9, verdict: "justified", note: "a" }, { no: 20, verdict: "justified", note: "b" }], done);
  assert.match(t, /\| 9 \| 改了一部分，其余不改的理由成立 \|/);
  assert.match(t, /\| 20 \| 未改，理由成立 \|/);
});

test("改稿新写的期限，和另外几份文件一起核；合同改稿也核", () => {
  const added = [{ filename: "形象授权合同.docx", text: "10.3 乙方应于本合同生效后5个工作日内，将商标转让申请文件提交甲方。" }, { filename: "形象授权合同.docx", text: "甲方保留署名的权利。" }];
  const docs = [
    { filename: "形象授权合同.docx", text: added.map((a) => a.text).join("\n") },
    { filename: "给客户的说明.docx", text: "先说结论：可以签，价钱和范围都谈得不错。\n2027-01-05（周二）\n签合同、收第一笔钱，对方提交商标撤回或转让文件\n合同、图样册\n1月10日开模，模具费由对方出，做坏了也由对方承担。\n钱怎么付另见合同。" },
    { filename: "独立复核意见.md", text: "乙方应于生效后5个工作日内将商标转让申请文件提交甲方" },
  ];
  assert.deepEqual(datedElsewhere(added, docs).map((d) => d.filename), ["给客户的说明.docx"]);
  const m = addedCheckMessages({ added, docs, orders: [], stance: "授权方" })!;
  assert.match(m[1]!.content, /另外几份文件（最新版，只拿来对日子、先后和条件） ===\n--- 《给客户的说明\.docx》 ---\n先说结论[\s\S]*2027-01-05（周二）\n签合同/);
  assert.match(m[0]!.content, /看同一件事两份写得一样吗/);
  assert.doesNotMatch(m[0]!.content, /这是给律师和客户看的内部文件/, "合同要给对方看");
  // 没有写日子的句子，不附
  assert.doesNotMatch(addedCheckMessages({ added: [added[1]!], docs, orders: [], stance: "" })![0]!.content, /另外几份/);
  assert.deepEqual(["形象授权合同.docx", "房屋租赁合同.docx", "合同审查意见书.docx", "起草说明与待定事项-授权合同.docx", "合同条款对照表.docx", "民事起诉状.docx"].map(isToSign), [true, true, false, false, false, false]);
});

test("起草说明标题下写明不要发给对方；合同、起诉状不加；自己写过的不重复", () => {
  const got: Buffer[] = [];
  const blobs = { put: (b: Buffer) => (got.push(b), { sha256: "x", storage_uri: "y" }) } as never;
  const words = (title: string, first = "依据的材料：条款清单。"): string[] => {
    docxRenderReport(blobs, { title, sections: [{ heading: "一、起草依据与立场", paragraphs: [first] }] });
    return extractParagraphs(got.at(-1)!).map((p) => p.text);
  };
  const w = words("起草说明与待定事项-形象授权合同");
  assert.ok(w.indexOf(OURS_ONLY) > 0 && w.indexOf(OURS_ONLY) < w.findIndex((x) => /起草依据/.test(x)), w.join("／"));
  for (const t of ["形象授权合同", "民事起诉状", "合同审查意见书", "给客户的说明"]) assert.ok(!words(t).includes(OURS_ONLY), t);
  assert.ok(!words("起草说明与待定事项", "本件只给本所律师看，不要发给对方。").includes(OURS_ONLY));
});

test("作品、形象授权给别人做产品：必查里有职务作品与隐瞒的后果；买设备、写软件的合同不给", () => {
  const ids = (goal: string, text = ""): string[] => topicsOf(goal, text ? [{ filename: "01.docx", text }] : []).map((t) => t.id);
  assert.ok(ids("帮我起草一份形象授权合同，对方要做文具，每年保底授权费二十万元").includes("license-out"));
  assert.ok(!ids("起草一份设备采购合同", "买方逾期付款的，按日万分之五支付违约金").includes("license-out"));
  assert.ok(!ids("审一下这份软件开发合同", "源代码归甲方，乙方交付后三十日内验收").includes("license-out"));
});
