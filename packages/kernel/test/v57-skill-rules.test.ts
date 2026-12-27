/**
 * V57 方法写法的几条底线（D-703 起）：同一件事只留一套说法，已经改掉的旧说法不再回来。
 * 只查文字能判定的；写得好不好靠真实复测。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = fileURLToPath(new URL("../../../content/skills/", import.meta.url));
const SERVICES = fileURLToPath(new URL("../src/services/", import.meta.url));
const ids = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(SKILLS, d.name, "SKILL.md"))).map((d) => d.name).sort();
const read = (p: string): string => readFileSync(join(SKILLS, p), "utf8");
const agents = read("AGENTS.md");
const refs = (id: string): string[] => {
  try {
    return readdirSync(join(SKILLS, id, "references")).filter((f) => f.endsWith(".md")).map((f) => `${id}/references/${f}`);
  } catch {
    return [];
  }
};
const texts = ["AGENTS.md", ...ids.flatMap((id) => [`${id}/SKILL.md`, ...refs(id)])].map((p) => ({ p, t: read(p) }));

test("第 1 条：短处怎么说全产品一套口径——写在工作准则里，对外的话必须真实，节选写明节选、备好全文", () => {
  const rule = agents.slice(agents.indexOf("**我方的短处怎么写**"), agents.indexOf("**发出去之前换成对方读一遍**"));
  for (const re of [/必须真实/, /不替对方立论/, /要交的材料自己写着的，正文主动说清/, /法庭、仲裁庭问到的事实如实答，不隐瞒/, /节选自《××》[^”]*全文备查/, /核对清单逐条告诉律师/]) assert.match(rule, re);
  for (const id of ["labor-arbitration-draft", "defense-draft", "hearing-outline"]) assert.match(read(`${id}/SKILL.md`), /工作准则第 3 条“我方的短处怎么写”/, `${id} 引用同一条，不另立说法`);
  assert.equal(texts.filter((x) => x.p !== "AGENTS.md" && /必须真实/.test(x.t)).length, 0);
});

test("第 1 条：教人摘着交、不说明的旧说法，方法里和系统的复核、检查提示里都没有了", () => {
  const old = /不摘录前言|也不摘录可能被认定无效|等于告诉对方(?:证据还没到手|我们在回避)|一栏(?:也)?留空|交证据是整份交|目录里不写“只交哪几页/;
  assert.deepEqual(texts.filter((x) => old.test(x.t)).map((x) => x.p), []);
  for (const f of ["independent-review.ts", "answer-gap-check.ts", "argument-brief.ts", "cross-exam-check.ts"]) assert.doesNotMatch(readFileSync(join(SERVICES, f), "utf8"), old, f);
});

test("第 10 条：理由、争点不按条数凑；有几条写几条，弱的进核对清单", () => {
  assert.deepEqual(texts.filter((x) => /二至四条|2～6 个争点|3～8 条可执行/.test(x.t)).map((x) => x.p), []);
  assert.doesNotMatch(readFileSync(join(SERVICES, "argument-brief.ts"), "utf8"), /二至四条/);
  for (const id of ["defense-draft", "labor-arbitration-draft", "pleading-draft", "agency-statement"]) assert.match(read(`${id}/SKILL.md`), /有几条写几条[^\n]*弱的写进核对清单，不写进正文/, id);
});

test("第 15 条：续约通知两个日期、空白时段、先固定、拆开引、保密协议先查夹带，各在该在的方法里", () => {
  assert.match(read("performance-check/SKILL.md"), /direction: "before"[\s\S]{0,120}“须送达”日[\s\S]{0,40}“须发出”日/);
  assert.match(read("casefile-organize/SKILL.md"), /\*\*空白时段\*\*[\s\S]*\*\*先固定、别删\*\*/);
  assert.match(agents, /\*\*一处引用撑不住整句的拆开引\*\*/);
  const nda = read("contract-review/references/contract-types.md").split("## 七、保密协议")[1]!.split("\n## ")[0]!;
  assert.ok(nda.indexOf("**先查夹带**") > 0 && nda.indexOf("**先查夹带**") < nda.indexOf("**保密信息**"), "夹带排在保密条款本身之前");
});

test("第 10、11 条：自检至多八项，只列机器查不了的；哪一批改的记在升级记录里，正文只留错例", () => {
  for (const id of ids) {
    const m = /^## \d+\. ?质量自检.*?(?=^## )/ms.exec(read(`${id}/SKILL.md`));
    if (m) assert.ok((m[0].match(/^- \[ \]/gm) ?? []).length <= 8, `${id} 自检超过八项`);
    // 能由系统查的不再让模型逐个打勾：条文核验、不点名的依据、期限复算
    if (m) assert.doesNotMatch(m[0], /空泛援引|绝对化表述|calc\.deadline 算出/, id);
  }
  for (const { p, t } of texts) {
    const body = t.startsWith("---") ? t.slice(t.indexOf("\n---\n", 4)) : t;
    assert.equal(/第\s*\d+\s*批/.exec(body)?.[0], undefined, `${p} 正文里还有批次记录`);
  }
  assert.match(agents, /不写“根据相关法律规定”这类不点名的依据/);
});

test("第 11 条：几个方法共用的段落不许各改各的——除去点名本方法附件的最后一句，其余逐字相同", () => {
  const shared: readonly [string, RegExp][] = [
    ["- **律师口述的案情说明**", /它不列进[^。]*。$/],
    ["**段首标记**", /$^/],
    ["- `docx.render_report` 因“论点与依据还在等律师确认”被拒", /不得[^]*$/],
  ];
  for (const [opener, own] of shared) {
    const seen = new Map<string, string>();
    for (const id of ids) for (const line of read(`${id}/SKILL.md`).split("\n").map((l) => l.trim()).filter((l) => l.startsWith(opener))) seen.set(line.replace(own, ""), id);
    assert.equal(seen.size, 1, `${opener} 有 ${seen.size} 种写法：${[...seen.values()].join("、")}`);
  }
});
