/** V57 D-710、D-711：函件出门前的四关，来函应对先有日子；监管来文认得出听证。公司、机关全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { checkLetters } from "../src/services/letter-check.ts";

const doc = (filename: string, paragraphs: string[], rows: { columns: string[]; cells: string[] }[] = []): AmountDoc =>
  ({ filename, kind: "docx", paragraphs: paragraphs.map((text, i) => ({ where: `第 ${i + 1} 段`, text })), rows: rows.map((r, i) => ({ where: `表格第 ${i + 1} 行`, ...r })) }) as unknown as AmountDoc;
const rules = (d: AmountDoc, materials: { filename: string; content: string }[] = []): string[] => checkLetters([d], materials).map((x) => x.key.split("|")[0]!);
const OPEN = "青禾科技有限公司：贵司2026年11月3日《关于支付货款的函》我司已于2026年11月5日收到。现答复如下：";
const TAIL = "本函不视为对贵司任何主张的承认，本公司保留全部权利。";

test("回函逐项回应、保留权利的不报；“大致属实”“同意月底付清”“没有保留权利”各报一条", () => {
  assert.deepEqual(rules(doc("回函.docx", [OPEN, "贵司所列第二批货款20万元，我司付款记录显示已于2026年9月8日支付，请贵司核对。", "第一批送货情况属实，第二批数量与我司验收单不符。", TAIL])), []);
  assert.deepEqual(rules(doc("回函.docx", [OPEN, "贵司来函所述情况属实，我司同意支付全部货款，月底前付清。"])).sort(), ["letter-concede", "letter-reserve", "letter-vague-admit"]);
});

test("“不承认”“不视为放弃”“如贵司同意”和要求对方确认，不当成我方让步", () => {
  assert.deepEqual(rules(doc("律师函.docx", ["致石桥重工有限公司：本所受委托人委托，就逾期付款事宜致函如下，请贵司认真对待并及时处理。", "委托人不认可贵司所称的质量问题，本函不构成对任何权利的放弃。", "如贵司同意付款，请于收函后七日内付至约定账户；贵司曾于2026年8月2日书面确认欠付货款50万元。", "经我司核对，确认贵司逾期付款九十日，至今未付货款50万元。"])), []);
  assert.deepEqual(rules(doc("催告函.docx", ["致石桥重工有限公司：就设备买卖合同，我司确认尚有20万元货款未付，另请贵司尽快交货。"])), ["letter-concede"]);
  assert.deepEqual(rules(doc("催告函.docx", ["致石桥重工有限公司：就设备买卖合同履行事宜，现催告如下，请贵司收函后尽快安排并书面答复我司。", "我司愿意减免全部违约金，请贵司尽快交货。"])), ["letter-concede"]);
});

test("停止侵权函没写权利凭证的报回；写了登记号的不报", () => {
  const head = "致某某商贸有限公司：贵司在网店页面使用我方软件界面，侵害我方著作权，现要求立即停止侵权并删除相关页面。";
  assert.deepEqual(rules(doc("停止侵权函.docx", [head, "请于收函后三日内删除。"])), ["letter-right"]);
  assert.deepEqual(rules(doc("停止侵权函.docx", [head, "我方已取得计算机软件著作权登记证书，登记号2025SR0000001。"])), []);
});

test("回函复述对方“要求停止使用”的，不要求我方写权利凭证；公司名里的“软件”不算权利种类", () => {
  assert.deepEqual(rules(doc("回函.docx", ["贵函称我司侵害客户名单这一商业秘密，要求立即停止使用并删除全部软件资料。我司正在核查，现阶段不予认可，请提供秘密点说明。", TAIL])), []);
  assert.deepEqual(rules(doc("律师函.docx", ["致云州某某软件有限公司：贵司使用我方客户名单，侵害我方商业秘密，现要求立即停止使用，并在收函后五日内书面答复。"])), []);
});

test("来函应对没有日子的报回；期限表里写了届满日的算有", () => {
  const body = ["石桥重工发来催款函，主张货款80万元及违约金。建议先核对付款记录，再正式回函，业务人员暂停单独答复。"];
  assert.deepEqual(rules(doc("来函应对（内部稿）-石桥重工.docx", body)), ["letter-when"]);
  assert.deepEqual(rules(doc("来函应对（内部稿）-石桥重工.docx", [...body, "2026年11月10日前回函：来函写明收到后五日内答复。"])), []);
  assert.deepEqual(rules(doc("来函应对（内部稿）-石桥重工.docx", body, [{ columns: ["期限", "届满日"], cells: ["回函", "2026-11-10"] }])), []);
});

test("听证告知书：方案没提听证、写了期限没写依据，都报回；写全了不报", () => {
  const notice = { filename: "行政处罚听证告知书.pdf", content: "云溪市市场监督管理局 行政处罚听证告知书 你单位有权在收到本告知书之日起五日内要求举行听证。" };
  const name = "监管来函应对方案（内部稿）-市监局.docx";
  const lead = "收到的是行政处罚听证告知书，还没有作出处罚决定。2026年11月10日前提交陈述申辩，业务部整理广告素材与销售记录。";
  assert.deepEqual(rules(doc(name, [lead]), [notice]), ["regulator-hearing"]);
  assert.deepEqual(rules(doc(name, [lead, "申请听证：告知后五日内提出，2026年11月12日届满。"]), [notice]), ["regulator-hearing-basis"]);
  assert.deepEqual(rules(doc(name, [lead, "申请听证：告知后五日内提出，五日指工作日（行政处罚法第六十四条第一项、第八十五条），2026年11月12日届满，内部按11月10日办。"]), [notice]), []);
});

test("陈述申辩书没有请求的报回", () => {
  const body = "云溪市市场监督管理局：我公司于2026年11月5日收到贵局行政处罚事先告知书，现提出陈述申辩意见如下。涉案页面上线仅两日，未产生销售。";
  assert.deepEqual(rules(doc("陈述申辩书.docx", [body])), ["regulator-request"]);
  assert.deepEqual(rules(doc("陈述申辩书.docx", ["请求贵局对我公司不予行政处罚。", body])), []);
});

test("函写给律师事务所，正文却称“贵司”的点出来；称“贵所”和对方全称的、写给对方公司的不点", () => {
  const to = (ps: string[]): string[] => rules(doc("回函.docx", ps)).filter((x) => x === "letter-you");
  assert.deepEqual(to(["致：云州衡帆律师事务所", "贵所来函收悉。贵司所称文件范围不明，请说明。", "本函不视为对来函任何主张的承认，本公司保留全部权利。"]), ["letter-you"]);
  assert.deepEqual(to(["致：云州衡帆律师事务所", "贵所来函收悉。来函没有附上云州澜启智能科技有限公司所称的文件，请说明范围。", "本公司保留全部权利。"]), []);
  assert.deepEqual(to(["致：青禾科技有限公司", OPEN, TAIL]), []);
});
