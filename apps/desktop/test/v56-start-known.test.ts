/** V56：开始面板预填、材料归边建议、首页待办一行、侧栏底部提醒——界面侧的小判断。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusText, hearingOn, knownValues, roleFromServed, type Known } from "../src/lib/known-values.ts";
import { cardNeeds, SCENARIOS } from "../src/lib/scenarios.ts";
import { readLine, sideGuess } from "../src/lib/analysis-page.ts";
import { sidebarFoot } from "../src/lib/user-card.ts";
import { inboxGroups, inboxTop } from "../src/lib/home-inbox.ts";

const know = (o: Partial<Known> = {}): Known => ({ stage: "arbitration", stance: "用人单位", board: { services: [], deadlines: [], today: "2026-12-22" } as never, proposed: [], issues: [], ...o });

test("开始面板预填：开庭日取今天以后最近的一次，过去的不填；程序、地位、争点各按事项已知的填", () => {
  const k = know({
    proposed: [{ name: "开庭", due: "2027-01-14" }, { name: "举证期限", due: "2027-01-06" }, { name: "开庭", due: "2026-11-01" }],
    issues: [
      { type: "opponent", order: 2, text: "申请人请求公司支付加班费", choice: null } as never,
      { type: "opponent", order: 1, text: "申请人请求支付赔偿金，按月工资两倍计", choice: "deny" } as never,
      { type: "opponent", order: 3, text: "申请人请求开具离职证明", choice: "admit" } as never,
    ],
  });
  assert.equal(hearingOn(k), "2027-01-14");
  assert.equal(hearingOn(know({ proposed: [{ name: "开庭", due: "2026-11-01" }] })), null);
  assert.equal(focusText(k.issues), "支付赔偿金；支付加班费", "承认的不算争议，按顺序，去掉“按……”的尾巴");
  assert.equal(focusText([...k.issues, { type: "court", order: 9, text: "解除是否合法", choice: null } as never]), "解除是否合法", "法庭归纳过就用法庭的");
  const hearing = SCENARIOS.find((c) => c.id === "hearing-outline")!;
  const got = knownValues(hearing.fields, k);
  assert.equal(got.hearing_on, "2027-01-14");
  assert.match(got.focus_points ?? "", /赔偿金/);
  if (hearing.fields.some((f) => f.key === "procedure")) assert.equal(got.procedure, "仲裁开庭");
});

test("在这个程序里是哪一方：单位在仲裁阶段按被申请人；对方上诉了就是被上诉人；立场不是劳动两边的不猜", () => {
  const opts = ["原告 / 申请人", "被告 / 被申请人", "上诉人", "被上诉人"];
  assert.equal(roleFromServed(opts, know()), "被告 / 被申请人");
  assert.equal(roleFromServed(opts, know({ stage: "second_instance", board: { services: [{ doc_type: "appeal" }], deadlines: [], today: "2026-12-22" } as never })), "被上诉人");
  assert.equal(roleFromServed(opts, know({ stance: "劳动者", stage: "first_instance" })), null, "没收到过对方的文书，不猜");
  assert.equal(roleFromServed(opts, know({ stance: "买方" })), null);
});

test("卡片上“要什么”只写第一样，后面还有就加“等”", () => {
  assert.equal(cardNeeds({ gives: "一份合同" }), "一份合同");
  assert.equal(cardNeeds({ gives: "对方起诉状、证据；开庭传票" }), "对方起诉状等");
  assert.equal(cardNeeds({ gives: "合同、往来函件、付款凭证" }), "合同、往来函件等");
  assert.equal(cardNeeds({ gives: "仲裁申请书副本与送达记录、劳动合同" }), "仲裁申请书副本等");
  for (const c of SCENARIOS) assert.ok(cardNeeds(c).length > 0 && cardNeeds(c).length <= 14, `${c.id} ${cardNeeds(c)}`);
});

test("材料归边：只对没定的给建议，参考件不算；标了内部的单独说一句", () => {
  const row = (id: string, party: string, role: string | null) => ({ document_version_id: id, filename: `${id}.docx`, party, guess: role ? { role, why: "" } : null }) as never;
  const g = sideGuess([row("a", "unset", "ours"), row("b", "unset", "theirs"), row("c", "ours", "ours"), row("d", "unset", "reference"), row("e", "unset", null)])!;
  assert.deepEqual(g.ids.map((x) => x.id), ["a", "b"]);
  assert.equal(g.text, "1 份像我方的，1 份像对方的");
  assert.equal(sideGuess([row("c", "ours", "ours")]), null);
  const ev = [{ document_version_id: "a", digest: "x" }, { document_version_id: "b", digest: "y" }] as never;
  assert.equal(readLine({ evidence: ev, reading: [], no_text: [], internal: 2 }), "2 份材料都读过了，另 2 份标了内部，不算");
  assert.equal(readLine({ evidence: ev, reading: [], no_text: [] }), "2 份材料都读过了");
});

test("侧栏底部：缺恢复包时，没有“团队”页就指到“备份与安全”，不把人带到空页", () => {
  const base = { gate: true, unresolved: 0, execOk: true, pendingJoins: 0, firmRootUnbacked: true };
  assert.equal(sidebarFoot({ ...base, teamPage: false }).href, "/connections/backup");
  assert.equal(sidebarFoot({ ...base, teamPage: true }).href, "/connections/team");
  assert.equal(sidebarFoot({ ...base, firmRootUnbacked: false }).tone, "dot-ok");
});

test("首页待办：材料里认出、还没登记的期限带“登记”；一周内的标近、三天内的变色", () => {
  const at = Date.parse("2026-12-22T09:00:00+08:00");
  const d = (key: string, due: string) => ({ kind: "date", matter_id: "m1", matter_title: "某案", key, text: "答辩期", due, proposed: true, at: "2026-12-21T00:00:00Z" }) as never;
  const v = { today: "2026-12-22", drafts: [], decide: [], dates: [d("a", "2026-12-24"), d("b", "2026-12-28"), d("c", "2027-01-14")] };
  const rows = inboxGroups(v, {}, at).flatMap((g) => g.rows);
  assert.deepEqual(rows.map((r) => [r.register?.key, !!r.soon, !!r.near]), [["a", true, true], ["b", false, true], ["c", false, false]]);
  assert.equal(inboxTop(v, at)!.row.register?.matter_id, "m1");
});
