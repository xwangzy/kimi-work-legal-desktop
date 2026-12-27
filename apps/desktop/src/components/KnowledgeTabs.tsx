/** 知识库几页（V57）：知识条目（供查、供带进任务的内容），自己的写法与要点（自动照着做的），团队与本所共用的，给平台的问题反馈。技能单独一个入口。 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { libraryApi } from "../api-learned.ts";
import { onKernelEvent } from "../api.ts";
import { waitingForMe } from "../lib/learned-page.ts";

export type KnowledgeTab = "kb" | "learned" | "library" | "feedback";
const TABS: readonly [KnowledgeTab, string][] = [["kb", "知识条目"], ["learned", "我的写法与要点"], ["library", "团队与本所"], ["feedback", "问题反馈"]];

export function KnowledgeTabs({ at }: { at: KnowledgeTab }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = (): void => void libraryApi.list().then((r) => setN(r.libraries.reduce((s, l) => s + waitingForMe(l).length, 0))).catch(() => {});
    load();
    const off = onKernelEvent((m) => m?.type === "sync.applied" && load());
    window.addEventListener("kwl:library", load);
    return () => {
      off();
      window.removeEventListener("kwl:library", load);
    };
  }, []);
  return (
    <nav className="tabs tabs-line lk-tabs" aria-label="知识库">
      {TABS.map(([k, label]) => (
        <button key={k} type="button" className={`tab${at === k ? " active" : ""}`} aria-current={at === k ? "page" : undefined} onClick={() => nav(k === "feedback" ? "/learned/feedback" : `/${k}`)}>
          {label}
          {k === "library" && n > 0 && <span className="lk-badge" aria-label={`${n} 条等你批准`}>{n}</span>}
        </button>
      ))}
    </nav>
  );
}
