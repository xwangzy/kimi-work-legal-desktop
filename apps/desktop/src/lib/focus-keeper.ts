/**
 * 做完一步，光标不丢（V56 第五轮界面评审 P12）。
 *
 * 点了按钮、按了 Esc，那个按钮或面板随即从页面上拿掉，浏览器把焦点扔回 body，键盘用户要从头按 Tab。各处各写一遍会漏，
 * 这里统一兜底：焦点所在的控件被拿掉时，回到上一个还在的控件（多半就是打开它的那个按钮）；换了页面的，落到新页面的标题；
 * 控件只是暂时不可点（正在保存），等它能点了再还给它。各页面自己安排过焦点的优先——只在焦点真的落到 body 时才管。
 */
export interface Spot<T> {
  el: T;
  /** 当时在哪一页 */
  page: string;
  /** 从里到外的容器 */
  up: readonly T[];
}
export interface FocusEnv<T> {
  connected: (el: T) => boolean;
  usable: (el: T) => boolean;
  /** 容器里第一个能落脚的控件（输入框优先） */
  firstIn: (box: T) => T | null;
  /** 当前页的标题或正文区 */
  heading: () => T | null;
}
/** 焦点该还给谁。null = 不管（控件还在，只是暂时不可点；或没有记录）。纯函数。 */
export function nextFocus<T>(trail: readonly Spot<T>[], page: string, env: FocusEnv<T>): T | null {
  const last = trail.at(-1);
  if (!last) return null;
  if (env.connected(last.el)) return env.usable(last.el) ? last.el : null;
  if (last.page !== page) return env.heading();
  for (let i = trail.length - 2; i >= 0; i--) {
    const s = trail[i]!;
    if (s.page !== page) break;
    if (env.connected(s.el) && env.usable(s.el)) return s.el;
  }
  for (const box of last.up) if (env.connected(box)) return env.firstIn(box) ?? env.heading();
  return env.heading();
}

const FOCUSABLE = 'textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), [contenteditable="true"], button:not([disabled]), a[href], select:not([disabled]), [tabindex="0"]';
const TRAIL = 10;

export function keepFocus(doc: Document = document): () => void {
  let trail: Spot<HTMLElement>[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const page = (): string => doc.defaultView?.location.hash.split("?")[0] ?? "";
  const visible = (el: HTMLElement): boolean => el.isConnected && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0;
  const env: FocusEnv<HTMLElement> = {
    connected: (el) => el.isConnected,
    usable: visible,
    firstIn: (box) => {
      const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
      // 提问卡：先落在第一个选项上，不落在“其他”输入框里
      return all.find((x) => x.classList.contains("q-option")) ?? all.find((x) => (/^(?:TEXTAREA|INPUT)$/.test(x.tagName) && !/^(?:checkbox|radio)$/.test((x as HTMLInputElement).type)) || x.isContentEditable) ?? all[0] ?? null;
    },
    heading: () => {
      // 停掉任务之后最可能要点的是“接着做”，落在它上面；没有就落到标题，不画框、不弹说明（lib/tips.ts 认 data-landed）
      const next = [...doc.querySelectorAll<HTMLElement>("main [data-next]")].find(visible);
      if (next) return next;
      const h = doc.querySelector<HTMLElement>("main h1") ?? doc.querySelector<HTMLElement>("main");
      if (h && !h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
      h?.setAttribute("data-landed", "");
      return h;
    },
  };
  const onIn = (e: FocusEvent): void => {
    const el = e.target as HTMLElement;
    if (!(el instanceof HTMLElement) || el === doc.body) return;
    const up: HTMLElement[] = [];
    for (let p = el.parentElement; p && p !== doc.body && up.length < 40; p = p.parentElement) up.push(p);
    trail = [...trail.filter((s) => s.el !== el), { el, page: page(), up }].slice(-TRAIL);
  };
  // 用户点了空白处：焦点本来就该离开，不往回拉
  const onDown = (e: PointerEvent): void => {
    if (!(e.target as HTMLElement | null)?.closest?.(`${FOCUSABLE}, [tabindex], label, summary`)) trail = [];
  };
  const settle = (): void => {
    timer = null;
    if (trail.length === 0 || (doc.activeElement && doc.activeElement !== doc.body)) return;
    // 弹窗、浮层开着的时候由它自己管
    if (doc.querySelector('[role="dialog"][aria-modal="true"]')) return;
    nextFocus(trail, page(), env)?.focus({ preventScroll: true });
  };
  const seen = new MutationObserver(() => {
    if (timer === null && trail.length > 0 && (!doc.activeElement || doc.activeElement === doc.body)) timer = setTimeout(settle, 80);
  });
  doc.addEventListener("focusin", onIn);
  doc.addEventListener("pointerdown", onDown, true);
  seen.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  return () => {
    doc.removeEventListener("focusin", onIn);
    doc.removeEventListener("pointerdown", onDown, true);
    seen.disconnect();
    if (timer !== null) clearTimeout(timer);
  };
}
