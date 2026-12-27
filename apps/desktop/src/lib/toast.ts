/** 发一句底部提示；显示在壳上的 ToastHost 里。 */
export const SAY = "kwl:toast";
export interface ToastAsk {
  text: string;
  act?: { label: string; run: () => void };
}
export const toast = (text: string, act?: ToastAsk["act"]): void => void window.dispatchEvent(new CustomEvent<ToastAsk>(SAY, { detail: { text, ...(act ? { act } : {}) } }));
