/** V57 律师评审：函件落款、“此致”、没有编号的小标题、落款不单独成页。例子全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDocx, readZipText } from "../src/index.ts";
import { blocksToBodyXml } from "../src/house-style.ts";

interface P { text: string; style: string; right: boolean; keep: boolean; xml: string }
function paras(docx: Buffer): P[] {
  const x = readZipText(docx, "word/document.xml") ?? "";
  return (x.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map((xml) => ({ xml, text: xml.replace(/<[^>]+>/g, ""), style: /<w:pStyle w:val="([^"]+)"/.exec(xml)?.[1] ?? "", right: /KwlRight|<w:jc w:val="right"/.test(xml), keep: /<w:keepNext\/>/.test(xml) }));
}
const letter = (tail: string[]): P[] => paras(createDocx("回函", [{ heading: "", paragraphs: ["致：云州墨石图片有限公司", "贵司来函收悉，现就有关事项答复如下，请贵司在收到本函后十日内提供权属证明材料。", ...tail] }]));
const of = (ps: P[], re: RegExp): P => ps.find((p) => re.test(p.text)) ?? assert.fail(`没有 ${re}：${ps.map((p) => p.text).join("｜")}`);

test("函件落款：日子空着的日期照样认；单位、日期靠右；联系方式挪到落款前；“致：”顶格；最后一段正文跟着落款走", () => {
  for (const date of ["2026年12月【待填】日", "2026年12月　　日", "　　年　月　日", "2026年12月24日"]) {
    const ps = letter(["本公司保留全部权利。", "云州鹿溪茶业有限公司（盖章）", date, "联系人：【待填】　联系电话：【待填】"]);
    const order = ps.map((p) => p.text);
    assert.ok(order.findIndex((t) => t.startsWith("联系人")) < order.findIndex((t) => t.startsWith("云州鹿溪")), order.join("｜"));
    assert.ok(of(ps, /^云州鹿溪/).right && of(ps, new RegExp(`${date.trim().slice(0, 4).trim() || "年"}`)).right, date);
    assert.equal(of(ps, /^联系人/).right, false);
    assert.ok(of(ps, /^联系人/).keep, "落款上面那一段与落款同页");
  }
  assert.doesNotMatch(of(letter(["完。"]), /^致：/).xml, /firstLineChars="200"/);
});

test("“此致”写成小标题的按正文排；申请书落款里的“申请日期：”靠右", () => {
  const ps = paras(createDocx("听证申请书", [
    { heading: "申请理由", paragraphs: ["申请人对拟作出的处罚有异议，依法申请举行听证，并请贵局在听证前安排阅卷。"], level: 2 },
    { heading: "此致", paragraphs: ["云州市市场监督管理局", "申请人：云州拾光家居有限公司（盖章）", "申请日期：【待填】"], level: 2 },
  ]));
  assert.doesNotMatch(of(ps, /^此致/).style, /Heading/);
  assert.ok(of(ps, /^申请日期/).right && of(ps, /^申请人：云州/).right);
  assert.equal(of(ps, /^云州市市场/).right, false);
  assert.ok(of(ps, /安排阅卷/).keep, "盖章页上至少有一段正文");
});

test("没有编号的小标题：同一节两处以上、下面有成段说明的按小标题排；当事人信息、单处的短句、合同条款不动", () => {
  const long = "合同第三条约定竣工日期为二月二十八日，双方书面确认顺延五日，故逾期天数按二十一日计算，应扣除的金额如下所述。";
  const ps = paras(createDocx("民事答辩状", [
    { heading: "", paragraphs: ["答辩人：云州生物科技有限公司，住所地云州市临港区。", "法定代表人：芮川", "答辩请求", "一、驳回原告全部诉讼请求；"] },
    { heading: "二、关于工程款", level: 2, paragraphs: ["本案工程款应当重新核算。", "被答辩人逾期竣工21日，应扣除违约金39,060元", long, "质量保证金55,800元尚未到期，应从本期应付款中剔除", long] },
    { heading: "三、关于律师费", level: 2, paragraphs: ["合同没有约定律师费由违约方承担", long] },
  ]));
  assert.match(of(ps, /^答辩请求/).style, /Heading1/);
  assert.match(of(ps, /^被答辩人逾期竣工21日/).style, /Heading3/);
  assert.match(of(ps, /^质量保证金55,800元尚未到期/).style, /Heading3/);
  assert.doesNotMatch(of(ps, /^合同没有约定律师费/).style, /Heading/, "只有一处的不猜");
  assert.doesNotMatch(of(ps, /^法定代表人/).style, /Heading/);
  const c = paras(createDocx("设备买卖合同", [{ heading: "第一条 标的", paragraphs: ["设备由卖方负责运至买方指定地点", long, "安装调试由卖方派人完成", long] }]));
  assert.doesNotMatch(of(c, /^设备由卖方/).style, /Heading/, "合同里不提成小标题");
});

test("联系方式不插进“此致”和受文单位之间；两家单位各带电话的不挪（架构复评 A1）", () => {
  const ps = letter(["请查收。", "此致", "云州市临港区人民法院", "云州鹿溪茶业有限公司（盖章）", "联系人：申禾", "电话：0571-0000", "2026年12月24日"]);
  assert.deepEqual(ps.slice(-6).map((p) => [p.text.slice(0, 4), p.right]), [["此致", false], ["云州市临", false], ["联系人：", false], ["电话：0", false], ["云州鹿溪", true], ["2026", true]].slice(0));
  // “此致”和受文单位写在一行的，下面就是落款（架构第五轮 B3）
  assert.deepEqual(letter(["请查收。", "此致 江北青川商贸有限公司", "云州鹿溪茶业有限公司", "联系人：申禾", "电话：0571-0000", "2026年12月24日"]).slice(-2).map((p) => [p.text.slice(0, 4), p.right]), [["云州鹿溪", true], ["2026", true]]);
  const two = letter(["请查收。", "云州鹿溪茶业有限公司（盖章）", "电话：0571-0001", "云州墨石图片有限公司（盖章）", "电话：0571-0002", "2026年12月24日"]);
  assert.deepEqual(two.slice(-5).map((p) => p.text.slice(0, 4)), ["云州鹿溪", "电话：0", "云州墨石", "电话：0", "2026"]);
});

test("段首编号后面用不间断空格：两端对齐时空隙不被撑大；日期、金额开头的不动", () => {
  const xml = blocksToBodyXml([..."1. 请求支付货款|3.1 乙方应当|（二） 附加义务|第十条 违约责任|2026 年 12 月 1 日交付"].join("").split("|").map((text) => ({ kind: "p" as const, runs: [{ text }] })));
  const got = [...xml.matchAll(/<w:t [^>]*>([^<]*)</g)].map((m) => m[1]!.replace(/\u00a0/g, "~"));
  assert.deepEqual(got, ["1.~请求支付货款", "3.1~乙方应当", "（二）~附加义务", "第十条~违约责任", "2026 年 12 月 1 日交付"]);
});
