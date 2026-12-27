/** “这一稿用了你的 3 条写法、2 条办案要点”（V55 06 §5.4、04 §6.5）：任务页与成果页共用。本人看每条；能签发的看文字；其他成员只看条数。 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { learnedApi, type UsedView } from "../api-learned.ts";
import { OUTCOME_TEXT, usedLine } from "../lib/learned-page.ts";

export function LearnedUsed({ runId, artifactId, what = "这一稿", onBlocks, noOf }: { runId?: string; artifactId?: string; what?: string; /** 成果页：跳到受影响的那一段 */ onBlocks?: (key: string) => void; /** 段落键 → 第几段 */ noOf?: (key: string) => number | null }) {
  const [v, setV] = useState<UsedView | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    const p = artifactId ? learnedApi.ofArtifact(artifactId) : runId ? learnedApi.ofRun(runId) : null;
    void p?.then((x) => live && setV(x)).catch(() => live && setV(null));
    return () => {
      live = false;
    };
  }, [runId, artifactId]);
  // 说一条用得不对，要知道是哪次任务：成果页没有任务编号，只看不标
  const mark = (id: string, wrong: boolean): void =>
    void learnedApi.mark(id, runId!, wrong).then(
      (r) => {
        setV((x) => x && { ...x, items: x.items.map((i) => (i.item_id === id ? { ...i, outcome: wrong ? "wrong" : null } : i)) });
        setNote(r.paused ? `这一条已经停了：${r.paused.why}。` : !wrong ? "" : v?.items.find((i) => i.item_id === id)?.library ? "记下了，知识库的批准人会看到有人说它用得不对。" : "记下了。再有一次就自动停掉这一条。");
      },
      (e) => setNote((e as Error).message),
    );
  const line = v && usedLine(v, what);
  if (!v || (!line && !v.method)) return null;
  return (
    <div className="lk-usedbox">
      <p className="lk-run-line">
        {v.method && `按${v.method.own ? "你的" : "知识库里的"}技能〈${v.method.title}〉做的${line ? "；" : "。"}`}
        {line && `${line}。`}
        {v.items.length > 0 && <button type="button" className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起" : "看看是哪几条"}</button>}
      </p>
      {open && (
        <ul className="lk-rows">
          {v.items.map((i, k) => (
            <li key={i.item_id ?? k}>
              <span className="lk-k">{i.kind === "style" ? "写法" : "要点"}</span>
              {i.text}
              {i.library_name && <span className="pill pill-gray">{i.library_name}</span>}
              {i.status === "retired" && <span className="lk-hint">（后来删了）</span>}
              {onBlocks && (i.blocks ?? []).slice(0, 5).map((b) => <button key={b} type="button" className="btn-link" onClick={() => onBlocks(b)}>{noOf?.(b) ? `第 ${noOf(b)} 段` : "看这一段"}</button>)}
              {v.mine && i.item_id && i.status !== "retired" && <button type="button" className="btn-link" onClick={() => nav(i.library ? `/library/${i.library}` : `/learned/${i.item_id}`)}>看来源</button>}
              {i.outcome && OUTCOME_TEXT[i.outcome] && <span className="lk-hint">（{OUTCOME_TEXT[i.outcome]}）</span>}
              {v.mine && runId && i.item_id && i.status !== "retired" && <button type="button" className="btn-link" onClick={() => mark(i.item_id!, i.outcome !== "wrong")}>{i.outcome === "wrong" ? "撤回这句话" : "这次用得不对"}</button>}
            </li>
          ))}
          {!v.mine && (v.hidden ?? 0) > 0 && <li className="lk-hint">另有 {v.hidden} 条没有给你看。</li>}
        </ul>
      )}
      {note && <p className="lk-hint" role="status">{note}</p>}
    </div>
  );
}
