/**
 * 日历浮层（V56）：代替浏览器自带的日期弹层，两端长一个样，配色、圆角、动效跟原厂菜单一致。
 * 键盘：方向键走一天或一周，PageUp / PageDown 换月（加 Shift 换年），Home / End 到周一、周日，回车选中，Esc 收起。
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { addMonths, calendarMove, clampDate, monthGrid, outOfRange, WEEKDAYS } from "../lib/calendar.ts";
import { cnDateLabel } from "../lib/date-input.ts";
import { readUiZoom } from "../lib/ui-prefs.ts";
import { Icon } from "./Icons.tsx";

const WIDTH = 264;
const HEIGHT = 316;

export function CalendarPop({ anchor, label, value, today, min, max, onPick, onClose }: {
  anchor: RefObject<HTMLElement | null>;
  label: string;
  value: string | null;
  today: string;
  min?: string;
  max?: string;
  onPick: (iso: string) => void;
  /** refocus：收起后焦点要不要回到日历按钮 */
  onClose: (refocus: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(() => clampDate(value ?? today, min, max));
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const z = readUiZoom();
    const [vw, vh] = [window.innerWidth / z, window.innerHeight / z];
    const below = r.bottom / z + 4;
    const top = below + HEIGHT <= vh - 8 ? below : Math.max(8, r.top / z - 4 - HEIGHT);
    setPos({ left: Math.max(8, Math.min(r.right / z - WIDTH, vw - WIDTH - 8)), top });
  }, [anchor]);

  // 走到哪一天，焦点就在哪一天；相邻月份的日子换月后照样找得到
  useEffect(() => {
    if (pos) box.current?.querySelector<HTMLButtonElement>(`[data-d="${at}"]`)?.focus({ preventScroll: true });
  }, [at, pos !== null]);

  useEffect(() => {
    const outside = (e: Event): void => {
      if (e.target instanceof Node && (box.current?.contains(e.target) || anchor.current?.contains(e.target))) return;
      close.current(false);
    };
    document.addEventListener("mousedown", outside);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", outside);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", outside);
    };
  }, [anchor]);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    // 上一月、下一月、今天这几个按钮照常用回车；走动键只管日子
    const to = (e.target as HTMLElement).dataset["d"] ? calendarMove(at, e.key, e.shiftKey) : null;
    if (!to) return;
    e.preventDefault();
    setAt(clampDate(to, min, max));
  };
  const month = at.slice(0, 7);
  const turn = (n: number): void => setAt(clampDate(addMonths(at, n), min, max));
  return (
    <div ref={box} className="cal-pop" role="dialog" aria-label={`选${label}`} style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }} onKeyDown={onKey}>
      <div className="cal-head">
        <button type="button" className="icon-btn" aria-label="上一月" onClick={() => turn(-1)}><span className="cal-prev"><Icon.chevron /></span></button>
        <b aria-live="polite">{Number(at.slice(0, 4))} 年 {Number(at.slice(5, 7))} 月</b>
        <button type="button" className="icon-btn" aria-label="下一月" onClick={() => turn(1)}><Icon.chevron /></button>
      </div>
      <div className="cal-grid" role="grid" aria-label={`${Number(at.slice(0, 4))} 年 ${Number(at.slice(5, 7))} 月`}>
        <div className="cal-week" role="row">{WEEKDAYS.map((w) => <span key={w} role="columnheader" aria-label={`星期${w}`}>{w}</span>)}</div>
        {[0, 1, 2, 3, 4, 5].map((w) => (
          <div key={w} className="cal-week" role="row">
            {monthGrid(at).slice(w * 7, w * 7 + 7).map((d) => (
              <span key={d} role="gridcell" aria-selected={d === value}>
                <button
                  type="button"
                  data-d={d}
                  tabIndex={d === at ? 0 : -1}
                  className={`cal-day${d.slice(0, 7) === month ? "" : " cal-off"}${d === today ? " cal-today" : ""}${d === value ? " cal-on" : ""}`}
                  aria-label={cnDateLabel(d) ?? d}
                  aria-current={d === today ? "date" : undefined}
                  disabled={outOfRange(d, min, max)}
                  onClick={() => onPick(d)}
                >
                  {Number(d.slice(8))}
                </button>
              </span>
            ))}
          </div>
        ))}
      </div>
      <div className="cal-foot"><button type="button" className="btn-link" disabled={outOfRange(today, min, max)} onClick={() => onPick(today)}>今天</button></div>
    </div>
  );
}
