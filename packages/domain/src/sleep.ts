/** 正常每秒左右检查一次；两次检查隔了这么久，只能是电脑睡过去了（合盖、休眠）。 */
const SLEEP_GAP_MS = 60_000;

/** 两次检查之间电脑睡了多久；没睡是 0。工作时限、总时长、“卡住”判定都按它往后顺延，免得一醒来就把好好的任务判失败。 */
export function sleptBetween(last: number, now: number): number {
  return now - last > SLEEP_GAP_MS ? now - last : 0;
}

/** 睡过的时段留多久；比任何一张令牌的有效期都长得多。 */
const KEEP_MS = 14 * 86_400_000;

/** 记着这个进程里电脑睡过的时段：只按醒着的时间算有效期的东西（任务令牌）用它扣掉睡着的那几个小时。 */
export class SleepLog {
  readonly #naps: { at: number; ms: number }[] = [];
  #last: number;
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(now = Date.now()) {
    this.#last = now;
  }

  /** 开始留意（醒着时每 15 秒看一次；不拦着进程退出）。 */
  watch(): void {
    if (this.#timer) return;
    this.look();
    this.#timer = setInterval(() => this.look(), SLEEP_GAP_MS / 4);
    this.#timer.unref?.();
  }

  look(now = Date.now()): void {
    const ms = sleptBetween(this.#last, now);
    if (ms > 0) this.#naps.push({ at: now, ms });
    this.#last = now;
    while (this.#naps[0] && now - this.#naps[0].at > KEEP_MS) this.#naps.shift();
  }

  /** 从 since 到 now 睡了多久。先看一眼再算：刚醒来的第一个请求可能比定时器先到。 */
  since(since: number, now = Date.now()): number {
    this.look(now);
    return this.#naps.reduce((n, x) => n + Math.max(0, x.at - Math.max(since, x.at - x.ms)), 0);
  }
}
