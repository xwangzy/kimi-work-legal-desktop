/** 底部一句话：刚做了什么，带一个去处或“撤销”，八秒后自己收走。各页用 lib/toast.ts 的 toast() 发，壳上只放一个 ToastHost。 */
import { useEffect, useState } from "react";
import { SAY, type ToastAsk } from "../lib/toast.ts";

export function ToastHost() {
  const [t, setT] = useState<(ToastAsk & { n: number }) | null>(null);
  useEffect(() => {
    const on = (e: Event): void => setT((x) => ({ ...(e as CustomEvent<ToastAsk>).detail, n: (x?.n ?? 0) + 1 }));
    // 换了页面，“撤销”指的那一行已经不在眼前
    const off = (): void => setT(null);
    window.addEventListener(SAY, on);
    window.addEventListener("hashchange", off);
    return () => {
      window.removeEventListener(SAY, on);
      window.removeEventListener("hashchange", off);
    };
  }, []);
  useEffect(() => {
    if (!t) return;
    const w = setTimeout(() => setT(null), 8000);
    return () => clearTimeout(w);
  }, [t]);
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {t && (
        <div className="toast" key={t.n}>
          <span>{t.text}</span>
          {t.act && <button type="button" className="btn-link" onClick={() => { t.act!.run(); setT(null); }}>{t.act.label}</button>}
        </div>
      )}
    </div>
  );
}
