/** 第九轮律师评审（继承、律师函、商品房、投资协议四案）暴露的通病（D-942～D-944）。名称、数字均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { exhibitCheckMessages, parseExhibitCheck } from "../src/services/exhibit-check.ts";
import { exhibitsDropped } from "../src/executor/doc-reconcile.ts";
import { forLawyer, problemForLawyer } from "../src/services/lawyer-words.ts";
import { briefUseMessages, parseBriefCheck, parseBriefUse } from "../src/services/brief-check.ts";
import { docFindings } from "../src/executor/doc-reconcile.ts";
import { sameFallback } from "../src/services/sheet-check.ts";
import { parseInsiderCheck } from "../src/services/insider-facts-check.ts";

const catalog = { filename: "证据目录-云栖花园.xlsx", text: "1\t交付通知书（2026-08-20）\n2\t竣工验收备案证明\n3\t学历查询记录\n4\t施工日志" };
const material = { filename: "02-交付过程.docx", text: "出卖人发《交付通知书》，要求 8 月 31 日前收房。当时没有竣工验收备案证明，买受人拒收。对方说有施工日志。" };

test("证据目录：我方收到过的、登记机关查得到的照列，只有对方手里的、看不出有没有的才撤下", () => {
  assert.match(exhibitCheckMessages({ docs: [catalog], materials: [material] })![0]!.content, /我方、能查、对方、看不出（四选一）/);
  const got = parseExhibitCheck(
    [
      "只被提到｜交付通知书（2026-08-20）｜出卖人发《交付通知书》｜我方",
      "只被提到｜竣工验收备案证明｜当时没有竣工验收备案证明｜能查",
      "只被提到｜学历查询记录｜核查过学历｜看不出",
      "只被提到｜施工日志｜对方说有施工日志｜对方",
    ].join("\n"),
    [catalog],
    [material],
  );
  const absent = got.find((x) => x.key === "exhibit-absent|all")!;
  const fetch = got.find((x) => x.key === "exhibit-fetch|all")!;
  assert.doesNotMatch(absent.problem, /交付通知书|备案证明/);
  assert.match(absent.problem, /学历查询记录.*施工日志/s);
  assert.match(absent.fix, /“施工日志”在对方手里：.*责令对方提交/);
  assert.match(fetch.problem, /交付通知书.*竣工验收备案证明”（.*到登记机关查）/s);
  assert.match(fetch.fix, /不撤、不改编号/);
});

test("改稿时从证据目录拿掉了哪几份，数得出来；改了名、换了位置的不算", () => {
  const was = "[行1]\t编号\t证据名称\t来源\n[行2]\t1\t商品房买卖合同\t原告\n[行3]\t2\t催交房函（2026-05-12）\t原告\n[行4]\t3\t测绘报告\t原告";
  assert.deepEqual(exhibitsDropped(was, "[行1]\t编号\t证据名称\t来源\n[行2]\t1\t测绘报告\t原告\n[行3]\t2\t《商品房买卖合同》\t原告"), ["催交房函（2026-05-12）"]);
  assert.deepEqual(exhibitsDropped(was, was), []);
});

test("“最终答复里没有写”就是问题本身，给律师看时不拿掉；依据写出开工前记下的原话", () => {
  const p = "该当面答律师和当事人的一件事，最终答复里没有：先以名誉侵权保全证据。不宜按 500 万元申请财产保全。";
  assert.equal(problemForLawyer(p), "答复里漏答了：先以名誉侵权保全证据。不宜按 500 万元申请财产保全。");
  assert.equal(problemForLawyer("第 3 段的日期不对。用 docx.revise 改这一段。"), "第 3 段的日期不对。");
  const points = [{ kind: "answer" as const, text: "发布者不知道是谁，先通知平台、再请求法院责令提供信息" }];
  const [i] = parseBriefCheck("1｜没有｜无｜先通知平台，平台不给信息就起诉平台", points as never, [{ filename: "律师函.docx", text: "正文" }]);
  const [f] = docFindings([i!], 1);
  assert.match(f!.basis, /^开工前记下的是：“发布者不知道是谁/);
  assert.equal(forLawyer(f!.fix), "补进答复：先通知平台，平台不给信息就起诉平台。");
  assert.match(f!.how ?? "", /最终答复/);
});

test("起草前的提醒对成稿时带上律师在提问里定的，多提一项要求的不算漏", () => {
  const body = "【逐项说理】\n1. 要求停止借涉案文章及购买链接导流，不得转移替换链接";
  const m = briefUseMessages({ body, docs: [{ filename: "律师函.docx", text: "请删除三句" }], reply: "", orders: [], answers: ["问：要求删哪些？ 答：只删能证明不实的那几句"] })!;
  assert.match(m.messages[0]!.content, /要多提一项请求或要求，而律师已经定了提哪几项/);
  assert.match(m.messages[1]!.content, /=== 律师在提问里定的 ===\n- 问：要求删哪些/);
  assert.match(parseBriefUse("1｜漏了到期日｜无｜写上到期日", m.points, [{ filename: "律师函.docx", text: "请删除三句" }])[0]!.why ?? "", /购买链接导流/);
});

test("问题清单的退让与首选一字不差，列必须改；退让栏空着、数不同的不列", () => {
  const columns = ["序号", "条款", "首选修改", "可退让"];
  const row = (n: number, a: string, b: string) => ({ where: `问题清单 第 ${n} 行`, cells: [n, "1.2", a, b], columns });
  const doc = (rows: ReturnType<typeof row>[]) => ({ filename: "问题清单.xlsx", kind: "xlsx" as const, rows });
  const text = "补偿金额以投资方已付投资款为基数，单独上限三百万元。";
  assert.equal(sameFallback([doc([row(1, text, text.replace("。", ""))])]).length, 1);
  assert.deepEqual(sameFallback([doc([row(1, text, text.replace("三百", "六百")), row(2, text, "")])]), []);
});

test("没有照写内部的话却露了口风的，列必须改；内部没说要瞒的不列", () => {
  const redline = { filename: "补充协议（修订稿）.docx", text: "第6.3条 本协议不构成排他融资承诺，创始人有权与其他投资方接洽。" };
  const talk = (tail: string) => ({ filename: "03-沟通记录（内部）.docx", text: `另外有家基金也在看我们，估值更高。${tail}`, role: "internal" });
  const line = "另外有家基金也在看我们｜补充协议（修订稿）.docx｜创始人有权与其他投资方接洽｜口风：对方会追问是不是在谈别家";
  const got = parseInsiderCheck(line, [redline], [talk("还没谈定，不能让对方知道。")]);
  assert.equal(got.length, 1);
  assert.match(got[0]!.problem, /这句话会露出口风：对方会追问/);
  assert.match(got[0]!.fix, /把这半句删掉/);
  assert.deepEqual(parseInsiderCheck(line, [redline], [talk("明年再说。")]), []);
});
