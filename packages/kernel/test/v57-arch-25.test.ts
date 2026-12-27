/**
 * V57 架构第二十五轮：
 * M1 目录里没有的证据，被下面别的行写着的“向谁调取”带着放过（真表每行开头是“［第 N 行］”“［表格行］”，用真的 Excel、Word 读回来测）；
 * M2 补改时带去的建议，助手没改也没提，答复仍写“助手都改过了”；
 * M3 改法还叫改别处的，只改了引的那一处就归掉；同一段别处本来就有的数、换个说法留着的删句，不算照改。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { parseExhibitCheck } from "../src/services/exhibit-check.ts";
import { reportText, workbookText } from "../src/services/independent-review.ts";
import { saidDone, splitHandling } from "../src/services/reply-handling.ts";
import { fixCheck } from "../src/services/review-items.ts";
import { isToSign } from "../src/services/outbound.ts";
import { datedElsewhere } from "../src/services/added-check.ts";

const HEAD = ["编号", "证据名称", "来源", "要证明的事", "备注"];
type Row = [string, string, string, string, string];
const GONE: Row = ["证据2", "现场录像", "原告", "货物一直由被告保管，原告有权申请法院责令其返还", ""];
const POLICY: Row = ["证据3", "商业三者险保单", "对方", "保险限额", "原件在保险公司，向保险公司调取"];
const xlsx = (rows: Row[]): string => workbookText(Buffer.from(createXlsx([{ name: "证据目录", rows: [HEAD, ...rows] }])));
const docx = (rows: Row[]): string => reportText(Buffer.from(createDocx("证据目录", [{ heading: "证据目录", paragraphs: [], table: { columns: HEAD, rows } }])));
const keys = (text: string, name = "现场录像", more: { list?: string; again?: boolean } = {}): string => {
  const docs = [{ filename: "民事起诉状.docx", text: "见证据2。" }, { filename: "证据目录.xlsx", text }, ...(more.list ? [{ filename: "提交前核对清单.docx", text: more.list }] : [])];
  const r = parseExhibitCheck(`有｜身份证｜身份证.jpg\n没有｜${name}｜无`, docs, [{ filename: "身份证.jpg", text: "身份证" }], more.again ? { before: "身份证", told: `“${name}”（案卷里没有）` } : null);
  return r.map((i) => i.key.split("|")[0]!).filter((k) => /absent|fetch/.test(k)).join(",");
};

test("M1：只看这一份自己那一行、写来源和备注的那几格", () => {
  const ID: Row = ["证据1", "身份证", "原告", "身份", ""];
  const more: Row[] = [["证据4", "收据", "原告", "付款", ""], ["证据5", "催款函", "原告", "催款", ""], ["证据6", "出库单", "被告", "送货", "原件由被告持有，申请法院责令提交"]];
  for (const make of [xlsx, docx]) {
    assert.equal(keys(make([ID, GONE, POLICY])), "exhibit-absent", "下一行写着向保险公司调取，不是这一份");
    assert.equal(keys(make([ID, GONE, ...more])), "exhibit-absent", "隔着几行的也不算");
    assert.equal(keys(make([ID, POLICY, GONE])), "exhibit-absent", "上一行的也不算");
    assert.equal(keys(make([ID, ["证据2", "现场录像", "商场", "送货", "向商场物业公司调取"], more[0]!])), "exhibit-fetch", "自己这一行写明了的，照列");
    assert.equal(keys(make([ID, ["证据2", "现场录像、商业三者险保单", "原告", "送货", "保单原件在保险公司，向保险公司调取"]])), "exhibit-absent", "一格两份，说的是另一份");
    assert.equal(keys(make([ID, ["证据2", "现场录像", "原告", "送货", "向商场物业公司调取未果，录像已经覆盖"]])), "exhibit-absent", "写明取不到的不算");
  }
});

test("M1：手写的目录、清单按编号分开；没有编号的只看自己这一段", () => {
  const P = "商业险保单 原件在保险公司，向保险公司调取";
  for (const t of [`证据二 现场录像\n证据三 ${P}`, `（二）现场录像\n（三）${P}`, `2-1 | 现场录像 | \n2-2 | 商业险保单 | 原件在保险公司，向保险公司调取`, `现场录像\n证明送货\n${P}`]) assert.equal(keys(t), "exhibit-absent", t);
  assert.equal(keys("1\n身份证\n2\n现场录像\n证明送货\n原件由被告二持有，申请法院责令提交\n3\n收据"), "exhibit-fetch", "一格一行、有编号的，看到下一个编号为止");
  const cat = "1 | 身份证 | 身份\n2 | 现场录像 | 送货经过";
  assert.equal(keys(cat, "现场录像", { again: true, list: "现场录像：案卷里没有见过，建议撤下。\n货款流水尚未取得，向开户银行调取。" }), "exhibit-absent");
  assert.equal(keys(cat, "现场录像", { again: true, list: "现场录像：向商场物业公司调取，10月20日前。" }), "exhibit-fetch");
});

const nos = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const reply = (items: string[], seen: Parameters<typeof splitHandling>[1]): string => splitHandling(`结论。\n\n## 独立复核处理情况\n${items.join("\n")}`, seen).reply.split("\n").find((l) => l.includes("独立复核"))!;
const SEEN = { asked: nos(1, 3), settled: nos(1, 3), open: [], unknown: [], total: 6, listed: nos(1, 6) };

test("M2：补改带去的几条，没人核、助手没说明的写明没说明；说留给客户的照原话写；说改了的算改了", () => {
  const did = (a: number, b: number): string[] => nos(a, b).map((n) => `- ${n}｜已改：补了依据`);
  const silent = reply(did(1, 3), SEEN);
  assert.match(silent, /改了 3 条；第 4、5、6 条助手没有说明怎么处理/);
  assert.doesNotMatch(silent, /都改过了/);
  assert.match(reply([...did(1, 5), "- 6｜留给客户拿主意：没有动合同"], SEEN), /改了 5 条；第 6 条，留给客户拿主意/);
  assert.match(reply(did(1, 6), SEEN), /提了 6 条意见（其中 3 条是改稿以后系统补列的，见那份文件），助手都改过了/);
  assert.match(reply(did(1, 3), { ...SEEN, settled: nos(1, 6) }), /助手都改过了/, "回看核过、说改好了的，助手没写也算");
});

test("改没改看两截：头几个字像改了、后半句说没动的，不算改了一部分", () => {
  const did = (x: string): boolean => saidDone(`## 独立复核处理情况\n- 9｜${x}`).has(9);
  for (const x of ["已改：补了一句", "已按意见修改，金额改成126,800元", "删去了这一句"]) assert.ok(did(x), x);
  for (const x of ["已处理：保留原来的写法", "建议加一句，不采纳", "修改无必要：条文没有错", "改动会与合同相反，故不改", "处理意见：保留"]) assert.ok(!did(x), x);
});

const at = (before: string, after: string) => [{ before, after }];
test("M3：改法还叫改别处、还叫写清理由的，这一处对了也不归；只叫改这一处的照归", () => {
  const Q = "判令被告支付货款128,600元", OK = at(`${Q}。`, "判令被告支付货款126,800元。");
  assert.equal(fixCheck("改成“126,800元”", Q, OK), "done");
  for (const f of ["全文统一改成“126,800元”", "改成“126,800元”，事实部分第二段一并改正", "改成“126,800元”，第3段的合计同步调整", "改成“126,800元”，并说明与对账单差额的原因"]) assert.equal(fixCheck(f, Q, OK), "more", f);
  assert.equal(fixCheck("全文统一改成“126,800元”", Q, at(`${Q}。`, "判令被告支付货款128,000元。")), "off", "这一处就没改对");
});

test("M3：同一段别处本来就有的数和词、意思写反的、换个说法留着的删句，都不算照改", () => {
  const off: [string, string, string, string][] = [
    ["违约金比例改成30%", "违约金按20%计算", "首付款为合同价的30%，违约金按20%计算。", "首付款为合同价的30%，违约金按25%计算。"],
    ["金额改成“126,800元”", "起诉金额为128,600元", "对账单载明126,800元，起诉金额为128,600元。", "对账单载明126,800元，起诉金额为128,000元。"],
    ["把“应当”改成“可以”", "甲方应当解除合同", "甲方应当解除合同，双方也可以协商。", "甲方应当依约解除合同，双方也可以协商。"],
    ["把“应当”改成“可以”", "甲方应当解除合同", "甲方应当解除合同。", "甲方不可以解除合同。"],
    ["改成“原告有权解除合同”", "被告有权解除合同", "被告有权解除合同。", "被告无权解除合同，原告有权催告。"],
    ["删去这一句", "对方已经承认收到全部货物", "对方已经承认收到全部货物。", "对方对收到全部货物没有异议。"],
    ["删去“被告已经承认”", "被告已经承认欠款属实", "被告已经承认欠款属实。", "被告已承认欠款属实。"],
    ["改成“126.8万元”", "货款128.6万元", "货款128.6万元。", "货款126.8元。"],
  ];
  for (const [fix, q, b, a] of off) assert.equal(fixCheck(fix, q, at(b, a)), "off", `${fix} → ${a}`);
  const done: [string, string, string, string][] = [
    ["改成“十五日”", "三十日内付款", "三十日内付款。", "15日内付款。"],
    ["补上“逾期按日万分之五支付违约金”", "被告应于十日内付款", "被告应于十日内付款。", "被告应于十日内付款，逾期按日万分之五支付违约金。"],
    ["删去“全部”", "被告承认全部欠款", "被告承认全部欠款。", "被告承认欠款。"],
    ["删去这一句", "对方已经承认收到全部货物", "对方已经承认收到全部货物。货款未付。", "货款未付。"],
    ["把“被告一”改成“被告二”", "由被告一承担保证责任", "由被告一承担保证责任。", "由被告二承担保证责任。"],
  ];
  for (const [fix, q, b, a] of done) assert.equal(fixCheck(fix, q, at(b, a)), "done", `${fix} → ${a}`);
  // 对照前后两版时，换了说法的那一句有时记成“删一段、加一段”
  assert.equal(fixCheck("删去这一句", "对方已经承认收到全部货物", [{ before: "对方已经承认收到全部货物。", after: "" }, { before: "", after: "对方对收到全部货物没有异议。" }]), "off");
});

test("哪些算要签的；说到时间先后的新句子，附上另外几份文件", () => {
  for (const f of ["房屋租赁合同（修订稿）.docx", "劳动合同书.docx", "保密协议v2.docx", "承诺函.docx", "担保书.docx", "借条.docx", "股东会决议.docx"]) assert.ok(isToSign(f), f);
  for (const f of ["形象授权合同-风险提示.docx", "借款合同 签字前要办的事.docx", "解除合同通知书.docx", "合同谈判底线.docx", "合同审查意见书.docx"]) assert.ok(!isToSign(f), f);
  const docs = [{ filename: "合同.docx", text: "x" }, { filename: "给客户的说明.docx", text: "1月5日交商标文件，不交齐不签。" }];
  for (const t of ["乙方交齐商标文件后，双方再签字。", "尾款付清后七日发货。", "乙方应在春节前交付首批样品。", "先开模，再付第二笔款。"]) assert.equal(datedElsewhere([{ filename: "合同.docx", text: t }], docs).length, 1, t);
  assert.equal(datedElsewhere([{ filename: "合同.docx", text: "本合同一式两份，双方各执一份。" }], docs).length, 0);
});
