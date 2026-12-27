/** V55 B2b 首页与一句话入口：行文字、排序折叠、快慢与缺项判断。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { agoText, draftText, inboxGroups } from "../src/lib/home-inbox.ts";
import { CONFIRM_FIRST, quickAsks, quickLead, servedDefault, sideMustPick } from "../src/lib/quick-start.ts";
import { pendingOptions } from "../src/lib/pending-options.ts";
import { SCENARIOS } from "../src/lib/scenarios.ts";

const now = Date.parse("2026-12-15T10:00:00Z");
const draft = { artifact_version_id: "av1", matter_id: "m", matter_title: "甲诉乙", filename: "答辩状（草稿）.docx", kind: "draft", version: 2, created_at: "2026-12-15T09:40:00Z", ai: 5, others: 0, requests: [{ by: "u2", name: "周时雨", by_name: "周时雨", n: 3 }], fresh: false, opened: true, saved_by: "u2", saved_by_name: "周时雨" };

test("一份稿子一行：AI 改动、同事意见并在一起；新完成写多久前；没打开过的标出来", () => {
  assert.equal(draftText(draft, now), "20 分钟前 · AI 改了 5 处待你看 · 周时雨提了 3 条意见");
  assert.equal(draftText({ ...draft, ai: 0, requests: [], fresh: true, saved_by_name: null }, now), "新完成 · 20 分钟前");
  const [g] = inboxGroups({ today: "2026-12-15", drafts: [draft], decide: [], dates: [] }, {}, now);
  assert.equal(g!.rows[0]!.text, "答辩状 第 2 版");
  assert.equal(g!.rows[0]!.fresh, false, "打开过的字色不变、不加点，它一样等着处理");
  assert.equal(g!.rows[0]!.to, "/doc/av1");
  assert.equal(agoText("x"), "");
});

test("只看今天到期：稿子没有期限不列，逾期与今天的列", () => {
  const dates = [
    { kind: "deadline" as const, matter_id: "m", matter_title: "甲", deadline_id: "d1", text: "答辩期", due: "2026-12-15", confirm_state: "ok" },
    { kind: "deadline" as const, matter_id: "m", matter_title: "甲", deadline_id: "d2", text: "上诉期", due: "2026-12-20" },
    { kind: "deadline" as const, matter_id: "m", matter_title: "甲", deadline_id: "d3", text: "举证期限", due: "2026-12-14", overdue: true },
  ];
  const gs = inboxGroups({ today: "2026-12-15", drafts: [draft], decide: [], dates }, { todayOnly: true }, now);
  assert.deepEqual(gs.map((g) => [g.id, g.rows.length]), [["dates", 2]]);
  assert.equal(gs[0]!.rows[0]!.sub, "今天到期 · 已由两人确认");
  assert.equal(gs[0]!.rows[1]!.sub, "已过 1 天");
});

test("同一事项同一天的几项程序性事项并成一行", () => {
  const x = (issue_id: string, text: string, due: string) => ({ kind: "procedural" as const, matter_id: "m", matter_title: "甲", issue_id, text, due, need: "decide" as const });
  const rows = inboxGroups({ today: "2026-12-15", drafts: [], dates: [], decide: [x("1", "管辖异议", "2026-12-18"), x("2", "反诉", "2026-12-18"), x("3", "追加当事人", "2026-12-18"), x("4", "鉴定申请", "2026-12-30")] })[0]!.rows;
  assert.deepEqual(rows.map((r) => r.text), ["管辖异议、反诉等 3 项提不提", "鉴定申请提不提"]);
  assert.equal(rows[0]!.sub, "还有 3 天");
});

test("先请律师定的方法与方法目录一致；主句不用内部说法", () => {
  const dir = new URL("../../../content/skills/", import.meta.url);
  const outline = readdirSync(dir).filter((d) => {
    try {
      return /^\s*requires_outline: true/m.test(readFileSync(new URL(`${d}/SKILL.md`, dir), "utf8"));
    } catch {
      return false;
    }
  });
  assert.deepEqual(Object.keys(CONFIRM_FIRST).sort(), outline.sort());
  assert.equal(quickLead({ title: "审合同", skill: "contract-review" }), "");
});

test("超过三项、逐项填写或长文本的不在一行里问；多方与反诉须律师自己点我方", () => {
  const f = (key: string, kind = "select") => ({ key, label: key, kind }) as never;
  assert.equal(quickAsks({ fields: [] }, [f("a"), f("b")]).tooMany, false);
  assert.equal(quickAsks({ fields: [] }, [f("a"), f("b"), f("c"), f("d")]).tooMany, true);
  assert.equal(quickAsks({ fields: [] }, [f("a", "list")]).tooMany, true);
  assert.equal(quickAsks({ fields: [f("side")] }, [f("a")]).ask.length, 2);
  // 正在填的那一项留着（V56 P1：打一个字框就消失）；顺序照卡片，不因为填了就跳位置
  const all = [f("side"), f("a"), f("b")];
  assert.deepEqual(quickAsks({ fields: all }, [all[2]!], null, new Set(["a"])).ask.map((x) => x.key), ["side", "a", "b"]);
  assert.deepEqual(quickAsks({ fields: all }, [], null, new Set(["a", "b"])).ask.map((x) => x.key), ["side", "a", "b"]);
  assert.equal(sideMustPick(2, "原告"), false);
  assert.equal(sideMustPick(3, "原告"), true);
  assert.equal(sideMustPick(2, "反诉被告"), true);
});


test("重新估价不丢“快一点”", () => {
  assert.deepEqual(pendingOptions({ fast: true }), { fast: true });
});

test("登记过送达的，收到日期直接带出来；文书类型对不上、正在等独立核对的不带", () => {
  const f = [{ key: "received_on", kind: "date" }];
  const sv = [{ doc_type: "complaint", served_on: "2026-12-01" }, { doc_type: "complaint", served_on: "" }, { doc_type: "judgment", served_on: "2026-12-10" }];
  assert.deepEqual(servedDefault("defense-draft", f, sv), { key: "received_on", value: "2026-12-01" });
  assert.equal(servedDefault("labor-dispute", f, sv), null);
  assert.equal(servedDefault("contract-review", f, sv), null);
});

test("知识库里等我批准的进“待我决定”，点了去那个知识库", () => {
  const v = { today: "2026-12-16", drafts: [], dates: [], decide: [{ kind: "library", matter_id: "mat_9", matter_title: "知识库〈商事组〉", entry_id: "le_1", type: "method", text: "付款抗辩", from: "甲", at: "2026-12-15T00:00:00Z", due: null }] } as never;
  const r = inboxGroups(v)[0]!.rows[0]!;
  assert.equal(r.text, "甲提交了一条技能，请你批准");
  assert.equal(r.to, "/library/mat_9");
});
