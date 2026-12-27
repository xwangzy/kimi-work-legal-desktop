/** 地址的简短写法：别处只写路名、小区名的，与财产表里那一处是同一个代号，或者由代号说明写清（V57 第九轮律师评审，D-941）。地址、姓名均为虚构。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer, addressStems, findTokens, relationLegend } from "../src/index.ts";

const make = (parties: { name: string; kind: "person" | "org" }[] = []) => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties });

test("财产表写全了地址，录像里只说“梧桐里的房子”：同一个代号，楼栋室号照留", () => {
  const t = make();
  const table = t.tokenize("房屋一；云州市梧桐里 8 幢 301 室，2004 年购买；房屋二；云州市南浦家园 5 幢 1102 室").text;
  assert.match(table, /云州市〔地址·\w+〕 8 幢 301 室/);
  const [first, second] = findTokens(table);
  const said = t.tokenize("他说：“梧桐里的房子给小满，别的你们商量着办。”盛阿姨住在南浦家园。").text;
  assert.ok(said.includes(`“${first}的房子给小满`), said);
  assert.ok(said.includes(`住在${second}。`), said);
  // 没写省市的全写法也换
  assert.ok(t.tokenize("委托人住梧桐里8幢301室。").text.includes(`${first}8幢301室`));
});

test("路名加门牌的，只写路名时另给代号，并说明它在哪一处", () => {
  const t = make();
  const full = t.tokenize("被告住所地：云溪市浦桥区亚太路 1288 号 3 幢").text;
  const short = t.tokenize("亚太路那处厂房一直空着；1288 号门口有告示，亚太路派出所来过。").text;
  assert.match(short, /^〔地址·\w+〕那处厂房/);
  assert.match(short, /亚太路派出所/);
  assert.notEqual(findTokens(full)[0], findTokens(short)[0]);
  const legend = relationLegend(t.table(), [full, short]);
  assert.ok(legend.includes(`${findTokens(short)[0]}只写了路名或小区名，本事项里在那里的地址有${findTokens(full)[0]}`), legend);
  assert.doesNotMatch(legend, /亚太/);
  assert.equal(relationLegend(t.table(), [full]), "");
});

test("公司名里带着路名、泛称的小区，不换", () => {
  const t = make([{ name: "云溪柳荫里餐饮管理有限公司", kind: "org" }]);
  t.tokenize("租赁房屋位于云溪市浦桥区柳荫里 3 幢 502 室");
  assert.equal(t.tokenize("云溪柳荫里餐饮管理有限公司已经付款。").text, "云溪柳荫里餐饮管理有限公司已经付款。");
  assert.equal(t.tokenize("该小区没有电梯，大家园区里都知道。").text, "该小区没有电梯，大家园区里都知道。");
  assert.deepEqual(addressStems("城关镇建设路 12 号金色家园 3 幢"), ["建设路", "金色家园"]);
  assert.deepEqual(addressStems("老小区 3 幢"), []);
});
