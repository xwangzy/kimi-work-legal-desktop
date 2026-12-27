/**
 * 成果页右侧栏（V55 06 §5.1）：修改与意见（J/K/A/N/E，与审查工作台同一套键位）、依据、版本。
 * AI 的和外部的修改在这里只能一处一处接受（AI 在同一段里的几处可以整段一起接受），可以一次全部拒绝；同事的可以一次接受某个人的全部。
 */
import { lengthText, overText } from "../lib/length-target.ts";
import { aiStopped } from "../lib/ai-block.ts";
import { Fragment, memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { DocPage, DocRequest, DocRunning, DocVersion } from "../api-doc.ts";
import { ago, authorLabel, blocksLabel, changeSpan, changeText, movedLine, openNotes, ownChanges, placeOf, raisedBy, scopeRows, versionNote, type ListItem, type ScopeRow, type SourceItem } from "../lib/doc-page.ts";
import { isModKey, modKeyLabel } from "../lib/platform.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { LearnedUsed } from "./LearnedUsed.tsx";

export type SideTab = "todo" | "basis" | "versions";
/** 列表里的按键（React）与窗口上的按键（DOM）共用的部分 */
type KeyLike = Pick<globalThis.KeyboardEvent, "key" | "target" | "metaKey" | "ctrlKey" | "altKey" | "repeat" | "preventDefault"> & { isComposing?: boolean; defaultPrevented?: boolean };
export interface SideActs {
  resolve: (ids: string[], action: "accept" | "reject") => void;
  scope: (s: NonNullable<ScopeRow["accept"]> | ScopeRow["reject"]) => void;
  acceptEdited: (changeId: string, text: string) => void;
  askAi: (ids: string[]) => void;
  byMe: (r: DocRequest) => void;
  setRequest: (id: string, s: "open" | "done" | "declined") => void;
  adopt: (id: string, accept: boolean) => void;
  suggestion: (id: string, use: boolean) => void;
  /** 已处理的一处改回待处理 */
  reopen: (i: number) => void;
  /** 这次改的都不要了 */
  discard: () => void;
  /** 照以前的某一版出一个新版本 */
  restore: (id: string, version: number) => void;
  goto: (key: string | null, caret: boolean) => void;
  select: (id: string | null) => void;
  openVersion: (id: string) => void;
  compare: (from: string, to: string) => void;
  issues: () => void;
  unqueue: (id: string) => void;
  /** 依据已变：照新依据让 AI 重写这一段 / 照现在的留着 */
  stale: (key: string, rewrite: boolean) => void;
}

export interface SideProps {
  page: DocPage;
  items: ListItem[];
  selected: string | null;
  /** 正在“改后接受”的那一处 */
  editing: string | null;
  setEditing: (id: string | null) => void;
  tab: SideTab;
  setTab: (t: SideTab) => void;
  /** 窗口窄时右栏是拉出来的抽屉：给一个收起的按钮 */
  onHide?: () => void;
  sources: ReadonlyMap<string, SourceItem[]> | null;
  sourcesError: string | null;
  /** 整份的引用核对 */
  cites: ReactNode;
  current: string | null;
  running: DocRunning | null;
  acts: SideActs;
  listRef: RefObject<HTMLDivElement | null>;
}

export function DocSide(p: SideProps): ReactNode {
  const { page } = p;
  const unresolved = p.items.length;
  const moved = page.blocks.filter((b) => b.stale).length;
  return (
    <aside className="doc-side" id="doc-side" aria-label="修改、依据与版本" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && p.onHide?.()}>
      <div className="tabs tabs-line doc-tabs" role="tablist">
        {(
          [
            ["todo", `修改与意见${unresolved > 0 ? ` ${unresolved}` : ""}`],
            ["basis", `依据${moved > 0 ? ` ${moved} 处已变` : ""}`],
            ["versions", "版本"],
          ] as [SideTab, string][]
        ).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={p.tab === k} className={`tab${p.tab === k ? " active" : ""}`} onClick={() => p.setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {p.tab === "todo" && <Todo {...p} />}
      {p.tab === "basis" && <Basis {...p} />}
      {p.tab === "versions" && <Versions page={page} acts={p.acts} />}
    </aside>
  );
}

type ChangeItem = Extract<ListItem, { type: "change" }>;
/** 和这一处在同一段里、都是 AI 改的几处。 */
const sameParagraph = (all: readonly ChangeItem[], i: ChangeItem): ChangeItem[] => (i.change.origin === "ai" && i.block ? all.filter((x) => x.change.origin === "ai" && x.block === i.block) : [i]);

function Todo(p: SideProps): ReactNode {
  const { page, items, acts } = p;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const write = page.can_write && page.editable;
  const changes = items.filter((i) => i.type === "change");
  const requests = items.filter((i) => i.type === "request");
  const advice = items.filter((i) => i.type === "suggestion");
  const own = useMemo(() => ownChanges(page), [page]);
  const notes = useMemo(() => openNotes(page), [page]);
  const done = page.requests.filter((r) => r.status === "done" || r.status === "declined");
  const unplaced = page.review_unplaced ?? 0;
  const scopes = useMemo(() => scopeRows(page), [page]);
  // 整段接受（拒绝）以后这一行就没了，焦点原来掉到“全部拒绝”上，再按一次回车就把剩下的全拒绝了（V57 第十一轮界面评审该改 6）
  const after = useRef<{ kind: string; at: number; t: number } | null>(null);
  const whole = (e: { currentTarget: HTMLElement }, ids: string[], kind: "accept" | "reject"): void => {
    after.current = { kind, at: [...(p.listRef.current?.querySelectorAll(`[data-whole="${kind}"]`) ?? [])].indexOf(e.currentTarget), t: Date.now() };
    acts.resolve(ids, kind);
  };
  useEffect(() => {
    const a = after.current;
    after.current = null;
    // 没存成的那次不算：过一会儿别处的修改变了，不能把焦点拽过来。逐处接受、放弃这次改动以后，按钮没了，焦点会落到“全部拒绝”上：收回到列表
    if (!a || Date.now() - a.t > 8000) {
      const on = document.activeElement as HTMLElement | null;
      if (!on || on === document.body || on.closest("[data-danger-row]")) p.listRef.current?.focus({ preventScroll: true });
      return;
    }
    const left = p.listRef.current?.querySelectorAll<HTMLElement>(`[data-whole="${a.kind}"]`) ?? [];
    (left[a.at] ?? p.listRef.current)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changes.length]);
  const askable = requests.filter((i) => i.request.status === "open").map((i) => i.request.request_id);
  const chosen = askable.filter((id) => picked.has(id));
  /** inList：焦点在这一栏里。不在时只认字母键：方向键留给滚动，回车留给正在用的按钮。 */
  const onKey = (e: KeyLike, inList: boolean): void => {
    const t = e.target as HTMLElement;
    if (t.closest("textarea, input:not([type=checkbox]), [contenteditable=true]") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!inList && (e.key.length > 1 || e.isComposing || e.defaultPrevented || document.querySelector(".modal, [role=menu], [role=listbox]"))) return;
    const k = e.key.toLowerCase();
    const at = items.findIndex((i) => i.id === p.selected);
    const step = (d: number): void => {
      e.preventDefault();
      if (items.length > 0) acts.select(items[Math.max(0, Math.min(items.length - 1, at < 0 ? (d > 0 ? 0 : items.length - 1) : at + d))]!.id);
    };
    if (k === "j" || e.key === "ArrowDown") return step(1);
    if (k === "k" || e.key === "ArrowUp") return step(-1);
    const it = items[at];
    if (!it) return;
    // 按钮上的回车、空格是点这个按钮
    if (e.key === "Enter" && t.closest("button, input")) return;
    if (e.key === "Enter") {
      e.preventDefault();
      return acts.goto(it.type === "change" ? (it.block?.key ?? null) : it.type === "request" ? (it.request.blocks[0] ?? null) : it.suggestion.block, true);
    }
    // 按住不放只算一次：不能一路接受下去
    if (!write || !["a", "n", "e"].includes(k) || e.repeat) return;
    e.preventDefault();
    if (it.type === "change") {
      if (k === "a") acts.resolve([it.change.id], "accept");
      else if (k === "n") acts.resolve([it.change.id], "reject");
      else if (it.change.kind === "edit" || it.change.kind === "insert_block") p.setEditing(it.change.id);
    } else if (it.type === "request") {
      const r = it.request;
      if (r.status === "pending_adoption") {
        if (k !== "e") acts.adopt(r.request_id, k === "a");
      } else if (k === "n") acts.setRequest(r.request_id, "declined");
      else if (k === "e") acts.byMe(r);
    } else if (k !== "e") acts.suggestion(it.suggestion.suggestion_id, k === "a");
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const go = (e: globalThis.KeyboardEvent): void => {
      if (!p.listRef.current?.contains(e.target as Node)) keys.current(e, false);
    };
    window.addEventListener("keydown", go);
    return () => window.removeEventListener("keydown", go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="doc-list" ref={p.listRef} tabIndex={-1} onKeyDown={(e) => onKey({ key: e.key, target: e.target, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, repeat: e.repeat, preventDefault: () => e.preventDefault() }, true)} role="group" aria-label="修改与意见，J、K 上下移动">
      {items.length > 0 && write && <p className="doc-keys">J / K 上下 · {items.some((i) => i.type !== "request") ? "A 接受 · N 拒绝 · E 改后接受" : "N 不用改 · E 我来改"} · 回车回到正文</p>}
      {items.length === 0 && <p className="doc-empty">{(page.review_unplaced ?? 0) > 0 ? "正文里没有待处理的修改。" : "没有待处理的修改和意见。"}{["approved", "issued"].includes(page.status) ? "这一版已经签发，要再改会产生新版本、重新签发。" : write ? "在下面的输入框里说意见，或者直接在正文里改。" : ""}</p>}
      {page.disposed.length > 0 && (
        <details className="doc-more">
          <summary>这次处理了 {page.disposed.length} 处</summary>
          {[...page.disposed].reverse().map((d) => (
            <div key={d.i} className="doc-own">
              <button type="button" className="doc-own-text" disabled={!d.block} onClick={() => acts.goto(d.block, false)}>
                <span className="doc-own-where">
                  {d.edited !== undefined ? "改后接受" : d.swapped !== undefined ? "换成你定的写法" : d.action === "accept" ? "接受" : "拒绝"}
                  {d.no !== null ? ` · 第 ${d.no} 段` : ""}
                </span>{" "}
                {changeText({ kind: "edit", before: d.before, after: d.edited ?? d.swapped ?? d.after })}
              </button>
              {write && (
                <button type="button" className="btn-link" onClick={() => acts.reopen(d.i)}>
                  改回待处理
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {write && page.dirty && !p.running && (
        <p className="doc-drop-all">
          这次的改动还没存成一版。
          <ConfirmButton label="放弃这次改动" question="回到打开时的样子：这次接受、拒绝的和写的字都不要了。" confirmLabel="放弃" className="btn-link" onConfirm={acts.discard} />
        </p>
      )}
      {changes.length > 0 && (
        <section>
          <h2 className="doc-h">
            还没处理的修改 <span>{changes.length}</span>
          </h2>
          {write &&
            scopes.map((s) => (
              <div key={s.key} className="doc-scope">
                <span className={`doc-dot o-${s.reject.origin}`} aria-hidden="true" />
                <span>
                  {s.label} {s.n} 处
                </span>
                <span className="doc-scope-acts" data-danger-row="">
                {s.accept && <ConfirmButton label={`接受${s.label}的全部修改`} question={`接受${s.label}的 ${s.n} 处？`} confirmLabel="接受" danger={false} className="btn-link" onConfirm={() => acts.scope(s.accept!)} />}
                <ConfirmButton label="全部拒绝" question={`拒绝这 ${s.n} 处？`} confirmLabel="拒绝" danger={false} className="btn-link" onConfirm={() => acts.scope(s.reject)} />
                </span>
              </div>
            ))}
          {scopes.some((s) => !s.accept) && write && <p className="doc-sub">{changes.some((i) => sameParagraph(changes, i).length > 1) ? "AI 和外部的修改逐处接受；AI 在同一段里的几处，可以整段一起接受。" : "AI 和外部的修改要一处一处接受。"}</p>}
          {changes.map((i, n) => {
            const mates = sameParagraph(changes, i);
            const first = mates.length > 1 && changes[n - 1]?.block !== i.block;
            return (
              <Fragment key={i.id}>
                {first && write && (
                  <div className="doc-scope">
                    <span className="doc-dot o-ai" aria-hidden="true" />
                    <span>{placeOf(i.block!) || "这一段"}，AI 改了 {mates.length} 处</span>
                    <span className="doc-scope-acts" data-danger-row="">
                      <button type="button" className="btn-link" data-whole="accept" onClick={(e) => whole(e, mates.map((x) => x.change.id), "accept")}>整段接受</button>
                      <button type="button" className="btn-link" data-whole="reject" onClick={(e) => whole(e, mates.map((x) => x.change.id), "reject")}>整段拒绝</button>
                    </span>
                  </div>
                )}
                <ChangeCard i={i} on={i.id === p.selected} editing={p.editing === i.change.id} setEditing={p.setEditing} names={page.names} write={write} acts={acts} />
              </Fragment>
            );
          })}
        </section>
      )}
      {(requests.length > 0 || done.length > 0 || unplaced > 0) && (
        <section>
          <h2 className="doc-h">
            意见 <span>{requests.length > 0 ? `${requests.length} 条没处理` : unplaced > 0 ? `任务页还有 ${unplaced} 条` : "都处理过了"}</span>
          </h2>
          {unplaced > 0 && page.run_id && (
            <p className="doc-sub">
              有 {unplaced} 条复核意见只列在任务页，没有标到这份文书的哪一段。<a className="btn-link nowrap" href={`#/run/${page.run_id}/${page.matter_id}`}>去看</a>
            </p>
          )}
          {write && !aiStopped(page.ai_block) && askable.length > 1 && (
            <div className="doc-pick">
              <label>
                <input type="checkbox" checked={chosen.length === askable.length} onChange={(e) => setPicked(new Set(e.target.checked ? askable : []))} /> 全选
              </label>
              <button type="button" className="btn-ghost btn-sm" disabled={chosen.length === 0} onClick={() => acts.askAi(chosen)}>
                {chosen.length > 0 ? `让 AI 改这 ${chosen.length} 条` : "勾选后让 AI 一起改"}
              </button>
            </div>
          )}
          {requests.map((i) => (
            <RequestCard
              key={i.id}
              r={i.request}
              on={i.id === p.selected}
              page={page}
              running={p.running}
              write={write}
              acts={acts}
              pick={askable.length > 1 && !aiStopped(page.ai_block) && i.request.status === "open" ? { on: picked.has(i.request.request_id), set: (v) => setPicked((s) => new Set(v ? [...s, i.request.request_id] : [...s].filter((x) => x !== i.request.request_id))) } : null}
            />
          ))}
          {done.length > 0 && (
            <details className="doc-more">
              <summary>处理过的意见 {done.length} 条</summary>
              {done.map((r) => (
                <RequestCard key={r.request_id} r={r} on={false} page={page} running={null} write={write} acts={acts} pick={null} />
              ))}
            </details>
          )}
        </section>
      )}
      {notes.length > 0 && (
        <section>
          <h2 className="doc-h">
            批注 <span>{notes.length} 条，在正文里回复或标为已解决</span>
          </h2>
          {notes.map((c) => (
            <div key={c.id} className="doc-own">
              <button type="button" className="doc-own-text" disabled={!c.block} onClick={() => acts.goto(c.block, false)}>
                <span className="doc-own-where">{[c.who, c.where].filter(Boolean).join(" · ")}</span> {c.text}
              </button>
            </div>
          ))}
        </section>
      )}
      {advice.length > 0 && (
        <section>
          <h2 className="doc-h">
            AI 的建议 <span>{advice.length} 条，没有动正文</span>
          </h2>
          {advice.map((i) => (
            <div key={i.id} data-item={i.id} className={`doc-card${i.id === p.selected ? " on" : ""}`} onClick={() => acts.select(i.id)}>
              <div className="doc-card-head">{blocksLabel([i.suggestion.block], page.blocks) || "这一段"}</div>
              <p className="doc-card-text">{i.suggestion.op === "delete" ? "AI 建议删掉这一段。" : i.suggestion.op === "insert_after" ? `AI 建议在后面加一段：“${i.suggestion.text ?? ""}”` : `AI 想把这段改为：“${i.suggestion.text ?? ""}”`}</p>
              {i.suggestion.reason && <p className="doc-card-sub">{i.suggestion.reason}</p>}
              {write && (
                <div className="doc-card-acts">
                  <button type="button" className="btn-ghost btn-sm" onClick={() => acts.suggestion(i.suggestion.suggestion_id, true)}>
                    采用
                  </button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => acts.suggestion(i.suggestion.suggestion_id, false)}>
                    不用
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {own.length > 0 && (
        <details className="doc-more">
          <summary>我改的 {own.length} 处</summary>
          {own.map(({ block, part, change }) => (
            <div key={change.id} className="doc-own">
              <button type="button" className="doc-own-text" onClick={() => acts.goto(block?.key ?? null, false)}>
                <span className="doc-own-where">{block ? placeOf(block) || "整段" : part}</span> {changeText(change)}
              </button>
              {write && (
                <button type="button" className="btn-link" onClick={() => acts.resolve([change.id], "reject")}>
                  撤销
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {page.format_changes > 0 && <p className="doc-sub">另有 {page.format_changes} 处格式调整（加粗、字号、缩进这类），在“版面”里看。</p>}
    </div>
  );
}

const ChangeCard = memo(function ChangeCard(p: { i: Extract<ListItem, { type: "change" }>; on: boolean; editing: boolean; setEditing: (id: string | null) => void; names: Record<string, string>; write: boolean; acts: SideActs }) {
  const { change: c, block: b, part } = p.i;
  const span = b ? changeSpan(b, c.id) : null;
  return (
    <div data-item={p.i.id} className={`doc-card${p.on ? " on" : ""}`} onClick={() => p.acts.select(p.i.id)}>
      <div className="doc-card-head">
        <span className={`doc-dot o-${c.origin}`} aria-hidden="true" />
        <b>{authorLabel(c, p.names)}</b>
        <span>{b ? placeOf(b) || "空段" : part}</span>
        {c.date && c.origin !== "ai" && <time dateTime={c.date}>{ago(c.date)}</time>}
      </div>
      <p className="doc-card-text">{changeText(c)}</p>
      {c.comment && <p className="doc-card-sub">{c.comment}</p>}
      {p.write && !p.editing && (
        <div className="doc-card-acts">
          <button type="button" className="btn-ghost btn-sm" onClick={() => p.acts.resolve([c.id], "accept")}>
            接受
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => p.acts.resolve([c.id], "reject")}>
            拒绝
          </button>
          {span && (c.kind === "edit" || c.kind === "insert_block") && (
            <button type="button" className="btn-link" onClick={() => p.setEditing(c.id)}>
              改后接受
            </button>
          )}
        </div>
      )}
      {p.write && p.editing && <Edited initial={c.after} onCancel={() => p.setEditing(null)} onOk={(t) => p.acts.acceptEdited(c.id, t)} />}
    </div>
  );
});

function Edited({ initial, onOk, onCancel }: { initial: string; onOk: (t: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="doc-edit" onClick={(e) => e.stopPropagation()}>
      <textarea
        ref={ref}
        value={v}
        rows={Math.min(8, Math.max(2, Math.ceil(v.length / 18)))}
        aria-label="改为这样再接受"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onCancel();
          } else if (e.key === "Enter" && isModKey(e) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onOk(v);
          }
        }}
      />
      <div className="doc-card-acts">
        <button type="button" className="btn-primary btn-sm" title={`${modKeyLabel()} + 回车`} onClick={() => onOk(v)}>
          按这样接受
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

const SOURCE_NOTE: Partial<Record<DocRequest["source"], string>> = { word_comment: "Word 批注", external: "外部批注" };
const RequestCard = memo(function RequestCard(p: { r: DocRequest; on: boolean; page: DocPage; running: DocRunning | null; write: boolean; acts: SideActs; pick: { on: boolean; set: (v: boolean) => void } | null }) {
  const { r, page, acts } = p;
  const by = raisedBy(r, page.names, page.me);
  const where = r.blocks.length === 0 ? "整份稿子" : blocksLabel(r.blocks, page.blocks) || "原来的段落已经不在了";
  const now = p.running?.request_id === r.request_id ? "正在改" : p.running?.queue.includes(r.request_id) ? "排队中" : null;
  const closed = r.status === "done" || r.status === "declined";
  return (
    <div data-item={`r:${r.request_id}`} className={`doc-card${p.on ? " on" : ""}${closed ? " off" : ""}`} onClick={() => acts.select(`r:${r.request_id}`)}>
      <div className="doc-card-head">
        {p.pick && <input type="checkbox" aria-label="勾选这条意见" checked={p.pick.on} onClick={(e) => e.stopPropagation()} onChange={(e) => p.pick!.set(e.target.checked)} />}
        <b>{by.who}</b>
        {by.proxy && <span className="pill pill-gray">{by.proxy}</span>}
        {SOURCE_NOTE[r.source] && <span>{SOURCE_NOTE[r.source]}</span>}
        <span>{where}</span>
        <time dateTime={r.at}>{ago(r.at)}</time>
        {now && <span className="pill pill-blue">{now}</span>}
        {closed && <span className="pill pill-gray">{r.status === "done" ? "已处理" : "不用改"}</span>}
      </div>
      {r.quote && <p className="doc-card-quote">“{r.quote}”</p>}
      <p className="doc-card-text">{r.text}</p>
      {r.note && <p className={`doc-card-sub${!closed && /^没有改成|^已停止/.test(r.note) ? " warn" : ""}`}>{r.note}</p>}
      {r.moved && <p className="doc-card-sub">{movedLine(r.moved)}</p>}
      {r.status === "pending_adoption" && <p className="doc-card-sub">{page.team ? "采纳之后同事才看得到，也才能让 AI 按它改。" : "采纳之后才能让 AI 按它改。"}</p>}
      {p.write && now === "排队中" && (
        <div className="doc-card-acts" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn-link" onClick={() => acts.unqueue(r.request_id)}>
            先不改这条
          </button>
        </div>
      )}
      {p.write && !now && (
        <div className="doc-card-acts" onClick={(e) => e.stopPropagation()}>
          {r.status === "pending_adoption" && (
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => acts.adopt(r.request_id, true)}>
                采纳
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => acts.adopt(r.request_id, false)}>
                不用改
              </button>
            </>
          )}
          {r.status === "open" && (
            <>
              {!aiStopped(page.ai_block) && (
                <button type="button" className="btn-ghost btn-sm" onClick={() => acts.askAi([r.request_id])}>
                  {r.note && /^没有改成|^已停止/.test(r.note) ? "再试一次" : "让 AI 改"}
                </button>
              )}
              <button type="button" className="btn-ghost btn-sm" onClick={() => acts.byMe(r)}>
                我来改
              </button>
              <button type="button" className="btn-link" onClick={() => acts.setRequest(r.request_id, "done")}>
                已处理
              </button>
              <button type="button" className="btn-link" onClick={() => acts.setRequest(r.request_id, "declined")}>
                不用改
              </button>
            </>
          )}
          {closed && (
            <button type="button" className="btn-link" onClick={() => acts.setRequest(r.request_id, "open")}>
              重新打开
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/** 依据已变的段落（06 §5.2）：哪条变了、照新的重写还是照现在的留着。 */
function StaleList({ page, acts }: { page: DocPage; acts: SideActs }): ReactNode {
  const list = page.blocks.filter((b) => b.stale);
  if (list.length === 0) return null;
  const write = page.can_write && page.editable;
  return (
    <section>
      <h2 className="doc-h">
        依据已变 <span>{list.length}</span>
      </h2>
      {list.map((b) => (
        <div key={b.key} className="doc-card">
          <div className="doc-card-head">
            <button type="button" className="doc-h-go" onClick={() => acts.goto(b.key, false)}>
              {placeOf(b) || "这一段"}
            </button>
          </div>
          {b.stale!.reasons.map((r, i) => (
            <p key={i} className="doc-card-text">
              {r}
            </p>
          ))}
          {write && (
            <div className="doc-card-acts">
              {!aiStopped(page.ai_block) && (
                <button type="button" className="btn-ghost btn-sm" onClick={() => acts.stale(b.key, true)}>
                  按新依据重写这段
                </button>
              )}
              <button type="button" className="btn-link" onClick={() => acts.stale(b.key, false)}>
                知道了
              </button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

const KIND: Readonly<Record<SourceItem["kind"], string>> = { issue: "争点", law: "法条与案例", fact: "事实" };
function Basis(p: SideProps): ReactNode {
  const { page, sources } = p;
  const [view, setView] = useState<"all" | "here">("all");
  const only = view === "here";
  const stale = <StaleList page={page} acts={p.acts} />;
  const used = <LearnedUsed artifactId={page.artifact_version_id} onBlocks={(k) => p.acts.goto(k, false)} noOf={(k) => page.blocks.find((b) => b.key === k)?.no ?? null} />;
  if (p.sourcesError) return <div className="doc-list">{stale}{used}<p className="doc-empty">依据没有取到：{p.sourcesError}</p></div>;
  if (!sources) return <div className="doc-list">{stale}{used}<p className="doc-empty" role="status">正在对这一稿的依据…</p></div>;
  const cur = page.blocks.find((b) => b.key === p.current);
  const shown = cur ? [cur] : [];
  return (
    <div className="doc-list">
      {stale}
      {used}
      <div className="doc-pick">
        <div className="seg" role="group" aria-label="看哪里的依据">
          <button type="button" className={`seg-btn${only ? "" : " on"}`} aria-pressed={!only} onClick={() => setView("all")}>
            整份核对
          </button>
          <button type="button" className={`seg-btn${only ? " on" : ""}`} aria-pressed={only} onClick={() => setView("here")}>
            这一段
          </button>
        </div>
        {page.dirty && <span className="doc-sub">按上一次保存的版本对</span>}
      </div>
      {!only && p.cites}
      {only && !cur && <p className="doc-empty">点正文里的一段，这里列出它回应的主张、引用的法条和写到的事实。</p>}
      {only &&
        cur &&
        shown.map((b) => {
          const l = sources.get(b.key) ?? [];
          return (
            <section key={b.key}>
              <h2 className="doc-h">
                <button type="button" className="doc-h-go" onClick={() => p.acts.goto(b.key, false)}>
                  {placeOf(b) || "这一段"}
                </button>
              </h2>
              {l.length === 0 && <p className="doc-sub">{b.issue_source === "unmatched" ? "这一段是新加的，还没有对应到哪一项主张，也没有认出引用或事实。" : "没有认出这一段的引用或事实。引用和事实要在正文里写明，这里才对得上。"}</p>}
              {l.map((s) => (
                <div key={s.key} className="doc-card doc-src">
                  <div className="doc-card-head">
                    <span>{KIND[s.kind]}</span>
                    <span className={s.tone === "warn" ? "doc-warn" : s.tone === "ok" ? "doc-ok" : ""}>{s.state}</span>
                  </div>
                  <p className="doc-card-text">
                    <b>{s.title}</b>
                  </p>
                  {s.detail && <p className="doc-card-sub doc-clip">{s.detail}</p>}
                  {s.kind === "issue" && (
                    <button type="button" className="btn-link" onClick={p.acts.issues}>
                      去争点页看
                    </button>
                  )}
                </div>
              ))}
            </section>
          );
        })}
    </div>
  );
}

/** 版本先列最近几版；正在看的那一版更早的，直接全列出来 */
const SHOWN = 5;
function Versions({ page, acts }: { page: DocPage; acts: SideActs }): ReactNode {
  const list = [...page.versions].reverse();
  const [all, setAll] = useState(() => list.findIndex((v) => v.artifact_version_id === page.artifact_version_id) >= SHOWN || list.length <= SHOWN + 2);
  const row = (v: DocVersion): ReactNode => {
    const here = v.artifact_version_id === page.artifact_version_id;
    return (
      <li key={v.artifact_version_id} className={`doc-ver${here ? " on" : ""}`}>
        <div className="doc-ver-main">
          <b>第 {v.version} 版</b>
          {here && <span className="pill pill-gray">正在看</span>}
          <p className="doc-card-sub">{versionNote(v, page.names, page.me)}</p>
          {v.chars !== null && <p className="doc-card-sub">{lengthText({ chars: v.chars, delta: v.delta, check: v.length })}</p>}
          {overText({ chars: v.chars, delta: v.delta, check: v.length }) && <p className="length-over">{overText({ chars: v.chars, delta: v.delta, check: v.length })}</p>}
        </div>
        <div className="doc-ver-acts">
          {!here && (
            <button type="button" className="btn-link" onClick={() => acts.openVersion(v.artifact_version_id)}>
              打开
            </button>
          )}
          {here ? (
            v.baseline_id && page.versions.some((x) => x.artifact_version_id === v.baseline_id) ? (
              <button type="button" className="btn-link" onClick={() => acts.compare(v.baseline_id!, v.artifact_version_id)}>
                改了什么
              </button>
            ) : null
          ) : (
            <button type="button" className="btn-link" onClick={() => acts.compare(v.version < page.version ? v.artifact_version_id : page.artifact_version_id, v.version < page.version ? page.artifact_version_id : v.artifact_version_id)}>
              和正在看的比
            </button>
          )}
          {page.can_write && v.artifact_version_id !== page.latest_artifact_version_id && page.concurrent.length === 0 && !page.running && (
            <ConfirmButton label="恢复成这一版" question={`照第 ${v.version} 版的内容存一个新版本。中间的版本都还在，手头没存的改动会先存成一版。`} confirmLabel="恢复" danger={false} className="btn-link" onConfirm={() => acts.restore(v.artifact_version_id, v.version)} />
          )}
        </div>
      </li>
    );
  };
  return (
    <div className="doc-list">
      <ul className="doc-vers">{(all ? list : list.slice(0, SHOWN)).map(row)}</ul>
      {!all && (
        <button type="button" className="btn-link doc-vers-more" onClick={() => setAll(true)}>
          再看更早的 {list.length - SHOWN} 版
        </button>
      )}
      <p className="doc-sub">从开始改到离开这一页，或者点“保存为新版本”，算一个版本。旧版本都留着，可以打开看，也可以恢复。</p>
    </div>
  );
}
