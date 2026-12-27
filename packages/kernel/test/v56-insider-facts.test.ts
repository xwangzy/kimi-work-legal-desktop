// 客户私下说的不利事实不进对外文件（V56 第九轮界面评审 T1）。材料与当事人均为虚构。
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInsiderFacts, dayKeys, insiderCheckMessages } from "../src/services/insider-facts-check.ts";

const NOTE = {
  filename: "46-客户说明.txt",
  content: [
    "客户说明（申请人口述，内部）",
    "我在公司做了快三年仓储主管，天天加班到晚上九点。公司一分钱加班费没给过。我要公司赔20万。",
    "我十月底说过不想干了，那是气话。",
    "10月16日到公司我还签过一张“加班费已结清”的纸，当时没细看，公司没给我留底，我手上也没有。",
    "9月20日我在微信里催过一次加班费。希望尽快申请仲裁，能调解也行，十万以上可以谈。",
  ].join("\n"),
};
const CHAT = { filename: "44-微信沟通记录.txt", content: "2026-09-20 申请人：加班费什么时候发？ 负责人：公司今年都难，先记着，年底一起说。\n2026-10-28 申请人：孩子没人带，月底想走。" };
const cat = (rows: string[][]) => ({ filename: "证据目录-拾野食品劳动争议.xlsx", kind: "xlsx", rows: rows.map((cells, i) => ({ where: `申请对方提供!第${i + 1}行`, cells })) }) as any;
const doc = (filename: string, ...ps: string[]) => ({ filename, kind: "docx", paragraphs: ps.map((text, i) => ({ where: `第${i + 1}段`, text })) }) as any;
const run = (docs: any[], decided = "", mats: any[] = [NOTE, CHAT]) => checkInsiderFacts(docs, mats, decided);

test("证据目录的“申请对方提供”里写了客户私下说的结清字据：报必须改，点名到行", () => {
  const r = run([cat([["1", "考勤原始记录", "被申请人掌握"], ["4", "被申请人留存的2026年10月16日涉及‘加班费已结清’字样的结算或签收文件原件（如被申请人持有）", "被申请人"]])]);
  assert.equal(r.length, 1);
  assert.equal(r[0]!.must, true);
  assert.match(r[0]!.where, /第2行/);
  assert.match(r[0]!.problem, /只有内部材料《46-客户说明》里说过/);
});

test("不带引号、换了日期写法的也认得出；谈判底线写进申请书的也算", () => {
  assert.equal(run([doc("劳动仲裁申请书.docx", "申请人于2026-10-16到公司签过一张纸，当时没有细看。")]).length, 1);
  assert.equal(run([doc("劳动仲裁申请书.docx", "申请人愿意调解，调解金额不低于100,000元。")]).length, 1);
});

test("别的材料也写着的、对我方有利的、律师自己定了要写的、只在清单里写的，都不报", () => {
  assert.deepEqual(run([doc("劳动仲裁申请书.docx", "申请人于2026年9月20日通过微信催讨加班费，负责人回复“先记着，年底一起说”。")]), []);
  assert.deepEqual(run([doc("劳动仲裁申请书.docx", "2026年10月28日，申请人在微信中提到孩子没人带。申请人长期加班至晚上九点。")]), []);
  const row = cat([["4", "2026年10月16日“加班费已结清”的签收文件原件", "被申请人"]]);
  assert.deepEqual(run([row], "把10月16日“加班费已结清”那张纸列进申请对方提供"), []);
  assert.deepEqual(run([{ ...row, filename: "提交前核对清单-拾野食品劳动争议.xlsx" }]), []);
  // 对方自己已经交了这张纸：不是我方递出去的
  assert.deepEqual(run([row], "", [NOTE, CHAT, { filename: "公司答辩书.docx", content: "申请人2026年10月16日签署《加班费已结清》确认书。" }]), []);
});

test("内部材料按律师标的用途认；标了别的用途就不按文件名猜；合同、制度写着“内部”不算", () => {
  const row = [cat([["4", "2026年10月16日“加班费已结清”的签收文件", "被申请人"]])];
  const plain = { filename: "46-说明.txt", content: NOTE.content.replace("（申请人口述，内部）", "") };
  assert.equal(run(row, "", [{ ...plain, role: "internal" }]).length, 1);
  assert.deepEqual(run(row, "", [{ ...NOTE, role: "ours" }]), []);
  assert.deepEqual(run(row, "", [{ filename: "员工手册.docx", content: `内部资料\n${NOTE.content.split("\n")[3]}` }]), []);
  assert.deepEqual(dayKeys("2026-10-16、10月16日、2026.10.16"), ["10-16"]);
});

test("专门的模型核对：内部原话和漏出去的原句都对得上才算；别的材料里有的、编的不算；没有内部材料不发请求", async () => {
  const { insiderCheckMessages, parseInsiderCheck } = await import("../src/services/insider-facts-check.ts");
  const materials = [
    { filename: "07-人力资源部内部说明（仅供代理律师）.docx", text: "他原来写的是“降低提成，被迫辞职”，我请他改成个人原因，重新写了一份。屠总最多能给两万。" },
    { filename: "01-辞职信.docx", text: "本人因个人原因辞职。" },
  ];
  const docs = [
    { filename: "劳动仲裁答辩书.docx", text: "申请人原来写的是降低提成，经人事部门建议改成个人原因后重新提交。申请人因个人原因辞职。" },
    { filename: "提交前核对清单.xlsx", text: "屠总最多能给两万" },
  ];
  const m = insiderCheckMessages({ docs, materials, orders: [{ at: null, text: "不提提成" }] })!;
  assert.match(m[1]!.content, /我方内部说明（对方看不到）[\s\S]*屠总最多能给两万[\s\S]*案卷里的其他材料[\s\S]*本人因个人原因辞职[\s\S]*律师的交代[\s\S]*要交出去的文书/);
  assert.doesNotMatch(m[1]!.content, /提交前核对清单/, "核对清单是给律师的，不算对外");
  const out = [
    "我请他改成个人原因，重新写了一份｜劳动仲裁答辩书.docx｜经人事部门建议改成个人原因后重新提交｜对方可主张被迫辞职。",
    "屠总最多能给三万｜劳动仲裁答辩书.docx｜经人事部门建议改成个人原因后重新提交｜编的内部原话",
    "本人因个人原因辞职｜劳动仲裁答辩书.docx｜申请人因个人原因辞职｜别的材料里就有",
    "屠总最多能给两万｜劳动仲裁答辩书.docx｜我方最多给两万｜稿子里没有这句",
  ].join("\n");
  const r = parseInsiderCheck(out, docs, materials);
  assert.equal(r.length, 1);
  assert.equal(r[0]!.must, true);
  assert.match(r[0]!.problem, /只该律师知道，不该写进要交出去的文件/);
  assert.deepEqual(parseInsiderCheck("无", docs, materials), []);
  assert.equal(insiderCheckMessages({ docs, materials: [materials[1]!], orders: [] }), null);
  assert.equal(insiderCheckMessages({ docs: [docs[1]!], materials, orders: [] }), null);
});

test("内部审查稿：只核里面拟给对方的条文；老板的红线、我方客户的节点写进条文要改，只写在理由和底线栏的不算", async () => {
  const { clausesToSend, insiderCheckMessages, parseInsiderCheck } = await import("../src/services/insider-facts-check.ts");
  const list = {
    filename: "问题清单-示例租赁合同.xlsx",
    text: [
      ["序号", "条款", "原文摘录（逐字）", "问题与影响", "首选修改", "可退让", "建议底线（待客户决定）", "备注"].join("\t"),
      ["1", "4.1", "年租赁利率4%。", "老板说综合成本不能过8%。", "全部费用合并计算的年化融资成本不超过8%，手续费免除。", "手续费于验收合格后三日内支付，不另计利息。", "年化不高于8%", "必争"].join("\t"),
    ].join("\n"),
  };
  const memo = { filename: "审查意见书（内部稿）-示例租赁合同.docx", text: "老板的底线是年化8%。\n问题7（第3.2条）首选修改：出卖人迟延交货的，甲方赔偿乙方因向滨禾客户交样延误被扣的每日15,000元。建议底线：至少保留迟延责任。" };
  assert.equal(clausesToSend(list), "全部费用合并计算的年化融资成本不超过8%，手续费免除。\n手续费于验收合格后三日内支付，不另计利息。");
  assert.equal(clausesToSend(memo), "出卖人迟延交货的，甲方赔偿乙方因向滨禾客户交样延误被扣的每日15,000元。");
  assert.equal(clausesToSend({ filename: "民事答辩状.docx", text: "首选修改：这里不是审查稿，一个字都不取出来。" }), "");

  const materials = [
    { filename: "01-租赁合同（对方提供）.docx", text: "年租赁利率4%。" },
    { filename: "03-财务测算与老板意见（内部）.docx", text: "老板：综合成本年化不能超过8%，超过就不做。" },
    { filename: "06-客户项目节点.docx", text: "滨禾客户：五月二十日前交样，逾期每日扣15,000元。" },
  ];
  const m = insiderCheckMessages({ docs: [list, memo], materials, orders: [] })!;
  const ask = m[1]!.content;
  assert.match(ask, /拟给对方的条文/);
  assert.doesNotMatch(ask.split("要交出去的文书")[1]!, /建议底线|老板的底线是/, "底线和理由不当成条文");
  assert.match(ask.split("案卷里的其他材料")[0]!, /客户项目节点/, "对方没见过的材料也算内部的");
  const r = parseInsiderCheck(
    ["综合成本年化不能超过8%，超过就不做｜问题清单-示例租赁合同.xlsx｜全部费用合并计算的年化融资成本不超过8%｜等于告诉对方可以要到8%", "逾期每日扣15,000元｜审查意见书（内部稿）-示例租赁合同.docx｜被扣的每日15,000元｜对方知道我方为什么急", "综合成本年化不能超过8%，超过就不做｜审查意见书（内部稿）-示例租赁合同.docx｜老板的底线是年化8%｜不在条文里，不算"].join("\n"),
    [list, memo],
    materials,
  );
  assert.deepEqual(r.map((x) => [x.filename, x.where]), [["问题清单-示例租赁合同.xlsx", "拟给对方的条文"], ["审查意见书（内部稿）-示例租赁合同.docx", "拟给对方的条文"]]);
  assert.match(r[0]!.fix, /中性写法/);
  assert.deepEqual(r.map((x) => x.must), [true, true]);
  // 意思相近、没有同一个硬数的不报：那多半是我方本来就要争取的条件
  const soft = { filename: list.filename, text: list.text.replace("全部费用合并计算的年化融资成本不超过8%，手续费免除。", "乙方法定代表人的配偶不提供任何形式的担保。") };
  const more = [...materials, { filename: "04-老板口述（内部）.txt", text: "我爱人不签，家里的房子不能搭进去。" }];
  assert.deepEqual(parseInsiderCheck("我爱人不签，家里的房子不能搭进去｜问题清单-示例租赁合同.xlsx｜乙方法定代表人的配偶不提供任何形式的担保｜对方知道我方顾虑", [soft], more), []);
  // 谈判要点里“可退让为……底线为……”不是条文
  assert.equal(clausesToSend({ filename: "审查意见书（内部稿）-加盟合同.docx", text: "保护范围首选：乙方所在城区内不再开设门店；可退让为半径三公里内不开设，底线为两公里。" }), "乙方所在城区内不再开设门店；");
});

test("拟给对方的条文：报价本身不算漏底，可退让那一栏写能让到的数也不算；首选条文写了“最多”的那个数、写了我方客户的扣款仍要改（V57 经销合同真实任务）", async () => {
  const { parseInsiderCheck } = await import("../src/services/insider-facts-check.ts");
  const list = (first: string) => ({
    filename: "问题清单-区域经销合同.xlsx",
    text: [["序号", "条款", "原文摘录", "问题与影响", "首选修改", "可退让", "建议底线", "备注"].join("\t"), ["1", "2.1", "不低于6,000,000元", "任务偏高", first, "任务改为5,000,000元，第2.2条修改不变。", "5,000,000元", "必争"].join("\t")].join("\n"),
  });
  const materials = [{ filename: "01-经销合同（供方稿）.docx", text: "年度进货额不低于6,000,000元。" }, { filename: "02-客户背景说明.docx", text: "年度任务可以接受 4,500,000 元，最多不超过 5,000,000 元。" }];
  const told = "年度任务可以接受 4,500,000 元，最多不超过 5,000,000 元";
  const offer = "2.1 乙方年度进货额不得低于4,500,000元。";
  assert.deepEqual(parseInsiderCheck(`${told}｜问题清单-区域经销合同.xlsx｜${offer}｜可据此压价\n${told}｜问题清单-区域经销合同.xlsx｜任务改为5,000,000元，第2.2条修改不变。｜知道上限`, [list(offer)], materials), []);
  const bottom = "2.1 乙方年度进货额不得低于5,000,000元。";
  assert.equal(parseInsiderCheck(`${told}｜问题清单-区域经销合同.xlsx｜${bottom}｜一上来就是底价`, [list(bottom)], materials).length, 1);
});

test("前半是凭证、后半是“本人说明”的材料也算我方私下说的；合同、往来函件、对方答复不算（V57 仲裁申请书真实任务）", async () => {
  const { insiderCheckMessages, isInsider } = await import("../src/services/insider-facts-check.ts");
  const own = { filename: "04-社保与本人说明.docx", text: "社保参保证明（摘录）\n首次参保 2014 年 8 月。\n本人说明\n1. 人事让我在一张表上签了字，好像写着“工资已结清”，我没留底。" };
  const table = { filename: "证据目录-示例劳动争议.xlsx", text: "【申请对方提供】\n1\t申请人签字的工资结算表（似写有“工资已结清”）\t被申请人保管" };
  const m = insiderCheckMessages({ docs: [table], materials: [own], orders: [] });
  assert.ok(m, "要核一次");
  assert.match(m![1]!.content.split("要交出去的文书")[0]!, /工资已结清/);
  for (const [filename, yes] of [["04-社保材料.docx", true], ["02-客户背景说明.docx", true], ["会见笔录.docx", true], ["03-内部排查记录.docx", true], ["01-技术服务合同.docx", false], ["05-对方回函.docx", false], ["02-说明书.docx", false]] as const)
    assert.equal(isInsider({ filename, content: filename.startsWith("04") ? own.text : "正文" }), yes, filename);
});

/** 客户说明里的一句，和文书照着写的一句 */
const pair = (note: string, said: string, file = "民事起诉状.docx", decided = "", at = {}) =>
  checkInsiderFacts([doc(file, said)], [{ filename: "客户情况说明.docx", content: `客户情况说明\n${note}` }, { filename: "买卖合同.pdf", content: "买卖合同 甲方 乙方 第五条 违约责任" }], decided, at);

test("对方做的事、对方认过的话，只有客户说得出来也照写，不叫删（第十三轮技术评审 M2）", () => {
  const good: [string, string][] = [
    ["2024年10月20日，被告法定代表人在电话里承认还欠我们货款十八万元。", "2024年10月20日，被告法定代表人在电话中承认尚欠原告货款18万元。"],
    ["6月3日他们就开始拖了，说资金紧张。", "自2024年6月3日起，被告以资金紧张为由开始拖欠货款。"],
    ["设备是5月20日才送到的，比合同迟了二十天。", "被告于2024年5月20日才将设备送到，比合同约定迟延二十天。"],
    ["7月8日我去仓库验货，他们的仓管签了字。", "2024年7月8日，原告到仓库验货，被告仓管人员签字确认。"],
    ["9月1日房东把门锁换了，没有通知我。", "2024年9月1日，被告擅自更换门锁，且未通知原告。"],
    ["11月12日对方项目经理承诺月底前付清，后来又说忘了。", "2024年11月12日，被告项目经理承诺月底前付清工程款。"],
    ["4月2日我催过一次，对方经理答应过下周付。", "2024年4月2日，原告催要货款，被告经理答应下周支付。"],
    ["8月18日他当着介绍人的面认了这笔账。", "2024年8月18日，被告当着介绍人的面认可该笔借款。"],
  ];
  assert.deepEqual(good.filter(([n, s]) => pair(n, s).length > 0).map(([, s]) => s), []);
  assert.deepEqual(pair("3月15日公司口头通知我不用来上班了，没有给我任何书面通知。", "2026年3月15日，被申请人口头通知申请人不用来上班，未出具任何书面通知。", "劳动仲裁申请书.docx"), []);
  // 点了对方公司的名字也认得
  assert.deepEqual(pair("6月9日栖霞装饰的经理签过一张欠条，没给我看。", "2024年6月9日，被告经理签过一张欠条。", "民事起诉状.docx", "", { counterparty: "栖霞装饰工程有限公司" }), []);
});

test("我方自己签过、认过、没做到的照样提示，请助手看清对谁不利再删，可以不删", () => {
  const bad: [string, string, string?][] = [
    ["10月16日瞿文娟叫我签过一张结算单，这件事先别提。", "2024年10月16日，原告签过一张结算单。"],
    ["8月3日我在电话里答应过他可以晚两个月付。", "2024年8月3日，原告在电话里答应过被告晚两个月付款。"],
    ["7月1日我们没有书面通知他解除，是口头说的。", "2024年7月1日，被申请人没有书面通知申请人解除，仅口头告知。", "劳动仲裁答辩书.docx"],
    ["5月6日验收单是我签的字，当时没细看。", "2024年5月6日，验收单由原告签字。"],
  ];
  for (const [n, s, f] of bad) {
    const r = pair(n, s, f);
    assert.equal(r.length, 1, s);
    assert.equal(r[0]!.must, true, s);
    assert.equal(r[0]!.judge, true, "由助手判断，不当成一定要删的错");
    assert.match(r[0]!.fix, /先看这件事对谁不利[\s\S]*是对方做的事、对方认过的话，或者是我方要用的有利事实，不删/);
  }
  // 认不出是谁做的：只提示，不触发修改
  const vague = pair("5月20日货迟了二十天才到。", "2024年5月20日，货物迟了二十天才到。");
  assert.deepEqual(vague.map((x) => x.must), [false]);
});

test("律师确认过的事实与论点，照着写不叫删；专门的模型核对也一样", async () => {
  const { insiderCheckMessages, parseInsiderCheck } = await import("../src/services/insider-facts-check.ts");
  const fact = "2024年8月3日，原告在电话里答应过被告晚两个月付款。";
  assert.deepEqual(pair("8月3日我在电话里答应过他可以晚两个月付。", fact, "民事起诉状.docx", fact), []);
  const materials = [{ filename: "客户情况说明.docx", text: "客户情况说明\n8月3日我在电话里答应过他可以晚两个月付。" }];
  const docs = [{ filename: "民事起诉状.docx", text: fact }];
  const line = `8月3日我在电话里答应过他可以晚两个月付｜民事起诉状.docx｜${fact}｜对方可主张展期`;
  assert.equal(parseInsiderCheck(line, docs, materials).length, 1);
  assert.deepEqual(parseInsiderCheck(line, docs, materials, [fact]), []);
  assert.match(insiderCheckMessages({ docs, materials, orders: [], confirmed: [fact] })![1]!.content, /律师逐条确认过的事实与论点（写了不算漏）[\s\S]*答应过被告晚两个月/);
});

test("改好给对方签的确认书也要核有没有漏我方的话；内部的确认单、送达确认书不算", async () => {
  const { isToSign, isToCounterparty } = await import("../src/services/outbound.ts");
  for (const n of ["付款安排确认书（改后稿）.docx", "收款确认书.docx", "范围确认函.docx"]) assert.ok(isToSign(n) && isToCounterparty(n), n);
  for (const n of ["送达确认书.docx", "客户信息确认书.docx", "付款安排确认书审查意见.docx", "付款安排确认书的风险说明.docx"]) assert.ok(!isToSign(n), n);
  assert.ok(insiderCheckMessages({ docs: [{ filename: "付款安排确认书（改后稿）.docx", text: "乙方银行贷款将于二月到期，甲方应于一月三十一日前支付。" }], materials: [{ filename: "委托人谈话.docx", text: "银行贷款二月到期，这句话别让对方知道。" }], orders: [] }));
});

test("“某某的话”“某某公司的要求”认成我方内部材料：别让对方知道的话才有人核；使用说明、双方会谈纪要、聊天记录不算", async () => {
  const { isInsider } = await import("../src/services/insider-facts-check.ts");
  const { guessRole } = await import("../src/services/material-triage.ts");
  const is = (filename: string, content: string): boolean => isInsider({ document_version_id: "d1", filename, content } as never);
  assert.ok(is("04-沈问渠的话.docx", "沈问渠的话（电话记录）\n“录音你们先别提。”"));
  assert.ok(is("03-青禾公司的要求.docx", "青禾公司的要求\n“免租期我要四个月，行不行？”\n“实在不行每年六个点也认，最多就到这里。你们先别说。”"));
  assert.ok(is("03-总经理的话.docx", "总经理的话（会议记录）\n“一月底必须清完。”\n“预算只批了二百六十万。”\n“年终奖就不给了。”"));
  assert.ok(!is("02-热水器使用方法的说明.docx", "热水器使用方法的说明\n先接通电源，再打开阀门。不要让儿童触碰。"));
  assert.ok(!is("01-谈成的条件.docx", "谈成的条件（双方 2026 年 12 月 20 日会谈纪要）\n价款三百万元。"));
  assert.ok(!is("02-聊天记录.docx", "沈问渠：别告诉我家里人。能不能宽限几天？要不要写个条？"));
  assert.ok(!is("03-对方说的话.docx", "“你们最多要多少？能不能别告？”"));
  assert.equal(guessRole("04-沈问渠的话.docx", "沈问渠的话\n“录音你们先别提。”", "other" as never, "原告")?.role, "internal");
});
