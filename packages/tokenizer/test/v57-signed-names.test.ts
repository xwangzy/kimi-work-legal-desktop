/**
 * 真实扫描件量化后补的姓名写法（V57）：裁判文书落款、签字处、任免、顾问副总、折行。人名、公司名均为虚构。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const names = (text: string): string[] => {
  const z = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7) }).tokenize(text);
  return z.spans.filter((s) => s.category === "person").map((s) => text.slice(s.start, s.end).replace(/\s/g, ""));
};

test("裁判文书落款：职务和姓名连着写、独占一行，整组合议庭都换", () => {
  assert.deepEqual(names("本判决为终审判决。\n审判长柯芸芸\n审判员祁云舟\n人民陪审员邹砚汀\n二〇二五年三月九日\n书记员陆星野"), ["柯芸芸", "祁云舟", "邹砚汀", "陆星野"]);
  assert.deepEqual(names("审判员应当回避\n书记员负责记录"), []);
});

test("签字处、姓名栏：写明了是姓名的，不管字像不像姓名都换；填的是说明就不换", () => {
  assert.ok(names("代理人签字：营禾\n日期：2025年1月2日").includes("营禾"));
  assert.ok(names("签署：\n姓名：梁禾\n职务：授权代表").includes("梁禾"));
  assert.deepEqual(names("姓名：保密\n签字：同意\n签名：无"), []);
});

test("任免与称呼：不再担任、顾问与副总、领导某总、某某董事审批", () => {
  assert.deepEqual(names("本届任期到期。邬听松不再担任公司董事。"), ["邬听松"]);
  assert.deepEqual(names("到会的有项目经理卫听澜，技术顾问江晓彤及公司副总贺\n望舒。"), ["卫听澜", "江晓彤", "贺望舒"]);
  assert.deepEqual(names("项目总监邹砚汀、项目经理陈岳到场"), ["邹砚汀", "陈岳"]);
  assert.deepEqual(names("对方领导顾总当场表了态"), ["顾总"]);
  assert.deepEqual(names("审批权限为陶听雨董事。"), ["陶听雨"]);
  assert.deepEqual(names("由股东会选举产生董事，由关联董事回避，由全体董事签字"), []);
  assert.deepEqual(names("客户总共三家，负责人总计两人"), []);
});

test("不是姓名的不换：职务前的“公司”、金额后的“万”、时间词、折行拆开的词、编号标题", () => {
  for (const t of [
    "（十一）聘任或者解聘公司总经理、董事会秘书",
    "已付 95.13 万尚未支付，2025 年",
    "立的人民币临时存款账户",
    "若面呈的通知在被通知人签收时视为送达；",
    "违约金不足以赔偿甲方损失的，乙方\n应补足赔偿。",
    "涉及关联交易的董事\n应回避表决）",
    "第 V 部分．非创始股东\n名称 注册地址",
    "一.产品名称、数量、价格",
    "公司设经理一名，由执行董事任聘或解聘",
  ]) assert.deepEqual(names(t), [], t);
  // 公司简称后面粘上一个字
  assert.deepEqual(names("沈岚应提交通知书。沈岚在收到后安排人员，沈岚如发现有问题应提出，由沈岚承担，向沈岚提交，沈岚的人员"), []);
  assert.deepEqual(names("王雨如到庭。王雨如称已付款"), ["王雨如", "王雨如"]);
});

test("单位公章里的字不认作人名（章上的字常认错），私章照认", () => {
  assert.deepEqual(names("【印章：云州安慧林企业营理咨询合饮企业（百限专认）】\n姓名：周禾"), ["周禾"]);
  assert.ok(names("法定代表人：陆星野\n【印章：陆星野印】").length >= 1);
});
