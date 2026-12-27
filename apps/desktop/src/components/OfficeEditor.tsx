/**
 * 文书编辑器（V57）：把 ONLYOFFICE 编辑器放进页面，成果、表格、演示文稿与材料共用。
 *
 * 编辑器在单独来源的子框架里，与页面只用消息往来（packages/office/web/host.js）。改动停笔片刻就存进工作副本，页面收到“存好了”再刷新侧栏。
 * 离开页面时手头可能还有不到两秒的字没交：把子框架整个移到页面外的隐藏处（moveBefore 不会让它重新加载），交完、存完再关。
 * 没存上的不当成存好：开着的在版面上方说明，离开后的在右下角说明（UnsavedEditors），关应用前也算一处没存的内容。
 */
import type { ParaSpot } from "../lib/doc-layout.ts";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { onKernelEvent, KernelError } from "../api.ts";
import { EDITOR_ORIGIN, editorApi, type EditorChange, type EditorOpened, type EditorRoom, type EditorSaved, type EditorSource } from "../api-editor.ts";
import { trackUnsaved } from "../lib/unsaved-guard.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { BusyLabel, WaitBlock } from "./Loading.tsx";

/** 去哪一处：某一段（text / para，第 nth 个）、某处修改（change）、某几个字（find）；pick 是这一段里要选中、接着就打字替换的几个字；show 只是选上让他看见，找不到不算没跳成 */
export interface EditorSpot {
  text?: string;
  para?: string;
  nth?: number;
  change?: EditorChange;
  find?: string;
  /** 表格里的一格 */
  cell?: { sheet: string; ref: string };
  /** 滚到就行，不把这几个字选中 */
  bare?: boolean;
  pick?: string;
  show?: string;
  hand?: boolean;
}
export interface EditorHandle {
  /** 把手头改动交出来并存进工作副本；没存上会抛出原因 */
  flush(): Promise<EditorSaved | null>;
  /** 跳到某一段（text）、某一处修改（change）或某几个字（find，选中它；表格、演示、PDF 也能用） */
  /** hand：把光标也放过去，接着就能打字。点名要选中的几个字（pick）找不到时不动光标，返回 false */
  goto(to: EditorSpot): Promise<boolean>;
  decide(change: EditorChange, action: "accept" | "reject"): Promise<boolean>;
  /** 撤掉刚才那一处的取舍；之后又写过别的就撤不了（返回 false） */
  undo(): Promise<boolean>;
}
export interface OfficeEditorProps {
  source: EditorSource;
  /** 名字，读屏软件用 */
  title: string;
  view?: boolean;
  /** 已签发的稿子，律师确认过要继续改 */
  reopen?: boolean;
  /** 打开好了；和同事一起编辑时，打开的可能是他们刚存的那一版 */
  onReady?: (o: EditorOpened) => void;
  /** 一起编辑：谁在、连着没有；不是一起编辑时为 null */
  onRoom?: (r: EditorRoom | null) => void;
  onDirty?: (dirty: boolean) => void;
  onSaved?: (s: { artifact_version_id: string; rev: number }) => void;
  /** 没存上（版面上方已经写了原因，页面只改自己的状态字样） */
  onSaveFailed?: () => void;
  onSelection?: (paras: string[], quote: string, spots?: (ParaSpot | null)[]) => void;
  onVisible?: (texts: string[]) => void;
  /** 编辑器里做不了的事，要告诉律师的一句话 */
  /** 只看的宽表：右边还有几列没露出来（V57 第五轮界面评审必改 4） */
  onColumns?: (more: number) => void;
  onNotice?: (message: string) => void;
  /** 在别处也改过、这里写的另存成了一版；不给就用通用的那句提示 */
  onAside?: () => void;
  ref?: Ref<EditorHandle>;
}

type Up = { kwlOffice: string; sid: string; id?: number; ok?: boolean; dirty?: boolean; message?: string; lost?: boolean; paras?: string[]; spots?: (ParaSpot | null)[]; quote?: string; texts?: string[]; more?: number };

/** 内核推来的编辑器消息（electron/kernel-events.cjs） */
type Told = { type?: string; sid?: string; artifact_version_id?: string; rev?: number; why?: string; message?: string; pending?: boolean; aside?: boolean } & Partial<EditorRoom>;

let seq = 0;
/** 离开后还没存上的几份。 */
let leftovers: readonly Pane[] = [];
const heard = new Set<() => void>();
function setLeftovers(next: readonly Pane[]): void {
  leftovers = next;
  for (const f of heard) f();
}

/** 一个打开的编辑器：子框架加会话号。命令与回话按编号配对。 */
class Pane {
  readonly frame: HTMLIFrameElement;
  readonly #waits = new Map<number, (m: Up) => void>();
  /** 还有没交给本机的改动 */
  dirty = false;
  ready = false;
  /** 最近一次没存上的原因 */
  failed: string | null = null;
  /** 交出去了，还没听说存好 */
  #owed = false;
  #left = false;
  readonly #track = trackUnsaved(() => this.flush().then(() => 0, () => 1));
  readonly #off: () => void;
  constructor(
    readonly sid: string,
    page: string,
    readonly title: string,
    /** 这个窗口能不能改（内核说了算） */
    readonly view: boolean,
    private readonly on: (m: Up) => void,
  ) {
    this.frame = document.createElement("iframe");
    this.frame.className = "office-frame";
    this.frame.title = title;
    // 只看的预览不占 Tab 顺序：键盘走到这里直接过去，要进去点“进入预览”
    if (view) this.frame.tabIndex = -1;
    this.frame.src = EDITOR_ORIGIN + page;
    window.addEventListener("message", this.#hear);
    this.#off = onKernelEvent((m: Told) => {
      if (m?.sid !== this.sid) return;
      if (m.type === "editor.failed") this.failed = m.message ?? "这台电脑生成文件时出错了";
      else if (m.type === "editor.saved") {
        this.failed = null;
        if (!m.pending && !this.dirty) this.#owed = false;
      } else return;
      this.#count();
      if (this.#left && !this.#owed && !this.failed) void this.#close();
      else if (this.#left) setLeftovers([...leftovers]);
    });
  }
  readonly #hear = (e: MessageEvent): void => {
    if (e.source !== this.frame.contentWindow || e.origin !== EDITOR_ORIGIN) return;
    const m = e.data as Up;
    if (!m || typeof m.kwlOffice !== "string") return;
    if (m.kwlOffice === "dirty") {
      this.dirty = m.dirty === true;
      if (this.dirty) this.#owed = true;
      this.#count();
    }
    if (m.kwlOffice === "ready") this.ready = true;
    if (typeof m.id === "number") this.#waits.get(m.id)?.(m);
    this.on(m);
  };
  #count(): void {
    this.#track.set(!this.view && (this.dirty || this.#owed) ? 1 : 0);
  }
  /** 等不到回话按没做成算 */
  ask(kwlOffice: string, more: object = {}, ms = 8000): Promise<boolean> {
    const id = ++seq;
    return new Promise((resolve) => {
      const end = (ok: boolean): void => {
        clearTimeout(t);
        this.#waits.delete(id);
        resolve(ok);
      };
      const t = setTimeout(() => end(false), ms);
      this.#waits.set(id, (m) => end(m.ok !== false));
      this.frame.contentWindow?.postMessage({ kwlOffice, id, ...more }, EDITOR_ORIGIN);
    });
  }
  /** 手头的交出来并存下；没交出来、没存上都抛出原因。还没打开好就没有手头改动，不必等。 */
  async flush(): Promise<EditorSaved | null> {
    if (!this.ready || this.view) return null;
    if (this.dirty) await editorApi.handover(this.sid).catch(() => undefined);
    if (!(await this.ask("flush"))) throw new KernelError("刚写的几个字还没有交上来，请过几秒再试一次", "editor_busy");
    const s = await editorApi.save(this.sid);
    if (!this.dirty) this.#owed = false;
    this.failed = null;
    this.#count();
    return s;
  }
  async retire(kept: boolean): Promise<void> {
    if (this.#gone) return;
    if (!this.view) void editorApi.handover(this.sid, true).catch(() => undefined);
    // 交不出来的再等一次；仍不行就留在页面外，让律师知道
    if (kept && this.dirty && !this.view && !(await this.ask("flush", {}, 5000)) && !(await this.ask("flush"))) return this.#stay("最后写的几个字没有交上来");
    await this.#close();
  }
  async #close(): Promise<void> {
    const r = await editorApi.close(this.sid).catch((e: KernelError) => ({ closed: true, failed: null, e }));
    if (!r.closed) return this.#stay(r.failed ?? "这台电脑生成文件时出错了");
    this.#track.drop();
    this.#off();
    window.removeEventListener("message", this.#hear);
    this.frame.remove();
    if (this.#left) setLeftovers(leftovers.filter((x) => x !== this));
  }
  #stay(why: string): void {
    this.failed = why;
    this.#left = true;
    this.#track.set(1);
    setLeftovers([...leftovers.filter((x) => x !== this), this]);
  }
  /** 离开后没存上的，律师点了再试。 */
  again = async (): Promise<void> => {
    await this.flush().then(
      () => this.#close(),
      (e: Error) => this.#stay(e.message),
    );
  };
  #gone = false;
  /** 不要了（或现在不许看了）：没存上的丢掉，直接关。 */
  dismiss = (): void => {
    this.#gone = true;
    this.#track.drop();
    this.#off();
    window.removeEventListener("message", this.#hear);
    this.frame.remove();
    setLeftovers(leftovers.filter((x) => x !== this));
  };
}

/** 离开了却还没存上的文书：一直留到存上，或律师说不要了。 */
export function UnsavedEditors(): ReactNode {
  const list = useSyncExternalStore((f) => (heard.add(f), () => heard.delete(f)), () => leftovers);
  const [busy, setBusy] = useState<string | null>(null);
  if (list.length === 0) return null;
  return (
    <div className="office-left" role="alert">
      {list.map((p) => (
        <div key={p.sid} className="office-left-row">
          <p>
            <strong>{p.title}</strong>刚才的改动还没有存上：{p.failed}。正在接着试。
          </p>
          <div className="office-left-acts">
            <ConfirmButton label="不要了" className="btn-ghost btn-sm" question="没存上的那部分会丢掉。" confirmLabel="不要了" onConfirm={async () => p.dismiss()} />
            <button type="button" className="btn-ghost btn-sm" disabled={busy === p.sid} onClick={() => (setBusy(p.sid), void p.again().finally(() => setBusy(null)))}>
              <BusyLabel busy={busy === p.sid} busyText="正在存…">再存一次</BusyLabel>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** 移到页面外继续活着；浏览器不支持原地移动时返回 false（只能直接关）。 */
function shelve(frame: HTMLIFrameElement): boolean {
  const body = document.body as HTMLElement & { moveBefore?: (n: Node, before: Node | null) => void };
  if (!frame.isConnected || !body.moveBefore) return false;
  try {
    body.moveBefore(frame, null);
  } catch {
    return false;
  }
  frame.classList.add("office-shelved");
  frame.setAttribute("aria-hidden", "true");
  return true;
}

const themeNow = (): "light" | "dark" => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function OfficeEditor({ source, title, view = false, reopen = false, ref, ...on }: OfficeEditorProps): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const pane = useRef<Pane | null>(null);
  const cb = useRef(on);
  cb.current = on;
  const [state, setState] = useState<{ at: "opening" | "ready" } | { at: "failed"; message: string; password: boolean }>({ at: "opening" });
  const [again, setAgain] = useState<{ n: number; password?: string }>({ n: 0 });
  /** 开着的时候没存上的原因 */
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  /** 有人请大家停一下：在这之前先把手头的交出来 */
  const [pause, setPause] = useState<string | null>(null);
  /** 换上新内容后回到刚才看的地方 */
  const seen = useRef<string | null>(null);
  /** 开好以后先去的那一处 */
  const spot = useRef<{ to: EditorSpot; done: (ok: boolean) => void } | null>(null);
  const what = JSON.stringify(source);

  useImperativeHandle(
    ref,
    () => ({
      flush: async () => (pane.current ? pane.current.flush() : null),
      // 稿子还没开好就点名要去哪一处的：记着，开好了再去（签发页“去改”原来停在第一页）
      goto: async (to) => {
        if (pane.current?.ready) return pane.current.ask("goto", to);
        spot.current?.done(true);
        return new Promise<boolean>((done) => (spot.current = { to, done }));
      },
      decide: async (change, action) => (pane.current ? pane.current.ask("decide", { change, action }, 15_000) : false),
      undo: async () => (pane.current ? pane.current.ask("undo") : false),
    }),
    [],
  );

  const inView = useRef<string[]>([]);
  const caret = useRef<string | null>(null);
  const opened = useRef("");
  const retried = useRef(false);
  /** 编辑途中存过新版本：换新内容时从现在这一版接着开 */
  const latest = useRef<string | null>(null);
  const room = (r: EditorRoom | null): void => {
    cb.current.onRoom?.(r);
    setPause((was) => {
      const now = r?.frozen?.text ?? null;
      const p = pane.current;
      if (now && !was && p && !p.view) void (p.ready ? p.ask("flush", {}, 5000) : Promise.resolve(false)).then(() => editorApi.idle(p.sid)).catch(() => undefined);
      return now;
    });
  };

  // 打开；离开或换文件时先存再关。用 layout 阶段清理：这时子框架还在页面上，来得及移走
  useLayoutEffect(() => {
    let live = true;
    let mine: Pane | null = null;
    setState({ at: "opening" });
    setUnsaved(null);
    if (opened.current !== what) latest.current = null;
    opened.current = what;
    // 上百页的稿子也在几秒内打开；一直没回音就说没打开，不让律师干等
    const slow = setTimeout(() => setState((s) => (s.at === "opening" ? { at: "failed", message: "这份文件一直没有打开。", password: false } : s)), 60_000);
    editorApi
      .open({ ...(JSON.parse(what) as EditorSource), ...(latest.current && "artifact_version_id" in source ? { artifact_version_id: latest.current } : {}), view, reopen, theme: themeNow(), ...(again.password ? { password: again.password } : {}) })
      .then((o) => {
        if (!live || !box.current) return void editorApi.close(o.sid).catch(() => undefined);
        mine = new Pane(o.sid, o.page, title, o.view, (m) => {
          if (!live) return;
          if (m.kwlOffice === "ready") {
            setState({ at: "ready" });
            setPause(null);
            retried.current = false;
            cb.current.onReady?.(o);
            if (spot.current) void mine?.ask("goto", spot.current.to).then(spot.current.done);
            else if (seen.current) void mine?.ask("goto", { text: seen.current });
            seen.current = spot.current = null;
          } else if (m.kwlOffice === "dirty") cb.current.onDirty?.(m.dirty === true);
          else if (m.kwlOffice === "selection") {
            caret.current = m.paras?.[0]?.replace(/\s+/g, "") || null;
            cb.current.onSelection?.(m.paras ?? [], m.quote ?? "", m.spots);
          }
          else if (m.kwlOffice === "columns") cb.current.onColumns?.(Number(m.more) || 0);
          else if (m.kwlOffice === "visible") {
            inView.current = m.texts ?? [];
            cb.current.onVisible?.(m.texts ?? []);
          }
          // 只看时在版面里按了 Esc：照在外面按的一样处理（窗口关掉）
          else if (m.kwlOffice === "close") box.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          else if (m.kwlOffice === "notice" && m.message) cb.current.onNotice?.(m.message);
          else if (m.kwlOffice === "gone") setState({ at: "failed", message: "和后台服务断开了。已经存好的都在；最后几秒写的可能没有带上，重新打开后请看一眼。", password: false });
          // 刚要开就被顶掉了（连着开两次、后到的先处理）：自己再开一次，不用律师点
          else if (m.kwlOffice === "error" && m.lost && !retried.current) {
            retried.current = true;
            setAgain((x) => ({ ...x }));
          } else if (m.kwlOffice === "error") setState((s) => (s.at === "ready" ? s : { at: "failed", message: m.message || "编辑器没能打开这份文件。", password: false }));
        });
        pane.current = mine;
        box.current.append(mine.frame);
        room(o.room ?? null);
      })
      .catch((e: KernelError) => live && setState({ at: "failed", message: e.message, password: e.code === "office_password" }));
    return () => {
      live = false;
      clearTimeout(slow);
      if (!mine) return;
      if (pane.current === mine) pane.current = null;
      void mine.retire(shelve(mine.frame));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [what, view, reopen, again]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => cb.current.onRoom?.(null), []);

  useEffect(() => {
    const mo = new MutationObserver(() => pane.current?.frame.contentWindow?.postMessage({ kwlOffice: "theme", theme: themeNow() }, EDITOR_ORIGIN));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  useEffect(
    () =>
      onKernelEvent((m: Told) => {
        const p = pane.current;
        // 律所那边的规则变了（设隔离、调整成员）：问一次这份还能不能看，不能就把里面的字收掉
        if (p && m?.type === "governance.updated")
          return void editorApi.state(p.sid).then((s) => {
            if (!s.denied || pane.current !== p) return;
            p.dismiss();
            pane.current = null;
            setUnsaved(null);
            setState({ at: "failed", message: "这个事项现在不对你开放了，文书已经收起。需要看的话，请联系事项负责人。", password: false });
          }, () => undefined);
        if (!p || m?.sid !== p.sid) return;
        if (m.type === "editor.room") room({ people: m.people ?? [], frozen: m.frozen ?? null, state: m.state ?? "live" });
        // 房间换了一轮（同事让助手改完了、断网后又连上）：手头的先交出来，再接到新内容上
        else if (m.type === "editor.moved") {
          seen.current = caret.current && inView.current.includes(caret.current) ? caret.current : (inView.current[0] ?? null);
          latest.current = m.artifact_version_id ?? latest.current;
          const sealed = m.why === "renewed" || m.why === "apart";
          void (p.dirty && !p.view && !sealed ? p.ask("flush", {}, 5000) : Promise.resolve(!p.dirty || p.view)).then((ok) => {
            if (!ok) cb.current.onNotice?.("换到新内容的时候，你刚写的几个字可能没有带上，请看一眼。");
            if (pane.current === p) setAgain((a) => ({ n: a.n + 1 }));
          });
        } else if (m.type === "editor.failed") {
          setUnsaved(m.message ?? "这台电脑生成文件时出错了");
          cb.current.onSaveFailed?.();
        }
        else if (m.type === "editor.saved") {
          setUnsaved(null);
          latest.current = String(m.artifact_version_id);
          cb.current.onSaved?.({ artifact_version_id: String(m.artifact_version_id), rev: Number(m.rev) });
          if (m.aside) (cb.current.onAside ?? (() => cb.current.onNotice?.("这份文书在别处也改过。你在这里写的另存成了一版，可以和那一版比较并合并。")))();
        }
      }),
    [],
  );

  return (
    <div className="office-box">
      {unsaved && (
        <div className="office-warn" role="alert">
          <span>改动还没有存上：{unsaved}。正在接着试，请先别关掉。</span>
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={trying}
            onClick={() => {
              setTrying(true);
              void pane.current?.flush().then(() => setUnsaved(null), (e: Error) => setUnsaved(e.message)).finally(() => setTrying(false));
            }}
          >
            <BusyLabel busy={trying} busyText="正在存…">再存一次</BusyLabel>
          </button>
        </div>
      )}
      {view && state.at === "ready" && (
        <button type="button" className="office-enter btn-ghost btn-sm" onClick={() => pane.current && void pane.current.ask("enter", {})}>
          进入预览
        </button>
      )}
      <div className="office-slot" ref={box} hidden={state.at === "failed"} />
      {(state.at === "opening" || pause) && (
        <div className="office-cover" role="status">
          <WaitBlock title={pause ? `${pause}…` : seen.current ? "正在接上最新的内容…" : "正在打开文件…"} {...(pause ? { hint: "做完会自动接上，你写的都在。" } : {})} />
        </div>
      )}
      {state.at === "failed" &&
        (state.password ? (
          <form
            className="office-cover office-pass"
            onSubmit={(e) => {
              e.preventDefault();
              const password = String(new FormData(e.currentTarget).get("p") ?? "");
              if (password) setAgain((a) => ({ n: a.n + 1, password }));
            }}
          >
            <label className="field">
              <span>{state.message}</span>
              <input name="p" type="password" autoComplete="off" autoFocus />
            </label>
            <button type="submit" className="btn-primary">
              打开
            </button>
          </form>
        ) : (
          <div className="office-cover" role="alert">
            <p>{state.message}</p>
            <button type="button" className="btn-ghost" onClick={() => setAgain((a) => ({ n: a.n + 1 }))}>
              重新打开
            </button>
          </div>
        ))}
    </div>
  );
}
