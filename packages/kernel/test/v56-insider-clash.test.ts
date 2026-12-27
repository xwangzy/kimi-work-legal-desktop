/** 对外文书说反了内部材料里的事（V56 第十轮界面评审 U1）。案情、姓名均为虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { insiderClashMessages, joinInsider, parseInsiderClash } from "../src/services/insider-clash-check.ts";
import { parseInsiderCheck } from "../src/services/insider-facts-check.ts";
import { docFindings } from "../src/executor/doc-reconcile.ts";

const note = { filename: "56-客户情况说明.txt", role: "internal", text: "880-062号机8月下旬坏过，我们派人去换了主轴，前后停了6天，没留维修单。第4台其实是5月29日才送到的，晚了9天。" };
const contract = { filename: "51-设备买卖合同.docx", role: "contract", text: "交货日期为2026年5月20日。" };
const complaint = { filename: "民事起诉状.docx", text: "合同签订后，原告依约向被告交付了4台糊盒机。被告直至2026年11月6日才首次提出上述质量说法，距验收合格已相隔154日。" };

test("有内部材料、文书里又有说满的话才去问；内部材料只给复核，不抄进问题以外的地方", () => {
  const m = insiderClashMessages({ docs: [complaint], materials: [note, contract] })!;
  assert.match(m[1]!.content, /880-062号机8月下旬坏过[\s\S]*才首次提出/);
  assert.doesNotMatch(m[1]!.content, /交货日期为2026年5月20日/, "别的材料不带");
  assert.equal(insiderClashMessages({ docs: [complaint], materials: [contract] }), null, "没有内部材料");
  assert.equal(insiderClashMessages({ docs: [{ filename: "民事起诉状.docx", text: "请求判令被告支付货款50,000元。" }], materials: [note] }), null, "没有说满的话");
  assert.equal(insiderClashMessages({ docs: [{ ...complaint, filename: "提交前核对清单.xlsx" }], materials: [note] }), null, "清单只给律师看");
  assert.ok(insiderClashMessages({ docs: [complaint], materials: [{ ...note, filename: "案情说明（律师口述）.txt", role: "ours" }] }), "律师口述的案情也算");
});

test("两边原句都对得上才算；改法带出内部的事就不给改法；说“删去这一句”的照写", () => {
  const ask = (text: string) => parseInsiderClash(text, [complaint], [note, contract]);
  const [a] = ask("880-062号机8月下旬坏过，我们派人去换了主轴｜民事起诉状.docx｜被告直至2026年11月6日才首次提出上述质量说法｜被告于2026年11月6日提出上述质量说法");
  assert.ok(a!.must && a!.judge && a!.regress, "必须改，助手可以写明理由不改；改完之后还要再查");
  assert.match(a!.fix, /例如“被告于2026年11月6日提出上述质量说法”.*不写进对外文书/);
  assert.match(a!.problem, /《56-客户情况说明》说的相反/);
  const [b] = ask("880-062号机8月下旬坏过，我们派人去换了主轴｜v4-民事起诉状.docx｜被告直至2026年11月6日才首次提出上述质量说法｜原告曾派人去换了主轴，此后被告才提出质量说法");
  assert.doesNotMatch(b!.fix, /主轴/);
  assert.match(b!.fix, /收到材料站得住的范围/);
  assert.match(ask("第4台其实是5月29日才送到的，晚了9天｜民事起诉状｜原告依约向被告交付了4台糊盒机｜删去这一句")[0]!.fix, /^删去这一句/);
  assert.deepEqual(ask("客户说机器从来没坏过，请放心写｜民事起诉状.docx｜被告直至2026年11月6日才首次提出上述质量说法｜删去这一句"), [], "内部材料里没有这句");
  assert.deepEqual(ask("880-062号机8月下旬坏过，我们派人去换了主轴｜民事起诉状.docx｜被告从未提出质量异议｜删去这一句"), [], "文书里没有这句");
  assert.deepEqual(ask("无。"), []);
});

test("“从未收到询问”是说反，不是把来过电话写了出去：不叫人删文书里没有的话；同一句只报一条（第十一轮界面评审 V4）", () => {
  const inner = { filename: "67-客户情况说明.txt", role: "internal", text: "税务那件事，2025年12月税管员就给公司打过电话，问过那45万咨询费发票。DR机是融资租赁的，当时只口头提过。" };
  const letter = { filename: "律师函.docx", text: "签约之前，转让方从未收到税务机关的任何询问。DR机是融资租赁的，当时只口头提过。" };
  const leak = (t: string) => parseInsiderCheck(t, [letter], [inner]);
  const lone = leak("2025年12月税管员就给公司打过电话｜律师函.docx｜转让方从未收到税务机关的任何询问｜对方可指我方虚假陈述");
  assert.equal(lone.length, 1);
  assert.match(lone[0]!.problem, /^正文写着“转让方从未收到税务机关的任何询问”/, "先引文书里真有的那一句");
  const joined = joinInsider(lone, [], [letter]);
  assert.match(joined[0]!.problem, /说的相反/);
  assert.match(joined[0]!.key, /^insider-clash\|/);
  assert.doesNotMatch(joined[0]!.fix, /删掉这一句（这一行）/);
  assert.ok(!("told" in joined[0]!));
  const clash = parseInsiderClash("2025年12月税管员就给公司打过电话｜律师函.docx｜从未收到税务机关的任何询问｜删去这一句", [letter], [inner]);
  assert.equal(joinInsider(lone, clash, [letter]).length, 1, "两道核对说的是同一句，合成一条");
  const real = joinInsider(leak("DR机是融资租赁的，当时只口头提过｜律师函.docx｜DR机是融资租赁的，当时只口头提过｜对方可主张未如实披露"), clash, [letter]);
  assert.equal(real.length, 2);
  assert.match(real[1]!.fix, /删掉这一句/, "真写出去的照旧叫删");
  const basis = docFindings(real, 1).map((f) => f.basis);
  assert.ok(basis.every((b) => /由 AI 判断.*由程序核对过/.test(b) && !/不是模型判断/.test(b)), basis.join("；"));
});
