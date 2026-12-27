/** V57 第十三轮律师评审：自报的数对着文件核、说过的话不要求再说、别人要办几天往回数、关键事实没书证、同一部解释漏引的条。例子全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { alreadySaid, askCheckMessages, latestStart, parseAskCheck, sentenceOf } from "../src/services/ask-check.ts";
import { choiceCheckMessages, chosenIssues, parseChoiceCheck } from "../src/services/choice-check.ts";
import { citedLabels, lawExcerptLines, lawRefsIn, siblingLines } from "../src/services/independent-review.ts";
import { mustCheckForReview, mustCheckOf, topicsOf } from "../src/services/must-check.ts";
import { pageLimitTarget } from "../src/services/page-limit.ts";
import { clausesChanged, fewSaidIssues, pagesSaid, pagesSaidIssue } from "../src/services/said-numbers.ts";
import { LAWDB_SHIPPED } from "./helpers.ts";

const pub = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/keys/content-signing-dev.pub.json", import.meta.url)), "utf8")).publicKeyPem;
const lawdb = openLawdb(LAWDB_SHIPPED, { expectedSignerPubPem: pub });

test("答复自己报的页数：认得出说的是哪一份；材料页码、别的文件不算；排出来更多才报", () => {
  const files = ["给周某的说明.docx", "民事起诉状.docx", "费用测算.xlsx"];
  const at = (s: string): string => pagesSaid(s, files, [files[0]!]).map((x) => `${x.file}:${x.about ? "约" : ""}${x.pages}`).join();
  assert.equal(at("《给周某的说明》两页内，检查通过。"), "给周某的说明.docx:2");
  assert.equal(at("说明已经压到约 3 页。"), "给周某的说明.docx:约3");
  assert.equal(at("一页《民事起诉状》已写好。"), "民事起诉状.docx:1");
  assert.equal(at("《民事起诉状》、一页的材料清单都在。"), "");
  assert.equal(at("合同原件 12 页；证据第 3 页有签字。"), "");
  const [x] = pagesSaid("《给周某的说明》两页内，检查通过。", files, [files[0]!]);
  assert.equal(pagesSaidIssue(x!, 2), null);
  assert.match(pagesSaidIssue(x!, 4)!.problem, /排出来是 4 页/);
  assert.equal(pagesSaidIssue({ ...x!, about: true }, 3), null, "说“约”的差一页不报");
});

test("只动了几处：对着修订稿数；写了实际条数的、真改得少的不报", () => {
  const diff = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `［修改前］第${"一二三四五六七八九"[n - 1]}条 原文${n}\n［修改后］第${"一二三四五六七八九"[n - 1]}条 新文${n}`);
  assert.equal(clausesChanged(diff), 9);
  assert.equal(clausesChanged([...diff, "［修改前］第九条 另一句\n［修改后］第九条 又一句"]), 9, "同一条里两处算一条");
  const doc = (text: string) => [{ filename: "给周某的说明.docx", text }];
  assert.equal(fewSaidIssues(diff, doc("我们只动了要害几处，其余没大动。")).length, 1);
  assert.equal(fewSaidIssues(diff, doc("我们一共改了 9 处，其余没有改动。")).length, 0);
  assert.equal(fewSaidIssues(diff.slice(0, 4), doc("只动了要害几处。")).length, 0);
  assert.equal(fewSaidIssues(diff, [{ filename: "合同修订稿.docx", text: "其余没大动。" }]).length, 0);
});

test("“写一份说明，不超过两页”：页数跟在逗号后面，说的就是那份说明；“全文控制在”不是", () => {
  const files = ["合同审查意见书.docx", "给周某的说明.docx"];
  assert.deepEqual(pageLimitTarget("审查这份合同，再给周某写一份说明，不超过两页，他要转给合伙人。", files), { limit: 2, filename: "给周某的说明.docx" });
  assert.notEqual(pageLimitTarget("出审查意见，另附一份说明，全文控制在十页以内。", files)?.filename, "给周某的说明.docx");
});

const goal = "请写起诉状，再给周某写一份说明：能不能要回来，最晚哪天要起诉。";
const suit = { filename: "民事起诉状.docx", text: "2026年3月18日，工程经建设单位、监理单位共同验收合格并交付使用。\n原告于2026年9月2日发出催款函（证据3）。" };
const note = { filename: "给周某的说明.docx", text: "三、能不能要回来\n能要回来，先要对方欠的 186,400 元；最晚 2027 年 1 月 6 日之前要把申请交到法院，过了这一天对方的钱就付走了。" };
const reply = "起诉状和说明都写好了。12月31日向法院交保全申请。";
const parse = (rows: string, o: object = {}) => parseAskCheck(rows, { goal, docs: [suit, note], reply, ...o });

test("说过的话不要求再说一遍：现稿里已经写着的撤掉，真缺的留下，数不一样的留下", () => {
  const text = note.text;
  assert.equal(alreadySaid("第一段应加：“能要回来，先要对方欠的 186,400 元；最晚 2027 年 1 月 6 日之前把申请交到法院”", text), true);
  assert.equal(alreadySaid("第一段应加：“能要回来，先要对方欠的 212,000 元；最晚 2027 年 1 月 6 日之前把申请交到法院”", text), false);
  assert.equal(alreadySaid("应加：“法院判决以后对方还是不付的，可以申请强制执行，两年之内要提出来”", text), false);
  const row = (gap: string) => `要求｜能不能要回来｜没做全｜给周某的说明.docx｜${gap}`;
  assert.equal(parse(row("第一段应加：“能要回来，先要对方欠的 186,400 元；最晚 2027 年 1 月 6 日之前把申请交到法院”")).length, 0);
  assert.equal(parse(row("应加：“法院判决以后对方还是不付的，可以申请强制执行，两年之内要提出来”")).length, 1);
});

test("往回数：别人要办几天，跳过周末和元旦，再留一天；数得宽松的、日子颠倒的不管", () => {
  assert.equal(latestStart("2026-12-31", "2027-01-06", 2), "2026-12-30");
  assert.equal(latestStart("2026-12-31", "2027-01-06", 4), "2026-12-28");
  assert.equal(latestStart("2026-12-14", "2027-01-06", 4), null);
  assert.equal(latestStart("2027-01-07", "2027-01-06", 2), null);
  assert.equal(latestStart("2026-13-40", "2027-01-06", 2), null);
  const row = "要求｜能不能要回来｜做到了｜给周某的说明.docx｜无\n排得太紧｜12月31日向法院交保全申请｜2026-12-31｜2027-01-06｜4 个工作日";
  const [x] = parse(row, { today: "2026-12-24" });
  assert.match(x!.key, /^tight-date\|2026-12-31\|2027-01-06$/);
  assert.match(x!.fix, /改到最晚 2026-12-28 交出去/);
  assert.match(parse(row, { today: "2026-12-30" })[0]!.fix, /今天就办/);
  assert.equal(parse(row.replace("向法院交保全申请｜", "到法院开庭领取文书｜")).length, 0, "原句对不上的不收");
});

test("关键事实没有书证：只认诉状里真有的句子；后面跟着证据编号的不算；东西在对方手里的写明申请责令提交", () => {
  const row = (q: string, who = "竣工验收单，在对方手里") => `要求｜能不能要回来｜做到了｜给周某的说明.docx｜无\n缺证据｜${q}｜支付工程款｜${who}｜付工程款要先证明验收合格，手里没有验收单，可以向监理单位调取`;
  const [x] = parse(row("工程经建设单位、监理单位共同验收合格并交付使用"));
  assert.match(x!.key, /^no-proof\|/);
  assert.equal(x!.filename, "最终答复");
  assert.match(x!.fix, /责令提交书证申请书/);
  assert.doesNotMatch(parse(row("工程经建设单位、监理单位共同验收合格并交付使用", "监理单位"))[0]!.fix, /责令提交书证申请书/);
  assert.equal(parse(row("原告于2026年9月2日发出催款函")).length, 0, "后面就写着证据3");
  assert.equal(parse(row("被告已在结算单上签字确认全部数额")).length, 0, "诉状里没有这句");
});

test("提示词带上新的几条；律师回答里有几件事的逐件看", () => {
  const sys = askCheckMessages({ goal: `${goal}证据列成目录，页码写上，金额写出算式。`, docs: [suit, note], reply, stance: "原告" })![0]!.content;
  assert.match(sys, /排得太紧｜/);
  assert.match(sys, /关键事实｜/);
  assert.match(choiceCheckMessages({ choices: [{ ask: "怎么谈？", chose: "先发函协商；优先谈结清欠款＋放开开播" }], docs: [{ filename: "回函.docx", text: "请付款。" }], reply })![0]!.content, /先拆开，逐件看/);
  const choices = [{ ask: "怎么谈？", chose: "先发函协商；优先谈结清欠款＋放开开播" }, { ask: "签过清单吗？", chose: "没有签过" }];
  const docs = [{ filename: "回函.docx", text: "请贵司三日内付清欠款。" }];
  const got = parseChoiceCheck("1-1｜照写｜无｜无｜无\n1-2｜没照写｜先提出结清欠款并放开开播｜没有写｜答复没有说明\n1-2｜没照写｜重复的一行｜没有写｜无\n2｜照写｜无｜无｜无", choices, docs);
  assert.deepEqual(got.map((x) => [x.want, x.now]), [["先提出结清欠款并放开开播", ""]]);
  assert.throws(() => parseChoiceCheck("1-1｜照写｜无｜无｜无\n1-2｜照写｜无｜无｜无", choices, docs), /没有逐项答全/, "拆出来的件数不能顶别的项");
});

test("同一部解释里没引的条列出来给复核看；引一条的、条数太多的不列；别的法同一个条号不当成引过", () => {
  const of = (t: string) => lawRefsIn([t]);
  const two = of("依据《最高人民法院关于适用〈中华人民共和国保险法〉若干问题的解释（二）》第六条、第八条，保险公司不能拒赔。");
  const [line] = siblingLines(lawdb, two, "2026-12-24");
  assert.match(line!, /第七条 .*仍然收取保险费/);
  assert.doesNotMatch(line!, /^第六条|\n第六条/);
  assert.deepEqual(siblingLines(lawdb, of("依据《最高人民法院关于适用〈中华人民共和国保险法〉若干问题的解释（二）》第六条。"), "2026-12-24"), []);
  assert.deepEqual(siblingLines(lawdb, of("依据《最高人民法院关于适用〈中华人民共和国民事诉讼法〉的解释》第九十条、第九十一条。"), "2026-12-24"), []);
  const m = mustCheckOf("保险公司拒赔，请写起诉状，说清如实告知的事。", [], (pts) => lawExcerptLines(lawdb, [...pts], "2026-12-24"));
  const text = "保单第七条写明了宽限期。《最高人民法院关于适用〈中华人民共和国保险法〉若干问题的解释（二）》第六条、第八条。";
  const ask = mustCheckForReview(m, [text], citedLabels(lawdb, lawRefsIn([text])))[1]!.split("逐条看该不该引：")[1]!;
  assert.match(ask, /保险法》若干问题的解释（二）》第七条/);
  assert.doesNotMatch(ask, /解释（二）》第六条/);
});

test("没有资质的人施工单独一类；设备回租不当成租房子", () => {
  const ids = (g: string, ...t: string[]) => topicsOf(g, t.map((text, i) => ({ filename: `材料${i + 1}.docx`, text }))).map((x) => x.id);
  assert.ok(ids("包工头老周没有资质，干完活拿不到工程款，请写起诉状。", "劳务分包协议；验收；工程款").includes("construction-unlicensed"));
  assert.ok(!ids("请写催款函。", "车辆挂靠在运输公司名下，挂靠费每月五百元。").includes("construction-unlicensed"));
  const lease = ids("请审查这份售后回租合同。", "承租人、出租人、租金、租赁物，售后回租，融资租赁合同。");
  assert.ok(lease.includes("finance-lease") && !lease.includes("tenancy") && !lease.includes("lease"), lease.join());
});

test("排得太紧：只管交给别人的那一步；开会通知按隔满几天算、签约付款是自己这边的动作，都不报（回租新案真实回放）", () => {
  const docs = [{ filename: "给简某的说明.docx", text: "12 月 27 日前；开会通知送到舒某手里\n1 月 12 日前；按修订稿签约、放款，抵押安排写清楚\n12月31日向法院交保全申请" }];
  const got = parseAskCheck(
    ["要求｜哪几条必须谈下来｜做到了｜给简某的说明.docx：五组｜无", "排得太紧｜12 月 27 日前；开会通知送到舒某手里｜2026-12-27｜2027-01-11｜10", "排得太紧｜1 月 12 日前；按修订稿签约、放款，抵押安排写清楚｜2027-01-12｜2027-01-12｜3", "排得太紧｜12月31日向法院交保全申请｜2026-12-31｜2027-01-06｜4"].join("\n"),
    { goal: "哪几条必须谈下来", docs, reply: "写好了", today: "2026-12-25" },
  );
  assert.deepEqual(got.map((x) => x.key), ["tight-date|2026-12-31|2027-01-06"]);
});

test("关键事实逐件列证据编号：写着有的不报，一份都没有的才报；答复已经说过的不再要求补", () => {
  const docs = [{ filename: "民事起诉状.docx", text: "涉案工程已经竣工验收合格并交付使用。\n被告尚欠工程款86万元。" }];
  const rows = "要求｜能不能要回来｜做到了｜民事起诉状.docx：能｜无\n关键事实｜被告尚欠工程款86万元｜证据3 结算单｜无｜无\n关键事实｜涉案工程已经竣工验收合格并交付使用｜没有｜竣工验收单，在被告手里｜付工程款要先证明验收合格，手里没有验收单，可以申请法院责令被告提交，补不到就申请质量鉴定";
  const q = { goal: "能不能要回来", docs, today: "2026-12-25" };
  const [one, ...more] = parseAskCheck(rows, { ...q, reply: "起诉状写好了。" });
  assert.equal(more.length, 0);
  assert.match(one!.key, /^no-proof\|/);
  assert.match(one!.problem, /^主要请求靠的是“涉案工程已经竣工验收合格/);
  assert.match(one!.fix, /责令提交书证申请书/);
  const said = "付工程款要先证明验收合格，现在手里没有验收单；可以申请法院责令被告提交，补不到就申请质量鉴定。";
  assert.deepEqual(parseAskCheck(rows, { ...q, reply: said }), []);
});

test("改法里那一句去掉“最终答复应补：”的开头、外层引号和句末标点", () => {
  assert.equal(sentenceOf("最终答复应补：“请今天决定是否把违约金降到日万分之五，最坏多付 3 万元。”"), "请今天决定是否把违约金降到日万分之五，最坏多付 3 万元");
  assert.equal(sentenceOf("最终答复里加一句：最坏多付 3 万元。"), "最坏多付 3 万元");
  assert.equal(sentenceOf("最坏多付 3 万元，“应付”两个字照写"), "最坏多付 3 万元，“应付”两个字照写");
});

test("没照写律师选过的写法：一条回答合成一条意见；逐条对委托那道已经报的不重复", () => {
  const u = (want: string, now = "") => ({ ask: "回函怎么写？", chose: "先提结清欠款、放开开播；写明保留违约金；不提新平台", want, now, why: "" });
  const [one, ...more] = chosenIssues([u("先提结清欠款并放开开播"), u("写明保留违约金", "不再主张违约金")]);
  assert.equal(more.length, 0);
  assert.match(one!.problem, /有 2 件没有照写：（1）先提结清欠款并放开开播——没有写；（2）写明保留违约金——现在写的是“不再主张违约金”/);
  const asked = [{ key: "ask-missing|1", text: "写明保留违约金" }];
  assert.match(chosenIssues([u("先提结清欠款并放开开播"), u("写明保留违约金")], asked)[0]!.problem, /没有照写：先提结清欠款并放开开播——没有写$/);
  assert.deepEqual(chosenIssues([u("写明保留违约金")], asked), []);
  // 律师答过以后又改了主意的，核对的人看得到
  const m = choiceCheckMessages({ choices: [{ ask: "几天内付？", chose: "送达后5日内" }], docs: [{ filename: "律师函.docx", text: "七日内支付。" }], reply: "改好了", later: "把付款期限从五日改成七日" })!;
  assert.match(m[0]!.content, /以后来说的为准/);
  assert.match(m[1]!.content, /把付款期限从五日改成七日/);
});

test("附在后面的几页、改之前几页、“没有压到两页”、“少了两页”：不是在报这份成品现在有几页（架构第十八轮 S6）", () => {
  const files = ["给周某的说明.docx"];
  const at = (s: string): number[] => pagesSaid(s, files, files).map((x) => x.pages);
  for (const s of ["《给周某的说明》后面附了借条 1 页", "《给周某的说明》从 2 页改成了现在的样子", "《给周某的说明》没有压到 2 页", "《给周某的说明》比上一版少了 2 页", "《给周某的说明》原来 4 页"]) assert.deepEqual(at(s), [], s);
  assert.deepEqual(at("《给周某的说明》现在 2 页"), [2]);
  assert.deepEqual(at("《给周某的说明》从 4 页改成 2 页"), [2]);
});
