/** 第十轮界面评审后半（V56，桌面）：诉讼案里不推顾问答复、没认出技能时说原因、计划小标题不并进上一条、函件类型按话预选。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { busyMiss, inDispute } from "../src/lib/pick-card.ts";
import { airHeadings, splitPlan } from "../src/lib/plan-sections.ts";
import { guessLetterType, SCENARIOS } from "../src/lib/scenarios.ts";

const pick = (id: string) => ({ card: { card: SCENARIOS.find((c) => c.id === id)! } });
const idOf = (c: unknown) => (c as ReturnType<typeof pick>).card.card.id;

test("正在打的案子里问怎么顶回去：推庭审提纲或质证意见，不推顾问答复", () => {
  assert.equal(idOf(inDispute(pick("compliance-qa"), "原告", "对方要是拿8月底报修过那台说事，合同哪一条能顶回去，最多能扣我们多少")), "hearing-outline");
  assert.equal(idOf(inDispute(pick("compliance-qa"), "申请人（劳动者）", "公司拿那份聊天记录说我旷工，真实性怎么认")), "cross-exam");
  assert.equal(idOf(inDispute(pick("compliance-qa"), "原告", "客户问诉讼费谁出，写个答复")), "compliance-qa", "点明是客户问的照旧");
  assert.equal(idOf(inDispute(pick("compliance-qa"), "买方", "定金能不能不退")), "compliance-qa", "不是在打官司的照旧");
  assert.equal(idOf(inDispute(pick("defense"), "被告", "怎么答辩")), "defense");
});

test("没认出技能：服务忙和真没有要分得开", () => {
  assert.equal(busyMiss({ by: "local", fallback: "slow" } as never), true);
  assert.equal(busyMiss({ by: "local", fallback: "failed" } as never), true);
  assert.equal(busyMiss({ by: "model", fallback: null } as never), false);
});

test("计划里紧贴列表写的“二、步骤”自成一段，展开、收起都看得到", () => {
  const plan = "一、怎么审\n- 先看付款条件\n- 再看违约责任\n二、步骤\n1. 通读合同\n2. 列出问题\n三、会交出什么\n- 修订稿\n四、需要你决定的事\n- 违约金上限";
  const airy = airHeadings(plan);
  assert.match(airy, /再看违约责任\n\n\*\*二、步骤\*\*\n\n1\. 通读合同/);
  const s = splitPlan(airy);
  assert.deepEqual(s.restTitles, ["二、步骤"]);
  assert.deepEqual(s.steps, ["通读合同", "列出问题"]);
  assert.match(s.head, /\*\*怎么审\*\*\n\n- 先看付款条件/);
  assert.equal(airHeadings("一、二、三项都要改，其中第一项最急。"), "一、二、三项都要改，其中第一项最急。", "正文句子不动");
});

test("律师函按话预选类型；看不出的留空", () => {
  assert.ok(guessLetterType("给青岚文创发一封催款律师函，限7天付清"));
  assert.equal(guessLetterType("发一封函"), null);
});
