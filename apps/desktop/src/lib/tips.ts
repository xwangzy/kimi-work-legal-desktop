/**
 * 提示气泡（V56）：全站的 title 提示统一成原厂的样子（深底小字、停 300 毫秒出现、淡入 120 毫秒），不再用系统自带的黄条或灰条。
 * 组件照旧写 title：鼠标停上去时先收走这个属性（免得系统的也冒出来），离开时放回；只有图标、没有名字的按钮收走时补上读屏名称。
 * 键盘走到也出现；Esc、点按、滚动就收起。提示与看得见的字一样且没被截断时不出现。
 */
import { readUiZoom } from "./ui-prefs.ts";

const DELAY = 300;

/** 提示的话已经全写在界面上了：不用再说一遍 */
export function tipRepeats(text: string, shown: string, clipped: boolean): boolean {
  const t = (s: string): string => s.replace(/\s+/g, "");
  return !clipped && t(shown) !== "" && t(shown).includes(t(text));
}

/** 气泡放哪：默认在上方居中，上面放不下就放下面，左右不出窗口 */
export function tipPlace(a: { left: number; top: number; width: number; bottom: number }, tip: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const above = a.top - tip.height - 6;
  return {
    left: Math.round(Math.max(8, Math.min(a.left + a.width / 2 - tip.width / 2, view.width - tip.width - 8))),
    top: Math.round(above >= 8 ? above : Math.min(a.bottom + 6, view.height - tip.height - 8)),
  };
}

export function startTips(doc: Document = document): void {
  const tip = doc.createElement("div");
  tip.className = "kwl-tip";
  tip.setAttribute("aria-hidden", "true");
  let on: { el: HTMLElement; title: string; named: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hide = (): void => {
    clearTimeout(timer);
    tip.classList.remove("on");
    if (!on) return;
    const { el, title, named } = on;
    on = null;
    if (!el.hasAttribute("title")) el.setAttribute("title", title);
    if (named) el.removeAttribute("aria-label");
  };
  const clipped = (el: Element): boolean => [el, ...el.querySelectorAll("*")].some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflowX !== "visible");
  const show = (el: HTMLElement): void => {
    if (on?.el === el) return;
    hide();
    const title = el.getAttribute("title") ?? "";
    if (!title.trim()) return;
    const named = !el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby") && !el.textContent?.trim();
    if (named) el.setAttribute("aria-label", title);
    el.removeAttribute("title");
    on = { el, title, named };
    timer = setTimeout(() => {
      if (on?.el !== el || !el.isConnected || tipRepeats(title, el.textContent ?? "", clipped(el))) return;
      tip.textContent = title;
      if (!tip.isConnected) doc.body.append(tip);
      const z = readUiZoom();
      const [r, t] = [el.getBoundingClientRect(), tip.getBoundingClientRect()];
      const at = tipPlace({ left: r.left / z, top: r.top / z, width: r.width / z, bottom: r.bottom / z }, { width: t.width / z, height: t.height / z }, { width: window.innerWidth / z, height: window.innerHeight / z });
      tip.style.left = `${at.left}px`;
      tip.style.top = `${at.top}px`;
      tip.classList.add("on");
    }, DELAY);
  };
  const owner = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>("[title]") : null);
  doc.addEventListener("mouseover", (e) => {
    if (on && e.target instanceof Node && on.el.contains(e.target)) return;
    const el = owner(e.target);
    if (el && !(el instanceof HTMLIFrameElement)) show(el);
    else hide();
  });
  doc.addEventListener("focusin", (e) => {
    const el = owner(e.target);
    if (el && el === e.target && !el.hasAttribute("data-landed") && el.matches(":focus-visible")) show(el);
  });
  doc.addEventListener("focusout", hide);
  doc.addEventListener("mouseleave", hide);
  for (const k of ["mousedown", "wheel", "scroll"]) doc.addEventListener(k, hide, { capture: true, passive: true });
  doc.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); }, true);
}
