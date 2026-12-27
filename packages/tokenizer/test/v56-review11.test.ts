/** V56 第十一轮技术评审：流水表、工资表里下一行少一格的，不当成上一行折下来的下半截，金额一个都不盖。姓名、公司名、号码全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const out = (t: string): string => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] }).tokenize(t).text;
const rows = [
  ["2024-01-10", "转账", "王建国", "11050163800000001", "100000", "980000"],
  ["2024-02-11", "", "李素芬", "6222021234567890131", "35000", "945000"],
  ["2024-03-12", "货款", "星澜精密仪器有限公司", "6222021234567890149", "12000", "933000"],
  ["2024-04-13", "", "庞文", "6222021234567890156", "8800", "924200"],
];
const head = ["交易日期", "摘要", "对方户名", "对方账号", "借方", "余额"];
const forms: Record<string, (r: string[]) => string> = { "表格文件": (r) => r.join("\t"), "PDF 文字层": (r) => r.filter(Boolean).join(" "), "竖线": (r) => `| ${r.join(" | ")} |` };

for (const [name, f] of Object.entries(forms))
  test(`${name}：摘要空着的那一行，前后的整数金额都在，账号都换掉`, () => {
    const t = out([head, ...rows].map(f).join("\n"));
    for (const r of rows) {
      assert.ok(t.includes(r[4]!), `${r[4]} 还在`);
      assert.ok(t.includes(r[5]!), `${r[5]} 还在`);
      assert.ok(!t.includes(r[3]!), `${r[3]} 换掉了`);
    }
  });

test("行号打头的表格文件：同上", () => {
  const t = out([head, ...rows].map((r, i) => `[行${i + 1}]\t${r.join("\t")}`).join("\n"));
  for (const r of rows) assert.ok(t.includes(r[4]!) && t.includes(r[5]!) && !t.includes(r[3]!), `${r[0]}`);
});

test("工资表：序号打头、备注空着、序号不连着的，实发金额都在", () => {
  const t = out("序号 姓名 银行卡号 实发工资 状态 备注\n12 王建国 6222021234567890123 12000 已发 补发\n47 李素芬 6222021234567890131 13500\n48 廖凯 6222021234567890149 8800 已发\n9 庞文 6222021234567890156 12600");
  for (const x of ["12000", "13500", "8800", "12600"]) assert.ok(t.includes(x), x);
  assert.doesNotMatch(t, /622202123456/);
});

test("真折了行的账号照样整个换掉", () => {
  const t = out("交易日期 对方户名 对方账号 金额\n2024-01-10 王建国 622202123456 100000\n7890123\n2024-02-11 李素芬 622202123456 35000\n7890131");
  assert.doesNotMatch(t, /622202123456|7890123|7890131/);
  assert.ok(t.includes("100000") && t.includes("35000"));
});

test("外文表头、账号与户名合成一列的，账号同样换掉", () => {
  const no = "11050163800000001";
  for (const h of ["Date | Payee | Account No. | Amount", "Date | Payee | A/C Number | Amount", "Date | Payee | Beneficiary Account No | Amount", "日期 | 对方 | 对方账号与户名 | 金额"]) {
    const t = out(`${h}\n2024-01-10 | WANG JIANGUO | ${no} | 100000`);
    assert.ok(!t.includes(no), h);
    assert.ok(t.includes("100000"), h);
  }
  const prose = "Please quote account number and invoice 497858215333 in all letters";
  assert.equal(out(prose), prose);
});

test("一行二十万位的数字或字母不会卡住；邮箱照认", () => {
  const t0 = performance.now();
  out("1234567890".repeat(20_000));
  out("abcdefghij".repeat(20_000));
  assert.ok(performance.now() - t0 < 5000);
  const t = out("联系邮箱：wang.jg+law@example.com，抄送 x@a@li-min@mail.example.cn");
  assert.doesNotMatch(t, /wang\.jg|li-min/);
});
