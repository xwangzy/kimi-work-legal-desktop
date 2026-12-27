/** 界面内的数据变更通知（新建事项、导入材料、发起任务后刷新侧栏等）；只在渲染进程内存中，不跨窗口、不落盘。 */
const EVENT = "kwl:data-changed";

export function notifyDataChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onDataChanged(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** 排着的那一件轮到了、已经开始（D-617）：正在看那个事项的页面打开进展。 */
export const QUEUED_STARTED = "kwl:queued-started";
/** 刚排上一件：看一眼是不是已经轮到（排的时候上一件可能刚好做完）。 */
export const QUEUE_CHANGED = "kwl:queue-changed";

/** 任务已经发起：输入框清空（RunSheet 发出，Composer 收）。 */
export const COMPOSER_DONE = "kwl:composer-done";

/** 断开的本机服务又连上了（侧栏每 4 秒试一次，连上时发出）：还写着“没连上”的地方自己重读，不用律师点“重试”（V57 界面评审）。 */
export const KERNEL_BACK = "kwl:kernel-back";
