/**
 * 受控的原厂输入框（V56）：首页、事项、问答、办公、追问都用它。
 * 父组件照常持有正文（value / onChange），这里负责与原厂编辑器对齐：输入框自己的改动只往外报，外面改了正文才写回去；
 * 上次没发出去的草稿由原厂组件恢复，恢复后把正文报给父组件。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { KimiComposer } from "@zr-legal/kimi-ui/react";
import type { ComposerHandle, KimiComposerProps } from "@zr-legal/kimi-ui";

export type AskHandle = ComposerHandle;

export function AskInput({ value, onChange, handle: out, autoFocus, className, footer, style, ...rest }: Omit<KimiComposerProps, "onTextChange"> & {
  value: string;
  onChange: (text: string) => void;
  handle?: Ref<ComposerHandle | null>;
  autoFocus?: boolean;
  className?: string;
  footer?: ReactNode;
  style?: CSSProperties;
}) {
  const [handle, setHandle] = useState<ComposerHandle | null>(null);
  const said = useRef(value);
  const ready = useRef<ComposerHandle | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (typeof out === "function") out(handle);
    else if (out) out.current = handle;
  }, [handle, out]);
  useEffect(() => {
    if (!handle) return;
    if (ready.current !== handle) {
      ready.current = handle;
      if (value) handle.setText(value);
      else {
        const kept = handle.getText();
        if (kept) latest.current((said.current = kept));
        // 已经有弹窗开着就不抢：从别的页点“新建事项”会先回首页再开弹窗，抢了焦点，律师打的字就落到背后（V57 界面评审第二轮第 8 条）
        if (autoFocus && !document.querySelector('[role="dialog"][aria-modal="true"]')) handle.focus();
      }
      return;
    }
    if (value === said.current) return;
    said.current = value;
    if (value) handle.setText(value);
    else handle.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle, value]);
  return (
    <div className={`ask-input${className ? ` ${className}` : ""}`} style={style}>
      <KimiComposer
        ref={setHandle}
        className="kimi-box"
        {...rest}
        {...(footer ? { footer } : {})}
        onTextChange={(t) => {
          if (t !== said.current) latest.current((said.current = t));
        }}
      />
    </div>
  );
}
