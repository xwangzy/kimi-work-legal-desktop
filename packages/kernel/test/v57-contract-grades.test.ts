/** V57 D-705：审合同的分级只有“必须改／尽量争／可以让”一套；依据一列只有两种写法。公司名、合同全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkDeliverable } from "../src/services/deliverable-check.ts";
import { gradeOf, GRADE_LABEL } from "../src/services/grade-words.ts";

const read = (p: string): string => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const fixes = (title: string, sections: Parameters<typeof checkDeliverable>[1], re: RegExp): string[] => checkDeliverable(title, sections, { table: /清单/.test(title) }).issues.filter((i) => re.test(i.fix)).map((i) => i.text);

test("意见书、清单里出现第二套分级当场报回；只用三个词的、正文里说“重大损失”的不报", () => {
  const grade = /分级只用/;
  const opinion = (head: string, text: string) => [{ heading: head, paragraphs: [text] }];
  assert.deepEqual(fixes("审查意见书（内部稿）-采购合同", opinion("总体意见", "第 4.1 条｜重大｜必须改"), grade), ["重大"]);
  assert.deepEqual(fixes("审查意见书（内部稿）-采购合同", opinion("谈判分组", "必争：问题 1、2；可换：问题 3。"), grade), ["必争"]);
  assert.deepEqual(fixes("审查意见书（内部稿）-采购合同", opinion("总体意见", "第 4.1 条（必须改）对方迟延会造成重大损失，提示客户留出余量。"), grade), []);
  const list = (columns: string[], row: string[]) => [{ heading: "问题清单", table: { columns, rows: [row] } }];
  assert.deepEqual(fixes("问题清单-采购合同", list(["序号", "严重度", "级别"], ["1", "重大", "必须改"]), grade), ["严重度、重大"]);
  assert.deepEqual(fixes("问题清单-采购合同", list(["序号", "级别"], ["1", "必须改"]), grade), []);
  assert.deepEqual(fixes("风险评估表-采购合同", list(["序号", "严重度"], ["1", "重大"]), grade), [], "别的文书不查");
});

test("《问题清单》的依据只有两种写法：空着、写“通用建议”、只有法名、一格四条以上的报回", () => {
  const run = (...basis: string[]): string[] => checkDeliverable("问题清单-采购合同", [{ heading: "问题清单", table: { columns: ["序号", "条款", "依据来源", "依据"], rows: basis.map((b, i) => [String(i + 1), "第 4 条", "法律强制", b]) } }], { table: true }).issues.filter((i) => /“依据”一列/.test(i.text)).map((i) => `${i.text.slice(7)}｜${i.fix.slice(0, 6)}`);
  assert.deepEqual(run("《中华人民共和国民法典》第五百八十五条：违约金过分高于损失的可以请求减少", "商业安排，法律没有要求", "要点 3：付款期限", "依据待核实"), []);
  assert.deepEqual(run("", "通用建议", "—"), ["序号 1、2、3｜没有写依据："]);
  assert.deepEqual(run("《中华人民共和国民法典》"), ["序号 1｜只有法名没有"]);
  assert.deepEqual(run("《民法典》第五百零九条、第五百七十七条、第五百八十四条、第五百八十五条"), ["序号 1｜一格列了 4"]);
});

test("内核、工作台、方法里写的是同样三个词", () => {
  assert.deepEqual(Object.values(GRADE_LABEL).map(gradeOf), ["must", "should", "yield"]);
  for (const p of ["packages/kernel/src/services/review-cards.ts", "apps/desktop/src/lib/risk-ladder.ts"]) assert.match(read(p), /must: "必须改", should: "尽量争", negotiable: "可以让"/, p);
  for (const p of ["content/skills/contract-review/SKILL.md", "content/skills/contract-redline/SKILL.md"]) assert.doesNotMatch(read(p), /必争|可换|力争|严重度|必须修改|建议修改/, p);
  const steps = /## 3\. 步骤([\s\S]*?)\n## 4\./.exec(read("content/skills/contract-review/SKILL.md"))![1]!;
  assert.deepEqual([...steps.matchAll(/^(\d+[a-z]?(?:-\d+)?)\. /gm)].map((m) => m[1]), Array.from({ length: 13 }, (_, i) => String(i + 1)), "步骤从 1 连着编，不留 5b-3 这类编号");
});
