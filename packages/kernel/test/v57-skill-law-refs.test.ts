/**
 * V57（D-701）：方法正文里写死的法条，构建时逐处对照法规库现行条文。
 * 起因：律师法 2026 年修正后利益冲突由第三十九条变成第四十二条，访谈纪要方法仍写第三十九条；民事诉讼法、仲裁法早已入库，管辖规则表还写着二十来处“条号待核”。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error 构建脚本是 .mjs，没有类型声明
import { checkLawRefs, contextOf, loadLaws } from "../../../content/skills/check-law-refs.mjs";

const laws = loadLaws();
const run = (text: string, reg: object = {}): string[] => checkLawRefs([{ path: "x/SKILL.md", text }], reg, laws);

test("旧条号、不存在的条号、张冠李戴的条号都拦下", () => {
  assert.match(run("是否存在利益冲突，由律师按律师法第三十九条判断。").join(), /对不上/);
  assert.deepEqual(run("不得在同一案件中为双方当事人担任代理人，也不得代理有利益冲突的法律事务（律师法第四十二条）。"), []);
  assert.match(run("见仲裁法第九十九条。").join(), /没有这一条（共 96 条）/);
  // 公司法 2023 年修订后第一百五十一条是发行新股，股东代表诉讼在第一百八十九条：条号还在，说的不是这件事
  assert.match(run("| 监事不起诉时，股东可以自己起诉（股东代表诉讼） | 公司法第 151 条 |").join(), /对不上/);
  assert.deepEqual(run("| 监事会收到书面请求后拒绝提起诉讼的，股东有权为公司利益以自己的名义直接向人民法院提起诉讼 | 公司法第 189 条 |"), []);
});

test("人看过原文登记过的放行；登记的那句不在条文里了就报错；没人用的登记要删", () => {
  const text = "违约金调减参照合同编通则解释第六十五条。";
  assert.equal(run(text).length, 1);
  assert.deepEqual(run(text, { checked: { "合同编通则解释#65": "超过造成损失的百分之三十" } }), []);
  assert.match(run(text, { checked: { "合同编通则解释#65": "超过造成损失的百分之五十" } }).join(), /已不在现行条文里/);
  assert.match(run("没有引法条。", { checked: { "民法典#585": "约定的违约金" } }).join(), /已没有方法在用/);
});

test("库里已有的法不写“条号待核”“没有收录”；库里没有的、只收了目录的可以写", () => {
  assert.match(run("| 合同转让后管辖协议的效力 | 民诉法解释相关条文（待核） |").join(), /已在法规库/);
  assert.match(run("本机法规库可能未收录民事诉讼法。").join(), /已在法规库/);
  assert.deepEqual(run("网络数据安全管理条例只收目录、未收录条文。"), []);
  assert.deepEqual(run("加班费基数的地方口径待核。"), []);
});

test("已登记换版的法不写死条号；说旧条号的要写明是旧的", () => {
  assert.match(run("侵犯注册商标专用权的情形见商标法第五十七条。").join(), /2027-01-01 起换新版/);
  const reg = { old_numbers: { "民事诉讼法#100": "旧条号" } };
  assert.deepEqual(run("该规定援引的是旧法条号（“民事诉讼法第一百条”），对应现行第一百零三条。", reg), []);
  assert.ok(run("申请保全见民事诉讼法第一百条。", reg).length > 0);
});

test("表格按整行对、正文按那一句对", () => {
  const t = "甲句。乙句说民法典第五百八十五条，违约金；丙句。";
  assert.equal(contextOf(t, t.indexOf("民法典")), "乙句说民法典第五百八十五条，违约金");
  const row = "| 违约金调整 | 民法典第 585 条 |";
  assert.equal(contextOf(`x\n${row}\ny`, 2 + row.indexOf("民法典")), row);
});

test("随附的方法全部通过，登记的每一条都在用", () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/skills/dist/skills.manifest.json", import.meta.url)), "utf8")) as { files: { path: string }[] };
  const dir = fileURLToPath(new URL("../../../content/skills/dist/trusted/", import.meta.url));
  const files = manifest.files.filter((f) => f.path.endsWith(".md")).map((f) => ({ path: f.path, text: readFileSync(dir + f.path, "utf8") }));
  const reg = JSON.parse(readFileSync(fileURLToPath(new URL("../../../content/skills/law-refs.json", import.meta.url)), "utf8")) as object;
  assert.deepEqual(checkLawRefs(files, reg, laws), []);
});
