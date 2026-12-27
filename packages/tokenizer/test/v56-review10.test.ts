/** 第十轮安全评审（D-614、D-615）：流水表、工资表的账号列；花名册里恰好是平常词的姓名；繁体“於”。全部虚构。 */
import assert from "node:assert/strict";
import test from "node:test";
import { findIdentifiers, MatterTokenizer, suspectedNames } from "../src/index.ts";

const mk = () => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] });
const long = (t: string): string[] => t.replace(/〔[^〕]*〕/g, "◇").match(/\d{7,}/g) ?? [];
const ACCOUNTS = ["6222021000000000019", "32050198765432109876", "11050163800000001", "497858215333", "512902345610908"];

test("表头写着账号、卡号的那一列：12、15、17、20 位和识别错一位的都换，不看校验位", () => {
  const forms: ((v: string) => string)[] = [
    (v) => `交易日期 | 对方户名 | 对方账号 | 金额\n2024-01-10 | 王建国 | ${v} | 1000.00`,
    (v) => `交易日期 对方户名 对方账号 金额\n2024-01-10 王建国 ${v} 1000.00`,
    (v) => `序号\t姓名\t银行卡号\t实发\n1\t王建国\t${v}\t6500`,
    (v) => `[行1]\t交易日期\t摘要\t对方户名\t对方账号\t对方开户行\t金额\n[行2]\t2024-01-10\t转账\t星澜精密仪器有限公司\t${v}\t苏州 分行\t1000`,
    (v) => `户名 | 账 号\n王建国 | ${v}`,
    (v) => `开户行 | 账号 | ${v}`,
  ];
  for (const v of ACCOUNTS) for (const f of forms) assert.ok(!mk().tokenize(f(v)).text.includes(v), `${v} ${f("…").slice(0, 24)}`);
  // 几百行的流水，表头只有第一行
  const many = Array.from({ length: 300 }, (_x, i) => `2024-01-10 | 转账 | 3205019876543${String(1000000 + i)} | ${i}.00`).join("\n");
  assert.deepEqual(long(mk().tokenize(`日期 | 摘要 | 对方账号 | 金额\n${many}`).text), []);
});

test("别的列不动：金额、流水号、交易时间；一句话里提到账号的不当表头", () => {
  const t = "交易时间 | 流水号 | 对方账号 | 金额\n20240110093045 | 20240110000012345 | 32050198765432109876 | 1500000";
  const out = mk().tokenize(t).text;
  assert.ok(out.includes("20240110093045") && out.includes("20240110000012345") && out.includes("1500000"));
  assert.ok(!out.includes("32050198765432109876"));
  const prose = "请双方核对账号\n输错一位（599285061415）时会提示。\n地址 /tmp/c/049798926687/a";
  assert.equal(mk().tokenize(prose).text, prose);
  assert.deepEqual(findIdentifiers("日期 摘要 对方账户\n2024-01-10 转账 1500").map((h) => h.category), [], "表头下一行的日期不是账号");
});

test("卡号折成两行：各种位置都不留 7 位以上的明文；接起来校验得上的两截同一个代号", () => {
  const card = "6222021000000000009";
  for (let k = 7; k <= 16; k++)
    for (const f of [(a: string, b: string) => `序号 | 姓名 | 银行卡号 | 实发工资\n1 | 王建国 | ${a} | 6500.00\n${b}`, (a: string, b: string) => `序号 姓名 | 银行卡号 | 实发工资\n${a}\n1 王建国 | ${b} | 6500.00`, (a: string, b: string) => `交易日期 对方户名 对方账号 金额\n2024-01-10 王建国 ${a}\n${b} 1000.00`])
      assert.deepEqual(long(mk().tokenize(f(card.slice(0, k), card.slice(k))).text), [], `${k} 位处折行`);
  const two = mk().tokenize(`姓名 | 银行卡号\n王建国 | ${card.slice(0, 12)}\n${card.slice(12)}`);
  assert.equal(new Set(two.text.match(/〔账号·[^〕]+〕/g)).size, 1);
  // 证件号、卡号都折行：各归各的
  const both = mk().tokenize(`序号 | 姓名 | 身份证号 | 银行卡号 | 实发\n1 | 王建国 | 1101011990030 | ${card.slice(0, 12)} | 6500.00\n77715 | ${card.slice(12)}`);
  assert.deepEqual(long(both.text), []);
});

test("只摘出中间几行、没有表头：本事项认过的账号照换；没认过的金额不动", () => {
  const k = mk();
  const rows = "2024-01-10 | 王建国 | 32050198765432109876 | 1000.00\n2024-01-11 | 李敏 | 622202100000\n0000009 | 2000.00";
  k.tokenize(`交易日期 | 对方户名 | 对方账号 | 金额\n${rows}`);
  assert.deepEqual(long(k.tokenize(rows).text), []);
  assert.ok(k.tokenize("合同金额 1500000 元，编号 20240110000012345").text.includes("20240110000012345"));
});

test("花名册里恰好是平常词的姓名：有表头、有序号、有证件号的都认；统计表不认", () => {
  for (const n of ["高峰", "文静", "江山", "黎明", "安宁", "高兴", "秋实"])
    for (const t of [`1 ${n} 男 仓库\n2 柴敏 女 财务`, `姓名 性别 部门\n${n} 男 仓库\n柴敏 女 财务`, `工号 姓名 性别 部门\n10023 ${n} 男 仓库\n10024 柴敏 女 财务`, `1 | ${n} | 男 | 110101199003077715 | 仓库`]) assert.ok(!mk().tokenize(t).text.includes(n), t);
  for (const t of ["1 成年 男 12", "2 高中 女 30", "应届 男 5"]) assert.equal(mk().tokenize(t).text, t);
});

test("姓名后面折行、下一行是卡号的照认；“叉车工”不认；姓名一格、账号或电话一格的认", () => {
  assert.ok(!mk().tokenize("2024-01-10 廖凯\n6222021000000000009").text.includes("廖凯"));
  assert.ok(!mk().tokenize("廖凯 | 6222021000000000009").text.includes("廖凯"));
  assert.ok(!mk().tokenize("张伟 | 13812345678").text.includes("张伟"));
  assert.deepEqual(suspectedNames("岗位：叉车工\n〔电话·000000〕").filter((x) => x.confidence === "high"), []);
});

test("繁体“被告於蘇州簽訂”：是在苏州签的，不是姓於", () => {
  for (const c of ["香港", "蘇州", "深圳", "東京"]) assert.ok(mk().tokenize(`被告於${c}簽訂合同。`).text.includes(`於${c}`), c);
  assert.ok(!mk().tokenize("原告：於建國，男，1980年3月生").text.includes("於建國"));
});
