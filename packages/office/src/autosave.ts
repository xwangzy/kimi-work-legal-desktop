/**
 * 停笔就存（V57）：单人编辑与一起编辑共用。
 *
 * 停笔 quiet 毫秒存一次，一直在写的最多隔 longest 毫秒存一次；几次依次做，后一次包含前一次；
 * 没存上不丢：过一会儿自己再试，并把原因说出去——界面要让律师看见，不能当成存好了。
 */
import { DomainError } from "@zr-legal/domain";

export interface AutoSaverOptions {
  /** 现在改到第几次 */
  rev: () => number;
  /** 把此刻的内容存下，返回存到第几次；现在还不该存（在等别的）返回 null。抛错算没存上。 */
  write: () => Promise<number | null>;
  /** 存完这会儿又有新改动：什么时候再存 */
  again: () => void;
  retryMs: () => number;
  onSaved?: () => void;
  onFailed?: (message: string) => void;
}

export class AutoSaver {
  /** 存到第几次改动 */
  stored = 0;
  /** 最近一次没存上的原因；存上就清掉 */
  failed: string | null = null;
  readonly #o: AutoSaverOptions;
  #timer: NodeJS.Timeout | null = null;
  #since: number | null = null;
  #saving: Promise<void> | null = null;
  #off = false;

  constructor(o: AutoSaverOptions) {
    this.#o = o;
  }
  get pending(): boolean {
    return this.#o.rev() !== this.stored;
  }
  soon(quietMs: number, longestMs: number): void {
    if (this.#off || !this.pending) return;
    const now = Date.now();
    this.#since ??= now;
    this.#arm(Math.max(0, Math.min(quietMs, this.#since + longestMs - now)));
  }
  #arm(ms: number): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.save().catch(() => undefined), ms);
  }
  #disarm(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** 现在就存；没存上抛出原因。 */
  async save(): Promise<void> {
    this.#disarm();
    const before = this.#saving;
    const run = (async () => {
      await before?.catch(() => undefined);
      this.#since = null;
      if (!this.pending) return;
      let rev: number | null;
      try {
        rev = await this.#o.write();
      } catch (e) {
        this.failed = e instanceof DomainError ? e.message : "这台电脑生成文件时出错了";
        // 已经不能写了的（被移出、已结案）再试也没用
        if (!this.#off && !this.#timer && !(e instanceof DomainError && e.httpStatus === 403)) this.#arm(this.#o.retryMs());
        this.#o.onFailed?.(this.failed);
        throw e;
      }
      if (rev === null) return;
      this.stored = rev;
      this.failed = null;
      this.#o.onSaved?.();
      if (this.pending && !this.#timer) this.#o.again();
    })();
    this.#saving = run;
    try {
      await run;
    } finally {
      if (this.#saving === run) this.#saving = null;
    }
  }
  stop(): void {
    this.#off = true;
    this.#disarm();
  }
}
