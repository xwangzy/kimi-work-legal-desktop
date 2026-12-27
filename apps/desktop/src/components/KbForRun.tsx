/**
 * 开始之前：以前存下的哪几条知识和这次的事有关（V57 D-746）。只列出来，勾了才带；写明从哪来、法条有没有变、为什么不能带。
 * 本机查，不联网。一条都没有时只留一行“找以前的知识”。
 */
import { useEffect, useRef, useState } from "react";
import { nav } from "../App.tsx";
import { kbApi, type KnowledgeChoice, type RunNote } from "../api-kb.ts";
import { askWho, KIND_TEXT, NO_KNOWLEDGE, PICK_MAX, pickNote } from "../lib/kb-page.ts";
import { fmtDate } from "../lib/labels.ts";

function Item({ n, on, full, onPick }: { n: RunNote; on: boolean; full: boolean; onPick: (on: boolean) => void }) {
  const no = n.may.state === "no";
  return (
    <label className="kb-run-item">
      <input type="checkbox" checked={on} disabled={no || (full && !on)} onChange={(e) => onPick(e.target.checked)} />
      <span>
        {n.title}
        <small>{[KIND_TEXT[n.kind], n.from === "own" ? "你写的" : `〈${n.from.library}〉共用`, n.unchecked ? "" : n.file_day ? `文件日期 ${fmtDate(n.checked_on)}` : `${fmtDate(n.checked_on)} 核对`, n.why].filter(Boolean).join(" · ")}</small>
        {n.excerpt && <small>{n.excerpt}</small>}
        {n.trouble.map((t) => <small key={t} className="kb-warn">{t}</small>)}
        {n.may.state === "ask" && <small className="kb-warn">{askWho(n.may)}。</small>}
        {n.may.state === "no" && <small>不能带：{n.may.why}。{n.from === "own" && <button type="button" className="btn-link" onClick={() => nav(`/kb/${n.id}`)}>去看</button>}</small>}
      </span>
    </label>
  );
}

export function KbForRun({ matterId, skill, goal, value, onChange }: { matterId: string; skill?: string | null; goal: string; value: KnowledgeChoice; onChange: (v: KnowledgeChoice) => void }) {
  const [list, setList] = useState<RunNote[] | null>(null);
  const [more, setMore] = useState<RunNote[]>([]);
  const [any, setAny] = useState(true);
  const [q, setQ] = useState<string | null>(null);
  const [found, setFound] = useState<RunNote[] | null>(null);
  const [err, setErr] = useState("");
  const at = useRef(matterId);
  useEffect(() => {
    if (at.current === matterId) return;
    // 换了事项：能不能带要重新判，勾过的作废
    at.current = matterId;
    setList(null);
    setMore([]);
    setFound(null);
    onChange(NO_KNOWLEDGE);
  }, [matterId]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      kbApi.forRun(matterId, { ...(goal ? { goal } : {}), ...(skill ? { skill } : {}) }).then((r) => live && (setList(r.items), setAny(r.any !== false)), () => live && setList([]));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [matterId, skill, goal]);
  useEffect(() => {
    const s = q?.trim();
    setErr("");
    if (!s) return setFound(null);
    let live = true;
    const t = setTimeout(() => {
      kbApi.forRun(matterId, { q: s }).then((r) => live && setFound(r.items), (e) => live && setErr((e as Error).message));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, matterId]);
  // 一条都没存过的，不说“没有找到”
  if (!list || !any) return null;
  // 说明改了、列出来的换了：勾过的仍留着
  const shown = [...more.filter((m) => value.use.includes(m.id) && !list.some((l) => l.id === m.id)), ...list];
  const pick = (n: RunNote, on: boolean): void => {
    if (on && !more.some((m) => m.id === n.id)) setMore([...more, n]);
    onChange(pickNote(value, n, on));
  };
  const full = value.use.length >= PICK_MAX;
  const row = (n: RunNote) => <Item key={n.id} n={n} on={value.use.includes(n.id)} full={full} onPick={(on) => pick(n, on)} />;
  return (
    <div className="lk-run" role="group" aria-label="以前的相关知识">
      <p className="lk-run-line">
        {shown.length > 0 ? `${shown.every((n) => n.maybe) ? "可能有关的知识" : "以前的相关知识"} ${shown.length} 条${value.use.length > 0 ? `，这次带 ${value.use.length} 条` : "，勾了才带给 AI"}` : "以前存的里没有自动对上的"}
        {q === null && <button type="button" className="btn-link" onClick={() => setQ("")}>自己找</button>}
      </p>
      {shown.length > 0 && <div className="kb-run">{shown.map(row)}</div>}
      {q !== null && (
        <>
          <div className="kb-run-find">
            <input type="text" autoFocus aria-label="在知识库里找" placeholder="在知识库里找" value={q} onChange={(e) => setQ(e.target.value)} />
            <button type="button" className="btn-link" onClick={() => setQ(null)}>收起</button>
          </div>
          {err && <p className="lk-err" role="alert">{err}</p>}
          {found && (found.some((n) => !shown.some((s) => s.id === n.id)) ? <div className="kb-run">{found.filter((n) => !shown.some((s) => s.id === n.id)).map(row)}</div> : <p className="lk-hint">{found.length > 0 ? "找到的都列在上面了。" : "没有找到。"}</p>)}
        </>
      )}
      {full && <p className="lk-hint">一次最多带 {PICK_MAX} 条。</p>}
    </div>
  );
}
