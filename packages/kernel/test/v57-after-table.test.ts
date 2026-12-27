/** 整份重交时，表格后面那几段掉进下一个标题下面的，按上一版放回（V57）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { afterTableNote, keepAfterTable } from "../src/services/after-table.ts";
import { sectionsOfDocx } from "../src/tools/tools/edit-draft.ts";
import { createDocx } from "@zr-legal/docx-engine";

const T = { columns: ["款项", "金额"], rows: [["竣工验收款", "3,751.43"]] };
const LATER = "2026年12月24日之后的违约金，应以届时实际未付的上述到期工程款为基数，按合同约定的每日万分之三计算至实际清偿之日。";
const FEE = "现有合同文本未约定由答辩人承担律师费，被答辩人应就此承担举证责任。";
const first = [
  { heading: "三、关于第二项诉讼请求", paragraphs: ["截至2026年12月24日，违约金如下："], table: T },
  { heading: "", paragraphs: [LATER] },
  { heading: "四、关于律师费", paragraphs: [FEE] },
];

test("并进下一个标题的，放回表格后面；带回应标记、改了几个字的也认得", () => {
  const again = [first[0]!, { heading: "四、关于律师费", paragraphs: [`〖回应 2〗${LATER.replace("上述到期", "到期")}`, FEE] }];
  const r = keepAfterTable(first, again);
  assert.deepEqual(r.sections.map((s) => [s.heading, s.paragraphs!.length, !!(s as { table?: unknown }).table]), [["三、关于第二项诉讼请求", 1, true], ["", 1, false], ["四、关于律师费", 1, false]]);
  assert.match(afterTableNote(r.moved).after_table!, /表格后面的 1 段.*已按上一版放回/);
});

test("本来就写对的、上一版没有表后段落的、挪去别处的，一律不动", () => {
  assert.deepEqual(keepAfterTable(first, first), { sections: first, moved: [] });
  assert.equal(keepAfterTable([first[0]!, first[2]!], [first[0]!, { heading: "四、关于律师费", paragraphs: [LATER, FEE] }]).moved.length, 0);
  const elsewhere = [first[0]!, { heading: "四、关于律师费", paragraphs: [FEE, LATER] }];
  assert.deepEqual(keepAfterTable(first, elsewhere).sections, elsewhere, "不在标题下第一段的，是助手另有安排");
  assert.deepEqual(afterTableNote([]), {});
});

test("从写成的 Word 读回来，同样认得表格后面的段落", () => {
  const was = sectionsOfDocx(createDocx("民事答辩状", first as never, {})).sections;
  assert.equal(keepAfterTable(was as never, [first[0]!, { heading: "四、关于律师费", paragraphs: [LATER, FEE] }]).moved.length, 1);
});
