/** V56 产品评审 P1-8（D-513）：客户授权只列这台电脑够得着的服务方；按核心清单记的覆盖模型推理，不覆盖专业数据库。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AI_SUBPROCESSORS, CORE_SUBPROCESSORS, externalNoticeCovered, noticeCovered, subprocessorsFor } from "../src/services/ai-authorization.ts";
import { makeKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

test("没接入专业数据库与办公：只列三家；任一接入：完整清单", () => {
  const none = { research: false, prodb: false, office: false };
  assert.deepEqual(subprocessorsFor("personal", none).items.map((x) => x.name), ["中软国际（法律网关）", "中软国际（MaaS 平台）", "月之暗面"]);
  assert.equal(subprocessorsFor("personal", { ...none, prodb: true }), AI_SUBPROCESSORS);
  assert.equal(subprocessorsFor("personal"), AI_SUBPROCESSORS, "不知道够不够得着时列完整清单");
  assert.ok(!CORE_SUBPROCESSORS.items.some((x) => /天眼查|元典|北大法宝|托管智能体/.test(x.name)));
  assert.equal(noticeCovered(CORE_SUBPROCESSORS.version), true, "模型推理照常");
  assert.equal(externalNoticeCovered(CORE_SUBPROCESSORS.version), false, "接入后发起检索要按完整清单补记");
});

test("本机形态：事项与授权卡给的是核心清单，记录的也是它", async () => {
  const k = await makeKernel({}, "reach-firm");
  try {
    const M = await newMatter(k, { title: "授权范围（虚构）" });
    const m = await k.inv("matters.get", { matter_id: M });
    assert.equal(m.matter.subprocessors.version, CORE_SUBPROCESSORS.version);
    const d = await k.inv("ai_authorization.get", { matter_id: M });
    assert.equal(d.subprocessors.version, CORE_SUBPROCESSORS.version);
  } finally {
    await k.kernel.close();
  }
});
