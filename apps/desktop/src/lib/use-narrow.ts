/** 窗口是否满足一条宽窄条件；随窗口缩放更新。侧栏收起、文书页右栏、上手指南的气泡都用这一个。 */
import { useEffect, useState } from "react";
import { NARROW_QUERY } from "./sidebar-state.ts";

const matches = (q: string): boolean => {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(q).matches;
  } catch {
    return false;
  }
};

export function useNarrow(q: string = NARROW_QUERY): boolean {
  const [narrow, setNarrow] = useState(() => matches(q));
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(q);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, [q]);
  return narrow;
}
