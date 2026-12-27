/**
 * 有序日志：房间状态机的唯一输入。
 * 单人编辑用本机内存日志；多人协同时换成中继上的加密日志（见内核 office-room），两者对编辑会话没有区别。
 */
import type { RoomEvent } from "./room.ts";

/** 去掉时间的事件：时间由日志给，不由写入方给。 */
export type NewEvent = RoomEvent extends infer E ? (E extends { at: number } ? Omit<E, "at"> : never) : never;

export interface OrderedLog {
  /** 写入一条；各方（含自己）随后按同样的先后收到它。写不进去时抛错，调用方如实告诉用户没存上。 */
  append(ev: NewEvent): Promise<void>;
  /** 订阅已排好先后的事件；同一条只给一次。返回取消订阅。 */
  subscribe(on: (ev: RoomEvent) => void): () => void;
}

export class LocalLog implements OrderedLog {
  readonly #subs = new Set<(ev: RoomEvent) => void>();
  readonly #queue: RoomEvent[] = [];
  #last = 0;
  #draining = false;

  append(ev: NewEvent): Promise<void> {
    this.#last = Math.max(this.#last, Date.now());
    this.#queue.push({ ...ev, at: this.#last } as RoomEvent);
    if (this.#draining) return Promise.resolve();
    this.#draining = true;
    try {
      for (let e = this.#queue.shift(); e; e = this.#queue.shift()) for (const s of this.#subs) s(e);
    } finally {
      this.#draining = false;
    }
    return Promise.resolve();
  }

  subscribe(on: (ev: RoomEvent) => void): () => void {
    this.#subs.add(on);
    return () => this.#subs.delete(on);
  }
}
