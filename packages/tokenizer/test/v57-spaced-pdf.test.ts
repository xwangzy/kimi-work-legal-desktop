/**
 * V57：真实材料抽样（没用来调过规则的页）看出的漏换与误换。PDF 文字层在汉字与数字之间常带空格，
 * 住址与案号因此整条没换代号；占比表里的小数恰能过银行卡校验，被换成账号就算不了数。名称、号码均为虚构。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer, restoreTokens } from "../src/index.ts";

const run = (t: string, caseNumbers = false) => {
  const z = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), caseNumbers });
  const r = z.tokenize(t);
  return { text: r.text, cats: r.spans.map((s) => [s.category, t.slice(s.start, s.end)]) };
};

test("住址里汉字与数字之间带空格：照样换，与不带空格的写法同一个代号；楼栋室号照旧保留", () => {
  const a = run("住云州市白杨区星湖路 8 号院东区 16 号楼 3 层 B305"), b = run("住云州市白杨区星湖路8号院东区16号楼3层B305");
  assert.deepEqual(a.cats, [["address", "星湖路 8 号院"]]);
  assert.equal(a.text.replace(/ /g, ""), b.text);
  assert.deepEqual(run("位于 白杨区 建设路 88 号 3 号楼 1201 室，另行通知").cats, [["address", "建设路 88 号"]]);
  assert.deepEqual(run("第 3 页 共 10 页；签订地点 云州 10 号会议室").cats, []);
});

test("案号里带空格（开启时）：同一个代号；文件文号不算", () => {
  const a = run("（2024）苏 99 民初 90017 号", true);
  assert.equal(a.cats[0]![0], "case_no");
  assert.equal(a.text, run("（2024）苏99民初90017号", true).text);
  assert.deepEqual(run("国发〔2020〕 5 号", true).cats, []);
});

test("小数与跨格子的数字不是账号；真账号后面隔一格写着小数，只换账号", () => {
  assert.deepEqual(run("占比\t0.271828182845905\t0.0314159265358973\t0.014142135623731").cats, []);
  assert.deepEqual(run("银行账号\t6222 0210 0100 0423 135\t0.5").cats, [["account", "6222 0210 0100 0423 135"]]);
});

test("带 86 的座机、一格两个号码：都换", () => {
  for (const t of ["電話：86-10-55550134", "电话 +86 10 5555 0134", "电话：0000-5550134/5550135"]) assert.doesNotMatch(run(t).text, /\d{7}|\d{4} \d{4}/, t);
  assert.equal(run("合同编号 86-10-20240301-02").cats.length, 0);
});

test("换过的都能逐字还原，原来的空格不丢", () => {
  const t = "住云州市白杨区星湖路 8 号院东区 16 号楼；案号（2024）苏 99 民初 90017 号；电话 +86 10 5555 0134。";
  const z = new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), caseNumbers: true });
  const r = z.tokenize(t);
  assert.equal(restoreTokens(r.text, z.table()).text, t);
});
