/** 原厂组件包对外的唯一入口：类型来自 vendor-entry/types.ts，实现来自构建制品 vendor/kimi-ui.js。 */
export type * from "./types.ts";
export { mountKimiComposer, mountKimiView, kimiIconSvg, kimiIconNames, forgetDrafts } from "../vendor/kimi-ui.js";
