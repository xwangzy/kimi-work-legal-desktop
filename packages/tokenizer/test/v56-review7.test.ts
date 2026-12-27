/** V56 第七轮安全评审（D-589～D-592）：地名、节日不当人名；中间空着格的姓名；折行号码与金额；花名册、文件名里的姓名。人名、号码均为虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const tk = (table?: ReturnType<MatterTokenizer["table"]>) => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [], ...(table ? { table } : {}) });
const names = (t: string): string[] => {
  const k = tk();
  k.tokenize(t);
  return k.table().filter((e) => e.category === "person").map((e) => e.value);
};
const out = (t: string): string => tk().tokenize(t).text;

test("“于、向”后面是地名、节日的不当人名；写明了是人的照认", () => {
  for (const t of ["被告于北京签订合同。", "原告向上海、苏州两地发货。", "员工于国庆、中秋两节加班。", "承租人于长春签字盖章。", "被告于上海2021年设立分店。", "原告于重庆到庭应诉。", "被告于江南、江北各有一处仓库。", "原告向黄河、长江流域供货。", "被告于文化、教育领域经营。", "被告于高峰期停止供电。"])
    assert.deepEqual(names(t), [], t);
  assert.deepEqual(names("法定代表人：于国庆，总经理。"), ["于国庆"]);
  assert.deepEqual(names("被告于长春，男，1981年生。"), ["于长春"]);
  assert.deepEqual(names("被告于建国于2024年3月签字。"), ["于建国"]);
  assert.deepEqual(names("被告于海洋辩称，货物已验收。"), ["于海洋"]);
});

test("登记过“于国庆”，“合同签订于国庆”“请于国庆、中秋前交货”照原样；登记过的“于春风”换个地方照样换", () => {
  const seed = tk();
  const table = [seed.tokenFor("person", "于国庆", "recognizer"), seed.tokenFor("person", "于春风", "recognizer")];
  const say = (t: string) => tk(table).tokenize(t).text;
  assert.equal(say("请于国庆、中秋前交货。"), "请于国庆、中秋前交货。");
  assert.equal(say("合同签订于国庆期间。"), "合同签订于国庆期间。");
  for (const t of ["乙方代表于春风到场。", "我和于春风谈过。", "上周于春风没有来。", "与于春风的聊天记录。"]) assert.ok(!say(t).includes("于春风"), t);
});

test("名单里没有的“于”姓：后面断开或写着年份的当姓名", () => {
  assert.deepEqual(names("联系人于春晓，电话见附件。"), ["于春晓"]);
  assert.deepEqual(names("员工于永乐2021年3月入职。"), ["于永乐"]);
  for (const t of ["被告于庭前，提交了证据。", "原告向法院，提起诉讼。", "员工于当日，离职。", "甲方向对方，发出通知。"]) assert.deepEqual(names(t), [], t);
});

test("姓名中间空着格：签字栏、冒号后、性别前、审判人员、花名册都认，和连着写的是同一个人", () => {
  assert.equal(out("法定代表人：张伟\n甲方（签字）：张　伟"), out("法定代表人：张伟\n甲方（签字）：张伟"));
  assert.deepEqual(names("审判长　张　伟\n审判员　王　建　国\n书记员　李 素芬"), ["张伟", "王建国", "李素芬"]);
  assert.deepEqual(names("审　判　长　　王　磊\n人 民 陪 审 员 李素芬\n书　记　员　　赵　静").sort(), ["王磊", "李素芬", "赵静"].sort());
  assert.deepEqual(names("原告：王 建国，男，1981年生。"), ["王建国"]);
  assert.deepEqual(names("董事签字：张　伟　李　强"), ["张伟", "李强"]);
  assert.deepEqual(names("序号 | 姓名 | 岗位\n1 | 张　伟 | 仓库\n2 | 李 素芬 | 出纳"), ["张伟", "李素芬"]);
  assert.deepEqual(names("1 张　伟 男 仓库"), ["张伟"]);
  for (const t of ["联系人：李　电话：13800001111", "授权代表：王 经理", "浙 江 省 高 级 人 民 法 院", "原告：高 级 人 民 法 院"]) assert.deepEqual(names(t), [], t);
});

test("花名册没有分列符、没有性别列，或者一格一行，也认得出", () => {
  assert.deepEqual(names("员工名册\n序号 姓名 岗位 工资\n1 靳小满 仓库 8000\n2 柴敏 出纳 9000\n3 储开心 司机 7000"), ["靳小满", "柴敏", "储开心"]);
  assert.deepEqual(names("序号\n姓名\n岗位\n1\n靳小满\n仓库\n2\n柴敏\n出纳\n3\n储开心\n司机"), ["靳小满", "柴敏", "储开心"]);
  assert.deepEqual(names("1\n靳小满\n男\n仓库\n2\n柴敏\n女\n出纳"), ["靳小满", "柴敏"]);
  assert.deepEqual(names("产品 数量 单价\n高压泵 3 800\n和谐号 2 900"), []);
});

test("只写在文件名里的姓名换代号，文书名目不动", () => {
  assert.deepEqual(names("附件：李素芬.txt、蔺相宜的情况说明.txt、2024-03-01 靳小满 工资表.xlsx").sort(), ["李素芬", "蔺相宜", "靳小满"].sort());
  assert.deepEqual(names("张建军与李四买卖合同.docx").sort(), ["张建军", "李四"].sort());
  for (const t of ["房屋租赁合同.docx", "采购合同.pdf", "安全生产协议.pdf", "金华项目合同.pdf", "任务清单.xlsx", "明细表.xlsx", "时间表.xlsx", "付款凭证.pdf", "向法院提交的证据.pdf", "公司简介.pdf", "和解协议.docx", "关联交易表.xlsx", "全套材料.zip", "成都分公司章程.pdf"]) assert.deepEqual(names(t), [], t);
});

test("上下两行金额不并成电话；折行的手机号照认", () => {
  for (const t of ["供方：石桥泵业　联系电话：0512-65671234\n货款合计\n150000\n36000\n大写：壹拾捌万陆仟元整", "收货电话见附件。\n型号\n数量\n1500000\n3600\n8900", "合同总价\n150000000\n12\n期支付"]) assert.ok(out(t).includes(t.split("\n")[2]!), t);
  assert.ok(!/139123456/.test(out("联系电话：139123456\n78，请联系。")));
  assert.ok(!/1391234/.test(out("姓名\n电话\n1391234\n5678")));
});

test("习、禚这样的姓认得出；“周报组”“全文”不是人名", () => {
  assert.deepEqual(names("员工习远航入职。"), ["习远航"]);
  assert.deepEqual(names("员工习惯于加班。起草：周报组\n校对：全文"), []);
  assert.deepEqual(names("被告王有为，男。法定代表人：李来福，总经理。").sort(), ["李来福", "王有为"].sort());
});
