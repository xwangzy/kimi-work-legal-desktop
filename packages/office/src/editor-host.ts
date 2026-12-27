/**
 * 编辑器主机：在本机给 ONLYOFFICE 编辑器网页提供静态文件、文书内容、协同协议与转换。
 *
 * 不监听任何端口：桌面端由 kwl-office:// 私有协议把请求交到这里，开发时由本机开发服务转进来，两边走同一段处理。
 * 每个打开的文书是一个会话，会话号是一次性随机串，地址里没有它就什么也拿不到；编辑器网页断网（CSP 只许连自己）。
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { DomainError } from "@zr-legal/domain";
import { AutoSaver } from "./autosave.ts";
import { MEDIA_NAME, type ChangeRun, type OfficeConverter } from "./convert.ts";
import { fontBytes, loadFontIndex, type FontIndex } from "./fonts.ts";
import { EDITABLE } from "./formats.ts";
import { EditorLink, IMAGE_MAX_BYTES, RoomHost, type EditorCommand, type LinkUser, type OfficeRights } from "./coauth/link.ts";
import { LocalLog } from "./coauth/log.ts";
import { DocRoom, type EditorMessage } from "./coauth/room.ts";

export interface HostRequest {
  method: string;
  /** 不含来源，例如 /web-apps/apps/…；已去掉查询串。 */
  path: string;
  query: URLSearchParams;
  body?: Buffer | undefined;
}
export interface HostResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
}

export interface EditorHostOptions {
  /** 编辑器网页资产（web-apps 与 sdkjs 的上一级）。 */
  assetsRoot: string;
  /** 本包 web/ 文件夹（宿主页、连接脚本、样式）。 */
  webRoot: string;
  converter: OfficeConverter;
  fontIndex: string;
  rights: OfficeRights;
  /** 允许嵌入编辑器的来源（应用主窗口）。 */
  embedder: string;
}

export interface OpenDocument {
  /** 来源内容与扩展名。打开期间只在内存里，不落盘。 */
  bytes: Buffer;
  ext: string;
  /** 打开密码（对方发来的加密文件）。 */
  password?: string | undefined;
  title: string;
  user: LinkUser;
  view: boolean;
  /** 打开后默认记修订（改对方文件、改已送审稿时为真）。 */
  trackChanges: boolean;
  /** 只能以修订方式改（不能关掉修订，也不能替别人接受）。 */
  reviewOnly?: boolean | undefined;
  theme: "light" | "dark";
  /** 表格每张表有多宽（像素）：只看时按窗口宽度缩小，右边的列不落在外面 */
  sheetWidths?: readonly (readonly number[])[] | undefined;
  /** 修改人 → 归类，决定修订的颜色；没列出的按外部算 */
  people?: Record<string, "ai" | "self" | "member" | "external">;
  /** 和同事一起编辑的房间；不给则为本机单人编辑。 */
  shared?: SharedDoc | undefined;
  /** 停笔片刻后把当前内容合成文件交出来（自动保存）；抛错则稍后再试。 */
  onAutosave?: ((out: Snapshot) => Promise<void>) | undefined;
  /** 存好了；pending：存的这会儿又写了新的，马上会再存一次。 */
  onSaved?: ((x: { pending: boolean }) => void) | undefined;
  /** 没存上（合成失败也算），会自己再试。 */
  onSaveFailed?: ((message: string) => void) | undefined;
}

/** 几台电脑共用的一份：房间、底稿与图片由内核的协同服务持有，窗口关了它还在。 */
export interface SharedDoc {
  host: RoomHost;
  /** 图片会随别人的改动陆续增加：给的是同一张表，不是副本。 */
  base: () => Promise<{ bin: Buffer; media: Map<string, Buffer> }>;
  /** 自己插的图先发给大家，再让编辑器写进改动。 */
  addImage: (name: string, bytes: Buffer) => Promise<void>;
  /** 这一份已经收掉了（换了一轮、连不回去）：不能再收改动，窗口要重新打开。 */
  over: () => boolean;
}

export interface Snapshot {
  bytes: Buffer;
  /** 含到第几次改动（DocRoom.rev）。 */
  rev: number;
}

interface Session {
  sid: string;
  mid: string;
  doc: OpenDocument;
  docId: string;
  bin: Buffer;
  media: Map<string, Buffer>;
  host: RoomHost;
  link: EditorLink;
  outbox: EditorMessage[];
  /** 发到第几条了：断一次轮询不丢消息。 */
  base: number;
  wake: (() => void) | null;
  ready: Promise<void>;
  nextImage: number;
  saver: AutoSaver;
  off: () => void;
}

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".cur": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".bin": "application/octet-stream",
  ".mem": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".template": "text/plain; charset=utf-8",
};

const POLL_MS = 20_000;
/** 编辑器中文界面的用词改成律师习惯的说法，顺带改正原文里的繁体字；只动界面文字，不动文书。
 *  底部状态栏的“正在保存、所有更改已保存”去掉：那只说明交给了本机，存没存上以页面顶部写的为准。 */
export function zhWords(json: string): string {
  return json.replace(/縮放/g, "缩放").replace(/何時/g, "何时").replace(/“?跟踪更改”?/g, "修订").replace(/跟踪到的更改/g, "修订").replace(/同意(?=[^"]*更改|")/g, "接受").replace(/否决/g, "拒绝").replace(/已同意/g, "已接受").replace(/("(?:Common\.Views\.Header\.textSave(?:Begin|Changed|End|Expander)|[A-Z]+\.Controllers\.Main\.(?:saveTextText|textChangesSaved))":)"[^"]*"/g, '$1""');
}

/**
 * 编辑器自带脚本里要改的几处，下发时改，磁盘上的原件不动（换编辑器版本时照这张表复核，engine.test.ts 逐条核对还找得到）：
 * - 行尾空白处双击会补一个制表符、文末空白处双击会补一串空段，好让人“在空白处接着打字”。律师是想选个词，结果合同里多出一处修订
 *   （V57 第八轮界面评审必改 4）。这两处按“没有双击”走：点击不改稿子；
 * - PDF 的“表单设置”没有写明它要先装好基础组件，冷启动八次里约有一次先跑，报错。补上这一条依赖。
 */
export const VENDOR_FIXES: readonly { file: string; find: RegExp; to: string }[] = [
  { file: "/sdkjs/word/sdk-all.js", find: /\|\|2>(\w+)\.(\w+)\|\|(\w+)!==this\.(\w+)\.length-1\|\|/, to: "||!0||2>$1.$2||$3!==this.$4.length-1||" },
  { file: "/sdkjs/word/sdk-all.js", find: /&&2<=(\w+)\.(\w+)\)return this\.(\w+)\.(\w+)\(a,b\)/, to: "&&!1&&2<=$1.$2)return this.$3.$4(a,b)" },
  { file: "/web-apps/apps/pdfeditor/main/app/view/FormSettings.js", find: /('text!pdfeditor\/main\/app\/template\/FormSettings\.template')\s*\]/, to: "$1, 'common/main/lib/component/BaseView']" },
];
export function vendorFixed(path: string, body: Buffer): Buffer | string {
  const fixes = VENDOR_FIXES.filter((f) => f.file === path);
  return fixes.length === 0 ? body : fixes.reduce((t, f) => t.replace(f.find, f.to), body.toString("utf8"));
}

/** 停笔多久存一次；一直在写的最长隔多久存一次。 */
const QUIET_MS = 2_500;
const LONGEST_MS = 15_000;
const json = (v: unknown, status = 200): HostResponse => ({ status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, body: JSON.stringify(v) });
const missing: HostResponse = { status: 404, headers: { "content-type": "text/plain" }, body: "" };

export class EditorHost {
  readonly #o: EditorHostOptions;
  readonly #sessions = new Map<string, Session>();
  #fonts: Promise<FontIndex> | null = null;

  constructor(o: EditorHostOptions) {
    this.#o = o;
  }

  /** 打开一份文书，返回会话号与宿主页地址（相对来源）。转换在后台做，打不开的原因见 opened()。 */
  open(doc: OpenDocument): { sid: string; page: string } {
    const kind = EDITABLE[doc.ext.toLowerCase()];
    if (!kind) throw new DomainError("unsupported_file", "这种文件不能在编辑器里打开。可以编辑的有 Word、Excel、PPT 和 WPS 文件。", 422);
    const sid = randomBytes(18).toString("base64url");
    const host = doc.shared?.host ?? new RoomHost(new DocRoom({ docId: sid, kind: kind.kind }), new LocalLog());
    const docId = host.room.docId;
    const mid = randomBytes(12).toString("base64url");
    const s = { sid, mid, doc, docId, bin: Buffer.alloc(0), media: new Map(), host, outbox: [], base: 0, wake: null, nextImage: 1 } as unknown as Session;
    s.saver = new AutoSaver({
      rev: () => host.room.rev,
      write: async () => {
        const out = await this.snapshot(sid);
        if (!out) return null;
        await doc.onAutosave!(out);
        return out.rev;
      },
      again: () => this.#schedule(s),
      retryMs: () => LONGEST_MS,
      onSaved: () => doc.onSaved?.({ pending: s.saver.pending }),
      onFailed: (m) => doc.onSaveFailed?.(m),
    });
    s.ready = this.#prepare(s);
    s.ready.catch(() => undefined); // 打开时会再取一次并把错误给编辑器
    s.link = new EditorLink({
      mid,
      user: doc.user,
      view: doc.view,
      room: host.room,
      log: host.log,
      rights: this.#o.rights,
      open: async () => {
        await s.ready;
        return Object.fromEntries([["Editor.bin", `/doc-files/${sid}/Editor.bin`], ...[...s.media.keys()].map((n) => [`media/${n}`, `/doc-files/${sid}/media/${n}`])]);
      },
      command: (c) => this.#command(s, c),
      image: (path) => {
        const name = path.replace(/^media\//, "");
        return MEDIA_NAME.test(name) && s.media.has(name) ? `/doc-files/${sid}/media/${name}` : "";
      },
      send: (m) => push(s, m),
    });
    host.attach(mid, s.link);
    s.off = host.onEvent((ev) => {
      if ((ev.t === "changes" && ev.last) || ev.t === "unlockDoc") this.#schedule(s);
    });
    this.#sessions.set(sid, s);
    return { sid, page: `/host.html?s=${sid}` };
  }

  /** 等到底稿转好；转不了的抛出原因（有密码、已损坏等）。 */
  async opened(sid: string): Promise<void> {
    await this.#sessions.get(sid)?.ready;
  }

  /** 这个窗口在协同里的连接编号。 */
  midOf(sid: string): string | null {
    return this.#sessions.get(sid)?.mid ?? null;
  }

  /** 改到第几次、存到第几次、谁在里面、谁动过。 */
  state(sid: string): { rev: number; stored: number; failed: string | null; members: { id: string; name: string; view: boolean }[]; contributors: Record<string, string> } | null {
    const s = this.#sessions.get(sid);
    if (!s) return null;
    const r = s.host.room;
    return { rev: r.rev, stored: s.saver.stored, failed: s.saver.failed, members: r.members.map((m) => ({ id: m.idOriginal, name: m.username, view: m.view })), contributors: Object.fromEntries(r.contributors) };
  }

  /** 把当前内容合成文件：底稿加上到此刻为止的全部改动。没有改动返回 null（文件就是打开时那一份）。 */
  async snapshot(sid: string): Promise<Snapshot | null> {
    const s = this.#sessions.get(sid);
    if (!s) throw new DomainError("not_found", "这份文书的编辑窗口已关闭，请重新打开。", 404);
    await s.ready;
    if (s.host.room.rev === 0) return null;
    return this.compose(s.host.room, s, s.doc.ext, s.doc.user.name);
  }

  /** 底稿加房间里到此刻为止的全部改动，合成一份文件。 */
  async compose(room: DocRoom, base: { bin: Buffer; media: Map<string, Buffer> }, ext: string, by: string): Promise<Snapshot> {
    const list = room.changes;
    const rev = room.rev;
    const runs: { author: string; items: string[] }[] = [];
    for (const c of list) {
      const last = runs[runs.length - 1];
      if (last?.author === c.useridoriginal) last.items.push(c.change);
      else runs.push({ author: c.useridoriginal, items: [c.change] });
    }
    const out = await this.#o.converter.convert({
      from: base.bin,
      fromExt: "bin",
      to: EDITABLE[ext.toLowerCase()]!.saveAs,
      media: base.media,
      changes: runs satisfies ChangeRun[],
      modifiedBy: room.contributors.get(list[list.length - 1]?.useridoriginal ?? "") ?? by,
    });
    return { bytes: out.bytes, rev };
  }

  /** 把一份文件转成编辑器的底稿。 */
  async base(bytes: Buffer, ext: string, password?: string): Promise<{ bin: Buffer; media: Map<string, Buffer> }> {
    // PDF 的底稿就是原件本身：批注合成时追加在它后面
    if (ext.toLowerCase() === "pdf") return { bin: bytes, media: new Map() };
    const r = await this.#o.converter.convert({ from: bytes, fromExt: ext, to: "editor", password });
    return { bin: r.bytes, media: r.media };
  }

  /** 停笔片刻存一次；一直在写也不超过 LONGEST_MS。 */
  #schedule(s: Session): void {
    if (s.doc.onAutosave && !s.doc.view) s.saver.soon(QUIET_MS, LONGEST_MS);
  }

  /** 现在就存；没存上抛出原因。 */
  async save(sid: string): Promise<void> {
    const s = this.#sessions.get(sid);
    if (s?.doc.onAutosave) await s.saver.save();
  }

  /**
   * 关掉一个窗口。还有内容没存上的不关（返回 false），留着接着试；没有权限再写的留着也没用，照关。
   * force：应用退出时，试过一次就关。
   */
  async close(sid: string, force = false): Promise<boolean> {
    const s = this.#sessions.get(sid);
    if (!s) return true;
    if (s.doc.onAutosave) {
      const lost = await s.saver.save().then(
        () => false,
        (e: unknown) => !(e instanceof DomainError && e.httpStatus === 403),
      );
      if (lost && !force) return false;
    }
    s.saver.stop();
    s.off();
    this.#sessions.delete(sid);
    s.host.detach(s.mid);
    s.wake?.();
    if (!s.doc.shared) s.host.dispose();
    return true;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#sessions.keys()].map((k) => this.close(k, true)));
  }

  async #prepare(s: Session): Promise<void> {
    const d = s.doc;
    const { bin, media } = await (d.shared ? d.shared.base() : this.base(d.bytes, d.ext, d.password));
    s.bin = bin;
    s.media = media;
    d.bytes = Buffer.alloc(0); // 底稿已转好，原内容不再留
  }

  async handle(r: HostRequest): Promise<HostResponse> {
    try {
      // 编辑器会在路径前带一段版本号（用于缓存），去掉后再认
      const path = decodeURIComponent(r.path).replace(/^\/\d+\.\d+\.\d+[.-]\w+\//, "/");
      const [, head = "", sid = "", ...rest] = path.split("/");
      if (r.method === "GET") {
        if (path === "/host.html") return this.#page("host.html");
        // 用不着的几段：缓存脚本（文件本来就在本机）、socket.io（已由 link.js 顶替）、西文拼写检查、演示稿的现成主题清单（没有随包带）；给空脚本，免得编辑器报错
        if (path === "/document_editor_service_worker.js" || path === "/web-apps/vendor/socketio/socket.io.min.js" || path.startsWith("/sdkjs/common/spell/") || /^\/sdkjs\/slide\/themes\/+themes\.js$/.test(path)) return { status: 200, headers: { "content-type": MIME[".js"]!, "cache-control": "no-store" }, body: "" };
        if (path === "/themes.json") return json({ themes: [] });
        if (head === "kwl") return this.#page([sid, ...rest].join("/"));
        if (path === "/sdkjs/common/AllFonts.js") return { status: 200, headers: { "content-type": MIME[".js"]!, "cache-control": "no-store" }, body: (await this.#fontIndex()).script };
        if (head === "fonts") {
          const file = (await this.#fontIndex()).files[Number(sid)];
          return file ? { status: 200, headers: { "content-type": "application/octet-stream", "cache-control": "max-age=86400" }, body: await fontBytes(file) } : missing;
        }
        if (head === "web-apps" || head === "sdkjs") return await this.#asset(path);
      }
      // 打开 PDF 前它来问是不是可填写的表单：一律当普通 PDF 开
      if (head === "downloadfile") return { status: 200, headers: { "content-type": "application/octet-stream" }, body: Buffer.alloc(0) };
      const s = this.#sessions.get(sid) ?? (head === "upload" ? this.#byDoc(sid, r) : undefined);
      if (!s) return missing;
      if (head === "session" && r.method === "GET") return json(this.#config(s));
      if (head === "link" && s.doc.shared?.over()) return missing;
      if (head === "link") return r.method === "POST" ? this.#receive(s, r) : await this.#next(s, Number(r.query.get("after") ?? 0));
      if (head === "doc-files" && r.method === "GET") return await this.#docFile(s, rest);
      if (head === "upload" && r.method === "POST") return await this.#upload(s, r.body ?? Buffer.alloc(0));
      return missing;
    } catch (e) {
      const d = e instanceof DomainError ? e : null;
      return json({ error: { code: d?.code ?? "internal", message: d?.message ?? "编辑器内部出错，请关掉这份文书重新打开。" } }, d?.httpStatus ?? 500);
    }
  }

  /** 编辑器的传图请求带的是文书号，不是会话号；同一份文书在本机开了两个窗口时按连接编号分清是谁。 */
  #byDoc(docId: string, r: HostRequest): Session | undefined {
    const mine = [...this.#sessions.values()].filter((s) => s.docId === docId);
    if (mine.length < 2) return mine[0];
    const uid = (JSON.parse(r.query.get("cmd") ?? "{}") as { userconnectionid?: string }).userconnectionid;
    return mine.find((s) => s.host.room.uidOf(s.mid) === uid) ?? mine[0];
  }

  #fontIndex(): Promise<FontIndex> {
    this.#fonts ??= loadFontIndex(this.#o.fontIndex);
    return this.#fonts;
  }

  /** 编辑器网页的内容安全策略：只连自己，不许插件、不许外链；编辑器自身的脚本要用到动态求值与 WebAssembly。 */
  #csp(): string {
    // 上级框架逐层都要列上：编辑器主页的上级是宿主页，再上级是应用界面
    return `default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self'; form-action 'none'; base-uri 'self'; frame-ancestors 'self' ${this.#o.embedder}`;
  }

  async #page(name: string): Promise<HostResponse> {
    if (!/^[a-z0-9-]+\.(html|js|css)$/.test(name)) return missing;
    // 应用的设计令牌：加前缀后下发，编辑器自己的变量有同名的。安装包里和宿主页放在一起，源码里在令牌包中
    if (name === "tokens.css") {
      const css = await readFile(join(this.#o.webRoot, name), "utf8").catch(() => readFile(join(this.#o.webRoot, "../../design-tokens/src/tokens.css"), "utf8"));
      return { status: 200, headers: { "content-type": MIME[".css"]!, "cache-control": "no-store" }, body: css.replace(/--(?=[a-z])/g, "--kwl-") };
    }
    const body = await readFile(join(this.#o.webRoot, name));
    return { status: 200, headers: { "content-type": MIME[extname(name)]!, "cache-control": "no-store", ...(name.endsWith(".html") ? { "content-security-policy": this.#csp() } : {}) }, body };
  }

  async #asset(path: string): Promise<HostResponse> {
    const type = MIME[extname(path).toLowerCase()];
    const file = normalize(join(this.#o.assetsRoot, path));
    if (!type || !file.startsWith(normalize(this.#o.assetsRoot) + sep)) return missing;
    let body: Buffer | string;
    try {
      body = await readFile(file);
    } catch {
      return missing;
    }
    const headers: Record<string, string> = { "content-type": type, "cache-control": "max-age=86400" };
    if (file.endsWith(".html")) {
      headers["content-security-policy"] = this.#csp();
      headers["cache-control"] = "no-store";
      // 编辑器主页：先装连接脚本（顶替 socket.io），再装本产品的样式
      if (/\/main\/index(_loader)?\.html$/.test(path)) body = body.toString("utf8").replace(/<head>/i, '<head><script src="/kwl/link.js"></script><script src="/kwl/fontlist.js"></script><script src="/kwl/chrome.js"></script><link rel="stylesheet" href="/kwl/tokens.css"><link rel="stylesheet" href="/kwl/editor.css">');
    }
    if (path.endsWith("/locale/zh.json")) body = zhWords(body.toString("utf8"));
    else if (typeof body !== "string") body = vendorFixed(path, body);
    return { status: 200, headers, body };
  }

  #config(s: Session): Record<string, unknown> {
    const d = s.doc;
    const kind = EDITABLE[d.ext.toLowerCase()]!;
    return {
      docKey: s.docId,
      kind: kind.kind,
      fileType: kind.saveAs,
      title: d.title,
      user: d.user,
      view: d.view,
      trackChanges: d.trackChanges,
      reviewOnly: d.reviewOnly === true,
      theme: d.theme,
      ...(d.sheetWidths ? { sheetWidths: d.sheetWidths } : {}),
      people: { [d.user.name]: "self", ...d.people },
      shared: d.shared !== undefined,
    };
  }

  #receive(s: Session, r: HostRequest): HostResponse {
    const msgs: unknown = JSON.parse((r.body ?? Buffer.from("[]")).toString("utf8"));
    if (!Array.isArray(msgs)) return missing;
    for (const m of msgs as { connect?: unknown; msg?: unknown }[]) {
      if (m && "connect" in m) s.link.connect();
      else if (m && "msg" in m) s.link.receive(m.msg);
    }
    return json({ ok: true });
  }

  async #next(s: Session, after: number): Promise<HostResponse> {
    if (after > s.base) {
      s.outbox.splice(0, Math.min(after - s.base, s.outbox.length));
      s.base = after;
    }
    if (s.outbox.length === 0) {
      s.wake?.(); // 同一窗口只留一个等待
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, POLL_MS);
        function done(): void {
          clearTimeout(t);
          if (s.wake === done) s.wake = null;
          resolve();
        }
        s.wake = done;
      });
    }
    return json({ next: s.base + s.outbox.length, msgs: s.outbox });
  }

  async #docFile(s: Session, rest: string[]): Promise<HostResponse> {
    if (rest.length === 1 && rest[0] === "Editor.bin") {
      await s.ready;
      return { status: 200, headers: { "content-type": "application/octet-stream", "cache-control": "no-store" }, body: s.bin };
    }
    const image = rest.length === 2 && rest[0] === "media" && MEDIA_NAME.test(rest[1]!) ? s.media.get(rest[1]!) : undefined;
    if (image) {
      const type = MIME[extname(rest[1]!).toLowerCase()] ?? "application/octet-stream";
      return { status: 200, headers: { "content-type": type, "cache-control": "no-store" }, body: image };
    }
    return missing;
  }

  async #upload(s: Session, body: Buffer): Promise<HostResponse> {
    const name = await this.#addImage(s, body);
    if (name === null) return json({}, body.length > IMAGE_MAX_BYTES ? 413 : 415);
    return json({ [`media/${name}`]: `/doc-files/${s.sid}/media/${name}` });
  }

  async #command(s: Session, c: EditorCommand): Promise<Record<string, unknown> | null> {
    if (c.c === "imgurls") {
      // 只收粘贴进来的图片内容；网址一律不下载（文书里带外链图片会泄露打开时间与地址）
      const urls: { url: string; path: string }[] = [];
      for (const u of Array.isArray(c.data) ? c.data.slice(0, 200) : []) {
        const m = typeof u === "string" ? /^data:[\w/+.-]*(?:;[\w=-]+)*;base64,/.exec(u) : null;
        const name = m ? await this.#addImage(s, Buffer.from((u as string).slice(m[0].length), "base64")) : null;
        urls.push(name ? { url: `/doc-files/${s.sid}/media/${name}`, path: `media/${name}` } : { url: "error", path: "error" });
      }
      return { data: { error: 0, urls } };
    }
    return null;
  }

  async #addImage(s: Session, b: Buffer): Promise<string | null> {
    const ext = imageExt(b);
    if (!ext || b.length > IMAGE_MAX_BYTES) return null;
    const name = `kwl${s.nextImage++}-${randomBytes(4).toString("hex")}.${ext}`;
    s.media.set(name, b);
    await s.doc.shared?.addImage(name, b);
    return name;
  }
}

function push(s: Session, m: EditorMessage): void {
  s.outbox.push(m);
  s.wake?.();
}

/** 按文件头认图片，不信扩展名。 */
export function imageExt(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  const head = b.toString("latin1", 0, 12);
  if (head.startsWith("GIF8")) return "gif";
  if (head.startsWith("BM")) return "bmp";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "webp";
  if (head.startsWith("II*\0") || head.startsWith("MM\0*")) return "tiff";
  return null;
}
