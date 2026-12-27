/**
 * 数据库（V57 D-692）：律师自己直接查企业、法条、案号、类案，不经任务、不用 AI，约二十秒出结果。
 * 法条先查这台电脑上的法规库（不联网、不花钱），库里没有的再去华宇元典。查过的都记在事项里，助手办任务时直接用。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { COMPANY_CHECK_IDS, type CompanyCheck } from "@zr-legal/research-contract";
import { nav } from "../App.tsx";
import { api, onKernelEvent, type Matter, type ProdbStatus } from "../api.ts";
import { lawArticle, type LawArticle } from "../api-home.ts";
import { kbApi } from "../api-kb.ts";
import { research, type AskJob, type AskQuote, type RecentAsk } from "../api-research.ts";
import { BasisDialog } from "../components/BasisDialog.tsx";
import { DbMark, type PlatformDbState } from "../components/ProDatabases.tsx";
import { FilterChips } from "../components/FilterChips.tsx";
import { Icon } from "../components/Icons.tsx";
import { MatterPick } from "../components/MatterMenu.tsx";
import { LawText, ResearchSections } from "../components/ResearchResult.tsx";
import { fmtWhen, RESEARCH_SOURCE_LABEL } from "../lib/labels.ts";
import { ASK_KINDS, buildAsk, CHECK_GROUPS, CHECK_SETS, checkLabel, kindOf, parseLawRefs, type AskKind } from "../lib/research-ask.ts";
import { sourceRows } from "../lib/sources.ts";
import "../styles-motion.css";
import "../styles-prodb.css";
import "../styles-databases.css";

const HINT: Record<AskKind, string> = {
  company: "企业全称或统一社会信用代码，一行一家，一次最多 3 家",
  law: "民法典第585条、第586条\n也可以写一件事：违约金过高",
  case: "写争议的法律问题，一行一个，如：买卖合同 约定的质量异议期过短",
  caseno: "（2023）最高法民终1号，一行一个，一次最多 10 个",
};
const SOURCE: Record<AskKind, "tianyancha" | "yuandian_law"> = { company: "tianyancha", law: "yuandian_law", case: "yuandian_law", caseno: "yuandian_law" };
const LAST_MATTER_KEY = "kwl.databases.matter";
const busyJob = (j: { status: string } | null): boolean => j?.status === "queued" || j?.status === "running";
const usable = (a: LawArticle): boolean => a.found && a.reliability !== "demo_seed" && !!a.text;

export function DatabasesPage({ matterId, jobId }: { matterId?: string; jobId?: string }) {
  const [kind, setKind] = useState<AskKind>("company");
  const [texts, setTexts] = useState<Record<AskKind, string>>({ company: "", law: "", case: "", caseno: "" });
  const [setId, setSetId] = useState(CHECK_SETS[0]!.id);
  const [checks, setChecks] = useState<CompanyCheck[]>([...CHECK_SETS[0]!.checks]);
  const [pick, setPick] = useState(false);
  const [matters, setMatters] = useState<Matter[]>([]);
  const [mid, setMid] = useState(matterId ?? "");
  const [platform, setPlatform] = useState<PlatformDbState>({ state: "loading" });
  const [mine, setMine] = useState<ProdbStatus[]>([]);
  const [recent, setRecent] = useState<RecentAsk[]>([]);
  const [local, setLocal] = useState<{ ref: string; hit: LawArticle | null }[]>([]);
  const [quote, setQuote] = useState<AskQuote | null>(null);
  const [job, setJob] = useState<AskJob | null>(null);
  const [shownLocal, setShownLocal] = useState<LawArticle[]>([]);
  /** 一起问的几条里，本机没有、也没去外面查的 */
  const [notFound, setNotFound] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  /** 打完字马上回车：这几条还没在本机认完，先记着，认完就查 */
  const [waiting, setWaiting] = useState(false);
  const [err, setErr] = useState("");
  const [authz, setAuthz] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  /** 从“最近查过”点开的；已经拿去查过的几句 */
  const fromList = useRef(false);
  const asked = useRef(new Set<string>());
  // 进来就能打字；手指操作的不弹键盘
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) box.current?.focus({ preventScroll: true });
  }, []);
  const text = texts[kind];
  // 结果是哪次问的：之后又改了输入，旧结果变淡，不让人当成新查出来的
  const [ran, setRan] = useState("");
  const now = useRef(text);
  now.current = text;
  const touched = useRef(false);

  const loadRecent = useCallback(() => research.recent().then((r) => setRecent(r.jobs)).catch(() => {}), []);
  useEffect(() => {
    api.listMatters().then((r) => {
      const open = r.matters.filter((m) => !(m as { archived_at?: string | null }).archived_at);
      setMatters(open);
      const last = localStorage.getItem(LAST_MATTER_KEY);
      setMid((v) => v || (open.some((m) => m.matter_id === last) ? last! : open.length === 1 ? open[0]!.matter_id : ""));
    }).catch(() => {});
    api.quotaStatus().then((q) => setPlatform(q.mode === "control_plane" ? (q.research ? { state: "ready", sources: q.research.sources } : { state: "unreachable" }) : { state: "local" })).catch(() => setPlatform({ state: "unreachable" }));
    api.prodbStatus().then((r) => setMine(r.items)).catch(() => {});
    void loadRecent();
    return onKernelEvent((m) => m?.type === "research.changed" && void loadRecent());
  }, [loadRecent]);

  // 打开某一次查询：地址里带着，刷新、返回都还在
  const openId = matterId && jobId ? `${matterId}/${jobId}` : "";
  useEffect(() => {
    if (!matterId || !jobId) return setJob(null);
    const listed = fromList.current;
    fromList.current = false;
    setRan(listed ? "" : now.current);
    if (!listed) asked.current.add(now.current);
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const load = () =>
      research.get(matterId, jobId).then(
        (j) => {
          if (!live) return;
          setJob(j);
          if (first) {
            const k = kindOf(j.request);
            setKind(k);
            // 从“最近查过”打开的：那一栏里留着的是已经查过的另一句，清掉；没查过的照留，由下面那句话说明
            if (listed) setTexts((t) => (asked.current.has(t[k]) ? { ...t, [k]: "" } : t));
          }
          first = false;
          if (busyJob(j)) timer = setTimeout(load, 1500);
          else void loadRecent();
        },
        (e) => live && setErr((e as Error).message),
      );
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [openId, matterId, jobId, loadRecent]);

  const matter = matters.find((m) => m.matter_id === mid) ?? null;
  const needBasis = !!matter && !!matter.basis_state && matter.basis_state !== "valid";
  const purpose = CHECK_SETS.find((c) => c.id === setId)?.purpose ?? "due_diligence";
  const built = useMemo(() => buildAsk({ kind, text, checks, purpose }), [kind, text, checks, purpose]);
  const refs = useMemo(() => (kind === "law" ? parseLawRefs(text).refs : []), [kind, text]);
  // 没写是哪部法的第几条，写的是一件事（“违约金过高”）：按内容在本机法规库里找，和 ⌘K 同一套
  const byWords = kind === "law" && text.trim() !== "" && refs.length === 0;

  // 停笔片刻：法条先在本机法规库里找一遍，剩下的再问要花多少
  useEffect(() => {
    touched.current ||= text !== "";
    setErr("");
    setQuote(null);
    if (!built.request) return setLocal([]);
    let live = true;
    const t = setTimeout(() => {
      void (async () => {
        const got = await Promise.all(refs.map((r) => lawArticle(r.law, r.article).then((a) => ({ ref: `${r.law}|${r.article}`, hit: usable(a) ? a : null }), () => ({ ref: `${r.law}|${r.article}`, hit: null }))));
        if (!live) return;
        setLocal(got);
        const left = refs.filter((r) => !got.find((g) => g.ref === `${r.law}|${r.article}`)?.hit);
        if (kind === "law" && left.length === 0) return;
        const q = await research.quote(kind === "law" ? { ...built.request, articles: left } : built.request).catch(() => null);
        if (live) setQuote(q);
      })();
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [built, refs, kind]);

  const hits = local.filter((x) => x.hit);
  const left = refs.filter((r) => !hits.some((h) => h.ref === `${r.law}|${r.article}`));
  const offlineOnly = kind === "law" && refs.length > 0 && local.length === refs.length && left.length === 0;
  const source = SOURCE[kind];
  const opened = platform.state === "ready" && platform.sources.includes(source);
  const blocked = offlineOnly || (kind === "law" && refs.length === 0) || platform.state === "loading" || opened ? null : platform.state === "local" ? `这台电脑没有接入${RESEARCH_SOURCE_LABEL[source]}` : platform.state === "unreachable" ? "云端暂时连不上" : `本所还没有开通${RESEARCH_SOURCE_LABEL[source]}`;

  // 企业信息没开通时一进来就停在查不了的那页没有用：还没动手的，先落在本机就能查的法条
  useEffect(() => {
    const ready = platform.state === "ready" ? platform.sources.includes("tianyancha") : platform.state === "loading";
    if (!ready && !openId && !touched.current) setKind((k) => (k === "company" ? "law" : k));
  }, [platform, openId]);

  const send = async (m: Matter, request: Record<string, unknown>, localNow: LawArticle[] = []) => {
    setSending(true);
    try {
      const j = await research.ask(m.matter_id, request);
      setShownLocal(localNow);
      setRan(text);
      localStorage.setItem(LAST_MATTER_KEY, m.matter_id);
      setJob(null);
      nav(`/databases/${m.matter_id}/${j.job_id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const findByWords = async () => {
    setErr("");
    setSending(true);
    try {
      const { laws } = await kbApi.list({ q: text.trim(), limit: 1 });
      const got = (await Promise.all(laws.map((l) => lawArticle(l.law, String(l.article))))).filter(usable);
      if (openId) nav("/databases");
      setShownLocal(got);
      setRan(text);
      if (got.length === 0) setErr("本机法规库里没有找到写这件事的法条。写上是哪部法的第几条，可以去华宇元典查。");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const looked = kind !== "law" || refs.every((r) => local.some((x) => x.ref === `${r.law}|${r.article}`));
  const run = async (m: Matter | null = matter) => {
    if (byWords && !sending) return findByWords();
    if (!built.request || sending) return;
    if (!looked) return setWaiting(true);
    const localNow = kind === "law" ? hits.map((h) => h.hit!) : [];
    setErr("");
    setNotFound([]);
    if (offlineOnly || (blocked && localNow.length > 0)) {
      setShownLocal(localNow);
      setNotFound(left.map((r) => `《${r.law}》${r.article}`));
      setRan(text);
      return nav("/databases");
    }
    if (blocked) return;
    if (!m) return setErr("先选记到哪个事项：查到的要留在案卷里，以后好核对");
    if (m.basis_state && m.basis_state !== "valid") return setAuthz(true);
    return send(m, kind === "law" ? { ...built.request, articles: left } : built.request, localNow);
  };

  useEffect(() => {
    if (!waiting || !looked) return;
    setWaiting(false);
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, looked]);

  // 写的条文本机都没有、又没接入华宇元典：先说清这几条本机没有，不只丢一句“没有接入”
  const missed = kind === "law" && refs.length > 0 && local.length === refs.length && hits.length === 0 ? `本机法规库里没有${left.length === 1 ? `《${left[0]!.law}》${left[0]!.article}` : `这 ${left.length} 条`}，核对一下条号` : "";
  const line = built.need ?? (kind === "law" && local.length > 0 ? [hits.length > 0 ? `${hits.length} 条本机法规库就有，不联网` : "", quote?.cost ? `${hits.length > 0 ? `另 ${left.length} 条查` : ""}${quote.cost}` : ""].filter(Boolean).join("；") : quote?.ok === false ? quote.message : quote?.cost) ?? "";
  const running = busyJob(job);
  const stale = text.trim() !== "" && text !== ran;
  const showResult = job || shownLocal.length > 0;
  const jobMatter = matters.find((m) => m.matter_id === matterId)?.title;

  return (
    <main className="main">
      <div className="main-wide db-page">
        <header className="tk-head">
          <h1 className="page-title">数据库</h1>
        </header>
        <div className="tabs-line" role="tablist" aria-label="查什么">
          {ASK_KINDS.map((k) => (
            <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} className={`tab${kind === k.id ? " active" : ""}`} onClick={() => {
              if (k.id !== kind) {
                setShownLocal([]);
                setNotFound([]);
                setErr("");
                if (openId) nav("/databases");
              }
              setKind(k.id);
              box.current?.focus();
            }}>
              {k.label}
            </button>
          ))}
        </div>

        <form className="db-ask" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <textarea
            ref={box}
            value={text}
            rows={2}
            aria-label={ASK_KINDS.find((k) => k.id === kind)!.label}
            placeholder={HINT[kind]}
            onChange={(e) => {
              setWaiting(false);
              setTexts({ ...texts, [kind]: e.target.value });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void run(); }
            }}
          />
          {kind === "company" && (
            <div className="db-sets">
              <FilterChips label="查什么" items={CHECK_SETS.map((c) => ({ key: c.id, label: c.label, hint: c.why }))} value={setId} onChange={(id) => { setSetId(id); setChecks([...CHECK_SETS.find((c) => c.id === id)!.checks]); }} />
              <button type="button" className="btn-link db-pick" aria-expanded={pick} onClick={() => setPick(!pick)}>
                {checks.length} 项{pick ? "，收起" : "，改"}
              </button>
              <p className="db-why">{CHECK_SETS.find((c) => c.id === setId)?.why}</p>
              {pick && (
                <div className="db-checks">
                  {CHECK_GROUPS.map((g) => (
                    <div key={g.label}>
                      <span>{g.label}</span>
                      {g.checks.map((c) => (
                        <label key={c} className="db-check">
                          <input type="checkbox" checked={checks.includes(c)} onChange={(e) => setChecks(COMPANY_CHECK_IDS.filter((x) => (x === c ? e.target.checked : checks.includes(x))))} />
                          {checkLabel(c)}
                        </label>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="db-ask-foot">
            <MatterPick label="记到哪个事项" matters={matters} chosen={mid} onPick={setMid} />
            <span className={`db-line${built.need && !byWords ? " is-need" : ""}`} role="status">{byWords ? "按内容在本机法规库里找，不联网" : blocked && !built.need ? `${missed ? `${missed}；` : ""}${blocked}${hits.length > 0 ? `；${hits.length} 条本机法规库就有` : ""}` : line}</span>
            <button type="submit" className="db-go" aria-label="查询" title="查询（⏎，换行用 ⇧⏎）" disabled={sending || (!byWords && (!built.request || (!!blocked && hits.length === 0)))} aria-busy={sending || waiting}>
              {Icon.send()}
            </button>
          </div>
        </form>
        {err && <div className="banner banner-red db-err" role="alert">{err}</div>}
        {needBasis && !offlineOnly && text && !blocked && (
          <p className="db-note">
            《{matter!.title}》还没有记录客户授权，企业名称不能发出去。<button type="button" className="btn-link" onClick={() => setAuthz(true)}>记录客户授权</button>
          </p>
        )}
        {authz && matter && (
          <BasisDialog
            matter={matter}
            basis={matter.basis ?? { engagement: "pending", personal_info: "pending", sensitive: "pending", subprocessor: "pending" }}
            endpoint={matter.model_endpoint}
            onClose={() => setAuthz(false)}
            onSave={(b, rec) => {
              setAuthz(false);
              api.updateMatter(matter.matter_id, { basis: b, basis_source: rec.kind, basis_ref: rec.ref.trim() }).then((r) => {
                setMatters((ms) => ms.map((m) => (m.matter_id === r.matter.matter_id ? r.matter : m)));
                if (!r.matter.basis_state || r.matter.basis_state === "valid") void run(r.matter);
              }).catch((e) => setErr((e as Error).message));
            }}
          />
        )}

        {showResult && (
          <section className={`db-result${stale ? " is-stale" : ""}`} aria-label="查询结果" aria-live="polite">
            <header>
              <h2 title={job?.summary}>{job ? job.title : "本机法规库"}</h2>
              <div className="db-result-tools">
                {job && !running && <button type="button" className="btn-ghost btn-sm" onClick={() => void research.exportXlsx(matterId!, job.job_id, job.title).catch((e) => setErr((e as Error).message))}><Icon.download />导出 Excel</button>}
                <button type="button" className="icon-btn" aria-label="关闭结果" title="关闭" onClick={() => { setShownLocal([]); nav("/databases"); }}><Icon.x /></button>
              </div>
            </header>
            {stale && <p className="db-dim db-stale" role="status">{job?.title || ran.trim() ? `这是“${(job?.title || ran.trim().split("\n")[0]!).slice(0, 24)}”查到的` : "这是上一次查到的"}，新写的还没有查。</p>}
            {notFound.length > 0 && <p className="db-note" role="status">没查到：{notFound.join("、")}。本机法规库里没有{notFound.length > 1 ? "这几条" : "这一条"}，核对一下条号。</p>}
            {shownLocal.map((a) => (
              <LawText key={`${a.law_name}${a.article_no}`} title={`《${a.law_name}》${local.find((l) => l.hit === a)?.ref.split("|")[1] ?? `第${a.article_no}条`}`} text={a.text!} state={a.superseded ? "已被修改" : "现行有效"} from={`${a.effective} 起施行 · 本机法规库`} copy={`《${(a.law_name ?? "").replace(/^中华人民共和国/, "")}》第${a.article_no}条：${a.text}`} />
            ))}
            {job && (
              <>
                <p className="db-dim db-result-meta">
                  {running ? (
                    <><span className="kwl-spin" aria-hidden="true" />{job.progress?.text ?? "正在查询"}，约二十秒<button type="button" className="btn-link" onClick={() => void research.cancel(matterId!, job.job_id).then(() => research.get(matterId!, job.job_id)).then(setJob).catch((e) => setErr((e as Error).message))}>取消</button></>
                  ) : (
                    <>{fmtWhen(job.created_at)}{Object.entries(job.fees?.calls ?? {}).map(([k, n]) => ` · ${RESEARCH_SOURCE_LABEL[k] ?? k} ${n} 次`).join("")}{jobMatter && <> · 记在<button type="button" className="btn-link" onClick={() => nav(`/matter/${matterId}`)}>{jobMatter}</button></>}</>
                  )}
                </p>
                {job.status === "failed" && <div className="banner banner-red">没有查成：{job.error?.message ?? "原因不明"}</div>}
                {job.status === "cancelled" && <p className="db-dim">这次查询取消了。</p>}
                {job.errors.length > 0 && <div className="banner banner-orange">有 {job.errors.length} 项没有查成，不能当成“没有记录”：{job.errors.map((e) => e.item).filter(Boolean).join("、")}</div>}
                {job.status === "done" && <ResearchSections records={job.records} onPick={(code) => { const m = matters.find((x) => x.matter_id === matterId); if (m && !sending) void send(m, { purpose: job.request.purpose, checks: job.request.checks, subjects: [{ credit_code: code }] }); }} />}
              </>
            )}
          </section>
        )}

        {recent.length > 0 && (
          <section className="db-recent" aria-label="最近查过">
            <h2 className="tk-h">最近查过</h2>
            {recent.slice(0, showResult ? 6 : 12).map((r) => (
              <button key={r.job_id} type="button" className={`db-row${r.job_id === jobId ? " is-on" : ""}`} aria-current={r.job_id === jobId || undefined} onClick={() => { setShownLocal([]); fromList.current = true; nav(`/databases/${r.matter_id}/${r.job_id}`); }}>
                <span className="db-row-what" title={r.summary}>{r.title}</span>
                <span className="db-row-matter">{r.matter_title}</span>
                <span className="db-row-state">{busyJob(r) ? "正在查" : r.status === "done" ? (r.found > 0 ? `${r.found} 项有记录` : "没有查到") : r.status === "failed" ? "没有查成" : "取消了"}</span>
                <span className="db-row-when">{fmtWhen(r.created_at)}</span>
              </button>
            ))}
          </section>
        )}

        <section className="db-sources" aria-label="数据库来源">
          <h2 className="tk-h">数据库来源</h2>
          <div className="db-source-grid">
            {sourceRows(mine, platform).filter((r) => r.on || r.fix || platform.state !== "local").map((r) => (
              <div key={r.id} className={`db-source${r.on ? "" : " is-off"}`}>
                {r.id === "lawdb" ? <span className="pdb-mark" aria-hidden="true"><Icon.book /></span> : <DbMark id={r.id} />}
                <span className="db-source-name">{r.name}</span>
                <span className="db-source-what">{r.what}</span>
                {r.fix ? <button type="button" className="btn-link" onClick={() => nav("/connections/databases")}>{r.fix}</button> : <span className="db-source-state">{r.state}</span>}
              </div>
            ))}
          </div>
          {platform.state === "local" && <p className="muted">天眼查、华宇元典由本所统一开通，这台电脑是本机版，没有接入。</p>}
        </section>
      </div>
    </main>
  );
}
