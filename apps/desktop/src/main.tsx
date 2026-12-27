import React from "react";
import { createRoot } from "react-dom/client";
// 原厂组件的样式放最前：同名变量以我方令牌层为准
import "@zr-legal/kimi-ui/vendor.css";
import "@zr-legal/design-tokens/tokens.css";
import "./assets/fonts/fonts.css";
import "./styles.css";
import "./styles-window.css";
import "./styles-cards.css";
import { App } from "./App.tsx";
import "./styles-doc.css";
import "./styles-editor.css";
// V55：争点、对照、签发、导出、期限与分工
import "./styles-casework.css";
// V55：分析台（事实、证据与质证、要件与证明、风险）
import "./styles-analysis.css";
// V55：批量文书
import "./styles-batch.css";
// V55：写法与要点、我的方法、知识库
import "./styles-learned.css";
import "./styles-kb.css";
// V55：事项里的输入框与记录、目标篇幅
import "./styles-ask.css";
// V55：恢复份额、风控确认、本所治理、本人名下电脑
import "./styles-trust.css";
// 第 75 批（D-333）：按可用高度收紧版式密度——放在 App 之后引入，层叠在各页样式之后
import "./styles-density.css";
import { applyWindowChrome } from "./lib/window-chrome.ts";
import { applyIconStroke } from "./lib/icon-stroke.ts";
import { windowBridge } from "./api.ts";
import { startUnsavedGuard } from "./lib/unsaved-guard.ts";
import { startLeave } from "./lib/leave.ts";
import { keepFocus } from "./lib/focus-keeper.ts";
import { startTips } from "./lib/tips.ts";
import { applyUiTheme, applyUiZoom, readUiTheme, readUiZoom } from "./lib/ui-prefs.ts";

// 设置 → 通用 → 字号与外观：首次渲染前应用，避免闪动
applyUiZoom(readUiZoom());
applyUiTheme(readUiTheme());
// 第 64 批：无边框窗口（顶部拖动条、红绿灯 / 窗口控件让位、控件浮层随明暗换色）
applyWindowChrome(windowBridge());
// 第 72 批：图标线宽按设备像素比对齐到整数物理像素（Windows 125% / 150% 缩放下不再发虚）
applyIconStroke();

startUnsavedGuard();
// V56：提示气泡与菜单、弹窗的退场，与原厂同一套
startTips();
startLeave();
keepFocus();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

