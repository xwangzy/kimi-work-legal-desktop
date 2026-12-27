/** 原厂输入框制品（V56）：制品与登记的摘要一致、不落浏览器存储、不外连；原厂全局样式不与我方类名撞。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const at = (p: string) => new URL(`../${p}`, import.meta.url);
const text = (p: string) => readFileSync(at(p), "utf8");
const build = JSON.parse(text("vendor/BUILD.json")) as { upstreamCommit: string; patches: { id: string }[]; artifacts: Record<string, string> };

test("制品没有被手改：三个文件的摘要与 BUILD.json 一致；补丁编号不重复", () => {
  assert.match(build.upstreamCommit, /^[0-9a-f]{40}$/);
  for (const [f, sha] of Object.entries(build.artifacts)) assert.equal(createHash("sha256").update(readFileSync(at(`vendor/${f}`))).digest("hex"), sha, `${f}：改了就要重新构建`);
  assert.equal(new Set(build.patches.map((p) => p.id)).size, build.patches.length);
});

test("界面与引擎取自同一个原厂提交：引擎升级了，界面也要重新核对、重新构建", () => {
  const engine = JSON.parse(readFileSync(new URL("../../kap-host/vendor/kap-embed/BUILD.json", import.meta.url), "utf8")) as { upstream_commit: string };
  assert.equal(build.upstreamCommit, engine.upstream_commit, "先跑 node scripts/build-kimi-ui.mjs --check，改对后重新构建");
});

test("制品里只有输入框向宿主取数：多出一处，--check 核对宿主接口的范围也要跟着扩", () => {
  assert.equal(text("vendor/kimi-ui.js").match(/= useKimiWebClient\(\)/g)?.length, 1);
});

test("律师写的案情不落浏览器存储：原厂的草稿缓存换成进程内存", () => {
  const js = text("vendor/kimi-ui.js");
  assert.match(js, /__kwlStore/);
  assert.doesNotMatch(js, /\b(?:localStorage|sessionStorage|indexedDB)\s*(?:\.|\?\.|\[)/);
  assert.doesNotMatch(js, /\/Users\/|\/home\/[a-z]/, "不带构建机路径");
});

test("原厂没加作用域的类名不与我方样式撞（撞了会互相盖样式）", () => {
  const classes = (css: string, scopedToo: boolean): Set<string> => {
    const out = new Set<string>();
    for (const [, sel] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{/g)) {
      if (sel!.trim().startsWith("@")) continue;
      for (const part of sel!.split(",")) if (scopedToo || !part.includes("[data-v-")) for (const [, c] of part.matchAll(/\.([a-zA-Z][\w-]*)/g)) out.add(c!);
    }
    return out;
  };
  const vendor = classes(text("vendor/kimi-ui.css"), false);
  const dir = new URL("../../../apps/desktop/src/", import.meta.url);
  const ours = new Set(readdirSync(dir).filter((f) => f.endsWith(".css")).flatMap((f) => [...classes(readFileSync(new URL(f, dir), "utf8"), true)]));
  // is-* 是状态类，两边都只和各自的组件类连写
  assert.deepEqual([...vendor].filter((c) => ours.has(c) && !c.startsWith("is-")).sort(), []);
});
