/**
 * 点底部输入框时，页面停在原处（V56 第九轮界面评审 T12）：输入框一直贴在底边、本来就看得见，浏览器却按它在整页里的位置
 * 把页面滚到底，正在看的那一段和标题都被推走。只在点下去之后的几帧里按住；他自己滚动（滚轮、拖滚动条）不受影响。
 */
export function holdScroll(inside: HTMLElement): void {
  const box = inside.closest<HTMLElement>(".main");
  if (!box) return;
  const at = box.scrollTop;
  let frames = 12;
  const stop = (): void => {
    frames = 0;
  };
  window.addEventListener("wheel", stop, { once: true, passive: true });
  const tick = (): void => {
    if (frames-- <= 0) return window.removeEventListener("wheel", stop);
    if (box.scrollTop !== at) box.scrollTop = at;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
