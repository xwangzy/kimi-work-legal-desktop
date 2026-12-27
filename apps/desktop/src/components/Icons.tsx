/**
 * 图标（内联 SVG，不加载外部资源）。
 * V56：原厂图标集里有的一律用原厂图形（@zr-legal/kimi-ui/icons，与输入框里的图标同源）；只有法律场景才有、原厂没有的（天平、计算器、团队等）自己画。
 * 第 72 批（D-300 第 4 条）：线宽由样式给（svg.ico 的 --icon-stroke，按设备像素比对齐到整数物理像素，lib/icon-stroke.ts），
 * 线条用 non-scaling-stroke，不随图标尺寸缩放；这里的 strokeWidth 只是样式表加载前的兜底。
 */
import type { ReactNode } from "react";
import { ICONS } from "@zr-legal/kimi-ui/icons";

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/** 原厂图标 */
function K({ name, size = 16 }: { name: string; size?: number }) {
  const d = ICONS[name]!;
  const [stroke, strokeWidth, strokeLinecap, strokeLinejoin] = d.stroke ?? [];
  const line = stroke ? { stroke, strokeWidth, strokeLinecap: strokeLinecap as "round", strokeLinejoin: strokeLinejoin as "round" } : {};
  return <svg className="ico-k" width={size} height={size} viewBox={d.box} fill={d.fill} {...line} aria-hidden="true" dangerouslySetInnerHTML={{ __html: d.body }} />;
}

/** 展开、收起用的小箭头：全应用同一枚（V57 界面评审 18），展开时朝上。 */
export const Caret = ({ open = false }: { open?: boolean }): ReactNode => <span className={`caret${open ? " is-open" : ""}`} aria-hidden="true"><K name="chevron-down" size={12} /></span>;

export const Icon = {
  hand: () => <K name="hand" />,
  plus: () => <K name="plus" />,
  folder: () => <K name="folder" />,
  inbox: () => <Svg><path d="M4 13h4l2 3h4l2-3h4" /><path d="M5 5h14l1 8v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5z" /></Svg>,
  file: () => <K name="file-text" />,
  book: () => <Svg><path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h10" /></Svg>,
  database: () => <Svg><ellipse cx="12" cy="6" rx="7.5" ry="3" /><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6" /><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" /></Svg>,
  bell: () => <K name="bell" />,
  board: () => <Svg><rect x="3" y="4" width="8" height="7" rx="1.5" /><rect x="13" y="4" width="8" height="4" rx="1.5" /><rect x="13" y="10" width="8" height="10" rx="1.5" /><rect x="3" y="13" width="8" height="7" rx="1.5" /></Svg>,
  clock: () => <K name="clock" />,
  plug: () => <K name="plugin" />,
  gear: () => <K name="settings" />,
  chat: () => <K name="message" />,
  // 发送：Kimi 同款向上箭头（圆形按钮里）
  send: () => <K name="arrow-up" />,
  shield: () => <Svg><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /></Svg>,
  cpu: () => <Svg><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /></Svg>,
  globe: () => <K name="globe" />,
  mic: () => <K name="microphone" />,
  search: () => <K name="search" />,
  check: () => <K name="check" />,
  x: () => <K name="close" />,
  chevron: () => <K name="chevron-right" />,
  down: () => <K name="chevron-down" />,
  eye: () => <K name="eye" />,
  lock: () => <Svg><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Svg>,
  upload: () => <Svg><path d="M12 15V4.5M7.5 9 12 4.5 16.5 9" /><path d="M5 14v3.5A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5V14" /></Svg>,
  attach: () => <K name="attachment" />,
  slash: () => <Svg><path d="M15 4L9 20" /></Svg>,
  at: () => <K name="at" />,
  alert: () => <K name="alert-triangle" />,
  question: () => <K name="help-circle" />,
  list: () => <K name="list" />,
  device: () => <K name="device-desktop" />,
  // 2026-11 首页对齐 Kimi：侧栏收起、场景胶囊图标
  sidebar: () => <K name="panel-collapse" />,
  pen: () => <K name="file-edit" />,
  mail: () => <K name="mail" />,
  calc: () => <Svg><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" /></Svg>,
  scale: () => <Svg><path d="M12 4v16M7 20h10M5 7h14" /><path d="M5 7l-2.5 6a2.5 2.5 0 0 0 5 0zM19 7l-2.5 6a2.5 2.5 0 0 0 5 0z" /></Svg>,
  fileCheck: () => <Svg><path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v5h5" /><path d="M9 14.5l2 2 4-4" /></Svg>,
  compass: () => <Svg><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></Svg>,
  // 第 47 批（对照 Kimi Work 侧栏与用户菜单）
  monitor: () => <K name="device-desktop" />,
  chart: () => <K name="histogram" />,
  graph: () => <K name="git-fork" />,
  logout: () => <K name="log-out" />,
  sparkle: () => <K name="sparkles" />,
  shieldCheck: () => <Svg><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /><path d="M9 12l2.2 2.2L15.5 10" /></Svg>,
  more: () => <K name="dots-horizontal" />,
  right: () => <K name="chevron-right" />,
  task: () => <K name="check-list" />,
  download: () => <K name="download" />,
  calendar: () => <K name="calendar-schedule" />,
  // 第 72 批（impl-U2）：团队（两个人）、工作空间切换（上下箭头）、复制
  users: () => <Svg><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" /><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.5 14.6a5.5 5.5 0 0 1 3 4.9" /></Svg>,
  building: () => <Svg><path d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h7A1.5 1.5 0 0 1 15 5.5V20M15 10h2.5A1.5 1.5 0 0 1 19 11.5V20M3.5 20h17M8.5 8h3M8.5 12h3M8.5 16h3" /></Svg>,
  updown: () => <Svg><path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4" /></Svg>,
  slides: () => <Svg><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M12 16.5V20M8.5 20h7M7 9h6M7 12h10" /></Svg>,
  table: () => <Svg><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15" /></Svg>,
  image: () => <K name="image" />,
  telescope: () => <K name="zoom-scan" />,
  palette: () => <K name="image" />,
  copy: () => <K name="copy" />,
};
