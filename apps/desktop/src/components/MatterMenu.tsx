/** 选事项（V57 界面评审 30、第二轮 16）：首页输入框、开始面板、数据库、“放进哪个事项”同一份列表——最近动过的在前，超过八个给搜索框，名字一样的靠右边的客户与立场分得开。 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Matter } from "../api.ts";
import { stanceLabel } from "../lib/labels.ts";
import { onListKey, useListFocus } from "../lib/list-keys.ts";
import { matterChoices } from "../lib/matter-choices.ts";
import { markPrefix, matterMark, VIEW_ONLY_WHY, viewOnly } from "../lib/team-matters.ts";
import { Icon } from "./Icons.tsx";
import { useDismiss } from "./useDismiss.ts";
import { useWorkspace } from "./WorkspaceSwitch.tsx";

const SEARCH_FROM = 8;

/** first：话里点到了当事人的那几件，没搜的时候排最前。 */
export function MatterList({ matters, chosen, first = [], focusSearch = true, onPick }: { matters: readonly Matter[]; chosen?: string | null | undefined; first?: readonly Matter[]; focusSearch?: boolean; onPick: (id: string) => void }) {
  const wsKind = useWorkspace().kind;
  const [q, setQ] = useState("");
  const find = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => {
    const all = matterChoices(matters, q);
    return q.trim() || first.length === 0 ? all : [...first, ...all.filter((m) => !first.includes(m))];
  }, [matters, q, first]);
  // 只在打开那一下放光标
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void (focusSearch && find.current?.focus()), []);
  return (
    <>
      {matters.length > SEARCH_FROM && (
        <input
          className="mpick-search"
          ref={find}
          type="search"
          placeholder="搜事项、客户、相对方"
          aria-label="搜事项"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            // 上下键去列表；Home、End 留给光标，不让外层当成列表的键
            if (e.nativeEvent.isComposing || e.key === "Home" || e.key === "End") return e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              const hit = rows.find((m) => !viewOnly(m));
              if (hit && q.trim()) onPick(hit.matter_id);
            }
          }}
        />
      )}
      <div role="listbox" aria-label="事项" className="mpick-list">
        {rows.map((m) => (
          <button key={m.matter_id} type="button" role="option" aria-selected={m.matter_id === chosen} className={`menu-item mpick-item${m.matter_id === chosen ? " selected" : ""}`} disabled={viewOnly(m)} title={viewOnly(m) ? VIEW_ONLY_WHY : m.title} onClick={() => onPick(m.matter_id)}>
            <span className="menu-label">{m.title}</span>
            {viewOnly(m) && <span className="pill pill-gray">只看</span>}
            <span className="menu-desc">{markPrefix([m.client_name, m.counterparty].filter(Boolean).join(" / ") || stanceLabel(m.stance), matterMark(m, wsKind))}</span>
          </button>
        ))}
        {rows.length === 0 && <p className="muted mpick-none">没有这个名字的事项。</p>}
      </div>
    </>
  );
}

export function MatterMenu({ matters, chosen, className, onPick, onNew }: { matters: readonly Matter[]; chosen: string | null | undefined; className?: string; onPick: (id: string) => void; onNew?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useListFocus(true, box);
  return (
    <div className={`popover composer-menu mpick-pop${className ? ` ${className}` : ""}`} ref={box} onKeyDown={(e) => !e.nativeEvent.isComposing && onListKey(e)}>
      <MatterList matters={matters} chosen={chosen} onPick={onPick} />
      {onNew && (
        <button type="button" className="menu-item menu-new" onClick={onNew}>
          <span className="menu-label"><Icon.plus /> 新建事项</span>
        </button>
      )}
    </div>
  );
}

/** 一枚带着事项名的小按钮，点开就是上面那份列表。 */
export function MatterPick({ matters, chosen, label, className, onPick }: { matters: readonly Matter[]; chosen: string | null | undefined; label: string; className?: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  const now = matters.find((m) => m.matter_id === chosen);
  return (
    <span className={`mpick${className ? ` ${className}` : ""}`} ref={box}>
      <button type="button" className="mpick-chip" aria-haspopup="listbox" aria-expanded={open} aria-label={now ? `${label}：${now.title}` : label} title={now?.title ?? label} onClick={() => setOpen(!open)}>
        <Icon.folder /><span className="mpick-name">{now?.title ?? label}</span><Icon.down />
      </button>
      {open && <MatterMenu className="mpick-drop" matters={matters} chosen={chosen} onPick={(id) => { onPick(id); setOpen(false); }} />}
    </span>
  );
}
