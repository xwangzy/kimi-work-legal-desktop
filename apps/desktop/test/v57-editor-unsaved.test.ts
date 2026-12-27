/**
 * 编辑器里写的字一直存不上（转换进程被拦下、磁盘满）：开着时版面上方说清楚；离开后右下角一直留着，恢复后存上才消失。
 * 真内核 + 真编辑器 + 真转换引擎，只在合成文件那一步让它失败。设 KWL_SHOT=<目录> 时存截图。
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { OfficeConverter } from "@zr-legal/office";
import { makeKernel, type TestKernel } from "../../../packages/kernel/test/helpers.ts";
import { answerDocx, newMatter, putArtifact } from "../../../packages/kernel/test/v55-helpers.ts";
import { NO_BROWSER, openRig, type Rig, type Seat } from "./ui-rig.ts";

const ENGINE = existsSync(fileURLToPath(new URL(`../../../vendor-office/engine-${process.platform}-${process.arch}`, import.meta.url)));
let broken = false;
const convert = OfficeConverter.prototype.convert;
OfficeConverter.prototype.convert = function (r) {
  return broken && r.to !== "editor" ? Promise.reject(new Error("转换进程没有起来")) : convert.call(this, r);
};
let rig: Rig | null = null;
let k: TestKernel;
let s: Seat;
let A = "";
const shot = async (n: string): Promise<void> => void (process.env.KWL_SHOT && (await s.page.screenshot({ path: `${process.env.KWL_SHOT}/${n}.png` })));
const now = async (): Promise<string> => (await k.inv("drafts.open", { artifact_version_id: A })).blocks.map((b: any) => b.text).join("\n");

before(async () => {
  if (!ENGINE) return;
  rig = await openRig();
  if (!rig) return;
  process.env.KWL_OFFICE_EMBEDDER = new URL(rig.base).origin;
  k = await makeKernel();
  const M = await newMatter(k);
  A = putArtifact(k, M, answerDocx(), { tenant: k.kernel.identity.tenantId, user: k.kernel.identity.userId, filename: "民事答辩状.docx", lineage: "u1" });
  s = await rig.seat((m, p) => k.inv(m, p), { width: 1360, height: 860 }, undefined, (r) => k.kernel.editorRequest(r));
  k.kernel.onBroadcast((m) => s.emit(m));
  await s.open("/home");
  await s.skipGuide();
}, { timeout: 120_000 });
after(async () => {
  await rig?.close();
  await k?.kernel.close();
});

test("一直存不上：开着时说、离开后也说，恢复后存上才消失，写的都在", { timeout: 180_000 }, async (t) => {
  if (!ENGINE) return t.skip("没有取引擎（node scripts/fetch-office-engine.mjs）");
  if (!rig) return t.skip(NO_BROWSER);
  await s.open(`/doc/${A}`);
  await s.page.locator(".office-frame").waitFor({ state: "attached", timeout: 30_000 });
  await s.page.locator(".office-cover").waitFor({ state: "detached", timeout: 40_000 });
  await s.page.waitForTimeout(800);
  broken = true;
  const box = await s.page.locator(".office-frame").boundingBox();
  await s.page.mouse.click(box!.x + box!.width / 2, box!.y + 260);
  await s.page.keyboard.press("End");
  await s.page.keyboard.type("（没存上时写的一句）", { delay: 20 });
  const bar = s.page.locator(".office-warn");
  await bar.waitFor({ timeout: 15_000 });
  assert.match(await bar.innerText(), /改动还没有存上/);
  await shot("unsaved-open");
  await bar.getByRole("button", { name: "再存一次" }).click();
  await s.page.waitForTimeout(1500);
  assert.equal(await bar.count(), 1, "还是存不上，提示不消失");

  await s.open("/reminders");
  const left = s.page.locator(".office-left");
  await left.waitFor({ timeout: 20_000 });
  assert.match(await left.innerText(), /民事答辩状[\s\S]*刚才的改动还没有存上/);
  await shot("unsaved-left");
  assert.doesNotMatch(await now(), /没存上时写的一句/);

  broken = false;
  await left.getByRole("button", { name: "再存一次" }).click();
  await left.waitFor({ state: "detached", timeout: 20_000 });
  assert.match(await now(), /没存上时写的一句/);
  assert.equal(await s.page.locator(".office-shelved").count(), 0, "存上后收掉了");
});
