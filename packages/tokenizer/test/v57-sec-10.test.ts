/**
 * V57 第十轮隐私评审、第二十四轮架构评审、第十六轮律师评审的回归：明说了身份的两个字姓名、按月的工资表、逗号隔开的账单、
 * “发生日”不是生日、一条记录不是列头、交通事故案的周岁、只出现一次也提醒。案情、姓名全部虚构。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { agesLine, doubtfulNames, findIdentifiers, MatterTokenizer, type TokenEntry } from "../src/index.ts";

const tk = (t: string): string => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] }).tokenize(t).text;
const TWO = ["樊青", "何苗", "洪森", "贺岚", "秦越", "罗丹", "梁冰", "谢婷", "冯朗", "潘越"];

test("前面写明了是谁的，两个字的姓名也换成代号", () => {
  for (const f of ["两个孩子一直随外祖母●生活。", "孩子平时由奶奶●接送。", "孩子由姥姥●照看。", "女方姐姐●作证。", "被继承人的父母●、应少华均先于其死亡。", "姓 名 ●\n性 别 男 民 族 汉", "姓\n名\n●\n性别\n男", "交易对方：●", "同住人：●（乙方之夫）", "调查对象：●（工友）", "调查人：云溪明理律师事务所律师●", "致乘坐人●受伤。", "直属领导为●。", "汇报对象为●。", "婚姻登记员 ●", "遗嘱由●代书。", "该股权系代●持有。", "女儿●判给原告。", "原告诉请变更●的抚养关系。", "双方生育一子●。", "判令●的抚养权归原告。", "承租人之外另住：●（乙方之女）。", "由●负责办理工商变更。"])
    for (const n of TWO) assert.ok(!tk(`云溪市浦桥区的材料。\n${f.replace("●", n)}`).includes(n), f.replace("●", n));
});

test("反面：说身份的词后面接着平常话的，一个字都不动", () => {
  for (const t of ["父母均已去世，父母双方协商一致。", "由法务负责起草，由公司安排车辆。", "报案人应当如实陈述。", "律师事务所律师应当保密。", "变更抚养关系，确认抚养权归属。", "该费用由双方承担。", "公安机关已经立案，由交警部门处理。", "姓名、性别、民族如实填写。", "授权费是你本人的收入。", "代理费由乙方垫付。"]) assert.equal(tk(t), t);
});

test("姓名后面不粘下一个词的头一个字：前后是同一个人", () => {
  for (const [t, n] of [["原告诉被告李娜离婚纠纷一案。被告：李娜，女。", "李娜"], ["被告张伟负主要责任。被告：张伟。", "张伟"], ["由母亲李娜抚养。母亲：李娜。", "李娜"]] as const) {
    const out = tk(t), got = [...out.matchAll(/〔自然人·[0-9A-Z]+〕/g)].map((m) => m[0]);
    assert.ok(!out.includes(n) && new Set(got).size === 1, out);
  }
});

test("按月的工资表、写着医院和公司的列，“姓名”那一列照认；竖着填的表里栏目名仍不当人名", () => {
  const people = ["樊青", "顾以宁", "廖凯", "祝南浔"];
  for (const h of ["姓名｜1月｜2月｜3月", "姓名｜2026年1月｜2026年2月", "职工姓名｜3月｜4月", "患者姓名｜就诊医院｜费用", "员工｜劳动合同签订公司｜工龄", "原告｜代理律师事务所｜标的", "收款人｜付款公司｜金额", "购房人｜开发公司｜房款", "业主｜物业公司｜欠费", "责任人｜所属公司｜截止"]) {
    const w = h.split("｜").length;
    const out = tk([h, ...people.map((p) => [p, ...Array(w - 1).fill("300")].join("｜"))].join("\n").replaceAll("｜", "\t"));
    for (const p of people) assert.ok(!out.includes(p), `${h}：${out}`);
  }
  const up = tk("买受人\t洪岳涛\n房号\t3-201\n总价\t900000");
  assert.ok(up.includes("房号") && up.includes("总价") && !up.includes("洪岳涛"), up);
});

test("逗号隔开的账单按列头认；一句话里带几个逗号的不当表格", () => {
  const csv = "微信支付账单明细\n起始时间：2025-04-01\n\n交易时间,交易类型,交易对方,商品,收/支,金额(元)\n2025-04-11 20:15:02,转账,樊青,房租,支出,¥2500.00\n2025-04-12 09:00:00,转账,何苗,药费,支出,¥300.00";
  const out = tk(csv);
  assert.ok(!out.includes("樊青") && !out.includes("何苗") && out.includes("房租") && out.includes("药费") && out.includes("2025-04-11"), out);
});

test("“发生日”不是生日；填着日期的一行是一条记录，不是列头", () => {
  const births = (t: string): string[] => findIdentifiers(t).filter((x) => x.category === "birth_date").map((x) => t.slice(x.start, x.end));
  assert.deepEqual(births("起算事实发生日 2026-11-30（周一）：开始的当日不计入，自次日 2026-12-01 起算"), []);
  assert.deepEqual(births("学生日均消费 2026-11-30 统计；纠纷产生日 2026年11月30日"), []);
  const facts = "姓名 洪岳涛　性别 女　出生 1978年4月12日　住址 云溪市浦桥区 2 幢 301 室。\n对方司机，云溪市砚野配送有限公司的送货员。\n事故\n2026 年 6 月 18 日 7 时 40 分，在路口被小货车撞倒。\n浦桥大队 2026 年 6 月 30 日出具道路交通事故认定书。";
  assert.deepEqual(births(facts), ["1978年4月12日"]);
  assert.deepEqual(births(facts.replace("1978年4月12日", "〔出生日期·AAAAAA〕")), [], "已经换成代号的再读一遍，也不是列头");
  assert.deepEqual(births("［第 6 行］哺乳期人员｜孩子出生日期为代号｜成本不明｜人力资源部｜2027-01-08｜核孩子出生日期\n［第 7 行］工伤人员｜2026年9月工伤，停工留薪期｜待遇不明｜人力资源部、法务｜2026-12-29｜补事故日"), []);
  assert.deepEqual(births("三期按预产期只能估算至2028年5月，实际随分娩日变化。"), []);
  // 反面：真的名册、真的生日照认
  assert.deepEqual(births("姓名　性别　出生日期　岗位\n洪岳涛　男　1970-03-18　叉车工\n何苗　女　1981-09-02　会计"), ["1970-03-18", "1981-09-02"]);
  assert.deepEqual(births("他的生日 1970-03-18，女儿生日：2012年9月3日"), ["1970-03-18", "2012年9月3日"]);
});

const e = (token: string, value: string): TokenEntry => ({ token, category: "birth_date", value, normalized: value, source: "pattern" }) as TokenEntry;
test("交通事故、家事案写满几周岁；材料里提到劳动合同、退休金也一样；裁员的照旧只写离退休够不够五年", () => {
  const T = "〔出生日期·AAAAAA〕";
  const body = agesLine([e(T, "1978年4月12日")], [`交通事故，十级伤残。伤者${T}出生，和公司签有劳动合同，母亲每月有退休金。`], "2026-12-26");
  assert.match(body, /满 48 周岁，离六十周岁还有两年以上，残疾赔偿金、死亡赔偿金的年限按二十年算没有疑问/);
  assert.match(agesLine([e(T, "1968年4月12日")], [`交通事故，十级伤残。伤者${T}`], "2026-12-26"), /满 58 周岁(?!，离六十)/, "快到六十的不替他下结论");
  assert.match(agesLine([e(T, "1978年4月12日")], [`解除劳动合同，${T}`], "2026-12-26"), /四十到六十四周岁之间/);
});

test("没换成代号、像人名的：只出现一次也提醒；明显不是人的不提", () => {
  const names = (t: string): string[] => doubtfulNames(t).map((x) => x.value);
  assert.deepEqual(names("后来樊青把钥匙留在前台。"), ["樊青"]);
  for (const t of ["当天钱转过去了。", "费预估在三万左右。", "云溪市的房价。", "时知道已经晚了。"]) assert.deepEqual(names(t), [], t);
});
