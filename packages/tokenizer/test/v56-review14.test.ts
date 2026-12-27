/** V56 第十四轮技术评审：表单栏目不当成人名；写成 20240510 的日期不和折行的账号拼到一起。姓名与号码均为虚构。 */
import assert from "node:assert/strict";
import test from "node:test";
import { MatterTokenizer } from "../src/index.ts";

const run = (t: string) => {
  const k = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] });
  const text = k.tokenize(t).text;
  return { text, persons: k.table().filter((e) => e.category === "person").map((e) => e.value).sort() };
};

test("连着的表单：栏目名后面只有数字、编号的不当成说话人", () => {
  const slip = (n: number) => `过磅单\n单号：GB2024050${n}\n车号：浙A1234${n}\n毛重：45.3${n} 吨\n皮重：15.1${n} 吨\n净重：30.2 吨`;
  assert.deepEqual(run([1, 2, 3].map(slip).join("\n\n")).persons, []);
  assert.match(run(`${slip(1)}\n\n${slip(2)}\n\n货款按毛重减皮重核一遍净重，单号对不上的不付。`).text, /按毛重减皮重核一遍净重，单号/);
  const back = "房屋交付单\n房号：3-201\n水表：0132\n电表：20451\n钥匙：3 把\n\n房屋交付单\n房号：3-202\n水表：0098\n电表：18330\n钥匙：2 把";
  assert.deepEqual(run(back).persons, []);
  // 真的聊天照认，中间夹着只报数的也一样
  const chat = run("微信聊天记录\n王静：毛重多少\n张小龙：45.32\n王静：皮重呢\n张小龙：15.1 吨，单子发你了\n王静：收到");
  assert.deepEqual(["王静", "张小龙"].filter((n) => chat.text.includes(n)), []);
});

test("流水日期写成 20240510、账号折成两行：日期留着，账号两截都盖住", () => {
  const rows = [["20240510", "瞿文娟62170028", "70031234567"], ["20240511", "王建国62220812", "02009876543"], ["20240512", "骆明远62284804", "02564890018"]];
  for (const sep of [" | ", " "]) {
    const t = `记账日期 | 对方信息 | 收入 | 附言\n${rows.map(([d, a, b], i) => `${[d, a, `${3000 + i}.00`, "货款"].join(sep)}\n${b}招商银行`).join("\n")}`;
    const out = run(t).text;
    for (const [d, a, b] of rows) {
      assert.ok(out.includes(d!), `日期 ${d} 还在`);
      assert.ok(!out.includes(a!.slice(-8)) && !out.includes(b!), `账号 ${a} 两截都盖住`);
    }
  }
});
