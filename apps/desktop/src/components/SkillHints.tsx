/**
 * 技能越用越合手（V56 D-522）：同一个技能做了几次，每次都要补同样的话，就提一句“要不要写进去”。
 * 自己的技能打开来改；内置技能改不了，存成自己的一份、以它为底。都由律师勾选、改好文字、点保存才算。
 */
import { useCallback, useEffect, useState } from "react";
import { learnedApi, type MethodItem, type SkillHint } from "../api-learned.ts";
import { hintLine } from "../lib/learned-page.ts";
import { MethodEditor } from "./LearnedEditors.tsx";

/** only：执行页只看这次用的那一个；mine：自己的技能（打开来改要用）。 */
export function SkillHints({ only, onSaved }: { only?: string | null; onSaved?: (text: string) => void }) {
  const [hints, setHints] = useState<SkillHint[]>([]);
  const [mine, setMine] = useState<MethodItem[]>([]);
  const [open, setOpen] = useState<SkillHint | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    // 提示是方便，不是前提：旧内核没有这个接口、读不出来就不出现
    Promise.all([learnedApi.hints(), learnedApi.methods()]).then(([h, m]) => (setHints(h.hints), setMine(m.mine)), () => setHints([]));
  }, []);
  useEffect(load, [load]);
  if (only === null) return null;
  const shown = hints.filter((h) => only === undefined || h.target === only);
  if (shown.length === 0) return null;
  const item = open?.kind === "mine" ? mine.find((m) => m.item_id === open.target) : undefined;
  const skip = (target: string): void => void learnedApi.skipHint(target).then(load, (e) => setErr((e as Error).message));
  return (
    <section className="lk-tune" aria-label="可以写进技能的要求">
      {shown.map((h) => (
        <div key={h.target} className="lk-tune-row">
          <p>
            {hintLine(h)}
            <span className="lk-hint">例如“{h.asks[0]!.text}”</span>
          </p>
          <span className="lk-act">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(h)}>{h.kind === "mine" ? "写进技能" : "存成我的一份"}</button>
            <button type="button" className="btn-link" onClick={() => skip(h.target)}>不用</button>
          </span>
        </div>
      ))}
      {err && <p className="lk-err" role="alert">{err}</p>}
      {open && (open.kind === "builtin" || item) && (
        <MethodEditor
          {...(item ? { item, ...(item.base_title ? { baseTitle: item.base_title } : {}) } : { baseTitle: open.title })}
          draft={item ? { ...item.body, scope: item.scope } : { title: `${open.title}（我的）`.slice(0, 30), purpose: "", base_skill: open.target.replace(/^skill:/, ""), from_run_id: null, source_matter_id: null, scope: {}, steps: [], checks: [], problem: null }}
          asks={open}
          onClose={() => setOpen(null)}
          onSaved={(x) => {
            const h = open;
            setOpen(null);
            // 内置技能的提示不会因为存了一份就消失：记成看过了
            void (h.kind === "builtin" ? learnedApi.skipHint(h.target) : Promise.resolve()).finally(load);
            onSaved?.(h.kind === "mine" ? `〈${x.body.title}〉改好了，以后按新的做。` : `已存成你的技能〈${x.body.title}〉，下次从“我的”里用。`);
          }}
        />
      )}
    </section>
  );
}
