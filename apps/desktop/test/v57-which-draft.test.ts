/** V57 第八轮界面评审必改 1：话里点了名的那份文件要认对；拿不准就让律师挑，不替他定成第一份。 */
import test from "node:test";
import assert from "node:assert/strict";
import { directPlan } from "../src/lib/ask-direct.ts";
import { draftChoice, draftMeant, draftsMeant, followTarget, targetLine, touchesNamed } from "../src/lib/matter-ask.ts";

// 形状取自真实借款事项（名字虚构）：主文书在第一位，另有九份
const T = ["借款合同", "云州启樾建材有限公司股东会决议", "云州启樾物流有限公司股东会决议", "借款签约与放款说明-致蒙知行", "厂房抵押合同", "房产抵押合同", "收款确认书", "起草说明与待定事项-借款及担保文件", "连带责任保证合同", "配偶同意及共同债务确认函"].map((title, i) => ({ title, version: i === 0 ? 3 : 1, main: i === 0, artifact_version_id: `artv_${i}`, follow: { run_id: "run_1", title: "起草全套文件", document_version_ids: ["docv_1"], goal: "" } }));
const names = (words: string): string[] => draftsMeant(words, T).fits.map((x) => x.title);

test("说全名、说半个名、说是给谁的，都认得到那一份", () => {
  for (const [words, title] of [
    ["《收款确认书》标题下面加一行编号，别的文件都不动", "收款确认书"],
    ["把收款确认书里提到的合同编号改一下", "收款确认书"],
    ["把保证合同的保证期间改成三年", "连带责任保证合同"],
    ["《保证合同》的保证期间改成三年", "连带责任保证合同"],
    ["保证合同里合同编号写错了，改成 2026-3", "连带责任保证合同"],
    ["物流公司那份股东会决议的日期删掉", "云州启樾物流有限公司股东会决议"],
    ["厂房抵押合同第三条删掉", "厂房抵押合同"],
    ["给蒙总的说明改短一点", "借款签约与放款说明-致蒙知行"],
    ["起草说明里第二条删掉", "起草说明与待定事项-借款及担保文件"],
    ["配偶那份确认函加上身份证号", "配偶同意及共同债务确认函"],
  ] as const) {
    assert.deepEqual(names(words), [title], words);
    assert.equal(draftChoice(words, [], T as never)?.title, title, words);
    assert.equal(draftChoice(words, T as never, T as never)?.title, title, words);
  }
});

test("两份一样像：列出来让他挑，不替他定；挑了以后按他挑的", () => {
  for (const words of ["股东会决议的日期删掉", "抵押合同的登记费改成对方出"]) {
    const c = draftChoice(words, T as never, T as never)!;
    assert.equal(c.title, null, words);
    assert.equal(c.options.length, 2, words);
    assert.equal(draftMeant(words, T), null, words);
  }
  assert.deepEqual(draftsMeant("《厂房抵押合同》：抵押合同的登记费改成对方出", T), { named: true, fits: [T[4]], sure: true });
});

test("一句话点了几份：几份都写上，不只写第一份", () => {
  const c = draftChoice("《收款确认书》和《借款合同》的日期都改成12月30日", T as never, T as never)!;
  assert.deepEqual([c.title, c.also?.map((x) => x.title)], ["借款合同", ["收款确认书"]]);
  assert.deepEqual(names("两份股东会决议的日期都改成12月30日"), [T[1]!.title, T[2]!.title]);
  assert.equal(draftsMeant("两份股东会决议的日期都改成12月30日", T).sure, true);
  const plan = directPlan({ words: "日期都改", docs: [], fresh: false, answer: false, target: T[0] as never, also: [T[6]] as never, viewing: null, length: null }, null, new Set(["docv_1"]));
  assert.equal(plan.goal, "日期都改\n话里说到的是《借款合同》第 3 版、《收款确认书》第 1 版。");
  assert.equal(targetLine({ title: "借款合同", version: 3 }), "要改的是《借款合同》第 3 版。");
});

test("“写清楚”“补充一句”也是在改点了名的那份；要另写一份的不算", () => {
  assert.ok(touchesNamed("把厂房抵押合同里保险那一条的期限写清楚") && touchesNamed("保证合同里补充通知送达"));
  assert.ok(!touchesNamed("再写一份催款函，写明利息") && !touchesNamed("厂房抵押合同里保险期限是多久"));
});

test("没点名的取主文书；点的名这里没有的不套；让写几句说明的不算点名", () => {
  for (const words of ["把违约金改低一点", "改短一点", "照刚才说的改", "把付款期限从五日改成七日", "补充一段说明，讲清楚利息怎么算"]) {
    assert.equal(draftsMeant(words, T).named, false, words);
    assert.equal(draftMeant(words, T)?.title, "借款合同", words);
  }
  assert.equal(draftMeant("《股权转让协议》的价款改掉", T), null);
  assert.equal(draftMeant("把股权转让协议的价款改掉", T), null);
});

// V57 第九轮界面评审必改 1：表格、修订稿、同名的几封函。形状取自真实事项，名字虚构
const pick = (words: string, own: string[], all: string[]): string => {
  const at = (t: string) => ({ title: t, version: 1, main: true, follow: null, artifact_version_id: t });
  const c = draftChoice(words, own.map(at) as never, all.map(at) as never);
  return !c ? "没有" : c.title === null ? `选：${c.options.map((x) => x.title).join("｜")}` : [c.title, ...(c.also ?? []).map((x) => x.title)].join("＋");
};
test("点表格、点修订稿：认的是那一份，不拿第一份顶", () => {
  const sue = ["民事起诉状", "给柳星遥的说明", "计算明细-甲乙人寿理赔", "证据目录-柳星遥诉甲乙人寿"];
  assert.equal(pick("证据目录第3项改成复印件", sue, sue), sue[3]);
  assert.equal(pick("把起诉状和证据目录里的“甲乙人寿”都写全称", sue, sue), `${sue[0]}＋${sue[3]}`);
  assert.ok(touchesNamed("把起诉状和证据目录里的“甲乙人寿”都写全称"));
  const deal = ["审查意见书（内部稿）-增资补充协议", "01-补充协议（投资方稿）（修订稿）", "01-补充协议（投资方稿）（修改对照表）", "问题清单-增资补充协议"];
  assert.equal(pick("补充协议第三条改成按年结算", deal, deal), deal[1]);
  assert.equal(pick("第三条改成按年结算", deal, deal), deal[1], "说的是第几条，改的是合同本身");
  assert.equal(pick("意见书第二条写短一点", deal, deal), deal[0]);
  assert.equal(pick("对照表里第二行删掉", deal, deal), deal[2]);
});
test("同名的几封函：说了哪一笔的直接认，没说的让他选；一句话点了函和表格，两份都写上", () => {
  const own = ["律师函 · 2026年8月租摆费", "依据与发送前核对-2026年8月租摆费"];
  const all = [...own, "律师函 · 2026年10月花材款", "律师函 · 首批货款", "依据与发送前核对-2026年10月花材款"];
  assert.equal(pick("改一下律师函，把付款期限改成十日", own, all), `选：${own[0]}｜${all[2]}｜${all[3]}`);
  assert.equal(pick("10月花材款的律师函里把违约金那句改短一点", own, all), all[2]);
  assert.equal(pick("把首批货款那封律师函的期限改成十日", own, all), all[3]);
  assert.equal(pick("核对表第3项改成已核", own, all), `选：${own[1]}｜${all[4]}`, "表格同名、后面缀着各是哪一笔的，也先问（第十轮该改 7）");
  assert.equal(pick("8月租摆费那张核对表第3项改成已核", own, all), own[1]);
  assert.equal(pick("把律师函和核对表里的五日都改成七日", own, all), own.join("＋"));
});
test("“除了”“别动”后面点的那份不是要改的；并列着说的两份都算（架构第十七轮 S8）", () => {
  const a = ["借款合同", "保证合同", "借款合同补充协议"];
  assert.equal(pick("除了借款合同，其他都改成按季付息", a, a), `选：${a[1]}｜${a[2]}`);
  assert.equal(pick("不要动借款合同，只改保证合同的期间", a, a), a[1]);
  assert.equal(pick("借款合同别动，保证合同的期间改成三年", a, a), a[1]);
  assert.equal(pick("不要改借款合同第三条里的利率，把期限改了", a, a), a[0], "说的是合同里的一条，不是整份不动");
  assert.equal(pick("回函和说明里的金额都改成五万", ["回函", "给阮某的说明"], ["回函", "给阮某的说明"]), "回函＋给阮某的说明");
});

test("架构第十八轮 S2、S8：除了某份别的都不动，要改的就是那一份；拿来对照的、正文里引到的不算点名", () => {
  const set = (...t: string[]): any[] => t.map((title) => ({ title, version: 1, main: !/目录|核对|测算/.test(title), artifact_version_id: title }));
  const pick = (words: string, all: any[]): string => {
    const r = draftChoice(words, all, all);
    return !r ? "空" : r.title === null ? "让他挑" : [r.title, ...(r.also ?? []).map((x: any) => x.title)].sort().join("+");
  };
  const loan = set("借款合同", "保证合同", "借款合同补充协议");
  assert.equal(pick("除了保证合同，别的都不动，保证期间改成三年", loan), "保证合同");
  assert.equal(pick("除保证合同外都别改，保证期间改成三年", loan), "保证合同");
  assert.equal(pick("除了借款合同，其他两份的签订日期都改成十二月十日", loan), "保证合同+借款合同补充协议");
  assert.equal(pick("保证合同不改了，借款合同的利率改成百分之六", loan), "借款合同");
  assert.equal(pick("除了第三条，别的都不动", loan), "借款合同", "说的是条款，不是哪一份");
  const suit = set("起诉状", "证据目录", "利息测算", "财产保全申请书", "代理词提纲");
  assert.equal(pick("根据证据目录修改起诉状的事实部分", suit), "起诉状");
  assert.equal(pick("证据目录按起诉状的顺序调整", suit), "证据目录");
  assert.equal(pick("起诉状的金额改得和利息测算一致", suit), "起诉状");
  assert.equal(pick("保全申请书和起诉状的金额对不上，以起诉状为准改", suit), "财产保全申请书");
  assert.equal(pick("起诉状和证据目录里的日期都改成三月五日", suit), "证据目录+起诉状", "并列着说的仍是两份");
  assert.equal(pick("代理词的第三点删掉", suit), "代理词提纲");
  const deal = set("采购合同（修订稿）", "采购合同审查意见书", "谈判要点");
  assert.equal(pick("审查意见里关于违约金的那段删掉", deal), "采购合同审查意见书");
  assert.equal(pick("照谈判要点改合同第七条", deal), "采购合同（修订稿）");
  const notes = set("回函", "谈判要点", "给顾总的说明");
  assert.equal(pick("给顾总的那份压到一页", notes), "给顾总的说明");
  assert.equal(pick("说明里引用回函的那段改成原文", notes), "给顾总的说明");
  assert.equal(pick("回函里不要提谈判要点的内容，删掉", notes), "回函");
});

/** 催款事项：8 月、10 月两笔各有一封律师函和一张同名的核对表；8 月那件追问过一轮，表是前一轮出的。 */
const M = (title: string, id: string, runs: string[], o: { table?: boolean; main?: boolean; follow?: boolean } = {}) => ({ title, version: 3, artifact_version_id: `${id}3`, versions: [`${id}3`, `${id}2`, `${id}1`], ...(o.table ? { table: true } : {}), main: o.main ?? !o.table, runs, follow: o.follow === false ? null : { run_id: runs.at(-1)!, document_version_ids: [], title: "起草律师函" } });
const TWO = [M("律师函 · 2026年8月", "a", ["r1", "r2"]), M("律师函 · 2026年10月", "b", ["r9"]), M("依据与发送前核对-2026年8月花材款", "c", ["r1", "r2"], { table: true }), M("依据与发送前核对-2026年10月花材款", "d", ["r9"], { table: true })] as never[];
const OWN = [{ title: "律师函", version: 2, artifact_version_id: "a2" }];

test("任务页接着说：和“记录”认同一份清单——前一轮出的表也认得，说的是另一笔的不在这里改（第十轮该改 2、7）", () => {
  const t = (w: string) => followTarget(w, OWN, TWO, "r2");
  assert.deepEqual(t("把付款期限改成五日"), { picks: [{ title: "律师函 · 2026年8月", version: 3 }], sure: true, other: null });
  assert.equal(t("8月那张核对表里的滞纳金改成 0")?.picks[0]?.title, "依据与发送前核对-2026年8月花材款");
  assert.equal(t("8月那张核对表里的滞纳金改成 0")?.other, null);
  const away = t("10月那封律师函的付款期限改成七日")!;
  assert.deepEqual([away.sure, away.other?.title, away.other?.follow?.run_id], [true, "律师函 · 2026年10月", "r9"]);
  const which = t("核对表里的滞纳金改成 0")!;
  assert.deepEqual([which.sure, which.picks.map((x) => x.title), which.others?.map((x) => x.title)], [true, ["依据与发送前核对-2026年8月花材款"], ["依据与发送前核对-2026年10月花材款"]], "就在这一件的任务页上，先当是这一件的，旁边留“换一份”（第十一轮该改 4）");
  const three = [...TWO, M("律师函 · 首批花材货款", "e", ["r7"])];
  const own10 = followTarget("只改律师函的付款期限，改成十日，别的不动", [{ title: "律师函", version: 1, artifact_version_id: "b1" }], three, "r9")!;
  assert.deepEqual([own10.sure, own10.picks[0]?.title, own10.others?.length], [true, "律师函 · 2026年10月", 2]);
  assert.equal(t("这封函大概什么时候发合适？"), null, "只是问一句");
  assert.equal(followTarget("把付款期限改成五日", [], [], "r2"), null, "没有稿子");
});

test("说了“另一份”“上一封”、月份或对方名字对不上这一份的，先问，不替他定成这一页的；引号里要改的字不拿来认文件（架构第二十一轮 S4）", () => {
  const all = [M("律师函 · 2026年8月货款", "a", ["r8"]), M("律师函 · 2026年10月货款", "b", ["r10"]), M("律师函 · 首批花材货款", "c", ["r1"])] as never[];
  const got = (w: string, list = all, own = [{ title: "律师函", version: 3, artifact_version_id: "a3" }]): string => {
    const t = followTarget(w, own, list, "r8");
    return t === null ? "没有目标" : t.other ? `去：${t.other.title}` : t.sure ? t.picks.map((x) => x.title).join("｜") : "问";
  };
  for (const w of ["另一份律师函的付款期限改成十日", "另外那封律师函的付款期限改成十日", "不是这一封，是另一封律师函，期限改成十日", "上一封律师函的付款期限改成十日", "最早那封律师函的期限改成十日", "第一封律师函的期限改成十日", "上个月那封律师函的期限改成十日", "9月那封律师函的期限改成十日", "刚发出去的那封律师函期限改成十日", "给棠岩公司那封律师函的期限改成十日"]) assert.equal(got(w), "问", w);
  for (const w of ["律师函的付款期限改成十日", "律师函里8月改成10月", "律师函里的欠款月份由10月改成8月", "律师函第一段的“另行通知”删掉", "律师函里经办律师的名字打错了，应该是“沈知遥”，别的不动", "8月的律师函期限改成十日", "这封律师函的期限改成十日", "给对方的律师函，期限改成十日"]) assert.equal(got(w), "律师函 · 2026年8月货款", w);
  // 说的是函里写到的东西，不是另一封函（架构第二十三轮）
  for (const w of ["律师函里提到的那份对账单，日期改成9月30日", "律师函的附件清单加上另一份合同", "律师函里写的那封回函日期改成10月8日", "律师函末尾加一句：另附对账单一份"]) assert.equal(got(w), "律师函 · 2026年8月货款", w);
  for (const w of ["律师函，不是这封，是另一封，期限改成十日", "律师函第二封的期限改成十日"]) assert.equal(got(w), "问", w);
  assert.equal(got("十月的律师函期限改成十日"), "去：律师函 · 2026年10月货款");
  assert.equal(got("首批那封律师函的期限改成十日"), "去：律师函 · 首批花材货款");
  const tables = [M("依据与发送前核对-2026年8月绿植租摆费", "h", ["r8"], { table: true }), M("依据与发送前核对-2026年10月花材款", "k", ["r10"], { table: true })] as never[];
  const own = [{ title: "依据与发送前核对-2026年8月绿植租摆费", version: 3, artifact_version_id: "h3" }];
  assert.equal(got("另一张核对表序号3改成已核", tables, own), "问");
  assert.equal(got("《依据与发送前核对》序号3的“10月花材款已付”改成“未付”", tables, own), "依据与发送前核对-2026年8月绿植租摆费");
  assert.equal(got("花材款那份核对表序号3改成已核", tables, own), "去：依据与发送前核对-2026年10月花材款");
});

test("名字后面缀的不是哪一笔的，不当成同名", () => {
  const two = [M("股权转让协议", "a", ["r1"]), M("股权转让协议-修订稿", "b", ["r1"])] as never[];
  assert.equal(draftChoice("《股权转让协议-修订稿》第三条改短", [], two)?.title, "股权转让协议-修订稿");
});

test("“两份说明都改”说的就是那两份；“股东会那份”拿名字里的几个字指的也认（架构第十九轮）", () => {
  const two = ["律师函", "给顾总的说明", "给陆经理的说明"].map((title) => ({ title }));
  const m = draftsMeant("两份说明都把日期改成十二月一日", two);
  assert.deepEqual([m.fits.map((x) => x.title), m.sure], [["给顾总的说明", "给陆经理的说明"], true]);
  assert.equal(draftsMeant("在函里补一段说明", two).fits.map((x) => x.title).join(), "律师函", "让写几句说明的不算点名");
  const four = ["保证合同", "股东会决议", "董事会决议"].map((title) => ({ title }));
  assert.equal(draftMeant("股东会那份的表决比例改成三分之二", four)?.title, "股东会决议");
  assert.equal(draftMeant("把董事会那份的日期改一下", four)?.title, "董事会决议");
});

test("第十一轮小项：没写月份的那份也是同名的一份；书名号里只写了前半截、话里另外说了是哪一笔的，不再问", () => {
  const all = ["依据与发送前核对-2026年8月绿植租摆费", "依据与发送前核对-2026年10月花材款", "依据与发送前核对-花材供应货款"];
  assert.equal(pick("发送前核对的序号3改成已核", [all[0]!], all), `选：${all.join("｜")}`);
  assert.equal(pick("8月绿植租摆费那份《依据与发送前核对》序号3改成已核", [], all), all[0]);
  assert.equal(pick("《依据与发送前核对》序号3改成“10月5日已核”", [], all), `选：${all.join("｜")}`, "日期是要写进去的字，不是在说哪一笔");
  const two = [M("股权转让协议", "a", ["r1"]), M("股权转让协议-修订稿", "b", ["r1"])] as never[];
  assert.equal(draftChoice("股权转让协议第三条改短", [], two)?.title, "股权转让协议", "修订稿不是另一笔");
});

test("第二十四轮：说的是另一封、另一份的，不定成眼前这封；说的是函里写到的东西，照旧定这一封", () => {
  const D = (title: string, id: string, run: string, version = 1) => ({ title, version, artifact_version_id: id, versions: [id], runs: [run], main: true, follow: { run_id: run } }) as never;
  const here = (words: string, all: never[], title: string, id: string): boolean => {
    const r = followTarget(words, [{ title, version: 2, artifact_version_id: id }] as never, all, "r8");
    return !!r && !r.other && r.sure && r.picks.length === 1 && r.picks[0]!.title === (all[0] as { title: string }).title;
  };
  const letters = [D("律师函 · 2026年8月货款", "a", "r8", 2), D("律师函 · 2026年10月货款", "b", "r10"), D("律师函 · 首批花材货款", "c", "r1")];
  for (const w of ["律师函末尾加一句“特此函告”，加在10月那封里", "律师函加一段利息，花材那封", "律师函补一句逾期利息，是10月那封不是这封", "律师函加一条违约金，另一封也要加", "律师函的期限改成十日，10月那封的附件也换", "律师函期限改成十日，是另一封回函"]) assert.equal(here(w, letters, "律师函", "a"), false, w);
  for (const w of ["律师函末尾加一句“特此函告”", "律师函里提到的那份送货单，日期改成9月3日", "律师函加一句：另一份合同也已解除", "律师函里说的那封邮件，日期改成8月2日"]) assert.equal(here(w, letters, "律师函", "a"), true, w);
  const pacts = [D("还款协议 · 8月货款", "g1", "r8", 2), D("还款协议 · 10月货款", "g2", "r9"), D("还款协议 · 首批花材", "g3", "r9")];
  for (const w of ["还款协议第3条利率改成4%，是10月那份协议", "还款协议第3条利率改成4%，另一份协议", "还款协议第3条利率改成4%，花材那份协议"]) assert.equal(here(w, pacts, "还款协议", "g1"), false, w);
  assert.equal(here("还款协议第3条利率改成4%", pacts, "还款协议", "g1"), true);
});
