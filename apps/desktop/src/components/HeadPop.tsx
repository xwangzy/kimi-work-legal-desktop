/**
 * 页头上“一个胶囊，点开看详情”的弹层（V57 界面评审 10）：保护状态、事项成员共用。
 * 按 Esc、点外面都收起；点了别处的按钮，这一个先收，同一时间只开一个。里面的按钮要收起弹层时用传进来的 close。
 */
import { useState, type ReactNode } from "react";
import { Caret, Icon } from "./Icons.tsx";
import { useDismiss } from "./useDismiss.ts";

export function HeadPop(p: { label: ReactNode; aria: string; pill: string; popLabel: string; className?: string; title?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = (): void => setOpen(false);
  const ref = useDismiss<HTMLDivElement>(open, close);
  return (
    <div className="protect" ref={ref}>
      <button type="button" className={`pill ${p.pill}`} aria-haspopup="dialog" aria-expanded={open} aria-label={p.aria} title={p.title} onClick={() => setOpen((v) => !v)}>
        {p.label}<Caret open={open} />
      </button>
      {open && (
        <div className={`protect-pop${p.className ? ` ${p.className}` : ""}`} role="dialog" aria-label={p.popLabel}>
          {p.children(close)}
        </div>
      )}
    </div>
  );
}

/** 说明收进问号里：第一次看点一下，不常占一行。 */
export function Tip({ text, label = "说明" }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  return (
    <span className="tip" ref={ref}>
      <button type="button" className="icon-btn tip-btn" aria-label={label} aria-expanded={open} title={text} onClick={() => setOpen((v) => !v)}><Icon.question /></button>
      {open && <span className="popover tip-pop" role="note">{text}</span>}
    </span>
  );
}
