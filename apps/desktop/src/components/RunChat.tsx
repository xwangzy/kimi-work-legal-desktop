/**
 * 任务窗口的对话部件（V57，对齐原版 KCD 1.8.0 的会话页）：
 * 律师说的话是右侧气泡，追问链上的前几轮排在上面，助手的过程与答复往下接；输入框固定在底部，上方一枚“当前进度”。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { KimiIcon } from "@zr-legal/kimi-ui/react";
import { api } from "../api.ts";
import { nav } from "../App.tsx";
import { currentFiles } from "../lib/run-pane.ts";
import { docHref, isWord } from "../lib/doc-page.ts";
import { fileListName, fmtWhen, RUN_STATUS_LABELS } from "../lib/labels.ts";
import { goalRows, ownWords } from "../lib/goal-brief.ts";
import type { ProgressViewModel } from "../lib/progress.ts";
import { lawyerWords } from "../lib/lawyer-words.ts";
import { hasTokens, restoredPlain, restoreTokens } from "../lib/tokens.ts";
import { FileTypeTag } from "./ArtifactRow.tsx";
import { Icon } from "./Icons.tsx";
import { KimiPulse } from "./Loading.tsx";
import { Markdown, tokens as renderTokens } from "./Markdown.tsx";
import { useDismiss } from "./useDismiss.ts";

type Names = Map<string, string | null>;

/** 长的先收着，点一下看全：只在收起时量高度，展开后不重算。 */
export function Clamp({ children, className = "", more }: { children: ReactNode; className?: string; /** 收着时按钮上的字 */ more: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 4);
  });
  return (
    <>
      <div ref={box} className={`${className} turn-clamp${open ? " is-open" : ""}${long && !open ? " is-cut" : ""}`}>{children}</div>
      {(long || open) && (
        <button type="button" className="turn-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "收起" : more}
        </button>
      )}
    </>
  );
}

/** 律师说的一句（插话、追问）：右侧灰底气泡 */
export function Bubble({ children, foot }: { children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="turn-user">
      <div className="turn-bubble">
        <Clamp className="turn-text" more="展开全部">{children}</Clamp>
      </div>
      {foot && <div className="turn-foot">{foot}</div>}
    </div>
  );
}

/** 助手的答复：从头照原文显示，长的先收着（V57：原先挑三句拼成摘要，挑出来的常是半截话）。 */
export function ReplyText({ text, names, now }: { text: string; names: Names; /** 这一次的答复：三千字以内的整段显示，待填、待核不藏在“展开”后面（V57 界面评审） */ now?: boolean }) {
  if (now && [...text].length <= 3000) return <div className="turn-answer is-open"><Markdown text={lawyerWords(text)} tokenMap={names} /></div>;
  return <Clamp className="turn-answer" more="展开全文"><Markdown text={lawyerWords(text)} tokenMap={names} /></Clamp>;
}

/**
 * 这一轮交代了什么。自己打的话照原文；从技能卡发起的是一段拼好的说明，按“标签：内容”排成行，不改一个字（lib/goal-brief.ts）。
 * 开始时写的案情存成了一份材料，说明里只剩它的名字：这里直接列出来（第十一轮界面评审小毛病 10）。
 */
export function UserTurn({ goal, card, tpl = "", names, docs = [], foot }: { goal: string; card: boolean; /** 卡片的说明模板 */ tpl?: string; names: Names; docs?: readonly { document_version_id: string; filename: string }[]; foot?: ReactNode }) {
  const file = /《(案情说明（律师口述）[^》]+)》/.exec(goal)?.[1];
  const brief = file ? docs.find((d) => d.filename === file)?.document_version_id : undefined;
  const [said, setSaid] = useState("");
  useEffect(() => {
    let on = true;
    if (brief) api.materialText(brief).then((r) => on && setSaid(r.paragraphs.join("\n").trim()), () => {});
    return () => void (on = false);
  }, [brief]);
  if (!card) return <Bubble foot={foot}><p>{renderTokens(goal, names)}</p></Bubble>;
  return (
    <Bubble foot={foot}>
      {said && <p>{said}</p>}
      {goalRows(ownWords(goal, !!said), tpl).map((r, i) => (
        <p key={i}>
          {r.label && <span className="turn-label">{r.label}</span>}
          {r.items ? r.items.map((x, j) => <span key={j} className="turn-item">{j + 1}. {renderTokens(x, names)}</span>) : renderTokens(r.text, names)}
        </p>
      ))}
    </Bubble>
  );
}

interface Past {
  id: string;
  at: string;
  status: string;
  goal: string;
  card: boolean;
  tpl: string;
  reply: string;
  files: any[];
}
const MAX_PAST = 12;

async function pastTurn(id: string): Promise<{ turn: Past; before: string | null }> {
  const { run, artifacts } = await api.getRun(id);
  const snap = run.input_snapshot ?? {};
  const f = currentFiles(artifacts as any[]);
  const draft = f.process.find((a) => String(a.kind).startsWith("a1_agent_draft"));
  const reply = draft ? await api.artifactText(draft.artifact_version_id).then((r) => new TextDecoder().decode(Uint8Array.from(atob(r.data_base64), (c) => c.charCodeAt(0))), () => "") : "";
  return { turn: { id, at: run.created_at, status: run.status, goal: String(run.goal ?? snap.goal ?? ""), card: !!snap.title && !snap.followup_of, tpl: String(snap.goal_card ?? ""), reply, files: f.current }, before: snap.followup_of ? String(snap.followup_of) : null };
}

/** 同一段对话里的前几轮：每轮是他说的话、结论前几句、交出的文件；点“看这一轮”进那一轮的完整过程。 */
export function PriorTurns({ from, matterId, onReady }: { from: string; matterId: string; onReady: () => void }) {
  const [turns, setTurns] = useState<Past[] | null>(null);
  const [names, setNames] = useState<Names>(() => new Map());
  useEffect(() => {
    let on = true;
    setTurns(null);
    void (async () => {
      const out: Past[] = [];
      let id: string | null = from;
      while (id && out.length < MAX_PAST) {
        const r: Awaited<ReturnType<typeof pastTurn>> | null = await pastTurn(id).catch(() => null);
        if (!on) return;
        if (!r) break;
        out.unshift(r.turn);
        id = r.before;
      }
      const raw = out.flatMap((t) => [t.goal, t.reply, ...t.files.map((f) => String(f.filename ?? ""))]).join("\n");
      const m = hasTokens(raw) ? await restoreTokens(matterId, raw).catch(() => new Map()) : new Map();
      if (!on) return;
      setNames(m);
      setTurns(out);
    })();
    return () => void (on = false);
  }, [from, matterId]);
  useLayoutEffect(() => {
    if (turns && turns.length > 0) onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns]);
  if (!turns || turns.length === 0) return null;
  return (
    <section className="turns-past" aria-label="前几轮">
      {turns.map((t) => (
        <article key={t.id} className="turn">
          <UserTurn goal={t.goal} card={t.card} tpl={t.tpl} names={names} foot={<time dateTime={t.at}>{fmtWhen(t.at)}</time>} />
          <div className="turn-reply">
            {t.reply && <ReplyText text={t.reply} names={names} />}
            {!t.reply && <p className="muted">{t.status === "failed" ? "这一轮没有做完" : RUN_STATUS_LABELS[t.status] ?? t.status}</p>}
          </div>
          <div className="turn-files">
            {t.files.map((a) => (
              <button key={a.artifact_version_id} type="button" className="turn-file" onClick={() => nav(isWord(a.filename) ? docHref(a.artifact_version_id, a.filename) : `/review/${a.artifact_version_id}`)}>
                <FileTypeTag filename={String(a.filename ?? "")} />
                {fileListName(a, (x) => restoredPlain(x, names))}
                {Number(a.version) > 1 && <span className="muted">第 {a.version} 版</span>}
              </button>
            ))}
            <button type="button" className="btn-link turn-open" onClick={() => nav(`/run/${t.id}/${matterId}`)}>看这一轮</button>
          </div>
        </article>
      ))}
    </section>
  );
}

/**
 * 贴底跟随：停在底部时随新内容往下走，往上翻了就不动，给一个“回到最新”。
 * 有事等着律师定（ask）时，把那张卡的开头停在窗口上部，不贴底：卡比窗口高，贴底就看不到问的是什么（V57 界面评审第五轮）。
 * 律师自己滚过以后不再挪；答完接着跟随。
 */
export function useTail(live: boolean, ask: { key: string | null; at: () => HTMLElement | null }): { box: RefObject<HTMLDivElement | null>; flow: RefObject<HTMLDivElement | null>; away: boolean; toEnd: () => void } {
  const box = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [away, setAway] = useState(false);
  const asking = useRef(ask);
  asking.current = ask;
  /** 卡停在哪里；律师自己滚过就是 null，不再挪 */
  const placed = useRef<number | null>(null);
  const place = useCallback((el: HTMLElement) => {
    const card = asking.current.key ? asking.current.at() : null;
    if (!card) return void (el.scrollTop = el.scrollHeight);
    if (placed.current === null) return;
    el.scrollTop += card.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
    placed.current = el.scrollTop;
  }, []);
  const toEnd = useCallback(() => {
    const el = box.current;
    if (!el) return;
    stuck.current = true;
    setAway(false);
    place(el);
  }, [place]);
  useEffect(() => {
    placed.current = ask.key ? 0 : null;
    if (live) toEnd();
  }, [ask.key, live, toEnd]);
  useEffect(() => {
    const el = box.current;
    const inner = flow.current;
    if (!el || !inner || !live) return setAway(false);
    // 只有人往上翻才算离开底部：刚滚到底、内容又长出一截时也会来一次滚动通知，不能当成离开（重开进行中的任务停在最上面，V57 界面评审）
    let last = el.scrollTop;
    const onScroll = (): void => {
      if (placed.current !== null && Math.abs(el.scrollTop - placed.current) > 2) placed.current = null;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 72) stuck.current = true;
      else if (el.scrollTop < last - 2) stuck.current = false;
      last = el.scrollTop;
      setAway(!stuck.current);
    };
    const ro = new ResizeObserver(() => {
      if (stuck.current || placed.current !== null) place(el);
      else onScroll();
    });
    ro.observe(inner);
    ro.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [live, place]);
  return { box, flow, away, toEnd };
}

/** 助手的工作清单：输入框上方一枚“当前进度 2/5”，点开看逐项（真实计数，不估算）。 */
export function TodoPill({ todo, names }: { todo: NonNullable<ProgressViewModel["todo"]>; names: Names }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const doing = todo.items.find((t) => t.state === "doing");
  return (
    <div className="todo-pill-wrap" ref={ref}>
      {open && (
        <ul className="todo-pop todo-list" aria-label="工作清单">
          {todo.items.map((t, i) => (
            <li key={i} className={`todo-${t.state}`}>
              <span className="todo-mark" aria-hidden="true">{t.state === "done" ? <Icon.check /> : t.state === "doing" ? <KimiPulse /> : null}</span>
              <span className="sr-only">{t.state === "done" ? "已完成：" : t.state === "doing" ? "进行中：" : "待做："}</span>
              <span className="todo-text">{renderTokens(t.text, names)}</span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="todo-pill" aria-expanded={open} aria-label={todo.stale ? "工作清单" : `工作清单：已完成 ${todo.done} 项，共 ${todo.total} 项`} onClick={() => setOpen(!open)}>
        <KimiIcon name="check-list" size="sm" />
        {todo.stale ? <span className="todo-pill-doing">工作清单</span> : <span className="todo-pill-n">{todo.done}/{todo.total}</span>}
        {!todo.stale && doing && <span className="todo-pill-doing">{renderTokens(doing.text, names)}</span>}
      </button>
    </div>
  );
}
