/**
 * V57 共性问题的字典：两边认的是同一份代码；带案情的、多出来的、不认识的一律装不进去；程序核对的每一个键都归得到类。
 * 例句全部虚构。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  compareRates, IMPROVE_DICT, IMPROVE_REASONS, IMPROVE_SKILLS, IMPROVE_STAGES, improveComboOk, improveNoteProblem, improveOutcomesProblem, improveTaskProblem, noteTextProblem, touchOf, weekOf,
} from "@zr-legal/firm-trust";
import { finishReason, KEY_REASON, reasonOfAsk, reasonOfFinding, toolReason } from "../src/services/improve-codes.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("技能名单与随包技能一致；加了代码或技能而没有加字典版本，这里会失败", () => {
  const dir = join(root, "content/skills");
  const ids = readdirSync(dir).filter((x) => existsSync(join(dir, x, "SKILL.md")));
  assert.deepEqual(Object.keys(IMPROVE_SKILLS).filter((x) => x !== "general").sort(), ids.sort(), "随包技能变了：改 improve-signals.ts 的 IMPROVE_SKILLS，并把 IMPROVE_DICT 加一");
  const codes = JSON.stringify([Object.keys(IMPROVE_STAGES).sort(), Object.entries(IMPROVE_REASONS).map(([k, v]) => [k, [...v.stages].sort()]).sort(), Object.keys(IMPROVE_SKILLS).sort()]);
  const seen: Record<number, string> = { 1: "c1f13185c6b37e02", 2: "3b121bdacb1ef698" };
  assert.equal(createHash("sha256").update(codes).digest("hex").slice(0, 16), seen[IMPROVE_DICT], "字典内容变了：IMPROVE_DICT 加一，并在这里登记新摘要（旧版本的客户端还在发旧字典）");
  // 每个原因至少有一个环节收它
  for (const [k, v] of Object.entries(IMPROVE_REASONS)) assert.ok(v.stages.length > 0 && v.label && v.means, k);
});

/** 产品里程序核对用到的键前缀：直接写在 key 里的，与经本地小函数拼出来的。 */
function keyPrefixes(): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith(".ts") ? [join(d, f)] : []));
  const src = join(root, "packages/kernel/src");
  for (const f of [...walk(join(src, "services")), ...walk(join(src, "executor"))]) {
    const s = readFileSync(f, "utf8");
    if (!/CrossIssue|DocIssue|DeadlineIssue|AmountIssue/.test(s)) continue;
    for (const m of s.matchAll(/(?:key: |= |return |=> )[`"]([a-z][a-z-]+)\|/g)) out.set(m[1]!, f);
    if (/key: `\$\{(?:rule|key)\}\|/.test(s))
      for (const fn of s.matchAll(/(?:const|function) (\w+)[^\n]{0,60}?\((?:rule|key): string/g)) for (const c of s.matchAll(new RegExp(`\\b${fn[1]}\\(\\s*"([a-z][a-z-]+)"`, "g"))) out.set(c[1]!, f);
  }
  return out;
}
test("程序核对的每一个键前缀都归好了类：新加一条核对而没归类，这里会失败", () => {
  const found = keyPrefixes();
  assert.ok(found.size > 120, `只扫到 ${found.size} 个，扫描规则可能失效了`);
  assert.deepEqual([...found].filter(([k]) => !Object.hasOwn(KEY_REASON, k)).map(([k, f]) => `${k}（${f.split("/").at(-1)}）`), [], "在 improve-codes.ts 的 KEYS 里给它归一类");
  for (const r of new Set(Object.values(KEY_REASON))) assert.ok(improveComboOk("check", r), r);
});

test("复核人写的一句话按关键词归；引号里的原话不参与；归不进去记“其他”", () => {
  const cases: [string, string][] = [
    ["违约金合计写成 12,600 元，与三笔相加的数不一致，算错了", "amount"],
    ["答辩期起算日写错，应从收到副本次日起算", "date"],
    ["引用的《民法典》第五百八十五条条号有误", "law"],
    ["证据 3 的页码与目录对不上", "evidence"],
    ["材料里没有“双方口头变更交期”的记载", "unsupported"],
    ["正文第三段与第七段对交货地点的说法互相矛盾", "inconsistent"],
    ["把对我方不利的延期写进正文，构成自认", "admission"],
    ["给客户看的底线写进了要给对方看的合同", "internal"],
    ["律师写明不提管辖异议，稿子里又写了", "order"],
    ["首部还有【】没有填", "blank"],
    ["小标题层次混乱，序号跳号", "structure"],
    ["天气很好", "other"],
  ];
  for (const [t, r] of cases) assert.equal(reasonOfFinding({ problem: t }), r, t);
  // 引号里带“自认”两个字，说的不是自认
  assert.notEqual(reasonOfFinding({ problem: "这句“我方自认倒霉”口语太重" }), "admission");
  assert.equal(reasonOfFinding({ problem: "随便写什么", machine_key: "statute-misquote|x" }), "law", "带键的只看键");
  assert.deepEqual(["太长了，压缩到两页", "补上法条依据", "语气再强硬一点", "论证展开写"].map(reasonOfAsk), ["long", "law", "wording", "thin"]);
});

test("工具与没做完的原因：额度、登录、授权这类各家自己的事不算共性问题", () => {
  assert.deepEqual(["mcp__legal__law_get_article", "mcp__legal__docx_edit_draft", "mcp__legal__docx_render_report", "mcp__legal__materials_list", "mcp__legal__calc_deadline", "Bash"].map(toolReason), ["tool_law", "tool_edit", "tool_write", "tool_read", "tool_calc", "tool_other"]);
  assert.equal(finishReason("succeeded", null, null, null), null);
  assert.equal(finishReason("cancelled", null, null, null), "stopped");
  assert.equal(finishReason("failed", "run_deadline_exceeded", null, null), "timeout");
  assert.equal(finishReason("failed", null, "本月额度已用完", "quota_exhausted"), null);
  assert.equal(finishReason("failed", null, "x", "upstream_busy"), "model_down");
  assert.equal(finishReason("failed", null, "boom", null), "internal_error");
});

const ok = { id: "A".repeat(22), week: weekOf(Date.parse("2026-12-24T03:00:00Z")), skill: "defense-draft", ver: "1.12.5", touch: 2, hits: [{ s: "review", r: "date", n: 1 }] };
test("任务记录：多一个字段、一个不认识的代码、一段中文，都算不合格", () => {
  assert.equal(improveTaskProblem(ok), null);
  assert.equal(ok.week, "2026-12-21");
  const bad: [string, unknown][] = [
    ["多了标题", { ...ok, title: "云栖机电买卖合同纠纷" }],
    ["代码里塞文字", { ...ok, hits: [{ s: "review", r: "云栖机电拖欠货款", n: 1 }] }],
    ["命中里多了备注", { ...ok, hits: [{ s: "review", r: "date", n: 1, note: "货款 12 万元" }] }],
    ["技能写成律所自己的", { ...ok, skill: "石桥专用答辩状" }],
    ["编号带中文", { ...ok, id: `云栖${"A".repeat(20)}` }],
    ["版本带后缀", { ...ok, ver: "1.12.5-云栖" }],
    ["周次写成具体某天", { ...ok, week: "2026-12-24" }],
    ["环节与原因不配", { ...ok, hits: [{ s: "tool", r: "date", n: 1 }] }],
    ["原型上的名字", { ...ok, hits: [{ s: "review", r: "constructor", n: 1 }] }],
    ["次数写金额", { ...ok, hits: [{ s: "review", r: "date", n: 126000 }] }],
    ["重复报", { ...ok, hits: [ok.hits[0], ok.hits[0]] }],
    ["改动写成小数", { ...ok, touch: 0.137 }],
  ];
  for (const [what, x] of bad) assert.notEqual(improveTaskProblem(x), null, what);
});

test("补的一句话：案号、金额、日期、单位全称、电话、网址都不收", () => {
  const note = (text: string) => ({ id: "B".repeat(22), skill: "defense-draft", ver: "1.12.5", s: "review", r: "date", text });
  assert.equal(improveNoteProblem(note("答辩期总按自然日算，应该按工作日")), null);
  for (const t of ["（2026）云0102民初4567号里算错了", "货款 126,000 元算错", "2026年3月5日起算不对", "云栖机电有限公司写错了", "打我电话 13800001111", "见 https://a.example/x", "发到 a@b.example"]) assert.notEqual(noteTextProblem(t), null, t);
  assert.equal(improveNoteProblem(note("长".repeat(201))), "text_length");
  assert.equal(improveNoteProblem({ ...note("好"), run_id: "x" }), "fields");
});

test("平台发回的结果：形状不对的不收", () => {
  const o = { key: "defense-draft|review|date", skill: "defense-draft", s: "review", r: "date", state: "watching", fixed_ver: "1.12.6", what: "答辩期改按工作日算", effect: "better", at: "2026-12-24T00:00:00.000Z" };
  const body = (x: unknown) => ({ v: 1, tid: "t", uid: "u", issued_at: "2026-12-24T00:00:00.000Z", outcomes: [x] });
  assert.equal(improveOutcomesProblem(body(o)), null);
  for (const x of [{ ...o, key: "defense-draft|review|law" }, { ...o, link: "https://a.example" }, { ...o, state: "todo" }]) assert.notEqual(improveOutcomesProblem(body(x)), null);
});

test("前后比较：件数人数不够不下结论；差得明显才说变好变坏", () => {
  const side = (hit: number, tasks = 60, people = 12) => ({ hit, tasks, people });
  assert.equal(compareRates(side(30, 19), side(1)).verdict, "insufficient");
  assert.equal(compareRates(side(30), side(1, 60, 4)).verdict, "insufficient");
  assert.equal(compareRates(side(30), side(10)).verdict, "better");
  assert.equal(compareRates(side(10), side(30)).verdict, "worse");
  assert.equal(compareRates(side(20), side(17)).verdict, "same");
  assert.deepEqual([0, 0.03, 0.1, 0.3, 0.9].map(touchOf), [0, 1, 2, 3, 4]);
});
