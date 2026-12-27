/**
 * 看完几条、一次确认（第 56 批）：同一节的依据、同一类的取舍合在一起点，但每一条都要在屏幕上出现过，按钮才点得动。
 * 只管“看没看到”，不替律师判断；有一条不同意，就在那一条上单独处理，剩下的照样一起点。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

/** 还差几条没看到；一条也不差时为 0。纯函数。 */
export const unseenCount = (ids: readonly string[], seen: ReadonlySet<string>): number => ids.filter((x) => !seen.has(x)).length;

/** some：看过几条就能确认几条（长清单），没看到的留着；不给的要全部看过。 */
export function SeenConfirm({ ids, label, busy, onConfirm, some, children }: { ids: readonly string[]; label: string; busy: boolean; onConfirm: (seen: string[]) => void; some?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  // 长清单的底栏等有一条露全了才出来；它自己也会挡住一条，出来以后重新数
  const [foot, setFoot] = useState(!some);
  const key = ids.join("|");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // 一条的开头和结尾都真的露出来过才算看到：按那一点上最前面的是不是它来判断，被底栏、输入框、弹窗盖住的不算
    const edges = new Map<string, Set<"top" | "bottom">>();
    let frame = 0;
    const look = (): void => {
      frame = 0;
      const done: string[] = [];
      for (const x of el.querySelectorAll<HTMLElement>("[data-seen]")) {
        const id = x.dataset.seen!;
        const r = x.getBoundingClientRect();
        if (r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) continue;
        const got = edges.get(id) ?? new Set();
        const shows = (y: number): boolean => x.contains(document.elementFromPoint(r.left + Math.min(16, r.width / 2), y));
        if (shows(r.top + 3)) got.add("top");
        if (shows(r.bottom - 3)) got.add("bottom");
        edges.set(id, got);
        if (got.size === 2) done.push(id);
      }
      if (!foot) return void (done.length > 0 && setFoot(true));
      setSeen((s) => (done.every((id) => s.has(id)) ? s : new Set([...s, ...done])));
    };
    const ask = (): void => void (frame ||= requestAnimationFrame(look));
    // 页面自己还有一条底栏（签发、导出对外版）：贴在它上面，不被它压住半行
    const bar = el.closest(".main")?.querySelector<HTMLElement>(".cw-foot");
    const ro = new ResizeObserver(() => {
      // 只让开真压得着它的底栏：审阅页的底栏在左边一栏，右栏的清单照贴栏底（V57 第七轮界面评审该改 4）
      const [a, b] = [el.getBoundingClientRect(), bar?.getBoundingClientRect()];
      if (bar && b) el.style.setProperty("--cw-foot-h", b.left < a.right && a.left < b.right ? `${bar.offsetHeight}px` : "0px");
      ask();
    });
    ro.observe(el);
    if (bar) ro.observe(bar);
    window.addEventListener("scroll", ask, { capture: true, passive: true });
    window.addEventListener("resize", ask);
    ask();
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", ask, { capture: true });
      window.removeEventListener("resize", ask);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [key, foot]);
  const left = unseenCount(ids, seen);
  const ready = ids.filter((x) => seen.has(x));
  return (
    <div ref={box} className="seen-group">
      {children}
      {ids.length > 0 && foot && (
        <div className={some ? "seen-foot seen-foot-stick" : "seen-foot"}>
          <span className="muted">{some ? (left > 0 ? `另有 ${left} 条还没看到` : "都看到了；有不对的，先在那一条上单独处理") : left > 0 ? `还有 ${left} 条没看到，往下看完再点` : "有不同意的，先在那一条上单独处理"}</span>
          <button type="button" className="btn-ghost btn-sm" disabled={busy || (some ? ready.length === 0 : left > 0)} onClick={() => onConfirm(ready)}>
            {some ? `${label}（${ready.length} 条）` : label}
          </button>
        </div>
      )}
    </div>
  );
}
