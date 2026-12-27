/** V56 第八轮安全评审（D-597）：地名与平常词不当人名、文件名、折行与连写的号码、落款、繁体。姓名、号码均为虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer, type TokenEntry } from "../src/index.ts";

const tk = (table: readonly TokenEntry[] = []) => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [], table });
const run = (t: string) => { const k = tk(); const text = k.tokenize(t).text; return { text, values: k.table().map((e) => e.value), persons: k.table().filter((e) => e.category === "person").map((e) => e.value) }; };
const persons = (t: string) => run(t).persons;

test("“于、向”后面是区县、时间、场所：不当人名，后面断不断开都一样（M1）", () => {
  for (const x of ["萧山", "海淀", "浦东", "余杭", "滨江", "宝安", "罗湖", "太仓", "桐乡", "深夜", "工地", "媒体", "凌晨"])
    for (const f of ["被告于X签订合同。", "承租人于X签字盖章。", "员工于X。", "被告于X2021年设立分店。", "被告于X，趁原告不备进入房屋。", "原告向X，发出通知。"]) assert.deepEqual(persons(f.replace("X", x)), [], f.replace("X", x));
  assert.deepEqual(persons("联系人于永安，电话见附件。"), ["于永安"]);
  assert.deepEqual(persons("被告于永安签订合同。"), []);
  assert.deepEqual(persons("被告于萧山，男，1981年生。"), ["于萧山"]);
  assert.deepEqual(persons("被告于建国于2024年3月签字。"), ["于建国"]);
});

test("文件名里的平常词不当人名；只有文件名这一处证据的只换文件名（M2）", () => {
  for (const f of "花名册 公积金 农民工 施工图 毕业证 成绩单 应收款 盖章页 曾用名 解约函 白名单 任命书 计价表 石膏板 危险品 储值卡 原文见 审阅意见 房产证 安全员证".split(" ")) assert.deepEqual(persons(`附件：员工${f}.xlsx、${f}扫描件.pdf`), [], f);
  const k = tk();
  assert.match(k.tokenize("附件：安子墨身份证复印件.pdf").text, /〔自然人·/);
  assert.equal(k.tokenize("安子墨家具厂的报价").text, "安子墨家具厂的报价", "只在文件名里见过、姓又是平常字的，别处不换");
  assert.match(k.tokenize("被告安子墨，男，1981年生。安子墨到庭。").text, /^被告〔自然人·(\w+)〕，男，〔出生日期·\w+〕生。〔自然人·\1〕到庭。$/);
  const n = tk();
  n.tokenize("李素芬.txt、禚子墨身份证复印件.pdf");
  assert.equal(/李素芬|禚子墨/.test(n.tokenize("李素芬说过，禚子墨没有来").text), false, "少见姓、名字清楚的照旧全案替换");
});

const HEAD = "序号 姓名 性别 身份证号 联系电话 岗位\n";
test("折行的证件号、电话：各截换成同一个代号，材料里的数字不挪不改（M3）", () => {
  const r = run(`${HEAD}1 王建国 男 1101011990030 139123456 仓库管理员\n76632 78\n2 李素芬 女 3205011985061 138000011 出纳\n23417 11`);
  assert.ok(!/\d{5}/.test(r.text), r.text);
  assert.ok(r.values.includes("110101199003076632") && r.values.includes("13912345678") && r.values.includes("13800001111"));
  const loan = run("序号 姓名 证件号 借款本金 借款日 到期日\n1 王建国 320501198506123 1500000 2024 2025\n417 0301 0228");
  assert.match(loan.text, /1500000 2024 2025\n\S+ 0301 0228/, "本金不接日期");
  const typo = run(`${HEAD}1 王建国 男 11010119900307663 13912345678 仓库\n2 李素芬 女 320501198506123418 13800001111 出纳`);
  assert.ok(typo.values.includes("11010119900307663") && /\n2 〔自然人/.test(typo.text), "少一位的不拿下一行的序号去补，照样盖住");
  assert.match(run("姓名 电话\n王建国 13900001111\n合计 1380000\n2024").text, /1380000\n2024$/);
  for (const t of ["第一期 1500000\n第二期 3600", "货款合计 150000\n运费 36000", "工程款 13800000 元\n税金 1234 元", "借款本金 1500000 2024/3/1 到期", "合同价 1380000 2024年3月1日签订"]) assert.equal(run(t).text, t);
});

test("相邻两格读成一段：证件号、电话切开换，贴着性别的姓名照认（M4）", () => {
  const r = run("1 王建国男32050119700103120513810000000仓库\n2 李素芬女11010119720204127313811234567出纳\n3 | 柴敏 | 女 | 出纳");
  assert.ok(!/\d{5}|王建国|李素芬|柴敏/.test(r.text), r.text);
  assert.match(run("1 靳小满男 仓库").text, /^1 〔自然人·\w+〕男 仓库$/);
  assert.equal(run("卡号6222021234567890128").values[0], "6222021234567890128");
});

test("落款：称呼列不完，单独一行“某某人：姓名”都认；只写名字、下一行是日期的也认（M5）", () => {
  for (const role of "欠款人 借据人 领款人 承诺人 声明人 授权人 答辩人 具状人 异议人 投诉人 报案人 证明人 赔付人 看护者 质检员 承租方".split(" "))
    for (const n of ["靳小满", "柴敏", "张　伟", "陈思源"]) assert.ok(!run(`以上属实。\n${role}：${n}\n2024年3月1日`).text.includes(n), `${role}：${n}`);
  assert.ok(!run("特此证明。\n　　　　柴敏\n2024年3月1日").text.includes("柴敏"));
  assert.deepEqual(persons("负责人：桓台项目部\n收货人：韶山路仓库\n经办人：文 员\n签收人：门 卫 室\n收款人：方 正 证 券"), []);
  assert.deepEqual(persons("签收人：　　　安 装 地 点：苏州工厂"), []);
});

test("中间空一格、紧接在称呼后面的；错号；繁体与香港证件、电话；付款对象", () => {
  for (const t of ["被告张　伟，男，1981年生。", "被告张　伟辩称，货物已验收。", "张　伟先生于当日签收。", "证人张　伟到庭陈述。", "与张　伟的微信聊天记录"]) assert.deepEqual(persons(t), ["张伟"], t);
  for (const t of ["身份证号：11010119900307663", "身份证号：3205011985061234181", "王建国 男 11010119900307663\nX"]) assert.ok(!/\d{6}/.test(run(t).text), t);
  const hk = run("轉讓方：陳思源，香港身份證號碼 A123456(7)\n受讓方：張偉，電話 +852 9123 4567，地址：香港中環皇后大道中 99 號 12 樓。陳思源先生確認收訖。");
  assert.ok(!/陳思源|張偉|123456|9123|99/.test(hk.text), hk.text);
  assert.ok(hk.values.includes("陳思源"), "还原仍是原来的繁体字形");
  assert.deepEqual(persons("转账给王建国8000元，支付给施工队8000元，付给单位2000元。"), ["王建国"]);
});

test("股东一列：像公司简称的不当自然人；自然人照认；一格一行的花名册中间断一次不停下", () => {
  assert.deepEqual(persons("股东 | 认缴 | 比例\n施耐德 | 100 | 20%\n易方达 | 100 | 20%\n柴敏 | 100 | 20%\n陈思源 | 100 | 40%").sort(), ["柴敏", "陈思源"].sort());
  const names = ["王建国", "李素芬", "靳小满", "柴敏", "蔺相宜", "储开心"];
  const t = `序号\n姓名\n岗位\n工资\n${names.map((x, i) => `${i + 1}\n${x}\n仓库${i === 2 ? "" : "\n8000"}`).join("\n")}`;
  assert.ok(!names.some((n) => run(t).text.includes(n)), run(t).text);
});

test("复姓后面一个字就接虚词的：名字到那个字为止，不把“在、已”吃进去（V56 新案 M）", () => {
  assert.deepEqual(persons("客户说：钟离彧在微信里说过他个人担保。"), ["钟离彧"]);
  assert.deepEqual(persons("通知钟离彧在十日内腾退"), ["钟离彧"]);
  assert.deepEqual(persons("长孙已成年；诸葛镇在浙江；司马台长城。"), []);
  assert.deepEqual(persons("原告欧阳娜娜在庭上说"), ["欧阳娜娜"]);
});
