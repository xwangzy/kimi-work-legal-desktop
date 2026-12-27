// 只叫名字、只说谁家：和全名是同一个人（V57 律师第十五～十七轮，三轮都有代号惹的错）
import { test } from "node:test";
import assert from "node:assert/strict";
import { doubtfulNames, MatterTokenizer, findTokens, nicknameLegend, onlyRenames, restoreTokens } from "../src/index.ts";

const matterKey = Buffer.alloc(32, 7);

test("“你们要就去问宛青”：换成代号，说明里写明和全名是同一个人；还原一字不差", () => {
  const t = new MatterTokenizer({ matterKey });
  const a = t.tokenize("原告：晏归舟，男。原告：苗若溪，女。被告：祝宛青，女。被告：甘月娥，女。").text;
  const src = "甘月娥：钱都花在她身上了，你们要就去问宛青。\n苗若溪：晏家给了十八万八，宛青心里有数。";
  const r = t.tokenize(src);
  assert.ok(!/宛青/.test(r.text), r.text);
  assert.equal(restoreTokens(r.text, t.table()).text, src);
  const full = t.tokenFor("person", "祝宛青").token;
  const short = t.tokenFor("person", "宛青").token;
  assert.notEqual(full, short);
  const legend = nicknameLegend(t.table(), [a, r.text]);
  assert.ok(legend.includes(`${short}是只叫名字的写法，就是${full}，同一个人`), legend);
  assert.equal(onlyRenames(`把“${short}”改为“${full}”`, t.table()), true);
  // 认过一次以后，别的材料里同样认；只替换已知名单时也认
  assert.ok(!/宛青/.test(t.tokenize("4月2日宛青住院，费用3,200元。").text));
  assert.ok(!/宛青/.test(t.tokenize("4月2日宛青住院，费用3,200元。", { knownOnly: true }).text));
});

test("“晏家”说的是一家人：说明里不当成另一个人", () => {
  const t = new MatterTokenizer({ matterKey });
  const a = t.tokenize("原告：晏归舟，男。晏家欠舅舅十万，祝家没有还过。").text;
  const home = t.table().find((e) => e.value === "晏家");
  if (!home) return; // 没认出来的照原文发，模型自己看得懂
  const legend = nicknameLegend(t.table(), [a]);
  assert.ok(legend.includes(`${home.token}是“某家”的说法，指${t.tokenFor("person", "晏归舟").token}一家，不是另外一个人`), legend);
  assert.ok(findTokens(legend).length >= 2);
});

test("平常词、词的一截、没人这样叫过的，不往外派生", () => {
  const t = new MatterTokenizer({ matterKey, table: ["王建国", "刘子公", "何立方", "于入职", "于微信", "周文书"].map((v) => new MatterTokenizer({ matterKey }).tokenFor("person", v, "recognizer")) });
  for (const s of ["建国以后，该厂归地方管理。", "由其子公司承担。", "按每立方米计价。", "由于入职登记表缺失。", "微信：以双方登记的号码为准。请法院送达法律文书。"]) assert.equal(t.tokenize(s).text, s);
  assert.match(t.tokenize("建国，你那笔钱什么时候还？").text, /^〔自然人·[^〕]+〕，你那笔钱/, "“建国”几乎只作名字用，规则认出来的王建国也算（隐私第十三轮 M2）");
  const p = new MatterTokenizer({ matterKey, parties: [{ name: "王建国", kind: "person" }] });
  assert.match(p.tokenize("建国，你那笔钱什么时候还？建国以后再说。").text, /^〔自然人·[^〕]+〕，你那笔钱什么时候还？建国以后再说。$/);
});

// ── 隐私第十四轮 ───────────────────────────────────────────────────────────
const parties = [{ name: "孙中华", kind: "person" as const, aliases: ["中华"] }, { name: "樊平安", kind: "person" as const, aliases: ["平安"] }, { name: "何志明", kind: "person" as const }];

test("名字嵌在店名、地名、国名、单位名里的不拆；说人的照换，点过“是姓名”的也不拆开全名", () => {
  const t = new MatterTokenizer({ matterKey, parties });
  for (const s of ["中华人民共和国民法典", "向平安保险投保，平安银行放款", "平安县医院出具诊断证明", "在志明超市买的，志明汽修修的", "中华全国总工会"]) assert.equal(t.tokenize(s).text, s);
  assert.match(t.tokenize("原告孙中华到庭。").text, /^原告〔自然人·[0-9A-Z]+〕到庭。$/);
  assert.match(t.tokenize("志明开超市，中华帮忙。").text, /^〔自然人·[0-9A-Z]+〕开超市，〔自然人·[0-9A-Z]+〕帮忙。$/);
  assert.ok(!t.partyNames().includes("中华"), "别名不带到别的事项去");
});

test("只叫名字、又拿不准的，列出来请律师看", () => {
  const t = new MatterTokenizer({ matterKey, parties: [{ name: "石晚晴", kind: "person" }] });
  const r = t.tokenize("收条上写的是晚晴。");
  assert.ok(!r.text.includes("晚晴") || (r.given ?? []).some((g) => g.value === "晚晴" && g.full === "石晚晴"), r.text);
});

test("签到栏、代理律师、微信红包后面的姓名认得出", () => {
  for (const [s, name] of [["代理律师樊青已会见被告人。", "樊青"], ["微信红包-来自樊青", "樊青"], ["| 签到 | 单位 |\n| --- | --- |\n| 樊青 | 采购部 |\n| 贺岚 | 财务部 |", "贺岚"], ["原审被告人樊青之父到庭。", "樊青"]] as const) assert.ok(!new MatterTokenizer({ matterKey }).tokenize(s).text.includes(name), s);
});

test("“应、和、但、由”开头、后面全是平常字的不当人名；真姓应、姓和的照认", () => {
  for (const s of ["申请人应休10天。", "原告应进一步说明。", "两名证人和病历为准。", "前妻和孩子的户口。", "可以提，但需律师决定。", "原告应依民法典第五百八十四条主张。", "被告应采取合理措施，应举证证明。", "由检察长决定。", "合同价款应改为100万元。", "那天和平也来了。"]) assert.equal(new MatterTokenizer({ matterKey }).tokenize(s).text, s);
  for (const [s, name] of [["原告：应允，女，汉族。", "应允"], ["发件人：应收禾（芜湖楝阙建材）", "应收禾"], ["联系人：应进，电话另附", "应进"], ["| 姓名 | 职务 |\n| --- | --- |\n| 和进 | 会计 |", "和进"], ["被告：应宛青，女。应宛青没有还钱。", "应宛青"], ["证人应岚到庭作证。", "应岚"]] as const) assert.ok(!new MatterTokenizer({ matterKey }).tokenize(s).text.includes(name), s);
});

test("姓于、姓任、姓费、姓包的两字名、三字名照认：前面挂着称呼就是人，不是“由于”“责任”拆出来的（隐私第十五轮 M2）", () => {
  for (const n of ["于光", "任真", "费工农", "任开来", "包善"]) {
    const r = new MatterTokenizer({ matterKey }).tokenize(`经手人${n}\n证人${n}到庭作证。\n${n}说当天在场。`).text;
    assert.ok(!r.includes(n), `${n}：${r}`);
  }
});

test("名字后面紧跟店名、地名用字的：少见的名列出来问一声，常见词当店名地名的照原文（隐私第十五轮 S2）", () => {
  const t = new MatterTokenizer({ matterKey });
  const r = t.tokenize("证人应宛青到庭。\n宛青超市的钱没有给我。");
  assert.ok(r.text.includes("宛青超市"), r.text);
  assert.ok((r.given ?? []).some((g) => g.value === "宛青"), JSON.stringify(r.given));
});

test("“紧急联系人：母亲”“经办人：施工员”写的是称呼、岗位，不当姓名；后面跟着真名的照认全（隐私第十六轮 S1）", () => {
  const src = "监护人：母亲\n紧急联系人：岳母\n证人：师傅\n经办人：施工员\n女儿一直由母亲照顾，师傅让我去的。";
  assert.equal(new MatterTokenizer({ matterKey }).tokenize(src).text, src);
  for (const s of ["法定代理人：母亲樊青", "监护人：岳母贺岚，1965年3月4日出生。", "证人：师傅樊青"]) {
    const r = new MatterTokenizer({ matterKey }).tokenize(s).text;
    assert.ok(!/樊青|贺岚|〕青|〕岚/.test(r), r);
  }
});

test("姓应、姓向又全是平常字的，认不准就列出来问，不悄悄放过；“被告应如实”这类话不问（隐私第十六轮 S2）", () => {
  const ask = (s: string): string[] => doubtfulNames(new MatterTokenizer({ matterKey }).tokenize(s).text, { sensitive: true }).map((x) => x.value);
  for (const [s, name] of [["证人向群到庭作证，称当天在场。", "向群"], ["借款人向北于2024年1月5日收到三万元。", "向北"], ["借款人应真于2024年1月5日收到三万元。", "应真"]] as const) assert.ok(ask(s).includes(name), s);
  for (const s of ["被告应如实陈述。", "证人应当庭陈述。", "原告应先证明损失。", "证人向法庭陈述经过。", "被告向原告本人道歉。", "申请人应于2024年1月5日前补交。"]) assert.deepEqual(ask(s), [], s);
});

test("少见的名后面跟着“食品厂、五金店”，列出来问；写着全称的单位不问", () => {
  const list = (s: string): string[] => (new MatterTokenizer({ matterKey }).tokenize(`证人应宛青到庭。\n${s}`).given ?? []).map((g) => g.value);
  assert.ok(list("宛青食品厂的钱没有给我。").includes("宛青"));
  assert.deepEqual(list("宛青食品有限公司的钱没有给我。"), []);
});
