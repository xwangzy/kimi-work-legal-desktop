/** V56：别的事项的当事人一律换成代号（D-561）；平常的词不当人名，也不被早先误认的名字换坏（D-560）。名称全部虚构。 */
import assert from "node:assert/strict";
import test from "node:test";
import { MatterTokenizer } from "../src/index.ts";

const matterKey = Buffer.alloc(32, 9);
const orgs = (...names: string[]) => names.map((value) => ({ value, category: "org" as const }));
const plain = (t: string) => t.replace(/〔(机构|自然人)·\w+〕/g, "〔$1〕");

test("别的事项的当事人：不论律师写的、模型写的都换；全称优先于早先记下的简称；本事项自己的名称不拆坏", () => {
  const others = [...orgs("霁野铸造有限公司", "霁野铸造"), { value: "裴云起", category: "person" as const }];
  const t = new MatterTokenizer({ matterKey, others });
  assert.equal(plain(t.tokenize("同霁野铸造案").text), "同〔机构〕案");
  for (const o of [{}, { knownOnly: true }]) assert.equal(plain(t.tokenize("设备和霁野铸造有限公司案里的是同一台，裴云起点过数", o).text), "设备和〔机构〕案里的是同一台，〔自然人〕点过数");
  assert.ok(t.table().some((e) => e.value === "霁野铸造有限公司" && e.source === "other_matter"), "记进令牌表，成果里能还原");
  const mine = new MatterTokenizer({ matterKey, parties: [{ name: "霁野铸造（苏州）有限公司", kind: "org" }], others });
  assert.equal(plain(mine.tokenize("霁野铸造（苏州）有限公司与霁野铸造有限公司签约").text), "霁野铸造（苏州）有限公司与〔机构〕签约");
  // 后面跟“与该……公司”的照样换（V57 架构第六轮 C1）
  assert.equal(plain(t.tokenize("霁野铸造有限公司与该物流公司签订运输合同，裴云起和原餐饮管理公司没有关系。").text), "〔机构〕与该物流公司签订运输合同，〔自然人〕和原餐饮管理公司没有关系。");
});

const persons = (text: string, t = new MatterTokenizer({ matterKey })) => {
  t.tokenize(text);
  return t.table().filter((e) => e.category === "person").map((e) => e.value);
};

test("角色词后直接接的平常词不是人名：介词“于、向”，星期、节日，一般词语", () => {
  for (const s of [
    "被告于一审判决后上诉。", "员工于入职时签署了保密协议。", "被告于次日，将货物取回。", "被告于法定期限内未答辩。", "原告向派出所报案。", "原告向法院提交了证据。", "原告向单位提交病假条。",
    "员工周三未到岗，也没有请假。", "员工元旦值班一天。", "员工国庆期间加班三天。", "被告明白合同约定的后果。", "被告明明知道仍然签收。", "被告强硬拒绝付款。",
  ])
    assert.deepEqual(persons(s), [], s);
});

test("真名照认：“于、向”姓的，词语一样的名字，常见姓氏", () => {
  for (const [s, name] of [
    ["被告于洪涛于2024年3月签收。", "于洪涛"], ["被告于海洋，男，1980年生。", "于海洋"], ["原告向明辩称已经付款。", "向明"], ["证人于敏，系仓库管理员。", "于敏"],
    ["被告高峰未到庭。", "高峰"], ["原告张三同律师一起到庭。", "张三"], ["被告周敏当庭认可。", "周敏"], ["被告付清泉辩称已经还款。", "付清泉"],
  ] as const)
    assert.ok(persons(s).some((x) => x === name), `${s} → ${persons(s).join("、")}`);
});

test("早先误认进令牌表的，不再换坏别处文字；真名照换", () => {
  const seed = new MatterTokenizer({ matterKey });
  const table = ["周三", "于入职", "于法定", "向法", "国庆期", "明明知", "于洪涛", "周敏"].map((v) => seed.tokenFor("person", v, "recognizer"));
  const t = new MatterTokenizer({ matterKey, table });
  for (const s of ["每周三例会，周三、周四均有打卡。", "由于入职登记表缺失，关于入职时间双方有争议。", "于法定期限内向法院提交上诉状。", "国庆期间加班。", "他明明知道。"]) assert.equal(t.tokenize(s).text, s);
  assert.equal(plain(t.tokenize("材料由于洪涛签收，周敏在场").text), "材料由〔自然人〕签收，〔自然人〕在场");
});

test("姓名头两个字恰好是词表里的词（“周文”），右边又接着平常的字：仍要认出来", async () => {
  const { recognizeNames } = await import("../src/index.ts");
  for (const [t, n] of [["联系人周文涛另行核实", "周文涛"], ["证人周文涛另行出具说明", "周文涛"], ["经办人方正宇目前在外地", "方正宇"], ["被告高峰伟拒不到场", "高峰伟"]] as const) assert.ok([...recognizeNames(t)].includes(n), `${t}：${[...recognizeNames(t)].join("、")}`);
  for (const t of ["员工周三未到岗", "被告明白合同约定的后果", "被告强硬拒绝", "原告向派出所报案"]) assert.deepEqual([...recognizeNames(t)], [], t);
});

test("“独任、独自”的头一个字不算进姓名；名字里真有“独”的照旧", async () => {
  const { recognizeNames } = await import("../src/index.ts");
  assert.deepEqual([...recognizeNames("本案由仲裁员司徒屹独任审理")], ["司徒屹"]);
  assert.deepEqual([...recognizeNames("审判员：李慎独")], ["李慎独"]);
});
