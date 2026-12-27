/** 事项里的知识（V57）：概览里一行去处与关系图；删除事项前列出会一起删的；任务页写明这次带了哪几条。 */
import { useEffect, useState } from "react";
import { kbApi, type RunKnowledge } from "../api-kb.ts";
import { KbGraphDialog } from "./KbGraph.tsx";
import { KB_CHANGED } from "./KbSave.tsx";

type Item = Awaited<ReturnType<typeof kbApi.ofMatter>>["items"][number];
function useOfMatter(matterId: string): { items: Item[]; err: string } {
  const [items, setItems] = useState<Item[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    const load = (): void => void kbApi.ofMatter(matterId).then((r) => live && (setItems(r.items), setErr("")), (e) => live && setErr((e as Error).message));
    load();
    window.addEventListener(KB_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(KB_CHANGED, load);
    };
  }, [matterId]);
  return { items, err };
}

/** 概览里：从这个事项存下的条目，和关系图。没有存过就不显示。 */
export function KbOfMatter({ matterId }: { matterId: string }) {
  const { items } = useOfMatter(matterId);
  const [open, setOpen] = useState(false);
  const [graph, setGraph] = useState(false);
  if (items.length === 0) return null;
  const shown = open ? items : items.slice(0, 3);
  return (
    <section className="kb-of" aria-label="从这个事项存下的知识">
      <h3 className="h-sub">从这个事项存下的知识<span className="lk-count">{items.length} 条</span><button type="button" className="btn-link" onClick={() => setGraph(true)}>看关系图</button></h3>
      <ul className="kb-rows">{shown.map((i) => <li key={i.id}><a className="kb-row" href={`#/kb/${i.id}`}>{i.title}</a></li>)}</ul>
      {items.length > 3 && <button type="button" className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起" : `全部 ${items.length} 条`}</button>}
      {graph && <KbGraphDialog at={{ matter_id: matterId }} onClose={() => setGraph(false)} />}
    </section>
  );
}

/** 删除事项之前：哪些条目会一起删，哪些留下。 */
export function KbFromMatter({ matterId }: { matterId: string }) {
  const { items, err } = useOfMatter(matterId);
  if (err) return <p className="lk-err" role="alert">没有读到从这个事项存下的知识：{err}</p>;
  const gone = items.filter((i) => i.reach !== "any");
  const stay = items.length - gone.length;
  if (items.length === 0) return null;
  return (
    <div className="lk-from">
      {gone.length > 0 && (
        <>
          <p>你从这个事项存下的 {gone.length} 条知识会一起删，里面带着案情。想留的，先打开改为一般说法，再选“哪个案件都能用”：</p>
          <ul className="lk-rows">{gone.map((i) => <li key={i.id}><a className="kb-link" href={`#/kb/${i.id}`}>{i.title}</a></li>)}</ul>
        </>
      )}
      {stay > 0 && <p>{gone.length > 0 ? `另有 ${stay} 条` : `你从这个事项存下的 ${stay} 条知识`}哪个案件都能用，会留下，只去掉它们指向这个事项的链接。</p>}
    </div>
  );
}

/** 任务页：这次带了哪几条。只有发起人自己看得到（不随任务同步给同事）。 */
export function KbUsed({ k }: { k?: RunKnowledge | null }) {
  const [open, setOpen] = useState(false);
  if (!k || !Array.isArray(k.items) || k.items.length === 0) return null;
  return (
    <div className="lk-usedbox">
      <p className="lk-run-line">这次带了你挑的 {k.items.length} 条知识。<button type="button" className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起" : "看看是哪几条"}</button></p>
      {open && (
        <ul className="lk-rows">
          {k.items.map((i) => (
            <li key={i.id}>
              <a className="kb-link" href={`#/kb/${i.id}`}>{i.title}</a>
              {i.library && <span className="pill pill-gray">{i.library}</span>}
              {i.of ? <span className="lk-hint"> 太长，带了其中 {i.text.length.toLocaleString()} 字（全文 {i.of.toLocaleString()} 字）</span> : null}
              {i.trouble.map((t) => <span key={t} className="lk-warn"> {t}</span>)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
