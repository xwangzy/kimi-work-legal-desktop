/** V56 第六轮安全评审：姓“于、向”的真名、拆成两行的号码、别的事项里像词的名字。人名、号码全部虚构。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MatterTokenizer } from "../src/index.ts";

const mk = (o: object = {}): MatterTokenizer => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [], ...o });
const run = (t: string): string => mk().tokenize(t).text;
const GIVEN = "建国 志强 志明 文博 海燕 晓明 立新 德水 玉兰 俊杰 雨桐 天宇 学文 振华 宏伟 少华 云龙 凤英 雪梅 福生 国庆 光明 海洋 和平 伟 敏 静 军 强 明 华 海 洪涛 秀兰".split(" ");
const FORMS: ((n: string) => string)[] = [
  (n) => `法定代表人：${n}，总经理。`, (n) => `乙方（签字）：${n}\n日期：2024年3月1日`, (n) => `被告${n}辩称，货物已经验收。`, (n) => `被告${n}未到庭参加诉讼。`,
  (n) => `员工${n}2021年3月入职，任仓库主管。`, (n) => `原告：${n}，男，1980年生。`,
];

test("姓于、姓向，名字恰好是个词的，标准写法里一个不漏（D-576）", () => {
  const miss = ["于", "向", "王"].flatMap((s) => GIVEN.flatMap((g) => FORMS.map((f) => [s + g, f(s + g)] as const))).filter(([n, t]) => run(t).includes(n));
  assert.deepEqual(miss.map((x) => x[1]), []);
});
test("记进事项以后，换个地方照样换", () => {
  for (const s of ["于", "向"])
    for (const g of GIVEN) {
      const n = s + g;
      const t = mk({ table: [mk().tokenFor("person", n, "recognizer")] });
      for (const line of [`对账单由${n}确认。`, `款项转给${n}。`, `我和${n}谈过。`, `${n}和王强一起去的。`, `与${n}的聊天记录。`]) assert.ok(!t.tokenize(line).text.includes(n), line);
    }
});
test("“于、向”是介词的，不当成姓", () => {
  for (const t of ["被告于一审判决后上诉。", "原告向派出所报案。", "由于国庆放假，交货顺延。", "被告于国庆节前付款。", "原告向海洋局申请许可。", "被告于建国初期成立。", "申请人向法院提交证据。"]) assert.equal(run(t), t);
});

const ids = ["320501198506123418", "11010119900307663X"];
const split = (x: string): string[] => [`${x.slice(0, 13)}\n${x.slice(13)}`, `${x.slice(0, 6)}\n${x.slice(6)}`, `${x.slice(0, 6)} ${x.slice(6, 10)} ${x.slice(10, 14)} ${x.slice(14)}`, x.replace(/(.{4})/g, "$1 ").trim(), [...x].join(" ")];
test("身份证号折成两行、分段抄写，都换成代号（D-577）", () => {
  for (const x of ids) for (const y of split(x)) {
    const o = run(`身份证号码：${y}\n电话：13812345678`);
    assert.ok(o.includes("〔证件号") && !/\d{4}/.test(o.replace(/〔[^〕]+〕/g, "")), JSON.stringify(y) + o);
  }
});
test("花名册：身份证号、手机号各折一行，每一行的人名也换", () => {
  const o = run("姓名 性别 身份证号 联系电话 岗位\n王建国 男 3205011985061\n23418\n138000011\n11\n仓库\n李素芬 女 1101011990030\n7663X\n139123456\n78\n出纳");
  assert.ok(!/王建国|李素芬/.test(o) && !/\d{4}/.test(o.replace(/〔[^〕]+〕/g, "")), o);
});
test("一列金额、日期、编号，不会被当成号码", () => {
  for (const t of ["金额\n13800\n123456\n2024-01-01", "合同编号 320501\n2024 0612 0012 34 88", "序号 数量\n1 1200\n2 3400\n3 5600\n4 7800\n5 9000", "成年 男 5\n高中 女 6"]) assert.equal(run(t), t);
});
test("汉字写的、带点的手机号", () => {
  assert.ok(run("电话一三九一二三四五六七八，欠款十二万元").includes("〔电话"));
  assert.ok(run("手机 139.1234.5678").includes("〔电话"));
});

test("别的事项的名字本身是平常的词：只在断得开的地方换（D-576）", () => {
  const t = mk({ others: [{ value: "高峰", category: "person" }, { value: "安宁", category: "person" }, { value: "平安", category: "org" }] });
  for (const s of ["用电高峰期停机两小时。", "侵害他人生活安宁的，承担责任。", "货物平安送达仓库。"]) assert.equal(t.tokenize(s).text, s);
  for (const [s, n] of [["被告高峰未到庭。", "高峰"], ["与高峰签订合同。", "高峰"], ["向平安保险索赔。", "平安"]] as const) assert.ok(!t.tokenize(s).text.includes(n), s);
});
test("冒号前是仲裁员、女方、复核人一类称呼的，后面的姓名也认", () => {
  for (const l of ["女方", "仲裁员", "陪审员", "执行法官", "公证员", "调解员", "辩护人", "复核人", "起草人", "收款人"]) assert.ok(!run(`${l}：靳小满`).includes("靳小满"), l);
});
