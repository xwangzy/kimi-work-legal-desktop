/**
 * 知识条目（V57 D-742～D-747）：左边找，中间看和写，右边是关联。
 * 自己写的只在这台电脑上；同事批准过的（知识库）在同一处找得到。搜索只在本机。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { nav } from "../App.tsx";
import { onKernelEvent } from "../api.ts";
import { lawArticle, type LawArticle } from "../api-home.ts";
import { exportNotes, importFolder, importPicked, kbApi, type ImportReport, type NoteHead, type NoteKind, type NoteList, type NoteView } from "../api-kb.ts";
import { libraryApi, type LibraryView } from "../api-learned.ts";
import { MenuButton, type MenuItem } from "../components/ArtifactRow.tsx";
import { BusyLabel, ListSkeleton, LoadError } from "../components/Loading.tsx";
import { Icon } from "../components/Icons.tsx";
import { EMPTY_FORM, formFields, KbForm, type FormValue } from "../components/KbForm.tsx";
import { KbGraphDialog } from "../components/KbGraph.tsx";
import { KbBody, KbRelated } from "../components/KbRelated.tsx";
import { KB_CHANGED, kbChanged, saveError, saveToKb } from "../components/KbSave.tsx";
import { KnowledgeTabs } from "../components/KnowledgeTabs.tsx";
import { Modal } from "../components/Modal.tsx";
import { Select } from "../components/Select.tsx";
import { useWorkspace } from "../components/WorkspaceSwitch.tsx";
import { ask } from "../lib/ask.ts";
import { keep, peek } from "../lib/carry-words.ts";
import { byLaw, lawHref } from "../lib/kb-href.ts";
import { checkWhy, importText, KIND_OPTIONS, KIND_TEXT, reachOptions, STATUS_TEXT } from "../lib/kb-page.ts";
import { fmtDate } from "../lib/labels.ts";
import { canSubmitTo, LIB_SCOPE } from "../lib/learned-page.ts";
import { bindSaver, reportUnsaved } from "../lib/unsaved-guard.ts";

export type KbAt = { id: string } | { law: string; article: number } | "new" | null;
const draftKey = (id: string): string => `kb:${id}`;
const formOf = (v: NoteView): FormValue => ({ title: v.note.title, aliases: v.note.aliases.join("、"), kind: v.note.kind, area: v.note.area, body: v.note.body, basis: v.note.basis, status: v.note.status, ...(v.note.reach ? { reach: v.note.reach } : {}) });
const same = (a: FormValue, b: FormValue): boolean => JSON.stringify(a) === JSON.stringify(b);

type Which = "" | "check" | "own" | "team" | "old";
const PAGE = 100;

export function KbPage({ at }: { at: KbAt }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"" | NoteKind>("");
  const [which, setWhich] = useState<Which>("");
  const [r, setR] = useState<NoteList | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState<ReactNode>(null);
  const [dialog, setDialog] = useState<"export" | { report: ImportReport } | null>(null);
  const [busy, setBusy] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const team = useWorkspace().kind !== "personal";
  const load = useCallback(
    (offset = 0, typed = false) => {
      const n = ++seq.current;
      kbApi
        .list({ ...(q.trim() ? { q: q.trim() } : {}), ...(kind ? { kind } : {}), ...(which === "check" ? { check: true } : which === "old" ? { status: "old" as const } : which ? { side: which } : {}), limit: PAGE, offset })
        .then((x) => {
          if (n !== seq.current) return;
          setR((was) => (offset > 0 && was ? { ...x, items: [...was.items, ...x.items] } : x));
          setErr("");
          // 只搜到一条就直接打开；正在写新的、改到一半的不动它
          if (typed && q.trim() && x.items.length + x.laws.length === 1 && !document.querySelector(".kb-form")) nav(x.items[0] ? `/kb/${x.items[0].id}` : lawHref(x.laws[0]!.law, x.laws[0]!.article));
        })
        .catch((e) => n === seq.current && setErr((e as Error).message));
    },
    [q, kind, which],
  );
  useEffect(() => {
    const t = setTimeout(() => load(0, true), q.trim() ? 150 : 0);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    const again = (): void => load();
    window.addEventListener(KB_CHANGED, again);
    const off = onKernelEvent((m) => m?.type === "sync.applied" && load());
    return () => {
      window.removeEventListener(KB_CHANGED, again);
      off();
    };
  }, [load]);

  const imported = (x: ImportReport | null | undefined): void => {
    if (!x) return;
    kbChanged();
    if (x.skipped.length + x.renamed.length > 0) setDialog({ report: x });
    else setMsg(importText(x));
  };
  const act = async (k: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(k);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const menu: MenuItem[] = [
    { label: "导入文件夹…", hint: ".md、.txt、.docx", onSelect: () => void act("import", async () => imported(await importFolder(fileRef.current))) },
    { label: "全部导出…", hint: "每条一个文件", onSelect: () => setDialog("export") },
  ];
  const create = (title = ""): void => {
    if (title) keep(draftKey("new"), { ...EMPTY_FORM, title });
    nav("/kb/new");
  };
  const empty = r !== null && r.total === 0 && r.laws.length === 0;
  const fresh = empty && !q.trim() && !kind && !which;
  // 只有一条时直接打开它，不让人再点一下
  const only = !at && r?.total === 1 && r.items.length === 1 && !q.trim() ? r.items[0]!.id : null;
  const cur = at && typeof at === "object" && "id" in at ? at.id : only;
  return (
    <main className="main kb-main">
      <header className="mc-head">
        <div className="mc-head-text">
          <h1 className="page-title">知识库</h1>
        </div>
        <div className="kb-head-acts">
          <MenuButton label="导入和导出" title="导入和导出" className="icon-btn" items={menu}><Icon.more /></MenuButton>
          <button type="button" className="btn-ghost btn-sm" onClick={() => create()}><Icon.plus /> 写一条</button>
        </div>
      </header>
      <KnowledgeTabs at="kb" />
      <input ref={fileRef} type="file" hidden multiple {...({ webkitdirectory: "" } as object)} onChange={(e) => {
        const f = e.target.files;
        if (f && f.length > 0) void act("import", async () => imported(await importPicked(f)));
        e.target.value = "";
      }} />
      {(msg || busy) && <p className="lk-msg kb-msg" role="status">{busy === "import" ? "正在导入…" : busy === "export" ? "正在导出…" : msg}{!busy && <button type="button" className="icon-btn" aria-label="关闭" onClick={() => setMsg(null)}><Icon.x /></button>}</p>}
      <div className={`kb-cols${at ? " has-one" : ""}`}>
        <section className="kb-list" aria-label="找知识">
          <label className="kb-search">
            <Icon.search />
            <input value={q} aria-label="搜知识和法条" placeholder="搜知识、法条" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") setQ("");
              if (e.key !== "Enter" || !r) return;
              if (r.items[0]) nav(`/kb/${r.items[0].id}`);
              else if (r.laws[0]) nav(lawHref(r.laws[0].law, r.laws[0].article));
            }} />
            {q && <button type="button" className="icon-btn" aria-label="清除" onClick={() => setQ("")}><Icon.x /></button>}
          </label>
          <div className="kb-filter">
            <Select aria-label="看哪些" value={which} onChange={(v) => setWhich(v as Which)} options={[{ value: "", label: "在用的" }, { value: "check", label: `要重新核对${r && r.check > 0 ? ` ${r.check}` : ""}` }, { value: "own", label: "我写的" }, ...(team || (r?.libraries.length ?? 0) > 0 ? [{ value: "team", label: "团队与本所的" }] : []), { value: "old", label: "不再用的" }]} />
            <Select aria-label="类别" value={kind} onChange={(v) => setKind(v as "" | NoteKind)} options={[{ value: "", label: "各类别" }, ...KIND_OPTIONS]} />
          </div>
          {err ? (
            <LoadError what="知识条目" message={err} onRetry={() => load()} />
          ) : !r ? (
            <ListSkeleton rows={6} label="正在读取" />
          ) : (
            <div className="kb-items">
              {r.items.map((n) => <Head key={n.id} n={n} on={cur === n.id} kept={!!peek(draftKey(n.id))} />)}
              {r.items.length < r.total && <button type="button" className="btn-link kb-next" onClick={() => load(r.items.length)}>再看 {Math.min(PAGE, r.total - r.items.length)} 条</button>}
              {r.items.length === 0 && !fresh && <p className="lk-hint kb-none">{q.trim() ? `没有写过“${q.trim()}”。` : "没有这样的条目。"}{q.trim() && <button type="button" className="btn-link" onClick={() => create(q.trim())}>写一条</button>}</p>}
              {r.laws.length > 0 && (
                <>
                  <h2 className="kb-group">法条</h2>
                  {byLaw(r.laws).map((g) => (
                    <section key={g.law} aria-label={`《${g.law}》`}>
                      <h3 className="kb-law-name">《{g.law}》</h3>
                      {g.rows.map((l) => {
                        const on = !!at && typeof at === "object" && "law" in at && at.law === l.law && at.article === l.article;
                        return (
                          <button key={l.name} type="button" className={`kb-item${on ? " on" : ""}`} aria-current={on ? "true" : undefined} onClick={() => nav(lawHref(l.law, l.article))}>
                            <span className="kb-item-title">{l.no}</span>
                            <span className="kb-item-text">{l.snippet}</span>
                          </button>
                        );
                      })}
                    </section>
                  ))}
                </>
              )}
            </div>
          )}
        </section>
        <div className="kb-view">
          {at === "new" ? (
            <NewNote key="new" onSaved={(v) => { kbChanged(); nav(`/kb/${v.note.id}`); }} />
          ) : at && "law" in at ? (
            <LawView key={`${at.law}${at.article}`} law={at.law} article={at.article} />
          ) : at ? (
            <OneNote key={at.id} id={at.id} onMissing={create} onMsg={setMsg} team={team} />
          ) : fresh ? (
            <div className="kb-welcome">
              <h2>把办案里管用的留下来</h2>
              <p>一条写一件事：一个问题怎么判断、一类条款怎么写、一个法院怎么处理。写到“《民法典》第五百八十五条”会自动连到法规库，条文变了会提醒你重新核对。</p>
              <p>开始任务前，和这次有关的几条会列出来，由你决定带不带。</p>
              <p className="lk-row-actions">
                <button type="button" className="btn-primary btn-sm" onClick={() => create()}>写第一条</button>
                <button type="button" className="btn-ghost btn-sm" onClick={menu[0]!.onSelect}>导入文件夹</button>
              </p>
              <p className="lk-hint">成果、材料、问答的回答旁边都有“存进知识库”。条目存在这台电脑上；你勾进任务的，会随任务发给 AI（姓名等先换成代号）。交给团队要由你提交、同事批准。</p>
            </div>
          ) : only ? (
            <OneNote key={only} id={only} onMissing={create} onMsg={setMsg} team={team} />
          ) : (
            <p className="kb-pick lk-hint">从左边选一条看。</p>
          )}
        </div>
      </div>
      {dialog === "export" && <ExportDialog onClose={() => setDialog(null)} onDone={(t) => { setDialog(null); setMsg(t); }} />}
      {dialog && typeof dialog === "object" && (
        <Modal title="导入结果" onClose={() => setDialog(null)}>
          <p>{importText(dialog.report)}</p>
          {dialog.report.skipped.length > 0 && <><h4>没有导的</h4><ul className="lk-rows kb-report">{dialog.report.skipped.map((s) => <li key={s.path}>{s.path}<span className="lk-hint"> {s.why}</span></li>)}</ul></>}
          {dialog.report.renamed.length > 0 && <><h4>重名、换了标题的</h4><ul className="lk-rows kb-report">{dialog.report.renamed.map((s) => <li key={s.path}>{s.path}<span className="lk-hint"> 存成〈{s.title}〉</span></li>)}</ul></>}
          <div className="modal-actions"><button type="button" className="btn-primary" onClick={() => setDialog(null)}>知道了</button></div>
        </Modal>
      )}
    </main>
  );
}

function Head({ n, on, kept }: { n: NoteHead; on: boolean; kept: boolean }) {
  return (
    <button type="button" className={`kb-item${on ? " on" : ""}`} aria-current={on ? "true" : undefined} onClick={() => nav(`/kb/${n.id}`)}>
      <span className="kb-item-title">{n.title}</span>
      {n.snippet && <span className="kb-item-text">{n.snippet}</span>}
      <span className="kb-item-meta">
        {[KIND_TEXT[n.kind], n.area, n.library ? `〈${n.library}〉` : "", fmtDate(n.updated_at)].filter(Boolean).join(" · ")}
        {kept && <span className="kb-warn">没存</span>}
        {n.check && <span className="kb-warn">要重新核对</span>}
        {n.status === "old" && <span>不再用</span>}
      </span>
    </button>
  );
}

/** 编辑中的字：离开这一页也留着（只在内存里），回来接着写；关窗口前会提醒。 */
function useDraft(key: string, base: FormValue): { v: FormValue; set: (x: FormValue) => void; restored: boolean; drop: () => void; dirty: boolean } {
  const [restored] = useState(() => peek<FormValue>(key) !== null);
  const [v, setV] = useState<FormValue>(() => peek<FormValue>(key) ?? base);
  const dirty = !same(v, base);
  useEffect(() => {
    reportUnsaved(dirty ? 1 : 0);
    return () => reportUnsaved(0);
  }, [dirty]);
  return { v, restored, dirty, drop: () => keep(key, null), set: (x) => { setV(x); keep(key, same(x, base) ? null : x); } };
}

function NewNote({ onSaved }: { onSaved: (v: NoteView) => void }) {
  const d = useDraft(draftKey("new"), EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ReactNode>(null);
  const save = async (): Promise<number> => {
    setBusy(true);
    setErr(null);
    try {
      const r = await kbApi.save(formFields(d.v));
      d.drop();
      onSaved(r);
      return 0;
    } catch (e) {
      setErr(saveError(e, (id) => nav(`/kb/${id}`)));
      return 1;
    } finally {
      setBusy(false);
    }
  };
  const run = useRef(save);
  run.current = save;
  useEffect(() => bindSaver(() => run.current()), []);
  // Esc 退出；写了一半的留在草稿里，下次点“写一条”接着写
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !document.querySelector("[role=dialog], [role=listbox]")) nav("/kb");
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  return (
    <article className="kb-doc">
      <KbForm value={d.v} onChange={d.set} busy={busy} err={err} onSave={() => void save()} onCancel={() => { d.drop(); nav("/kb"); }} />
    </article>
  );
}

function EditNote({ v, onDone, onCancel }: { v: NoteView; onDone: (x: NoteView & { relinked: number }) => void; onCancel: () => void }) {
  const d = useDraft(draftKey(v.note.id), formOf(v));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ReactNode>(null);
  const save = async (): Promise<number> => {
    if (!d.dirty) return d.drop(), onCancel(), 0;
    setBusy(true);
    setErr(null);
    try {
      const r = await kbApi.save({ note_id: v.note.id, rev: v.note.rev!, ...formFields(d.v) });
      d.drop();
      onDone(r);
      return 0;
    } catch (e) {
      setErr(saveError(e, (id) => nav(`/kb/${id}`)));
      return 1;
    } finally {
      setBusy(false);
    }
  };
  const run = useRef(save);
  run.current = save;
  useEffect(() => bindSaver(() => run.current()), []);
  const cancel = async (): Promise<void> => {
    if (d.dirty && !(await ask({ title: "不保存这次的改动？", body: "改动会丢掉，条目回到上次保存的样子。", yes: "不保存", no: "接着写" }))) return;
    d.drop();
    onCancel();
  };
  const renamed = d.v.title.trim() !== v.note.title;
  return <KbForm value={d.v} onChange={d.set} from={v.source ?? null} noteId={v.note.id} busy={busy} err={err} onSave={() => void save()} onCancel={() => void cancel()} {...(renamed ? { renames: v.backlinks.length } : {})} {...(d.restored ? { note: "上次写了没存的还在，接着改就行。" } : {})} />;
}

function OneNote({ id, team, onMissing, onMsg }: { id: string; team: boolean; onMissing: (title: string) => void; onMsg: (t: ReactNode) => void }) {
  const [v, setV] = useState<NoteView | null>(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(() => peek(draftKey(id)) !== null);
  const [law, setLaw] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"graph" | "submit" | null>(null);
  const load = useCallback(() => {
    kbApi.get(id).then((x) => { setV(x); setErr(""); }, (e) => setErr((e as Error).message));
  }, [id]);
  useEffect(load, [load]);
  // 对话框里存了别的条目、同事的批准同步过来：反链与状态跟着变。正在改的时候不动
  const editing = useRef(edit);
  editing.current = edit;
  useEffect(() => {
    const again = (): void => void (!editing.current && load());
    window.addEventListener(KB_CHANGED, again);
    const off = onKernelEvent((m) => m?.type === "sync.applied" && again());
    return () => {
      window.removeEventListener(KB_CHANGED, again);
      off();
    };
  }, [load]);
  if (err) return <LoadError what="这一条" message={err} onRetry={load} />;
  if (!v) return <ListSkeleton rows={6} label="正在打开" />;
  const n = v.note;
  const own = n.side === "own";
  const changed = (x: NoteView): void => {
    setV(x);
    kbChanged();
  };
  const mark = (s: "active" | "doubt" | "old", text: string): void => void kbApi.mark(n.id, s).then((x) => { changed(x); onMsg(text); }, (e) => onMsg((e as Error).message));
  const remove = async (): Promise<void> => {
    const k = v.backlinks.length;
    if (!(await ask({ title: `删除〈${n.title}〉？`, body: `删了找不回来。${k > 0 ? `有 ${k} 条连着它，那几处会变成“还没有这一条”。` : ""}以后不想用、又想留着的，可以标成“不再用”。${v.submitted && v.submitted.status === "approved" ? "同事在用的那一份不受影响。" : ""}`, yes: "删除", no: "取消" }))) return;
    try {
      await kbApi.remove(n.id);
      kbChanged();
      onMsg(`删掉了〈${n.title}〉。`);
      nav("/kb");
    } catch (e) {
      onMsg((e as Error).message);
    }
  };
  const why = checkWhy(v);
  const items: MenuItem[] = own
    ? [
        { label: "看关系图", onSelect: () => setDialog("graph") },
        ...(team ? [{ label: v.submitted ? "再交一次给同事…" : "交给团队或本所…", onSelect: () => setDialog("submit") }] : []),
        ...(n.status === "active" ? [{ label: "标成待核对", onSelect: () => mark("doubt", "标成待核对了。") }] : []),
        n.status === "old" ? { label: "重新用起来", onSelect: () => mark("active", "重新用起来了，核对日期改为今天。") } : { label: "不再用", hint: "还能搜到，不再列出", onSelect: () => mark("old", "以后不再列出来，搜得到。") },
        { label: "删除…", onSelect: () => void remove() },
      ]
    : [
        { label: "看关系图", onSelect: () => setDialog("graph") },
        v.library?.mine ? { label: "改自己那份", hint: "改完要再交一次", onSelect: () => nav(`/kb/${v.library!.mine}`) } : { label: "存一份自己的…", hint: "改了只影响你自己", onSelect: () => saveToKb({ source: { library_entry: n.id }, title: `${n.title}（我的）`, body: n.body }) },
      ];
  if (edit && own) return <div className="kb-one is-edit"><article className="kb-doc"><EditNote v={v} onCancel={() => setEdit(false)} onDone={(x) => { setEdit(false); changed(x); if (x.relinked > 0) onMsg(`存好了，${x.relinked} 条里写着旧标题的链接一起改了。`); }} /></article></div>;
  const reach = own && n.reach ? reachOptions(v.source?.client ?? null, !!v.source && (v.source.matter_id !== null || v.source.gone)).find((o) => o.value === n.reach)?.label : "";
  return (
    <div className="kb-one">
      <article className="kb-doc">
        <header className="kb-doc-head">
          <h2>{n.title}</h2>
          <div className="kb-doc-acts">
            {own && n.status !== "old" && (why || v.source?.file_day) && <button type="button" className="btn-ghost btn-sm" onClick={() => mark("active", "核过了，核对日期改为今天。")}>核过了</button>}
            {own && <button type="button" className="btn-ghost btn-sm" onClick={() => setEdit(true)}>编辑</button>}
            <MenuButton label="更多" className="icon-btn" items={items}><Icon.more /></MenuButton>
          </div>
        </header>
        <p className="lk-meta">{[KIND_TEXT[n.kind], n.area, v.library ? `〈${v.library.name}〉共用` : "", n.status === "active" ? (v.source?.file_day ? `文件日期 ${fmtDate(n.checked_on)}，还没核对` : `${fmtDate(n.checked_on)} 核对过`) : STATUS_TEXT[n.status], reach, n.aliases.length > 0 ? `又叫 ${n.aliases.join("、")}` : ""].filter(Boolean).join(" · ")}</p>
        {why && <p className="kb-check" role="note">{why}</p>}
        <KbBody v={v} onLaw={setLaw} onMissing={onMissing} />
        {n.basis && <p className="kb-basis"><span className="lk-k">依据</span>{n.basis}</p>}
      </article>
      <KbRelated v={v} law={law} onLaw={setLaw} onMissing={onMissing} onChanged={changed} />
      {dialog === "graph" && <KbGraphDialog at={{ id: n.id }} title={n.title} onClose={() => setDialog(null)} />}
      {dialog === "submit" && <SubmitNote v={v} onClose={() => setDialog(null)} onDone={(x, name) => { setDialog(null); changed(x); window.dispatchEvent(new Event("kwl:library")); onMsg(`交到〈${name}〉了，等同事批准。批准之前只有你自己在用。`); }} />}
    </div>
  );
}

/** 交给团队或本所：走知识库的批准，批准之后大家能找到、能带进任务。 */
function SubmitNote({ v, onClose, onDone }: { v: NoteView; onClose: () => void; onDone: (x: NoteView, name: string) => void }) {
  const [libs, setLibs] = useState<LibraryView[] | null>(null);
  const [lib, setLib] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = (): void => {
    setErr("");
    libraryApi.list().then(
      (r) => {
        const ok = r.libraries.filter(canSubmitTo);
        setLibs(ok);
        setLib(ok.find((l) => l.matter_id === v.submitted?.matter_id)?.matter_id ?? ok[0]?.matter_id ?? "");
      },
      (e) => setErr((e as Error).message),
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);
  const mine = v.links.notes.filter((x) => x.note_id).length;
  const cur = libs?.find((l) => l.matter_id === lib);
  const send = (): void => {
    if (!cur) return;
    setBusy(true);
    setErr("");
    kbApi.submit(v.note.id, cur.matter_id, note.trim()).then((x) => onDone(x, cur.name), (e) => { setErr((e as Error).message); setBusy(false); });
  };
  return (
    <Modal title="交给团队或本所" onClose={() => !busy && onClose()}>
      <div className="lk-form">
        {!libs ? (
          err ? <LoadError what="知识库" message={err} onRetry={load} /> : <ListSkeleton rows={2} label="正在读取知识库" />
        ) : libs.length === 0 ? (
          <>
            <p>你还没有能提交的知识库。先建一个，或请同事把你加进去。</p>
            <div className="modal-actions"><button type="button" className="btn-primary" onClick={() => { onClose(); nav("/library"); }}>去看知识库</button></div>
          </>
        ) : (
          <>
            <p className="lk-quote">{v.note.title}</p>
            <div className="field">
              <span>交到哪里</span>
              <Select aria-label="交到哪里" value={lib} options={libs.map((l) => ({ value: l.matter_id, label: `${l.name}（${LIB_SCOPE[l.scope]}）` }))} onChange={setLib} />
            </div>
            <label className="field">
              <span>给批准人的话（可不写）</span>
              <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <p className="lk-hint">另一位批准人批准后，名单里的人能找到它、能带进任务。交出去之前会查有没有当事人和号码。{mine > 0 ? `里面连着你自己的 ${mine} 条，同事打不开那几条。` : ""}</p>
            {err && <p className="lk-err" role="alert">{err}</p>}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
              <button type="button" className="btn-primary" disabled={busy || !cur} aria-busy={busy} onClick={send}><BusyLabel busy={busy} busyText="正在提交…">提交</BusyLabel></button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** 一条法条：现行原文，和引了它的知识。 */
function LawView({ law, article }: { law: string; article: number }) {
  const [a, setA] = useState<LawArticle | null>(null);
  const [err, setErr] = useState("");
  const [by, setBy] = useState<NoteHead[]>([]);
  const name = `《${law.replace(/^中华人民共和国/, "")}》第${article}条`;
  const load = useCallback(() => {
    setErr("");
    lawArticle(law, String(article)).then(setA, (e) => setErr((e as Error).message));
    kbApi.list({ q: name, laws: false, limit: 20 }).then((r) => setBy(r.items), () => setBy([]));
  }, [law, article, name]);
  useEffect(() => {
    load();
    window.addEventListener(KB_CHANGED, load);
    return () => window.removeEventListener(KB_CHANGED, load);
  }, [load]);
  if (err) return <LoadError what="法条" message={err} onRetry={load} />;
  if (!a) return <ListSkeleton rows={4} label="正在查法条" />;
  return (
    <div className="kb-one">
      <article className="kb-doc">
        <header className="kb-doc-head">
          <h2>{name}</h2>
          <div className="kb-doc-acts"><button type="button" className="btn-ghost btn-sm" onClick={() => saveToKb({ source: { law, article } })}>写一条相关的知识</button></div>
        </header>
        {a.found ? (
          <>
            <p className="lk-meta">{a.effective} 起施行 · 本机法规库原文{a.superseded ? ` · ${a.superseded} 起换新版` : ""}{a.reliability === "demo_seed" ? " · 演示数据，不能引用" : ""}</p>
            <blockquote className="kb-law-full">{a.text}</blockquote>
            {a.sub_articles?.map((x) => <blockquote key={x.article} className="kb-law-full"><b>{x.article}</b> {x.text}</blockquote>)}
          </>
        ) : (
          <p className="lk-hint">{a.deleted ? "这一条已经被修正案删去。" : "本机法规库里没有这一条。"}</p>
        )}
      </article>
      <aside className="kb-side" aria-label="关联">
        <section className="kb-side-sec">
          <h3>引了它的知识</h3>
          {by.length === 0 ? <p className="lk-hint">还没有。</p> : <ul className="kb-rows">{by.map((n) => <li key={n.id}><a className="kb-row" href={`#/kb/${n.id}`}>{n.title}</a></li>)}</ul>}
        </section>
      </aside>
    </div>
  );
}

function ExportDialog({ onClose, onDone }: { onClose: () => void; onDone: (t: string) => void }) {
  const [limited, setLimited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = (): void => {
    setBusy(true);
    setErr("");
    exportNotes(limited).then(
      (r) => (r ? onDone(`导出了 ${r.count} 条：${r.filename}。${r.left > 0 ? `另有 ${r.left} 条带案情的没有导出。` : ""}${r.removed ? `有 ${r.removed} 条来自负责人已把你移出的事项，不能导出。` : ""}`) : setBusy(false)),
      (e) => {
        setErr((e as Error).message);
        setBusy(false);
      },
    );
  };
  return (
    <Modal title="全部导出" onClose={() => !busy && onClose()}>
      <div className="lk-form">
        <p>导出你自己写的条目：一个压缩包，每条一个 .md 文件，双链照写，Obsidian 等软件能直接打开，也能再导回来。</p>
        <label className="lk-check"><input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} /><span>连同只能用在某个客户、某个事项的条目<small className="lk-hint kb-block">里面可能有当事人名字。导出的文件没有加密，请自己保管好。</small></span></label>
        {err && <p className="lk-err" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="btn-primary" disabled={busy} aria-busy={busy} onClick={go}><BusyLabel busy={busy} busyText="正在导出…">导出</BusyLabel></button>
        </div>
      </div>
    </Modal>
  );
}
