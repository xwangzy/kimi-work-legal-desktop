/**
 * V57 第九轮隐私评审的回归：孩子的姓名和出生日期、“相对方”“谁来做”这类列头、竖着填的表、只写年份的岁数。案情、姓名全部虚构。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { agesLine, MatterTokenizer } from "../src/index.ts";

const make = (): MatterTokenizer => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] });
const tk = (t: string): string => make().tokenize(t).text;
const NAMES = ["洪小舟", "陈宇轩", "张一诺", "刘子墨", "陈诺", "李想"];

test("P1：离婚、抚养、继承案里孩子和亲属的姓名换成代号", () => {
  for (const f of ["双方于2015年生育一子X。", "生育一子X、一女洪岳涛。", "育有一女X，现年8岁。", "取名X。", "婚生子X由原告抚养。", "婚生女X随原告共同生活。", "婚生子X的抚养权归原告。", "儿子X由我带。", "女儿X一直跟我生活。", "长子X已成年。", "孩子X。", "其母X。", "其父X于2020年去世。", "探望X。", "抚养X至十八周岁。", "支付X的抚养费。", "X的抚养费每月3000元。", "被扶养人X。", "继承人X放弃继承。"])
    for (const n of NAMES) assert.ok(!tk(f.replace("X", n)).includes(n), f.replace("X", n));
});

test("P1 反面：后面接的不是名字的，一个字都不动", () => {
  for (const t of ["孩子何时出生不影响抚养权。", "儿子何处就读由双方协商。", "子女由女方抚养，抚养权归女方，抚养费由男方支付。", "继承人应当在三个月内申报。", "继承人何时知道权利受侵害。", "被抚养人年满十八周岁止。", "监护人应承担相应责任。", "其子公司由其母公司控股。", "其父母均健在。", "女儿路费自理。", "未成年子女明显需要照顾。", "儿子方面没有意见。", "孩子和父母共同生活。", "长子应继份额为四分之一。", "取名权归父母。", "名为借款实为投资。", "生育津贴由基金支付。", "孩子成绩很好。", "儿子金额五万。", "名为合作开发。"])
    assert.equal(tk(t), t);
});

test("P1：孩子的出生日期换成代号，结婚、登记、入职的日期照留", () => {
  const a = tk("双方于2015年3月1日登记结婚，于2018年5月6日生育一子洪小舟。");
  assert.ok(a.includes("2015年3月1日") && !a.includes("2018年5月6日") && !a.includes("洪小舟"), a);
  for (const t of ["婚生子洪小舟（2018年5月6日出生）", "2018年5月6日，生育一子洪小舟。", "出 生 日 期：2018年5月6日", "出生日期：20180506", "洪岳涛，男，汉族，1970年3月18日，住云溪市澄湖路20号"]) assert.ok(!/2018年5月6日|20180506|1970年3月18日/.test(tk(t)), tk(t));
  for (const t of ["证据名称\t形成时间\n出生证明\t2018-05-08\n结婚证\t2015-03-01", "出生于云溪，2010年5月6日入职", "胎儿出生后，2026年3月1日起计算护理费", "一、出生\n2018年5月20日办理户口登记", "新生入学日期 2020年9月1日", "预产期2027年5月", "生育待遇从2027年5月起支付", "孩子出生前2017年12月1日双方签订协议"])
    assert.equal(tk(t), t);
  // 列头带性别、民族的一列不是出生日期列
  const c = tk("姓名\t性别\t入职日期\t民族\n洪岳涛\t男\t2010-05-06\t汉族");
  assert.ok(c.includes("2010-05-06"), c);
});

test("P3：“相对方”“谁来做”“责任方”下面两个字的人名认得出；填的是部门、状态的不动", () => {
  for (const h of ["相对方", "提供方", "责任方", "谁来做", "谁做", "由谁办", "谁来办", "项目经理", "责任部门/责任人"]) {
    const t = tk(`序号\t事项\t${h}\t备注\n1\t递交\t樊青\t待定\n2\t核对\t何苗\t待定`);
    assert.ok(!/樊青|何苗/.test(t), `${h}：${t}`);
  }
  const plain = "事项\t谁来办\t依据\n报批\t国资、仲裁\t规定\n催告\t法务部\t合同\n签收\t待定\t无";
  assert.equal(tk(plain), plain);
});

test("P3：竖着填的、一左一右填的认得出人名；栏目名不当人名", () => {
  for (const t of ["买受人\t樊青\t房号\t3幢501室\n全款\t120万元\t利率\t无", "责任人\t樊青", "责任人\t樊青\t复核人\t何苗"]) assert.ok(!/樊青|何苗/.test(tk(t)), tk(t));
  const v = tk("买受人\t樊青\t房号\t3幢501室\n全款\t120万元\t利率\t无\n查封\t无\t文号\t无");
  for (const w of ["房号", "全款", "利率", "查封", "文号", "3幢501室"]) assert.ok(v.includes(w), `${w} 被换掉了：${v}`);
  // 同一张纸上接着写的第二张表，表头另算
  const two = tk("名称\t金额\n货款\t9600元\n\n事项\t责任人\n递交\t樊青");
  assert.ok(!two.includes("樊青") && two.includes("货款"), two);
});

test("④：“学生日均人数”“实习生日工资”不是出生日期列；“学生生日”是", () => {
  for (const t of ["班级\t学生日均人数\n一班\t1200", "岗位\t实习生日工资\n一岗\t1500元"]) assert.equal(tk(t), t);
  assert.ok(!tk("姓名\t生日\n洪岳涛\t1970-03-18").includes("1970-03-18"));
});

test("B3：只写了年份的，哪一句话都对应不到三年以内", () => {
  const T = "〔出生日期·AAAAAA〕";
  const say = (y: number, matter: string, asOf: string): string => { const x = agesLine([{ token: T, value: `${y}年`, category: "birth_date" } as never], [T + matter], asOf); return x ? x.slice(x.indexOf(T)) : ""; };
  for (const matter of ["裁减人员", "离婚"])
    for (const asOf of ["2026-12-26", "2028-06-01", "2031-03-15"]) {
      const by = new Map<string, number[]>();
      for (let y = 1930; y <= Number(asOf.slice(0, 4)) - 1; y++) { const s = say(y, matter, asOf); if (s) by.set(s, [...(by.get(s) ?? []), y]); }
      for (const [s, ys] of by) assert.ok(ys.length >= 3 || ys.includes(1930), `${asOf} ${matter}：“${s.slice(0, 40)}”只对应 ${ys.join("、")}`);
    }
});
