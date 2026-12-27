/** V57 D-714：新规比对——用在库的《人工智能生成合成内容标识办法》对一份虚构制度：每条都要在表里，没比的写明。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { checkPolicyDiff, ruleArticles } from "../src/services/policy-diff-check.ts";

const repo = (p: string): string => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const lawdb = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem });
const NAME = "人工智能生成合成内容标识办法";
const arts = ruleArticles(NAME, lawdb, []);
const policy = { filename: "云杉传媒内容发布管理制度.docx", content: "第五条 使用人工智能生成的图片，应当在图片角落标注“AI 生成”。\n第六条 编辑对稿件真实性负责。" };

const COLS = ["序号", "新规", "条号", "新规原文", "要求是什么", "结论", "制度原文", "位置", "差什么", "建议怎么补", "谁来办", "哪天前"];
const bit = (n: number): string => arts.get(n)!.replace(/\s/g, "").slice(0, 20);
const row = (n: string, art: number, verdict: string, ours = "", fix = "", text = bit(art)): string[] => ["1", NAME, n, text, "……", verdict, ours, "", "", fix, "", ""];
const GOOD = [
  row("第四条", 4, "部分", "使用人工智能生成的图片，应当在图片角落标注“AI 生成”。", "改第五条：文字、音频、视频一并写入"),
  row("第五条", 5, "没有", "", "新增：导出文件保留元数据标识"),
  row("第六条", 6, "不适用"),
  row("第七条", 7, "不适用"),
  row("第八条", 8, "没有", "", "用户协议加一条标识说明"),
  row("第九条", 9, "待核实"),
  row("第十条", 10, "没有", "", "新增：发布时主动声明并使用平台标识功能"),
];
const SKIP = [["第一条至第三条"], ["第十一条"], ["第十二条"], ["第十三条、第十四条"]].map(([no]) => [NAME, no!, "不要求公司做具体的事"]);
const book = (rows = GOOD, skip = SKIP): AmountDoc =>
  ({
    filename: "新规要求对照表-标识办法.xlsx",
    kind: "xlsx",
    rows: [
      ...rows.map((cells, i) => ({ where: `要求对照 第 ${i + 1} 行`, columns: COLS, cells })),
      ...skip.map((cells, i) => ({ where: `没比的条款 第 ${i + 1} 行`, columns: ["新规", "条号", "为什么没比"], cells })),
    ],
  }) as unknown as AmountDoc;
const rules = (d: AmountDoc): string[] => checkPolicyDiff([d], [policy], lawdb).map((x) => x.key.split("|")[0]!);

test("新规共十四条，要求对照加没比的条款合起来覆盖每一条：不报", () => {
  assert.equal(arts.size, 14);
  assert.deepEqual(rules(book()), []);
});

test("漏了第十条、第十一条的，写出漏的是哪几条", () => {
  const hits = checkPolicyDiff([book(GOOD.slice(0, 6), SKIP.filter((r) => r[1] !== "第十一条"))], [policy], lawdb);
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.problem, /共 14 条，两张表里没有第 10、11 条/);
});

test("新规原文是概括的、写“有”却没有制度原文的、写“没有”却没说怎么补的，各报一条", () => {
  const with0 = (r: string[]): string[][] => [r, ...GOOD.slice(1)];
  assert.deepEqual(rules(book(with0(row("第四条", 4, "没有", "", "补", "平台应当对所有内容加上醒目的标签并留存六个月")))), ["newrule-rule-text"]);
  assert.deepEqual(rules(book(with0(row("第四条", 4, "有", "所有生成内容均须加注标识并留存日志。")))), ["newrule-basis"]);
  assert.deepEqual(rules(book(with0(row("第四条", 4, "有")))), ["newrule-basis"]);
  assert.deepEqual(rules(book(with0(row("第四条", 4, "没有")))), ["newrule-fix"]);
});

test("库里没有的新规按上传的文本数条，正文里提到别的条不算", () => {
  const text = { filename: "云溪市数据安全管理细则.pdf", content: "云溪市数据安全管理细则\n第一条 为了规范数据处理，制定本细则。\n第二条 单位应当指定数据安全负责人。\n第三条 违反第二条规定的，责令改正。\n第四条 本细则自2027年1月1日起施行。" };
  assert.deepEqual([...ruleArticles("云溪市数据安全管理细则", lawdb, [text]).keys()], [1, 2, 3, 4]);
  assert.equal(ruleArticles("没有这部规定", lawdb, [text]).size, 0);
});

test("写着与新规相反却标“部分”的、整改日落在周末的，点出来；标“相反”、日期是工作日的不点", () => {
  const of = (verdict: string, gap: string, due: string): string[][] => {
    const r = row("第四条", 4, verdict, "使用人工智能生成的图片，应当在图片角落标注“AI 生成”。", "改第五条");
    r[8] = gap;
    r[11] = due;
    return [r, ...GOOD.slice(1)];
  };
  const hits = checkPolicyDiff([book(of("部分", "与新规相反：制度写无须另行说明", "2026-12-27"))], [policy], lawdb);
  assert.deepEqual(hits.map((x) => x.key.split("|")[0]), ["newrule-contrary", "newrule-restday"]);
  assert.match(hits[1]!.problem, /2026-12-27（周末）/);
  assert.deepEqual(rules(book(of("相反", "与新规相反：制度写无须另行说明", "2026-12-28"))), []);
});
