/** V56 第九轮安全评审（D-610～D-613）：底端、居中对齐的扫描花名册，写明过的姓名处处要换，地方、场所、公司简称不当人。姓名、号码均为虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const run = (t: string) => {
  const k = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] });
  const text = k.tokenize(t).text;
  return { text, persons: k.table().filter((e) => e.category === "person").map((e) => e.value), values: k.table().map((e) => e.value) };
};
const persons = (t: string) => run(t).persons;
const ROSTER = "孙立军 鲍春梅 廖凯 余思远 褚晓燕 庞文".split(" ");

/** 底端对齐：号码的上半截在姓名那一行的上面。 */
const BOTTOM = `员工花名册（虚构）
序号 姓名 | 身份证号 | 联系电话 岗位
3205831968010 139200000
1 孙立军 | 42017 | 00 | 钳工
1101051971060 139223456
2 鲍春梅 | 52082 | 71 | 焊工
4403061974110 139246913
3 廖凯 | 6215X | 42 | 叉车工
3205831977040 139270370
4 余思远 | 72227 | 13 | 质检员
1101051980090 139293826
5 褚晓燕 | 82292 | 84 | 钳工
1101051998031 139434567
11 庞文 | 4271X | 10 | 叉车工`;
/** 居中对齐：一部分行的上半截跟着姓名，一部分单独在上面，序号有时跟着上半截走。 */
const MIDDLE = `员工花名册（虚构）
序号 姓名 性别 身份证号 | 联系电话 岗位
1 | 3205831968010 139200000
孙立军 男 | 42017 | 00 | 钳工
2 鲍春梅 女 1101051971060 139223456 焊工
52082 | 71
3 | 4403061974110 139246913
廖凯 男 | 6215X | 42 | 叉车工
4 余思远 女 3205831977040 139270370 质检员
72227 | 13
1101051980090 139293826
5 褚晓燕 男 | 82292 | 84 | 钳工
1101051998031 139434567
11 庞文 男 | 4271X | 10 | 叉车工`;

test("扫描的花名册，号码折行、底端或居中对齐：上下两截都盖住，姓名都换（M1）", () => {
  for (const [name, t] of [["底端", BOTTOM], ["居中", MIDDLE]] as const) {
    const r = run(t);
    assert.ok(!/\d{7}/.test(r.text), `${name}：${r.text}`);
    for (const p of ROSTER) assert.ok(!r.text.includes(p), `${name}：${p}`);
    assert.ok(!r.persons.some((p) => /工/.test(p)), `${name}：叉车工、质检员不是人：${r.persons.join("、")}`);
    assert.match(r.text, /叉车工/);
  }
  assert.ok(run(BOTTOM).values.includes("320583196801042017"), "两截接成一个号");
  // 列没切开、尾数没读出来的
  const cut = run("序号 姓名 | 身份证号 | 联系电话 | 岗位\n1 孙立军 3205831968010 139200000 | 钳工\n3 廖凯 | 叉车工\n6 蒲俊杰 4403061983020 139317283 焊工\n92362 | S55\n");
  assert.ok(!/\d{7}/.test(cut.text) && !cut.text.includes("廖凯"), cut.text);
});

test("合同里的金额表不受影响：没有证件号、电话表头的不盖", () => {
  for (const t of ["序号 品名 | 数量 | 金额\n1 阀门 | 1200 | 1380000\n2 水泵 | 300 | 1390000", "第一期 1500000 1390000\n第二期 3600"]) assert.equal(run(t).text, t);
});

test("“于天成”“向秋月”写明过是谁，后面怎么写都换；写着男女、法定代表人的，名字是地名也换（M2）", () => {
  for (const n of ["于天成", "向秋月", "于长江", "向立春"]) {
    const r = run(`原告：${n}，男，1981年3月1日生，汉族。\n乙方代表${n}到场验货。我和${n}谈过。对账单由${n}签收，尚欠${n}货款8000元。\n具状人：${n}`);
    assert.ok(!r.text.includes(n), `${n}：${r.text}`);
  }
  assert.ok(!run("法定代表人：于长江\n合同由于长江签字，款项付给于长江。").text.includes("付给于长江"));
});

test("“位于香港”“位于昆山，联系电话……”：不是姓于的人，全篇都不动", () => {
  const t = "公司位于昆山，联系电话 0512-65231234。第九条 本合同于昆山签订，履行地位于昆山。";
  assert.deepEqual(persons(t), []);
  assert.match(run(t).text, /本合同于昆山签订，履行地位于昆山。$/);
  assert.deepEqual(persons("目标公司注册地址位于香港湾仔港湾道 1 号。本协议于香港签订，争议提交位于香港的仲裁机构。"), []);
});

test("国外城市、名镇、场所、时段写在“于、向”后面，后面断开了也不当人名；真名照认", () => {
  for (const x of ["首尔", "迪拜", "周庄", "乌镇", "机房", "泵房", "塔吊", "拂晓", "码头", "食堂"])
    for (const f of ["原告于X，被告于X，双方各执一词。", "员工于X。", "承租人于X签字盖章。", "被告于X2021年设立分店。"]) assert.deepEqual(persons(f.replaceAll("X", x)), [], f.replaceAll("X", x));
  for (const n of ["于建国", "于思琪", "向志远", "于骞", "向雨桐"]) assert.deepEqual(persons(`联系人${n}，电话见附件。`), [n]);
});

test("称呼写成“律师：”“见证律师：”的照认；公司简称、统计表里的词不当人", () => {
  for (const c of ["律师", "见证律师", "执业律师", "指派律师", "辩护律师"]) for (const n of ["陈思源", "张伟", "柴敏"]) assert.deepEqual(persons(`${c}：${n}`), [n], `${c}：${n}`);
  for (const b of ["海尔", "华润", "万科", "温氏"]) assert.deepEqual(persons(`出租人：${b}\n2024年3月1日`), [], b);
  assert.deepEqual(persons("委托人：苏宁\n2024年3月1日"), ["苏宁"], "真有人叫的照换");
  for (const w of ["应届", "童装", "单鞋", "班长"]) assert.deepEqual(persons(`1 ${w}男 仓库`), [], w);
  assert.deepEqual(persons("1 王建国男 仓库"), ["王建国"]);
});

test("只会对着一个人说的话：“我和某某谈过”“由某某个人承担”“请某某本人到庭”照认，称谓、机构不当人", () => {
  for (const n of ["王建国", "李素芬", "张伟", "赵敏", "廖凯"]) for (const f of ["我和X谈过这件事。", "上述款项由X个人承担。", "请X本人到庭。"]) assert.deepEqual(persons(f.replace("X", n)), [n], f.replace("X", n));
  for (const w of ["原告", "经理", "公司", "房东", "包工头", "高管", "施工队", "管理人", "班长", "华侨"])
    for (const f of ["我和X谈过这件事。", "上述款项由X个人承担。", "请X本人到庭。", "向X本人核实。"]) assert.deepEqual(persons(f.replace("X", w)), [], f.replace("X", w));
});
