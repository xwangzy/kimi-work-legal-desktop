/** 第十二轮技术评审 M1：扫描的流水里，日期、期间、地址和账号一起折行，账号下半截那一行以时分秒、止日、门牌打头；同一天只写一次日期的表，金额不能被盖。全部虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const make = (): MatterTokenizer => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), matterId: "m-r12" } as ConstructorParameters<typeof MatterTokenizer>[0]);
const CARDS = ["6222021234567890128", "11050163845120937", "6217004319875520364", "11050163098877215"];
const NAMES = ["王建国", "李素芬", "赵小曼", "钱多多"];
const AMTS = ["3000", "4500", "13500", "72600"];

type Form = { name: string; head: string[]; row: (a: string, b: string, i: number) => [string[], string[]] };
const FORMS: Form[] = [
  { name: "日期下面折出时分秒", head: ["交易时间", "对方户名", "对方账号", "金额", "摘要"], row: (a, b, i) => [[`2024-01-${10 + i}`, NAMES[i]!, a, AMTS[i]!, "转账"], ["09:30:45", "", b, "", ""]] },
  { name: "日期下面折出时分", head: ["交易时间", "摘要", "对方户名", "对方账号", "金额"], row: (a, b, i) => [[`2024-01-${10 + i}`, "转账", NAMES[i]!, a, AMTS[i]!], ["09:30", "", "", b, ""]] },
  { name: "期间折成起、止两行", head: ["期间", "收款人", "收款账号", "金额"], row: (a, b, i) => [[`2024-0${i + 1}-01 至`, NAMES[i]!, a, AMTS[i]!], [`2024-0${i + 1}-28`, "", b, ""]] },
  { name: "年和月日折成两行", head: ["日期", "对方户名", "对方账号", "金额"], row: (a, b, i) => [["2024年", NAMES[i]!, a, AMTS[i]!], [`1月${10 + i}日`, "", b, ""]] },
  { name: "地址折出门牌号", head: ["序号", "姓名", "地址", "银行卡号", "工资"], row: (a, b, i) => [[`${i + 1}`, NAMES[i]!, "苏州市姑苏区平江路", a, AMTS[i]!], ["", "", `${12 + i} 号`, b, ""]] },
];
const JOIN: Record<string, (c: string[]) => string> = { 扫描: (c) => c.filter(Boolean).join(" "), 竖线: (c) => c.filter(Boolean).join(" | ") };

for (const f of FORMS)
  for (const [how, join] of Object.entries(JOIN))
    for (const cut of [9, 11, 12, 13])
      test(`${f.name}（${how}，前 ${cut} 位在上一行）：账号两截都换掉，金额都在`, () => {
        const text = [f.head, ...CARDS.flatMap((c, i) => f.row(c.slice(0, cut), c.slice(cut), i))].map(join).join("\n");
        const out = make().tokenize(text).text;
        const bare = out.replace(/〔[^〕]*〕/g, "〔〕");
        for (const c of CARDS) {
          assert.ok(!bare.includes(c.slice(0, cut)), `上半截还在：${c.slice(0, cut)}\n${out}`);
          assert.ok(!new RegExp(`(?<!\\d)${c.slice(cut)}(?!\\d)`).test(bare), `下半截还在：${c.slice(cut)}\n${out}`);
        }
        for (const a of AMTS) assert.ok(bare.includes(a), `金额被盖掉：${a}\n${out}`);
      });

test("同一天只写一次日期（日期那一格合并了）：下一笔自己有写全的账号，前一笔的金额不当成下半截", () => {
  const rows = [["2024-01-10", NAMES[0]!, CARDS[0]!, "13500", "货款"], ["", NAMES[1]!, CARDS[1]!, "72600", ""], ["", NAMES[2]!, CARDS[2]!, "3000", "货款"], ["2024-01-11", NAMES[3]!, CARDS[3]!, "4500", ""]];
  for (const join of [(c: string[]) => c.filter(Boolean).join(" "), (c: string[]) => c.join(" | "), (c: string[]) => c.join("\t")]) {
    const bare = make().tokenize([["交易日期", "对方户名", "对方账号", "金额", "摘要"], ...rows].map(join).join("\n")).text.replace(/〔[^〕]*〕/g, "〔〕");
    for (const a of AMTS) assert.ok(bare.includes(a), `金额被盖掉：${a}\n${bare}`);
    for (const c of CARDS) assert.ok(!bare.includes(c), bare);
  }
});
