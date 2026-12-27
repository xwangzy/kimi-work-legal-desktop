/** 没存的段：报给主进程，关窗、退出、装更新前由它回头叫界面先存（见 electron/unsaved-guard.cjs）。浏览器里打开时走浏览器自己的离开提示。 */
interface Bridge {
  reportUnsaved?: (n: number) => void;
  onSaveNow?: (cb: () => Promise<number>) => () => void;
}
const bridge = (): Bridge | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { zrKernel?: Bridge }).zrKernel);

let saver: (() => Promise<number>) | null = null;
/** 这一页自己数的 */
let page = 0;
/** 编辑器窗口各自数的：离开页面后还在收尾的也在里面 */
const others = new Map<object, { n: number; save: () => Promise<number> }>();
let told = 0;
const total = (): number => [...others.values()].reduce((n, x) => n + x.n, page);
function tell(): void {
  const n = total();
  if (n === told) return;
  told = n;
  bridge()?.reportUnsaved?.(n);
}

/** 现在这一页怎么把没存的存掉；返回还剩几段没存上。返回注销函数。 */
export function bindSaver(f: () => Promise<number>): () => void {
  saver = f;
  return () => {
    if (saver === f) saver = null;
  };
}
export function reportUnsaved(n: number): void {
  page = n;
  tell();
}
export const unsavedCount = total;

/** 另记一处没存的内容（不随页面换掉）；save 返回还剩几处没存上。 */
export function trackUnsaved(save: () => Promise<number>): { set(n: number): void; drop(): void } {
  const key = {};
  return {
    set: (n) => {
      others.set(key, { n, save });
      tell();
    },
    drop: () => {
      others.delete(key);
      tell();
    },
  };
}
async function saveAll(): Promise<number> {
  const left = await Promise.all([saver ? saver().catch(() => page) : page, ...[...others.values()].map((x) => (x.n > 0 ? x.save().catch(() => x.n) : 0))]);
  return left.reduce((n, x) => n + x, 0);
}

/** 应用启动时接一次。 */
export function startUnsavedGuard(): void {
  const b = bridge();
  if (b?.reportUnsaved) {
    b.reportUnsaved(0);
    b.onSaveNow?.(saveAll);
    return;
  }
  window.addEventListener("beforeunload", (e) => {
    if (total() > 0) e.preventDefault();
  });
}
