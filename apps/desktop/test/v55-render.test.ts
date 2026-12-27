/**
 * 真内核 + 真浏览器的界面用例：把当前源码打成正式包，在无头浏览器里打开，经 window.zrKernel 接到测试内核（与安装包同一条通道），
 * 走首页 → 成果 → 修改 → 签发 → 导出。看的是律师屏幕上的字和点了之后去哪，不比对源码写法。
 * 找不到 Playwright 或浏览器时跳过并写明原因（现在的 CI 没有装，等于只在装了浏览器的电脑上跑）。人名、公司名全部虚构。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AI_REVISION_AUTHOR } from "../../../packages/kernel/src/services/structured-patch.ts";
import { makeKernel, type TestKernel } from "../../../packages/kernel/test/helpers.ts";
import { editBlockText, projectDocx } from "@zr-legal/docx-engine";
import { answerDocx, newMatter, putArtifact } from "../../../packages/kernel/test/v55-helpers.ts";
import { NO_BROWSER, openRig, type Rig, type Seat } from "./ui-rig.ts";

let k: TestKernel;
let rig: Rig | null = null;
let page: any;
let open: Seat["open"];
let skipGuide: Seat["skipGuide"];
let seen: Seat["seen"];
let M = "";
let A = "";

before(async () => {
  rig = await openRig();
  if (!rig) return;
  k = await makeKernel({}, "render-firm");
  M = await newMatter(k, { client_name: "青禾设备有限公司", counterparty: "云岚贸易有限公司" });
  // 稿子里留着 AI 改过、律师还没看的一处
  const d = answerDocx();
  const i = projectDocx(d).blocks.find((b) => b.text.includes("未举证"))!.index;
  A = putArtifact(k, M, editBlockText(d, i, "原告至今没有提交证明实际损失的证据。", { author: AI_REVISION_AUTHOR }), { tenant: k.kernel.identity.tenantId, user: k.kernel.identity.userId, filename: "民事答辩状.docx" });
  ({ page, open, skipGuide, seen } = await rig.seat((m, p) => k.inv(m, p as any)));
});
after(async () => {
  await rig?.close();
  await k?.kernel.close();
});

test("首页 → 稿子 → 签发 → 导出：律师看到的字与点了之后去哪", { timeout: 180_000 }, async (t) => {
  if (!rig) return t.skip(NO_BROWSER);

  await t.test("首页一行说有几件等我处理；任务页列出待看的稿子，点一下打开的就是那一份", async () => {
    await open("/home");
    await skipGuide();
    await page.locator(".brief-line").waitFor({ timeout: 15_000 });
    await open("/tasks/todo");
    await seen(/待我看的稿子/);
    const row = page.locator(".hi-row", { hasText: "民事答辩状 第 1 版" });
    await row.first().waitFor({ timeout: 15_000 });
    await row.first().click();
    await page.waitForURL(new RegExp(`#/doc/${A}`));
    await seen("送签发");
  });

  await t.test("成果库里同一份稿子写“草稿”，和任务页、首页的说法一致", async () => {
    await open("/deliverables");
    await seen("民事答辩状");
    await seen("等签发");
    assert.equal(await page.getByText("待复核").count(), 0);
  });

  await t.test("签发页：还有没处理的事就点不了签发，并说清差什么", async () => {
    await open(`/signoff/${A}`);
    await seen(/还不能签发，先处理这 \d+ 项/);
    assert.equal(await page.getByRole("button", { name: "签发", exact: true }).isDisabled(), true);
    const foot = await page.locator(".so-foot").boundingBox();
    assert.ok(foot && foot.y + foot.height <= 800, "底下那条操作栏整条在窗口里");
  });

  await t.test("导出页：没签发的稿子导不出正式对外版", async () => {
    await open(`/export/${A}`);
    await seen(/AI 1 处/);
    await seen(/还没有签发/);
    assert.equal(await page.getByRole("button", { name: "导出对外版", exact: true }).isDisabled(), true);
  });

  await t.test("处理完修改、存成新版、签发，再到导出页：只剩当事人名称这一项要律师说明", async () => {
    await open(`/doc/${A}`);
    await page.getByRole("button", { name: "接受", exact: true }).first().click();
    await page.getByRole("button", { name: "保存为新版本" }).click();
    await page.waitForFunction((a: string) => location.hash.startsWith("#/doc/") && !location.hash.includes(a), A, { timeout: 15_000 });
    const B = decodeURIComponent(new URL(page.url()).hash.split("/")[2]!);
    await open(`/signoff/${B}`);
    await page.locator(".so-foot input[type=checkbox]").check();
    await page.getByRole("button", { name: "签发", exact: true }).click();
    await seen(/已签发/);
    assert.equal(k.kernel.db.get<{ s: string }>(`SELECT status AS s FROM artifact_versions WHERE artifact_version_id = ?`, [B])!.s, "approved");
    await open(`/export/${B}`);
    await seen(/稿中没有出现我方当事人/);
    assert.equal(await page.getByRole("button", { name: "导出对外版", exact: true }).isDisabled(), true);
    // 旧的那一版：签发页指到最新的一版
    await open(`/signoff/${A}`);
    await page.getByRole("button", { name: "打开最新的一版" }).click();
    await page.waitForURL(new RegExp(`#/signoff/${B}`));
  });

  await t.test("打了字马上关窗：主进程叫“存一下”，返回时没有没存上的，字已经在本机", async () => {
    const C = putArtifact(k, M, answerDocx(), { tenant: k.kernel.identity.tenantId, user: k.kernel.identity.userId, filename: "民事答辩状（补充）.docx", lineage: "save-now" });
    await open(`/doc/${C}`);
    const para = page.getByText("违约金按日万分之五计算", { exact: false }).first();
    await para.click();
    await page.keyboard.press("End");
    await page.keyboard.type("此处是关窗前打的字。");
    assert.equal(await page.evaluate(() => (window as any).__saveNow()), 0);
    const view = await k.inv("drafts.open", { artifact_version_id: C });
    assert.match(JSON.stringify(view), /此处是关窗前打的字/);
  });

  await t.test("审合同事项：风险页不催着列对方主张；诉讼事项照常给“去列争点”", async () => {
    const C = await newMatter(k, { title: "会员平台服务合同审查（虚构）", stance: "委托方" });
    await open(`/matter/${C}/risk`);
    await seen(/适合诉讼和仲裁/);
    await open(`/matter/${M}/risk`);
    await seen(/先在“争点”里列出双方的主张/);
    await seen("去列争点");
  });

  await t.test("地址里的页签不认识时回到材料页，不停在上一页", async () => {
    await open(`/matter/${M}/issues`);
    await page.locator(".an-nav").first().waitFor({ timeout: 15_000 });
    await open(`/matter/${M}/no-such-tab`);
    await page.locator(".an-nav").first().waitFor({ state: "detached", timeout: 15_000 });
  });

  await t.test("技能越用越合手：两次都补过同样的要求，技能页提示；勾选、改好、存成自己的一份，再打开就不提示了", async () => {
    const who = k.kernel.identity;
    let n = 0;
    const run = (mid: string, snap: Record<string, unknown>): string => {
      const id = `run_tune_${++n}`;
      k.kernel.db.run(`INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, input_snapshot, budget_points, points_reserved, created_by, created_at) VALUES (?,?,?,'a1.agent_task','t','succeeded',?,?,1,0,?,?)`, [id, who.tenantId, mid, id, JSON.stringify(snap), who.userId, new Date(Date.now() - 60_000 + n * 1000).toISOString()]);
      return id;
    };
    const N = await newMatter(k, { title: "另一个案子（虚构）" });
    for (const mid of [M, N]) run(mid, { skill: "defense-draft", followup_of: run(mid, { skill: "defense-draft", goal: "写答辩状" }), goal: "先写结论再写理由；每条理由后面注明证据编号" });
    await open("/methods/mine");
    await seen(/每次之后你都又补了要求/);
    if (process.env.KWL_SHOT) await page.screenshot({ path: `${process.env.KWL_SHOT}/tune-1.png` });
    await page.getByRole("button", { name: "存成我的一份" }).click();
    await seen("用过之后你补过的要求");
    await page.getByLabel("第 2 条要求").fill("每条理由后面注明证据编号和页码");
    if (process.env.KWL_SHOT) await page.screenshot({ path: `${process.env.KWL_SHOT}/tune-2.png` });
    await page.getByRole("button", { name: "加成步骤" }).click();
    assert.equal(await page.getByLabel("第 2 步", { exact: true }).inputValue(), "每条理由后面注明证据编号和页码");
    await page.getByRole("button", { name: "确认保存" }).click();
    await seen(/已存成你的技能/);
    const [m] = (await k.inv("learned.methods", {})).mine;
    assert.deepEqual([m.body.base_skill, m.body.steps.map((s: any) => s.text)], ["defense-draft", ["先写结论再写理由", "每条理由后面注明证据编号和页码"]]);
    assert.deepEqual((await k.inv("learned.skill_hints", {})).hints, []);
  });

  assert.deepEqual(rig!.errors, [], "页面没有抛出异常");
});
