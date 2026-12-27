/** 一条知识的正文与右侧“关联”（V57 D-743、D-747）：法条现在怎么样、谁提到它、连到哪里、从哪来、哪些任务用过。 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { nav } from "../App.tsx";
import { kbApi, type LawRef, type NoteView } from "../api-kb.ts";
import { docHref } from "../lib/doc-page.ts";
import { LAW_STATE, bodyParts, lawTone, needsLook, sourceText } from "../lib/kb-page.ts";
import { lawHref } from "../lib/kb-href.ts";
import { fmtDate } from "../lib/labels.ts";
import { KbMiniGraph } from "./KbGraph.tsx";
import { Markdown } from "./Markdown.tsx";

/** 正文：双链、法条、案号、事项与成果都点得动；还没有的条目、变了的法条标出来。 */
export function KbBody({ v, onLaw, onMissing }: { v: NoteView; onLaw: (target: string) => void; onMissing: (title: string) => void }) {
  const go = (e: React.MouseEvent, run: () => void): void => {
    e.preventDefault();
    run();
  };
  const text = (s: string): ReactNode =>
    bodyParts(s, v).map((p, i) => {
      if (!p.to) return p.text;
      if (p.to.kind === "law") {
        const law = p.to.law;
        const bad = needsLook(law.state);
        return <a key={i} href={`#${lawHref(law.law_name, law.article)}`} className={`kb-link is-law${bad ? " is-bad" : ""}`} title={law.note} onClick={(e) => go(e, () => onLaw(law.target))}>{p.text}{bad && <span className="kb-flag">{LAW_STATE[law.state]}</span>}</a>;
      }
      if (p.to.kind === "case") return <span key={i} className="kb-case">{p.text}</span>;
      const label = p.to.label;
      const n = v.links.notes.find((x) => x.label === label);
      return n?.note_id ? (
        <a key={i} className="kb-link" href={`#/kb/${n.note_id}`}>{p.text}</a>
      ) : (
        <a key={i} className="kb-link is-missing" href="#/kb/new" title="还没有这一条，点一下就建" onClick={(e) => go(e, () => onMissing(label))}>{p.text}</a>
      );
    });
  const uri = (label: string, to: string): ReactNode | null => {
    const m = /^kwl:\/\/(matter|artifact)\/([A-Za-z0-9_-]{4,80})$/.exec(to);
    if (!m) return null;
    if (m[1] === "matter") return v.links.matters.find((x) => x.matter_id === m[2])?.title ? <a className="kb-link" href={`#/matter/${m[2]}`}>{label}</a> : <span className="kb-gone" title="这个事项你现在看不到，或者已经删除">{label}</span>;
    const a = v.links.artifacts.find((x) => x.artifact_version_id === m[2]);
    return a?.matter_id ? <a className="kb-link" href={`#${docHref(m[2]!, a.filename ?? label)}`}>{label}</a> : <span className="kb-gone" title="这份成果你现在看不到，或者已经删除">{label}</span>;
  };
  return v.note.body.trim() ? <Markdown text={v.note.body} links={{ text, uri }} /> : <p className="lk-hint">正文还空着。</p>;
}

function Law({ l, open, onToggle }: { l: LawRef; open: boolean; onToggle: () => void }) {
  const tone = lawTone(l.state);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <li ref={ref} className="kb-law">
      <button type="button" className="kb-row" aria-expanded={open} onClick={onToggle}>
        <span>{l.raw}</span>
        <span className={`kb-state is-${tone}`}>{LAW_STATE[l.state]}</span>
      </button>
      {open && (
        <div className="kb-law-text">
          <p className={tone === "bad" ? "lk-warn" : "lk-hint"}>{l.note}</p>
          {l.before && (
            <>
              <h4>你核对时的原文（{l.before.effective} 施行）</h4>
              <blockquote>{l.before.text}</blockquote>
            </>
          )}
          {l.text && (
            <>
              <h4>{l.before ? "现在的原文" : "原文"}（{l.effective} 施行）</h4>
              <blockquote>{l.text}</blockquote>
              <a className="btn-link" href={`#${lawHref(l.law_name, l.article)}`}>还有哪些知识引了它</a>
            </>
          )}
        </div>
      )}
    </li>
  );
}

const SUBMIT: Readonly<Record<string, string>> = { pending: "等批准", approved: "已批准，大家在用", rejected: "被退回", expired: "没人批准，已过期", retired: "已停用" };

export function KbRelated({ v, law, onLaw, onMissing, onChanged }: { v: NoteView; law: string | null; onLaw: (t: string | null) => void; onMissing: (title: string) => void; onChanged: (x: NoteView) => void }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => setErr(""), [v.note.id]);
  const connect = (from: string): void => {
    setBusy(from);
    setErr("");
    kbApi.connect(from, v.note.id).then(onChanged, (e) => setErr((e as Error).message)).finally(() => setBusy(""));
  };
  const missing = v.links.notes.filter((n) => !n.note_id);
  const notes = v.links.notes.filter((n) => n.note_id);
  const matters = v.links.matters.filter((m) => m.title);
  const arts = v.links.artifacts.filter((a) => a.matter_id);
  const s = v.source;
  const lost = v.links.matters.length - matters.length + v.links.artifacts.length - arts.length;
  return (
    <aside className="kb-side" aria-label="关联">
      {v.laws.length > 0 && (
        <section className="kb-side-sec">
          <h3>引的法条</h3>
          <ul className="kb-rows">{v.laws.map((l) => <Law key={l.target} l={l} open={law === l.target} onToggle={() => onLaw(law === l.target ? null : l.target)} />)}</ul>
        </section>
      )}
      <section className="kb-side-sec">
        <h3>提到它的地方{v.backlinks.length > 0 && <span className="lk-count">{v.backlinks.length}</span>}</h3>
        {v.backlinks.length === 0 ? (
          <p className="lk-hint">还没有。在别的条目里写 [[{v.note.title}]]，这里就会列出来。</p>
        ) : (
          <ul className="kb-rows">
            {v.backlinks.map((b) => (
              <li key={b.note_id}>
                <a className="kb-row" href={`#/kb/${b.note_id}`}>{b.title}</a>
                {b.text && <p className="lk-hint">{b.text}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {v.mentions.length > 0 && (
        <section className="kb-side-sec">
          <h3>写到了但没连上<span className="lk-count">{v.mentions.length}</span></h3>
          <ul className="kb-rows">
            {v.mentions.map((m) => (
              <li key={m.note_id}>
                <span className="kb-row"><a href={`#/kb/${m.note_id}`}>{m.title}</a><button type="button" className="btn-link" disabled={busy !== ""} onClick={() => connect(m.note_id)}>{busy === m.note_id ? "正在连…" : "连上"}</button></span>
                <p className="lk-hint">{m.text}</p>
              </li>
            ))}
          </ul>
          {err && <p className="lk-err" role="alert">{err}</p>}
        </section>
      )}
      {(notes.length > 0 || missing.length > 0 || matters.length > 0 || arts.length > 0 || v.links.cases.length > 0 || lost > 0) && (
        <section className="kb-side-sec">
          <h3>它连到</h3>
          <ul className="kb-rows">
            {notes.map((n) => <li key={n.note_id}><a className="kb-row" href={`#/kb/${n.note_id}`}>{n.title}</a></li>)}
            {missing.map((n) => <li key={n.label}><span className="kb-row"><span className="kb-gone">{n.label}</span><button type="button" className="btn-link" onClick={() => onMissing(n.label)}>还没有，新建</button></span></li>)}
            {matters.map((m) => <li key={m.matter_id}><a className="kb-row" href={`#/matter/${m.matter_id}`}><span>{m.title}</span><span className="lk-hint">事项</span></a></li>)}
            {arts.map((a) => <li key={a.artifact_version_id}><a className="kb-row" href={`#${docHref(a.artifact_version_id, a.filename)}`}><span>{a.filename}</span><span className="lk-hint">成果</span></a></li>)}
            {v.links.cases.map((c) => <li key={c.key}><span className="kb-row"><span>{c.label}</span><span className="lk-hint">案例，要自己核对</span></span></li>)}
          </ul>
          {lost > 0 && <p className="lk-hint">另有 {lost} 处连到的事项或成果现在看不到，或者已经删除。</p>}
        </section>
      )}
      <KbMiniGraph at={{ id: v.note.id }} title={v.note.title} nonce={v} />
      {s && (
        <section className="kb-side-sec">
          <h3>从哪里来</h3>
          <p className="kb-from">{sourceText(s)}</p>
          {!s.gone && <p className="lk-row-actions">
            {s.artifact_version_id && <a className="btn-link" href={`#${docHref(s.artifact_version_id, s.filename ?? "")}`}>看那一稿</a>}
            {s.run_id && s.matter_id && <a className="btn-link" href={`#/run/${s.run_id}/${s.matter_id}`}>看那次任务</a>}
            {!s.artifact_version_id && !s.run_id && s.matter_id && <a className="btn-link" href={`#/matter/${s.matter_id}`}>打开事项</a>}
          </p>}
        </section>
      )}
      {v.library && (
        <section className="kb-side-sec">
          <h3>从哪里来</h3>
          <p className="kb-from">{v.library.by}写的，〈{v.library.name}〉里批准过。</p>
          <button type="button" className="btn-link" onClick={() => nav(`/library/${v.library!.matter_id}`)}>看各版</button>
        </section>
      )}
      {v.submitted && (
        <section className="kb-side-sec">
          <h3>交给同事</h3>
          <p className="kb-from">〈{v.submitted.name}〉：{SUBMIT[v.submitted.status]}{v.submitted.changed ? "。你后来又改过，要给大家用新的写法，再交一次" : ""}。</p>
          <button type="button" className="btn-link" onClick={() => nav(`/library/${v.submitted!.matter_id}`)}>去看</button>
        </section>
      )}
      {v.uses.length > 0 && (
        <section className="kb-side-sec">
          <h3>用过它的任务<span className="lk-count">{v.uses.length}</span></h3>
          <ul className="kb-rows">{v.uses.slice(0, 10).map((u) => <li key={u.run_id}><a className="kb-row" href={`#/run/${u.run_id}/${u.matter_id}`}><span>{u.matter_title}</span><span className="lk-hint">{fmtDate(u.at)}</span></a></li>)}</ul>
        </section>
      )}
    </aside>
  );
}
