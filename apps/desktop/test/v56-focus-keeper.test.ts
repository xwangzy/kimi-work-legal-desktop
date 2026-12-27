/** V56 P12：控件被收走后，焦点回到原来的按钮；换页后落到标题；暂时不可点的等它能点。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextFocus, type FocusEnv, type Spot } from "../src/lib/focus-keeper.ts";

test("焦点还给谁", () => {
  const gone = new Set<string>();
  const off = new Set<string>();
  const env: FocusEnv<string> = { connected: (x) => !gone.has(x), usable: (x) => !off.has(x), firstIn: (b) => (b === "空" ? null : `${b}里的输入框`), heading: () => "标题" };
  const s = (el: string, page = "/home", up: string[] = ["面板", "页"]): Spot<string> => ({ el, page, up });
  assert.equal(nextFocus([], "/home", env), null);
  gone.add("建好");
  assert.equal(nextFocus([s("事项芯片"), s("名称框"), s("建好")], "/home", env), "名称框");
  gone.add("名称框");
  assert.equal(nextFocus([s("事项芯片"), s("名称框"), s("建好")], "/home", env), "事项芯片", "面板整个收起：回到打开它的按钮");
  assert.equal(nextFocus([s("事项芯片"), s("建好")], "/run/1", env), "标题", "开始任务后换了页：落到新页面的标题，不回到旧按钮");
  gone.add("面板");
  assert.equal(nextFocus([s("建好")], "/home", env), "页里的输入框");
  off.add("保存");
  assert.equal(nextFocus([s("事项芯片"), s("保存")], "/home", env), null, "正在保存、暂时不可点：等它");
  off.delete("保存");
  assert.equal(nextFocus([s("事项芯片"), s("保存")], "/home", env), "保存");
});
