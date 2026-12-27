/**
 * 内核的定时器登记在一处、关闭时一次停完（V56，架构评审 S7）：此前加一个定时器要在启动与关闭两处各改一遍，漏一处就在关库之后还在跑。
 * 全部 unref：不拖住进程退出。停过之后再登记的不会启动。
 */
export class Timers {
  private readonly live = new Map<string, NodeJS.Timeout>();
  private stopped = false;

  /** 每隔 ms 做一次。同名的先停旧的。 */
  every(name: string, ms: number, fn: () => void): void {
    this.set(name, () => setInterval(fn, ms));
  }

  /** ms 后做一次。同名的先停旧的。 */
  after(name: string, ms: number, fn: () => void): void {
    this.set(name, () =>
      setTimeout(() => {
        this.live.delete(name);
        fn();
      }, ms),
    );
  }

  has(name: string): boolean {
    return this.live.has(name);
  }

  stop(name: string): void {
    const t = this.live.get(name);
    if (t) clearTimeout(t);
    this.live.delete(name);
  }

  stopAll(): void {
    this.stopped = true;
    for (const name of [...this.live.keys()]) this.stop(name);
  }

  private set(name: string, start: () => NodeJS.Timeout): void {
    this.stop(name);
    if (this.stopped) return;
    const t = start();
    t.unref();
    this.live.set(name, t);
  }
}
