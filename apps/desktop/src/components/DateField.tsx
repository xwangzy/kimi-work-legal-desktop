/**
 * 中文日期栏（第 71 批，区域 6）：文字框写“年-月-日”，失焦时规整为 YYYY-MM-DD；右侧按钮打开日历（components/CalendarPop.tsx）。
 * 写错时就地提示，不清空律师写的字；
 * 框里是什么，外面拿到的就是什么：写错的由 dateWrong 认出来，用到日期的按钮一并停用，不会照旧日期存下去。
 */
import { useRef, useState } from "react";
import { cnDateLabel, DATE_PLACEHOLDER, dateWrong, normalizeTimeInput, settleDate, timeWrong } from "../lib/date-input.ts";
import { bjToday } from "../lib/reminders.ts";
import { CalendarPop } from "./CalendarPop.tsx";
import { Icon } from "./Icons.tsx";

export function DateField({ label, value, onChange, placeholder, min, max, disabled = false, compact = false, autoFocus = false }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** 最早、最晚哪天（YYYY-MM-DD）；写到范围外就地说明，不收下 */
  min?: string;
  max?: string;
  disabled?: boolean;
  /** 一行里挤着放时不在下面写“2026 年 12 月 15 日（星期二）” */
  compact?: boolean;
  /** 打开时光标就放在这一格 */
  autoFocus?: boolean;
}) {
  // 写到一半不急着提示：离开这一格才说哪里不对。外面随时拿得到框里现在的字，写错的日期存不下去
  const [typing, setTyping] = useState(false);
  const [cal, setCal] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const settle = (raw: string): void => {
    setTyping(false);
    const v = settleDate(raw, bjToday(), { min, max });
    if (v !== value) onChange(v);
  };
  const bad = typing ? "" : dateWrong(value, { min, max });
  const shown = !bad && value ? cnDateLabel(value) : null;
  return (
    <span className="date-field">
      <span className="date-field-row">
        <input
          aria-label={label}
          autoFocus={autoFocus}
          type="text"
          inputMode="numeric"
          className={bad ? "is-invalid" : undefined}
          placeholder={placeholder && !/mm\/dd/i.test(placeholder) ? placeholder : DATE_PLACEHOLDER}
          aria-invalid={bad ? true : undefined}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const raw = e.target.value;
            // 写全了（年月日都够位数）就收下：不用先离开这一格，旁边的“保存”马上可点
            if (/^(\d{4}[-/.]\d{2}[-/.]\d{2}|\d{8})$/.test(raw.trim())) return settle(raw);
            setTyping(true);
            onChange(raw);
          }}
          onBlur={(e) => settle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") settle(e.currentTarget.value);
          }}
        />
        <button
          type="button"
          className="icon-btn date-field-pick"
          aria-label={`用日历选${label}`}
          title="用日历选"
          aria-haspopup="dialog"
          aria-expanded={cal}
          ref={button}
          disabled={disabled}
          onClick={() => setCal((v) => !v)}
        >
          <Icon.calendar />
        </button>
        {cal && (
          <CalendarPop
            anchor={button}
            label={label}
            value={!bad && value ? value : null}
            today={bjToday()}
            min={min}
            max={max}
            onPick={(d) => {
              setCal(false);
              settle(d);
              button.current?.focus();
            }}
            onClose={(refocus) => {
              setCal(false);
              if (refocus) button.current?.focus();
            }}
          />
        )}
      </span>
      {bad && <span className="date-field-err" role="alert">{bad}</span>}
      {shown && !compact && <span className="date-field-cn muted">{shown}</span>}
    </span>
  );
}

/** 几点几分：24 小时制文字框。系统自带的时间框在英文系统里显示“09:00 AM”（V56 界面评审 S11）。 */
export function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [typing, setTyping] = useState(false);
  const settle = (raw: string): void => {
    setTyping(false);
    const v = normalizeTimeInput(raw) ?? raw;
    if (v !== value) onChange(v);
  };
  const bad = typing ? "" : timeWrong(value);
  return (
    <span className="date-field">
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        aria-invalid={bad ? true : undefined}
        className={`time-field${bad ? " is-invalid" : ""}`}
        placeholder="例如 09:00"
        value={value}
        onChange={(e) => {
          if (/^\d{2}[:：]\d{2}$/.test(e.target.value.trim())) return settle(e.target.value);
          setTyping(true);
          onChange(e.target.value);
        }}
        onBlur={(e) => settle(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && settle(e.currentTarget.value)}
      />
      {bad && <span className="date-field-err" role="alert">{bad}</span>}
    </span>
  );
}
