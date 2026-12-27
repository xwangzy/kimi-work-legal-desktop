/**
 * 从签发页、提问卡跳去争点页定一项，定完要回得来（V56 第六轮界面评审）。只记在内存里，关掉窗口就没了。
 */
export interface ReturnTo {
  matterId: string;
  path: string;
  label: string;
}
let at: ReturnTo | null = null;
export const setReturn = (r: ReturnTo | null): void => {
  at = r;
};
export const returnTo = (matterId: string): ReturnTo | null => (at?.matterId === matterId ? at : null);
