/** V57 D-712：主合同加四份补充协议，两处改同一条、一处冲突——现行条款要对，冲突标出、不替人选。公司与合同全部虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AmountDoc } from "../src/services/amount-check.ts";
import { checkContractHistory, clauseKey } from "../src/services/contract-history-check.ts";

const T = {
  pay0: "甲方应于货到后三十日内付清货款。",
  pay1: "甲方应于货到后四十五日内付清货款。",
  pay2: "甲方应于验收合格后六十日内付清货款。",
  late0: "乙方逾期交货的，每日按合同总价的万分之三支付违约金。",
  late3: "乙方逾期交货的，每日按逾期部分价款的万分之五支付违约金。",
  term0: "本合同有效期至2026年12月31日。",
  termA: "合同有效期延长至2027年6月30日。",
  termB: "合同有效期延长至2027年12月31日。",
};
const materials = [
  { filename: "01-设备供货合同.pdf", content: `第3.2条 ${T.pay0}\n第8.1条 ${T.late0}\n第12条 ${T.term0}` },
  { filename: "02-补充协议一.pdf", content: `原合同第3.2条修改为：${T.pay1}` },
  { filename: "03-补充协议二.pdf", content: `原合同第3.2条修改为：${T.pay2}` },
  { filename: "04-补充协议三.pdf", content: `原合同第8.1条修改为：${T.late3} ${T.termA}` },
  { filename: "05-补充协议四.pdf", content: `${T.termB}其余条款不变。` },
];
const FILES = materials.map((m, i) => [String(i + 1), m.filename.slice(3, -4), "", "", "", "", "是"]);
const CHANGES = [
  ["1", "第3.2条", "补充协议一", "2025-03-01", "修改", T.pay0, T.pay1],
  ["2", "第3.2条", "补充协议二", "2025-09-01", "修改", T.pay1, T.pay2],
  ["3", "第8.1条", "补充协议三", "2026-01-15", "修改", T.late0, T.late3],
  ["4", "第12条", "补充协议三", "2026-01-15", "修改", T.term0, T.termA],
  ["5", "第12条", "补充协议四", "2026-01-15", "修改", T.term0, T.termB],
];
const NOW = [
  ["第3.2条", "付款期限", T.pay2, "补充协议二", "2025-09-01", "2", "现行"],
  ["第8.1条", "逾期交货", T.late3, "补充协议三", "2026-01-15", "1", "现行"],
  ["第12条", "有效期", "冲突，请律师定", "补充协议三、补充协议四", "2026-01-15", "2", "冲突，请律师定"],
];
const CLASH = [["第12条", `补充协议三：${T.termA}`, `补充协议四：${T.termB}`, "同一天生效，都没有写谁优先", "2027年6月30日到期", "2027年12月31日到期"]];
const book = (over: { files?: string[][]; changes?: string[][]; now?: string[][]; clash?: string[][] } = {}): AmountDoc => {
  const rows = (name: string, columns: string[], xs: string[][]) => xs.map((cells, i) => ({ where: `${name} 第 ${i + 1} 行`, columns, cells }));
  return {
    filename: "现行条款对照表-设备供货.xlsx",
    kind: "xlsx",
    rows: [
      ...rows("文件清单", ["序号", "文件", "签署日", "生效日", "生效日的依据", "改了哪几条", "是否读全"], over.files ?? FILES),
      ...rows("沿革", ["序号", "条款", "文件", "生效日", "改法", "原来怎么写", "改成怎么写"], over.changes ?? CHANGES),
      ...rows("现行条款", ["条款", "事项", "现在怎么写", "出自", "生效日", "改过几次", "状态"], over.now ?? NOW),
      ...rows("冲突与待定", ["条款", "说法一", "说法二", "为什么定不了", "按说法一的后果", "按说法二的后果"], over.clash ?? CLASH),
    ],
  } as unknown as AmountDoc;
};
const rules = (o?: Parameters<typeof book>[0]): string[] => checkContractHistory([book(o)], materials).map((x) => x.key.split("|")[0]!);
const withNow = (i: number, row: string[]): string[][] => NOW.map((r, j) => (i === j ? row : r));

test("现行条款取最晚生效的、冲突标出来：不报", () => {
  assert.deepEqual(rules(), []);
});
test("取了中间那一次的、替人选了一个的、改动次数不对的，各报一条", () => {
  assert.deepEqual(rules({ now: withNow(0, ["第三条第二款", "付款期限", T.pay1, "补充协议一", "2025-03-01", "2", "现行"]) }), ["history-latest"]);
  assert.deepEqual(rules({ now: withNow(2, ["第12条", "有效期", T.termB, "补充协议四", "2026-01-15", "2", "现行"]) }), ["history-conflict"]);
  assert.deepEqual(rules({ now: withNow(0, ["第3.2条", "付款期限", T.pay2, "补充协议二", "2025-09-01", "1", "现行"]) }), ["history-count"]);
});
test("改写了原文、漏了现行条款、漏了一份补充协议，都报", () => {
  assert.deepEqual(rules({ now: withNow(0, ["第3.2条", "付款期限", "甲方验收后两个月内付款。", "补充协议二", "2025-09-01", "2", "现行"]) }), ["history-quote"]);
  assert.deepEqual(rules({ now: NOW.slice(1) }), ["history-missing"]);
  assert.deepEqual(rules({ files: FILES.slice(0, 4) }), ["history-doc"]);
});
test("只对某一批的例外不当成整条改掉；条号的几种写法认作同一条", () => {
  const changes = [...CHANGES, ["6", "第8.1条", "补充协议四", "2026-05-01", "只对第三批例外", T.late3, T.termB]];
  assert.deepEqual(rules({ changes, now: withNow(1, ["第8.1条", "逾期交货", T.late3, "补充协议三", "2026-01-15", "2", "现行"]) }), []);
  assert.equal(clauseKey("第八条第二款"), clauseKey("第 8.2 条"));
  assert.notEqual(clauseKey("补充协议二第3条"), clauseKey("第3条"));
});

test("成果里人名写成代号的那一段不算对不上原文", () => {
  const m = [...materials, { filename: "06-补充协议五.pdf", content: "原合同第5.1条修改为：由欧阳文签收并在三日内验收。" }];
  const row = ["6", "第5.1条", "补充协议五", "2026-06-01", "修改", "", "由〔自然人·7K2M9Q〕签收并在三日内验收。"];
  const doc = book({ files: [...FILES, ["6", "补充协议五", "", "", "", "", "是"]], changes: [...CHANGES, row], now: [...NOW, ["第5.1条", "签收", "由〔自然人·7K2M9Q〕签收并在三日内验收。", "补充协议五", "2026-06-01", "1", "现行"]] });
  assert.deepEqual(checkContractHistory([doc], m), []);
});
