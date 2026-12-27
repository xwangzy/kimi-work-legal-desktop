/**
 * 统一下拉框（Z3 #15、V-c）：替代浏览器原生下拉框——Electron 下原生下拉框的样式和 16px 圆角、黑白体系不一致。
 * 36px 高、8px 圆角、令牌边框；键盘可用（↑↓ Home End 回车 空格 Esc Tab、键入首字跳转），带 aria-expanded 与 listbox 语义。
 * 弹出层用 fixed 定位，放在表格或可滚动容器里也不会被裁掉；滚动或改窗口大小时收起。
 */
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icons.tsx";
import { displayLabel, initialActive, moveActive, typeahead, type SelectOption } from "../lib/select-nav.ts";

export type { SelectOption };

export function Select(p: {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  /** 没有选中项时显示的文字（缺省“请选择”）。 */
  placeholder?: string;
  "aria-label"?: string;
  disabled?: boolean;
  className?: string;
  title?: string;
  /** 这一栏没填或填错：描红，读屏也报 */
  invalid?: boolean;
  /** 从别处打开：n 变一次就展开，并滚到 at 这一项（例如“以前的 6 个版本”） */
  reveal?: { n: number; at?: string };
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  const show = () => {
    if (p.disabled) return;
    setActive(initialActive(p.options, p.value));
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };
  const pick = (i: number) => {
    const o = p.options[i];
    if (!o || o.disabled) return;
    close(true);
    if (o.value !== p.value) p.onChange(o.value);
  };

  const asked = p.reveal?.n ?? 0;
  useEffect(() => {
    if (!asked || p.disabled) return;
    setActive(initialActive(p.options, p.reveal?.at ?? p.value));
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const room = window.innerHeight - r.bottom;
    // 选项比按钮长时框会变宽：右边放不下就往左挪，一直留在窗口里
    const wide = Math.min(Math.max(r.width, list.current?.offsetWidth ?? 0), window.innerWidth - 16);
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 8 - wide)), top: room < 240 && r.top > room ? r.top - 4 : r.bottom + 4, width: r.width, up: room < 240 && r.top > room });
    list.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    const away = (e: Event) => {
      if (e.target instanceof Node && list.current?.contains(e.target)) return;
      close(false);
    };
    document.addEventListener("mousedown", outside);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);

  useEffect(() => {
    if (open && active >= 0) list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onTriggerKey = (e: KeyboardEvent) => {
    // 下拉开着、焦点还在按钮上时按 Esc：只收下拉，不让外面的弹窗跟着关（V56 产品评审 P2-3：新建事项填的全丢了）
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      show();
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive((a) => moveActive(p.options, a, e.key as "ArrowDown"));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    } else if (e.key.length === 1) {
      setActive((a) => typeahead(p.options, a, e.key));
    }
  };

  const label = displayLabel(p.options, p.value, p.placeholder);
  const empty = !p.options.some((o) => o.value === p.value);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`select-trigger${empty ? " is-placeholder" : ""}${p.invalid ? " is-invalid" : ""}${p.className ? ` ${p.className}` : ""}`}
        aria-invalid={p.invalid || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={p["aria-label"] ? `${p["aria-label"]}：${label}` : undefined}
        title={p.title ?? label}
        disabled={p.disabled}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={onTriggerKey}
      >
        <span className="select-value">{label}</span>
        <Icon.down />
      </button>
      {open && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          tabIndex={-1}
          aria-label={p["aria-label"]}
          aria-activedescendant={active >= 0 ? `${id}-o${active}` : undefined}
          className={`select-list${pos?.up ? " up" : ""}`}
          // 量好位置之前先透明：用 visibility 隐藏的元素拿不到焦点，第一次打开时方向键与回车就不起作用
          style={pos ? { left: pos.left, top: pos.top, minWidth: pos.width } : { opacity: 0 }}
          onKeyDown={onListKey}
        >
          {p.options.map((o, i) => (
            <Fragment key={o.value}>
            {o.group && o.group !== p.options[i - 1]?.group && <li role="presentation" className="select-group">{o.group}</li>}
            <li
              id={`${id}-o${i}`}
              data-i={i}
              role="option"
              aria-selected={o.value === p.value}
              aria-disabled={o.disabled || undefined}
              className={`select-option${i === active ? " active" : ""}${o.value === p.value ? " selected" : ""}${o.disabled ? " disabled" : ""}`}
              onMouseEnter={() => !o.disabled && setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              // 列表在 <label> 里时（新建事项、开始面板），点选项的默认动作会“点”到标签里的触发按钮、把刚关上的列表又打开（V10 走查）
              onClick={(e) => {
                e.preventDefault();
                pick(i);
              }}
            >
              <span>{o.label}</span>
              {o.hint ? <span className="select-hint">{o.hint}</span> : null}
            </li>
            </Fragment>
          ))}
        </ul>
      )}
    </>
  );
}

/** 材料用途三枚胶囊（Z3 #15、D-4）：我方 / 对方 / 参考，点一下标上，再点一下取消；未标时三枚都是灰色。 */
export const MATERIAL_ROLES = [
  { value: "ours", label: "我方" },
  { value: "theirs", label: "对方" },
  { value: "reference", label: "参考" },
  // 内部材料（P1-7）：不进证据页、证据清单与导出，给 AI 的材料清单里写明不提交
  { value: "internal", label: "内部" },
] as const;
export type MaterialRole = (typeof MATERIAL_ROLES)[number]["value"];

/** guess：本机给的建议（虚线框），点一下才算标上；标了别的、只有“像内部材料”时仍提示一次（P1-7）。 */
export function RolePills(p: { value: MaterialRole | null | undefined; onChange: (v: MaterialRole | null) => void; disabled?: boolean; name: string; guess?: { role: MaterialRole; why: string } }) {
  return (
    <span className="role-pills" role="radiogroup" aria-label={`${p.name} 的用途`}>
      {MATERIAL_ROLES.map((r) => {
        const on = p.value === r.value;
        const guess = !on && !p.disabled && p.guess?.role === r.value ? p.guess : null;
        return (
          <button
            key={r.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={r.label}
            className={`role-pill role-${r.value}${on ? " on" : ""}${guess ? " guess" : ""}`}
            disabled={p.disabled}
            title={on ? `再点一下取消“${r.label}”` : guess ? `像是${r.value === "internal" ? "内部材料，不提交" : `${r.label}材料`}（${guess.why}）。点一下标上` : r.value === "internal" ? "标为内部材料：不提交、不进证据页和证据清单" : `标为${r.label}材料`}
            onClick={() => p.onChange(on ? null : r.value)}
          >
            {r.label}
          </button>
        );
      })}
    </span>
  );
}
