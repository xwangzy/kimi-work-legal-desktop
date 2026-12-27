/**
 * 把列表收窄用的一排胶囊（全站同一种）：每项可带份数、状态色点。
 * 换一种“看法”（按日期 / 时间轴、列表 / 表格）用 .seg 分段；收窄同一张列表用这个，两者不混用。
 * 单选：读屏按单选组读；份数为零的项变淡，仍可点。
 */
import type { ReactNode } from "react";

export interface FilterItem<K extends string> {
  key: K;
  label: string;
  /** 份数（或短注）；null 表示还没读到 */
  n?: number | string | null;
  /** 状态色点 */
  tone?: "neutral" | "warning" | "success" | "danger";
  /** 悬停说明 */
  hint?: string;
  icon?: ReactNode;
}

export function FilterChips<K extends string>({ label, items, value, onChange, className }: { label: string; items: readonly FilterItem<K>[]; value: K | null; onChange: (k: K) => void; className?: string }) {
  return (
    <div className={`fchips${className ? ` ${className}` : ""}`} role="radiogroup" aria-label={label}>
      {items.map((i) => (
        <button key={i.key} type="button" role="radio" aria-checked={value === i.key} title={i.hint} className={`fchip${value === i.key ? " on" : ""}${i.n === 0 ? " zero" : ""}`} onClick={() => onChange(i.key)}>
          {i.tone && <span className={`fchip-dot is-${i.tone}`} aria-hidden="true" />}
          {i.icon && <span className="fchip-ico" aria-hidden="true">{i.icon}</span>}
          {i.label}
          {i.n !== undefined && <span className="fchip-n">{i.n ?? "–"}</span>}
        </button>
      ))}
    </div>
  );
}
