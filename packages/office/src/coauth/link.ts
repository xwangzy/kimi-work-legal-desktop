/**
 * 一个编辑器窗口与房间之间的连接：把编辑器发来的协议消息翻成房间事件，把房间推演结果发回这个窗口。
 *
 * 编辑器是第三方界面，收到的每条消息都按不可信输入处理：类型不认识、形状不对、超出上限的一律丢弃，不进日志。
 */
import type { EditorMessage, RoomEvent } from "./room.ts";
import { DocRoom } from "./room.ts";
import type { NewEvent, OrderedLog } from "./log.ts";

/** 授权能力：取自随产品交付的 ONLYOFFICE 商业授权，决定编辑器显示哪些可定制项。 */
export interface OfficeRights {
  branding: boolean;
  customization: boolean;
  advancedApi: boolean;
}

export interface LinkUser {
  id: string;
  name: string;
}

export interface EditorCommand {
  c: string;
  [k: string]: unknown;
}

export interface EditorLinkOptions {
  mid: string;
  user: LinkUser;
  view: boolean;
  log: OrderedLog;
  room: DocRoom;
  rights: OfficeRights;
  /** 打开文书要给编辑器的地址表：Editor.bin 与图片。 */
  open(): Promise<Record<string, string>>;
  /** 编辑器的其他命令（插入图片等）；返回要回给编辑器的结果，null 为不支持。 */
  command(cmd: EditorCommand): Promise<Record<string, unknown> | null>;
  /** 图片在本机的地址；没有这张图给空串。 */
  image(path: string): string;
  send(msg: EditorMessage): void;
  /** 日志写不进去（断网）时告诉外层，界面如实显示“还没同步给同事”。 */
  onLogError?(e: unknown): void;
}

const MAX_CHANGES = 20_000;
/** 单张图片与导入上限，与材料导入一致。 */
export const IMAGE_MAX_BYTES = 25 * 1024 * 1024;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown, d: number): number => (typeof x === "number" && Number.isInteger(x) ? x : d);

export class EditorLink {
  readonly #o: EditorLinkOptions;
  #joined = false;
  #closed = false;
  #openedAt = Date.now();

  constructor(o: EditorLinkOptions) {
    this.#o = o;
  }

  /** 编辑器连上来：只说授权；报到与打开由它随后发来的 auth 消息触发。 */
  connect(): void {
    this.#o.send({
      type: "license",
      license: { type: 3, light: false, mode: 0, rights: 1, buildVersion: "10.0.0", buildNumber: 0, protectionSupport: true, isAnonymousSupport: false, liveViewerSupport: false, ...this.#o.rights },
    });
  }

  receive(raw: unknown): void {
    if (this.#closed || !isObj(raw) || typeof raw.type !== "string") return;
    const mid = this.#o.mid;
    switch (raw.type) {
      case "auth": {
        if (!this.#joined) {
          this.#joined = true;
          this.#append({ t: "join", mid, user: this.#o.user, view: this.#o.view });
        }
        const cmd = raw.openCmd;
        if (isObj(cmd) && (cmd.c === "open" || cmd.c === "reopen")) this.#open(cmd.c);
        return;
      }
      case "openDocument": {
        if (!isObj(raw.message) || typeof raw.message.c !== "string") return;
        const cmd = raw.message as EditorCommand;
        if (cmd.c === "open" || cmd.c === "reopen") return this.#open(cmd.c);
        void this.#o.command(cmd).then(
          (r) => this.#reply(cmd.c, r),
          () => this.#reply(cmd.c, null),
        );
        return;
      }
      case "getLock":
        if (Array.isArray(raw.block) && raw.block.length <= 5000) this.#append({ t: "lock", mid, blocks: raw.block });
        return;
      case "isSaveLock":
        this.#append({ t: "askSave", mid });
        return;
      case "unSaveLock":
        this.#append({ t: "unSave", mid });
        return;
      case "saveChanges": {
        const changes = readChanges(raw.changes);
        if (!changes) return;
        this.#append({
          t: "changes",
          mid,
          changes,
          first: raw.startSaveChanges === true,
          last: raw.endSaveChanges === true,
          cutFrom: num(raw.deleteIndex, -1),
          release: raw.releaseLocks === true,
          unlock: raw.unlock === true,
          sheetInfo: typeof raw.excelAdditionalInfo === "string" && raw.isCoAuthoring !== false ? raw.excelAdditionalInfo : null,
          cell: raw.isExcel === true,
        });
        return;
      }
      case "unLockDocument":
        this.#append({ t: "unlockDoc", mid, cutFrom: num(raw.deleteIndex, -1), release: raw.releaseLocks === true, unlock: raw.unlock === true });
        return;
      case "cursor":
        if (typeof raw.cursor === "string" && raw.cursor.length <= 4000) this.#append({ t: "cursor", mid, cursor: raw.cursor });
        return;
      case "rpc":
        // 同事的改动里带了图片：编辑器来问图在哪。其余远程调用（邮件合并、插件等）本产品不提供
        this.#o.send({ type: "rpc", responseKey: raw.responseKey, data: this.#images(raw.data) });
        return;
      case "close":
        this.close();
        return;
      default:
        // clientLog、extendSession、getMessages、authChangesAck 等：无需处理；日志可能带内容，不留
        return;
    }
  }

  /** 房间推演出给本窗口的消息。 */
  deliver(msg: EditorMessage): void {
    if (this.#closed) return;
    if (msg.type === "auth") {
      this.#o.send({
        ...msg,
        sessionTimeConnect: this.#openedAt,
        buildVersion: "10.0.0",
        buildNumber: 0,
        licenseType: 3,
        hasForgotten: false,
        openedAt: this.#openedAt,
        settings: {
          websocketMaxPayloadSize: 1_500_000,
          maxChangesSize: 0,
          limits_image_size: IMAGE_MAX_BYTES,
          limits_image_types_upload: "jpg;jpeg;jpe;png;gif;bmp;svg;tiff;tif;webp;emf;wmf",
          reconnection: { attempts: 50, delay: 2000 },
        },
      });
      return;
    }
    this.#o.send(msg);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#joined) this.#append({ t: "leave", mid: this.#o.mid });
  }

  #open(type: string): void {
    void this.#o.open().then(
      (data) => this.#o.send({ type: "documentOpen", data: { type, status: "ok", data, openedAt: this.#openedAt } }),
      () => this.#o.send({ type: "documentOpen", data: { type, status: "err", data: "-80" } }),
    );
  }

  #images(x: unknown): Record<string, unknown> | null {
    if (!isObj(x) || x.type !== "pathurls" || !Array.isArray(x.data) || x.data.length > 5000) return null;
    return { type: "pathurls", status: "ok", data: x.data.map((p) => (typeof p === "string" ? this.#o.image(p) : "")) };
  }

  #reply(type: string, r: Record<string, unknown> | null): void {
    if (this.#closed) return;
    this.#o.send({ type: "documentOpen", data: r ? { type, status: "ok", ...r } : { type, status: "err", data: "-1" } });
  }

  #append(ev: NewEvent): void {
    this.#o.log.append(ev).catch((e: unknown) => this.#o.onLogError?.(e));
  }
}

/** 编辑器把改动打成一段 JSON 文本（字符串数组）发来。 */
function readChanges(x: unknown): string[] | null {
  let v: unknown = x;
  if (typeof x === "string") {
    try {
      v = JSON.parse(x);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v) || v.length > MAX_CHANGES || !v.every((c) => typeof c === "string")) return null;
  return v as string[];
}

/** 把日志、房间与本机的若干窗口接在一起。 */
export class RoomHost {
  readonly room: DocRoom;
  readonly log: OrderedLog;
  readonly #links = new Map<string, EditorLink>();
  readonly #off: () => void;
  readonly #seen = new Set<(ev: RoomEvent) => void>();

  constructor(room: DocRoom, log: OrderedLog) {
    this.room = room;
    this.log = log;
    this.#off = log.subscribe((ev) => {
      const effects = room.apply(ev);
      for (const e of effects) this.#links.get(e.to)?.deliver(e.msg);
      for (const s of this.#seen) s(ev);
    });
  }
  attach(mid: string, link: EditorLink): void {
    this.#links.set(mid, link);
  }
  detach(mid: string): void {
    this.#links.get(mid)?.close();
    this.#links.delete(mid);
  }
  get windows(): number {
    return this.#links.size;
  }
  onEvent(on: (ev: RoomEvent) => void): () => void {
    this.#seen.add(on);
    return () => this.#seen.delete(on);
  }
  dispose(): void {
    for (const k of [...this.#links.keys()]) this.detach(k);
    this.#off();
  }
}
