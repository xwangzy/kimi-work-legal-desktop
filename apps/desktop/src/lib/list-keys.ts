/** 弹出列表的键盘：弹出即落到第一项，上下键移动、Home / End 到头尾，回车就是点那一项（按钮自带）。选完或关掉，焦点还给打开它的控件。 */
import { useEffect, type KeyboardEvent, type RefObject } from "react";
import { focusableIn, restoreFocusTarget, type FocusBox } from "./modal-focus.ts";

/** 按键之后该落到第几项；不是移动键返回 null。到头停住，不绕回去。纯函数。 */
export function listStep(key: string, at: number, n: number): number | null {
  if (n === 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  if (key === "ArrowDown") return Math.min(n - 1, at + 1);
  if (key === "ArrowUp") return Math.max(0, at < 0 ? n - 1 : at - 1);
  return null;
}

const ITEMS = "button.menu-item:not([disabled])";

export function onListKey(e: KeyboardEvent<HTMLElement>): void {
  const items = focusableIn(e.currentTarget as unknown as FocusBox, ITEMS);
  const to = listStep(e.key, items.indexOf(document.activeElement as never), items.length);
  if (to === null) return;
  e.preventDefault();
  items[to]?.focus();
}

/** open 变成真时：焦点进列表（已选中的那项优先）；变成假或卸载时还回去。 */
export function useListFocus(open: boolean, box: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const el = box.current;
    const first = el && !el.contains(opener) ? (el.querySelector<HTMLElement>(`${ITEMS}[aria-selected="true"]`) ?? (focusableIn(el as unknown as FocusBox, ITEMS)[0] as HTMLElement | undefined)) : undefined;
    first?.focus();
    // 浮层先量位置再显示：还没显示时聚焦不生效，下一帧再来一次
    const raf = first && document.activeElement !== first ? requestAnimationFrame(() => first.focus()) : 0;
    return () => {
      cancelAnimationFrame(raf);
      // 浮层还开着，只是里面换成了别的内容（“新建事项”换成填写表单）：焦点归里面的内容管，不还给背后的控件
      if (el?.isConnected) return;
      const at = document.activeElement;
      // 列表已经从页面上拿掉、焦点没被别处接走才还
      restoreFocusTarget(opener, at, document.body, null)?.focus();
    };
  }, [open, box]);
}
