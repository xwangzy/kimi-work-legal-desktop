/** V57 内核广播到界面：一张表（electron/kernel-events.cjs）。内核发的、界面听的都得在表里——漏一个，安装包里那件事就悄悄不发生。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { forUi, FORWARD, INTERNAL } = createRequire(import.meta.url)("../electron/kernel-events.cjs") as { forUi: (m: unknown) => Record<string, unknown> | null; FORWARD: string[]; INTERNAL: string[] };
const filesIn = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join(dir, f), "utf8"));
const root = join(import.meta.dirname, "../../..");

test("内核发出的每一种广播都登记过：给界面的，或只给主进程的", () => {
  const sent = new Set(filesIn(join(root, "packages/kernel/src")).flatMap((s) => [...s.matchAll(/\b(?:broadcast\w*(?:\.current)?|notify|notice)\??\.?\(\s*(?:id,\s*)?\{\s*type: "([a-z_]+\.[a-z_]+)"/g)].map((m) => m[1]!)));
  assert.ok(sent.size >= 18, `只扫到 ${sent.size} 种`);
  assert.deepEqual([...sent].filter((t) => !FORWARD.includes(t) && !INTERNAL.includes(t)), []);
  assert.deepEqual(FORWARD.filter((t) => INTERNAL.includes(t)), []);
});

test("界面听的每一种，要么主进程转、要么主进程自己合成", () => {
  const own = ["kernel.status", "update.status", "focus.run", "focus.reminders", "focus.review"];
  const src = filesIn(join(root, "apps/desktop/src"));
  // 只看 onKernelEvent 的处理函数里比对的类型
  const heard = new Set(src.flatMap((s) => [...s.matchAll(/onKernelEvent\(/g)].flatMap((at) => [...s.slice(at.index, at.index + 2600).matchAll(/type [!=]== "((?:run|kernel|chat|sync|cloud|governance|recurring|improve|editor|office|research|prodb|review|reminder|account|focus|update)\.[a-z_]+)"/g)].map((m) => m[1]!))));
  const unknown = [...heard].filter((t) => !FORWARD.includes(t) && !own.includes(t) && !/^(run\.(partial|succeeded|expired|failed|timed_out)|review\.(choices|completed|skipped|followup|fix_outcome))$/.test(t));
  assert.deepEqual(unknown, []);
  for (const t of ["editor.room", "editor.moved", "editor.failed", "editor.saved", "sync.applied", "cloud.synced"]) assert.ok(heard.has(t), t);
});

test("字段逐个核对：多出来的不带，不合格的整条不转，冒充主进程的不转", () => {
  assert.deepEqual(forUi({ type: "editor.moved", sid: "s_1", why: "renewed", artifact_version_id: "artv_1", extra: "x" }), { type: "editor.moved", sid: "s_1", why: "renewed", artifact_version_id: "artv_1" });
  const room = { type: "editor.room", sid: "s_1", people: [{ user_id: "u1", name: "周某", view: false, me: true }], frozen: { me: false, text: "周某正在改" }, state: "live" };
  assert.deepEqual(forUi(room), room);
  assert.deepEqual(forUi({ ...room, frozen: null })?.frozen, null);
  assert.equal(forUi({ ...room, people: "all" }), null);
  assert.deepEqual(forUi({ type: "office.changed", job_id: `ofc_${"0".repeat(32)}`, status: "ready", url: "x" }), { type: "office.changed", job_id: `ofc_${"0".repeat(32)}`, status: "ready" });
  assert.equal(forUi({ type: "office.changed", job_id: "ofc_../x", status: "ready" }), null);
  assert.equal(forUi({ type: "office.changed", job_id: `ofc_${"0".repeat(32)}`, status: "hacked" }), null);
  for (const type of ["kernel.status", "update.status", "focus.run", "kernel.switch_profile", "toString", "__proto__"]) assert.equal(forUi({ type }), null, type);
  assert.equal(forUi({ type: "review.notice", kind: "assigned", count: 1, from_name: "周某", artifact_version_id: "artv_1" })?.kind, "assigned");
  assert.equal(forUi(null), null);
});
