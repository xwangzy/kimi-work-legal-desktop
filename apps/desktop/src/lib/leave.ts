/**
 * 菜单、浮层、弹窗关闭时的淡出（与原厂 ui-menu-pop 的离开动画一致，120 毫秒）。
 * React 一关就把节点拿掉，来不及做动画；这里在它被拿掉的那一刻留一份影子放回原处，淡出后删掉。
 * 影子点不到、读屏不读、键盘走不到。系统要求减少动效时不留。
 */
export const LEAVING = ".modal-mask, .popover, .mat-pop, .dl-menu, .chat-menu, .select-list, .pi-combo-list, .oc-rules-pop, .rm-how-pop, .protect-pop, .mats-pop, .ss-send-pop, .ss-how-pop, .user-menu, .cal-pop";
/** 里面有这些的不留影子：复制后会重新加载或变空，反而闪一下 */
const HEAVY = "iframe, canvas, video, audio, object, embed, [contenteditable='true']";

/** 复制一份，把输入的内容与滚动位置照抄过去（cloneNode 不带这两样） */
export function ghostOf(el: HTMLElement, scrolled: WeakMap<Element, number>): HTMLElement {
  const g = el.cloneNode(true) as HTMLElement;
  g.classList.add("kwl-leaving");
  g.setAttribute("aria-hidden", "true");
  g.setAttribute("inert", "");
  const [from, to] = [[el, ...el.querySelectorAll("*")], [g, ...g.querySelectorAll("*")]];
  from.forEach((a, i) => {
    const b = to[i]!;
    b.removeAttribute("id");
    if ("value" in a && "value" in b) (b as HTMLInputElement).value = (a as HTMLInputElement).value;
    if ("checked" in a && "checked" in b) (b as HTMLInputElement).checked = (a as HTMLInputElement).checked;
  });
  queueMicrotask(() => from.forEach((a, i) => { const y = scrolled.get(a); if (y) to[i]!.scrollTop = y; }));
  return g;
}

export function startLeave(doc: Document = document): void {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  // 节点拿掉以后滚动位置就读不到了：滚动时先记下
  const scrolled = new WeakMap<Element, number>();
  doc.addEventListener("scroll", (e) => { if (e.target instanceof Element) scrolled.set(e.target, e.target.scrollTop); }, { capture: true, passive: true });
  new MutationObserver((list) => {
    if (calm.matches) return;
    for (const m of list) {
      const back = m.target;
      if (!(back instanceof Element) || !back.isConnected || back.closest(".kwl-leaving")) continue;
      for (const n of m.removedNodes) {
        if (!(n instanceof HTMLElement) || n.isConnected || !n.matches(LEAVING) || n.classList.contains("kwl-leaving") || n.querySelector(HEAVY)) continue;
        const ghost = ghostOf(n, scrolled);
        back.insertBefore(ghost, m.nextSibling?.parentNode === back ? m.nextSibling : null);
        setTimeout(() => ghost.remove(), 130);
      }
    }
  }).observe(doc.body, { childList: true, subtree: true });
}
