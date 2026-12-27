/** 版面视图：侧栏的一处修改在编辑器里是哪一段、第几个字到第几个字。说错一个字，接受的就是别的条款。 */
import test from "node:test";
import assert from "node:assert/strict";
import { editorChange, keysOfTexts, nthOfText } from "../src/lib/doc-layout.ts";
import type { DocBlock, DocChange, DocSpan } from "../src/api-doc.ts";

const ch = (id: string, o: Partial<DocChange> = {}): DocChange => ({ id, kind: "edit", author: "AI", date: null, before: "", after: "", origin: "ai", author_id: null, ...o });
const bl = (key: string, spans: DocSpan[], changes: DocChange[] = []): DocBlock => ({ index: 0, kind: "p", text: spans.filter((s) => s.k !== "del").map((s) => s.t).join(""), base: "", label: null, section: 0, cell: null, spans, key, no: 1, changes, issues: [], issue_source: null });

test("短的修改不会认成别的段里包含它的那一处", () => {
  const blocks = [
    bl("p1", [{ t: "2.2 货到后、" }, { t: "后五日内", k: "del", c: "a" }, { t: "经甲方验收合格且开票后", k: "ins", c: "a" }, { t: "付款。" }], [ch("a", { before: "后五日内", after: "经甲方验收合格且开票后" })]),
    bl("p2", [{ t: "5.1 自" }, { t: "发货", k: "del", c: "b" }, { t: "验收合格", k: "ins", c: "b" }, { t: "之日起。" }], [ch("b", { before: "发货", after: "验收合格" })]),
  ];
  const at = editorChange(blocks, blocks[1]!.changes[0]!)!;
  assert.equal(at.para, "5.1自发货验收合格之日起。", "带上整段的字，空白不算");
  assert.equal(at.nth, 0);
  assert.deepEqual(at.cuts.map((k) => [k.kind, at.para.slice(k.from, k.to)]), [["del", "发货"], ["add", "验收合格"]]);
});

test("一模一样的段按第几处认；一处修改里字体不同的几截接成一截；整段加的里又有别的改动就不在编辑器里做", () => {
  const same = (key: string, id: string): DocBlock => bl(key, [{ t: "签字：" }, { t: "张", b: true, k: "ins", c: id }, { t: "律师", k: "ins", c: id }], [ch(id, { after: "张律师" })]);
  const blocks = [same("p1", "a"), same("p2", "b")];
  const at = editorChange(blocks, blocks[1]!.changes[0]!)!;
  assert.equal(at.nth, 1);
  assert.deepEqual(at.cuts, [{ kind: "add", from: 3, to: 6 }]);
  assert.deepEqual(nthOfText(blocks, "p2"), { text: "签字：张律师", para: "签字：张律师", nth: 1 });
  const mixed = bl("p3", [{ t: "新加一段", k: "ins", c: "w" }, { t: "又改", k: "ins", c: "x" }], [ch("w", { kind: "insert_block" }), ch("x")]);
  assert.equal(editorChange([mixed], mixed.changes[0]!), null);
  assert.equal(editorChange(blocks, ch("页眉里的")), null, "不在正文里的交给内核");
});

test("编辑器报上来的段落带着没处理的加和删，也认得回是哪一段", () => {
  const blocks = [
    bl("p1", [{ t: "付款期为" }, { t: "十", k: "del", c: "a" }, { t: "三十", k: "ins", c: "a" }, { t: "日。" }], [ch("a")]),
    bl("p2", [{ t: "付款期为三十日。" }]),
  ];
  assert.deepEqual(keysOfTexts(blocks, ["付款期为十三十日。"]), ["p1"]);
  assert.deepEqual(keysOfTexts(blocks, ["付款期为三十日。"]), ["p2"]);
});

test("点哪一格就是哪一格：一样的字按第几处认；刚写还没存的、空行，认不准就不给", () => {
  const cell = (key: string, t: string): DocBlock => bl(key, [{ t }]);
  const blocks = ["甲方", "住所：【待填】", "", "乙方", "住所：【待填】", "不动产权证书号", "【待填】", "不动产单元号", "【待填】"].map((t, i) => cell(`p${i}`, t));
  const at = (n: number): { nth: number; of: number; at: number } => {
    const full = blocks.filter((b) => b.text);
    const same = full.filter((b) => b.text === blocks[n]!.text);
    return { nth: same.indexOf(blocks[n]!), of: same.length, at: full.indexOf(blocks[n]!) };
  };
  // 光标原先在 p1，点到乙方的住所、第二个【待填】
  for (const n of [4, 8, 6, 1]) assert.deepEqual(keysOfTexts(blocks, [blocks[n]!.text], 1, [at(n)]), [`p${n}`]);
  assert.deepEqual(keysOfTexts(blocks, ["住所：【待填】"], 1), ["p1"], "没带位置的照旧取最近的");
  // 编辑器里又多打了一个【待填】、页面还没读回来：几处对不上数，按从头数第几段取最近的
  assert.deepEqual(keysOfTexts(blocks, ["【待填】"], 0, [{ nth: 2, of: 3, at: 8 }]), ["p8"]);
  assert.deepEqual(keysOfTexts(blocks, ["这一段是律师刚刚新写进去的，页面上还没有"], 3, [{ nth: 0, of: 1, at: 4 }]), []);
  assert.deepEqual(keysOfTexts(blocks, [""], 3, [{ nth: 0, of: 1, at: 2 }]), []);
  assert.deepEqual(keysOfTexts(blocks, ["页眉里的字"], 3, [null]), []);
});
