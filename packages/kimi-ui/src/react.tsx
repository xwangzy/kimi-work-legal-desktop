import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { kimiIconSvg, mountKimiComposer, mountKimiView } from "../vendor/kimi-ui.js";
import type { ComposerHandle, KimiComposerProps, VendorViews, ViewHandle } from "./types.ts";

/**
 * 原厂输入框的 React 外壳：整段交给原厂 Vue 组件渲染，React 只管给属性、收提交。
 * 输入框下方托盘（事项、材料、立场）由 React 渲染进原厂的 footer 插槽。
 */
export const KimiComposer = forwardRef<ComposerHandle | null, KimiComposerProps & { footer?: ReactNode; className?: string }>(
  function KimiComposer({ footer, className, ...props }, ref) {
    const el = useRef<HTMLDivElement>(null);
    const latest = useRef<KimiComposerProps>(props);
    const [handle, setHandle] = useState<ComposerHandle | null>(null);
    latest.current = props;

    useLayoutEffect(() => {
      // 每次挂载用一个新节点：StrictMode 会挂载两次，Vue 不允许在同一节点上重复挂载
      const root = document.createElement("div");
      el.current!.append(root);
      const h = mountKimiComposer(root, latest.current);
      setHandle(h);
      return () => {
        h.unmount();
        root.remove();
        setHandle(null);
      };
    }, []);
    useLayoutEffect(() => handle?.update(latest.current));
    useLayoutEffect(() => {
      const box = el.current!;
      const onKey = (e: KeyboardEvent): void => menuKeys(box, e);
      // 斜杠、@、＋菜单原厂固定往上开。输入框下面有地方时（首页、新建）三个都往下开，不盖住上面的标题；下面没地方才往上（V57 界面评审 29）
      const flip = (): void => {
        for (const m of box.querySelectorAll<HTMLElement>(".slash-menu, .mention-menu, .add-menu")) {
          if (m.dataset.kwlFlip) continue;
          // 界面缩放后量到的是放大后的尺寸，写回样式时要除回来
          const z = m.getBoundingClientRect().height / m.offsetHeight || 1;
          const below = window.innerHeight - box.getBoundingClientRect().bottom;
          if (below < MENU_ROOM * z && m.getBoundingClientRect().top - clipTop(m) >= 0) continue;
          // 挂在整个输入框下沿（菜单的定位父级只是文字区，紧贴它往下开会盖住发送键）
          const base = (m.offsetParent ?? box).getBoundingClientRect().top;
          m.dataset.kwlFlip = "down";
          m.style.bottom = "auto";
          m.style.top = `${Math.round((box.getBoundingClientRect().bottom - base) / z + 8)}px`;
        }
      };
      const mo = new MutationObserver(flip);
      mo.observe(box, { childList: true, subtree: true });
      box.addEventListener("keydown", onKey, true);
      return () => {
        mo.disconnect();
        box.removeEventListener("keydown", onKey, true);
      };
    }, []);
    useImperativeHandle<ComposerHandle | null, ComposerHandle | null>(ref, () => handle, [handle]);

    return (
      <div ref={el} className={className}>
        {handle && footer ? createPortal(footer, handle.footer) : null}
      </div>
    );
  },
);

/** 菜单最高 280 多，加上间距 */
const MENU_ROOM = 300;

/** 能把菜单挡住的上沿：最近的会裁切的祖先与窗口顶部里低的那个，再让开顶部的提醒条。 */
function clipTop(m: HTMLElement): number {
  let top = 0;
  for (let p = m.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll" || o === "hidden") {
      top = Math.max(top, p.getBoundingClientRect().top);
      break;
    }
  }
  for (const n of document.querySelectorAll<HTMLElement>(".top-notice")) top = Math.max(top, n.getBoundingClientRect().bottom);
  return top;
}

/**
 * 运行方式菜单的键盘操作（V56 UI 评审：原厂只在文字框里认 Esc，焦点在按钮或菜单里时关不掉，方向键也进不去）：
 * 按钮上按下方向键打开并进到第一项；菜单里上下键换项；Esc 关菜单、焦点回按钮，且不再往外传（免得关掉整个面板）。
 */
export function menuKeys(box: HTMLElement, e: KeyboardEvent): void {
  const t = e.target as HTMLElement | null;
  const pill = box.querySelector<HTMLElement>(".perm-pill");
  if (!t || !pill) return;
  const menu = (): HTMLElement | null => box.querySelector<HTMLElement>(".perm-dropdown");
  const items = (): HTMLElement[] => [...(menu()?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([disabled])") ?? [])];
  const inMenu = menu()?.contains(t) ?? false;
  if (t !== pill && !inMenu) return;
  if (e.key === "Escape" && menu()) {
    e.preventDefault();
    e.stopPropagation();
    pill.click();
    pill.focus();
    return;
  }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  e.stopPropagation();
  if (t === pill) {
    if (!menu()) pill.click();
    requestAnimationFrame(() => {
      const list = items();
      (e.key === "ArrowUp" ? list.at(-1) : list[0])?.focus();
    });
    return;
  }
  const list = items();
  const i = list.indexOf(t.closest<HTMLElement>("[role^=menuitem]")!);
  list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
}

/** 只管显示的原厂组件（活动组、思考块、处理中的动效）：React 给属性，画面与动效都是原厂的。 */
export function KimiView<K extends keyof VendorViews>({ view, className, ...props }: { view: K; className?: string } & VendorViews[K]) {
  const el = useRef<HTMLDivElement>(null);
  const handle = useRef<ViewHandle<VendorViews[K]> | null>(null);
  const latest = useRef(props as unknown as VendorViews[K]);
  latest.current = props as unknown as VendorViews[K];
  useLayoutEffect(() => {
    const root = document.createElement("div");
    el.current!.append(root);
    handle.current = mountKimiView(root, view, latest.current);
    return () => {
      handle.current?.unmount();
      handle.current = null;
      root.remove();
    };
  }, [view]);
  useLayoutEffect(() => handle.current?.update(latest.current));
  return <div ref={el} className={className} />;
}

/** 原厂图标（SVG 原文来自构建制品，不含外部内容） */
export function KimiIcon({ name, size = "md", className }: { name: string; size?: "sm" | "md" | "lg"; className?: string }) {
  return <span className={className ?? "kimi-ico"} aria-hidden="true" dangerouslySetInnerHTML={{ __html: kimiIconSvg(name, size) }} />;
}
