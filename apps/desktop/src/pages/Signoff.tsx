/**
 * 签发页（V55 06 §5.7，04 §3.5）：#/signoff/<成果>。分两区——已由他人核对的看清单即可；需要签发人本人确认的取舍逐条点，没有“全部确认”。
 * 稿子或决定变了，之前的确认自动作废。Word 稿只在这一页签发；表格、演示稿等仍在成果详情页签。
 */
import { Caret } from "../components/Icons.tsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api.ts";
import { casework, type CheckedRow, type CheckFinding, type ConfirmRow, type QuoteLine, type SignoffView } from "../api-casework.ts";
import { nav } from "../App.tsx";
import { setReturn } from "../lib/return-to.ts";
import { ArchivePanel } from "../components/ArchiveCopy.tsx";
import { Breadcrumb } from "../components/Breadcrumb.tsx";
import { BusyLabel, ListSkeleton, LoadError } from "../components/Loading.tsx";
import { Modal } from "../components/Modal.tsx";
import { Select } from "../components/Select.tsx";
import { SeenConfirm } from "../components/SeenConfirm.tsx";
import { SignChecks, useSignChecks } from "../components/SignChecks.tsx";
import { notifyDataChanged, onDataChanged } from "../lib/events.ts";
import { fmtWhen } from "../lib/labels.ts";
import { cannotSignText, defaultReviewer, personName, RETURN_NOTE_MAX, returnedToOther, reviewerOptions, spaced, type ReviewFlowView } from "../lib/review-flow.ts";
import { batchGroups, blockerGo, nothingLeft, choiceWords, comparePath, undoneRows, confirmLabel, countConfirm, docPath, doneText, exportPath, factsLeftLine, factsPath, factsUnlistedLine, issuesPath, signoffPath, splitQuotes, signedChecksText, uncheckedNote, unseenLine, unseenShort, WHOLE } from "../lib/signoff-page.ts";
import { movedLine } from "../lib/doc-page.ts";
import { lostLine } from "../lib/office-view.ts";
import { restoreTokens, hasTokens } from "../lib/tokens.ts";
import "../styles-review.css";

/** 去那一处，它的标题停在屏幕上部。论断那一区很长：停在第一条没定的，折着的先打开。 */
const jump = (id: string): void => {
  const at = document.getElementById(id);
  const el = at?.querySelector<HTMLElement>("li[data-seen]:not(.is-done)")?.closest<HTMLElement>(".claim") ?? at;
  if (!el) return;
  const fold = el.closest("details");
  if (fold) fold.open = true;
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
};

export function SignoffPage({ artifactId }: { artifactId: string }) {
  const [view, setView] = useState<SignoffView | null>(null);
  const [data, setData] = useState<any>(null);
  /** 哪几项点过“还有几处”，全部列出 */
  const [allOf, setAllOf] = useState<ReadonlySet<string>>(new Set());
  const [findings, setFindings] = useState<CheckFinding[]>([]);
  const [tokenMap, setTokenMap] = useState<Map<string, string | null>>(new Map());
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sendNote, setSendNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [showAmounts, setShowAmounts] = useState(false);
  const [showRefs, setShowRefs] = useState(false);
  const [showStale, setShowStale] = useState(false);
  const [showTips, setShowTips] = useState(false);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const [typing, setTyping] = useState<{ item: string; kind: "return" | "reason" | "declined" | "found"; text: string } | null>(null);
  const [returning, setReturning] = useState(false);
  const [returnText, setReturnText] = useState("");
  const [ack, setAck] = useState(false);
  const [justSigned, setJustSigned] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);
  const [assignee, setAssignee] = useState<string | null>(null);
  /** “去处理”刚落到的那一行，短暂标出来 */
  const [flashId, setFlashId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const [v, d, c] = await Promise.all([casework.signoff(artifactId), api.completeness(artifactId), casework.checks(artifactId).catch(() => null)]);
      if (!alive.current) return;
      if (!v.applies) return nav(`/review/${encodeURIComponent(artifactId)}`);
      setView(v);
      setData(d);
      setFindings(c?.findings ?? []);
      setLoadErr(null);
    } catch (e) {
      if (alive.current) setLoadErr((e as Error).message);
    }
  }, [artifactId]);
  useEffect(() => void load(), [load]);
  // 任务还在跑：做完那一刻意见、新版本都会来，自己刷新
  const waiting = view?.review?.state === "running";
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 8_000);
    return () => clearInterval(t);
  }, [waiting, load]);
  // 签完回到页首：已签发的说明和“导出对外版”都在那里
  useEffect(() => {
    if (justSigned) topRef.current?.scrollIntoView({ block: "start" });
  }, [justSigned]);
  useEffect(() => onDataChanged(() => void load()), [load]);
  useEffect(() => {
    const on = (): void => void load();
    window.addEventListener("focus", on);
    return () => window.removeEventListener("focus", on);
  }, [load]);
  // 引用核对里可能有代号：只在本机还原显示
  useEffect(() => {
    const t = JSON.stringify(data?.completeness?.artifact_citations ?? "");
    if (!data?.matter_id || !hasTokens(t)) return;
    restoreTokens(data.matter_id, t)
      .then((m) => alive.current && setTokenMap(m))
      .catch(() => {});
  }, [data]);
  const sc = useSignChecks(data);

  const matterId: string = data?.matter_id ?? "";
  /** 去争点页定一项：那边给“回到签发” */
  const leave = (path: string): void => {
    setReturn({ matterId, path: signoffPath(artifactId), label: "回到签发" });
    nav(path);
  };
  const flow: ReviewFlowView | null = data?.review_flow ?? null;
  const status = view?.status ?? "";
  const draft = status === "draft";
  const pending = status === "pending_review";
  // 只看的成员、已结案的事项：只能看，不给点了也会被拦下的按钮
  const viewOnly = !!view && !view.can_write;
  const latest = data?.is_latest_version !== false;
  const live = latest && (draft || pending);
  const personal = !flow;
  const to = assignee ?? defaultReviewer(flow);
  /** 草稿选了自己来签（原来就送给他签、他接受修改后存成新版的，缺省就是自己）：不用先“送给自己”，送签和签发连着做。 */
  const own = draft && !!flow?.candidates.some((c) => c.is_me && c.user_id === to);
  /** 现在这个人能不能逐条确认：个人事项本人；团队事项里有签发权的人，且已经送来签发或由他自己签。 */
  const canSign = !!view?.can_sign && live && (personal || pending || own);

  const act = async (key: string, f: () => Promise<SignoffView | unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    setErr(null);
    setNote(null);
    try {
      const r = await f();
      if (r && typeof r === "object" && "confirm" in r && "blockers" in r) setView({ ...(view as SignoffView), ...(r as SignoffView) });
      else await load();
      setTyping(null);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      await load();
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (loadErr && !view)
    return (
      <main className="main">
        <div className="main-wide">
          <LoadError page what="签发页" to={{ label: "看全部成果", href: "#/deliverables" }} message={loadErr} onRetry={() => void load()} />
        </div>
      </main>
    );
  if (!view || !data)
    return (
      <main className="main">
        <div className="main-wide">
          <ListSkeleton rows={8} label="正在载入签发页" />
        </div>
      </main>
    );

  const name = (u: string | null): string => (u ? (view.names[u] ?? "同事") : "");
  const counts = countConfirm(view);
  // “签发人本人要逐条确认”的那几条只拦签发人自己；起草人看到的是他能处理的
  const blockers = canSign ? view.blockers : view.blockers.filter((b) => b.code !== "confirm" && b.code !== "returned");
  const needReason = findings.filter((f) => f.release === "reason" && !view.confirm.some((c) => c.item === `rel:${f.item}`));
  const toggle = (id: string): void =>
    setOpenRows((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const prepare = (): void =>
    void (async () => {
      setBusy("save");
      setErr(null);
      try {
        const r = await casework.prepareSignoff(artifactId);
        notifyDataChanged();
        if (r.artifact_version_id !== artifactId) window.location.replace(`#${signoffPath(r.artifact_version_id)}`);
        else await load();
        setNote("没保存的改动已保存成新的一版，下面按新的一版检查。");
      } catch (e) {
        setErr(`没有保存成：${(e as Error).message}`);
      } finally {
        setBusy(null);
      }
    })();
  const write = (): void =>
    void act("write", async () => {
      await casework.writeDecided(artifactId);
      nav(docPath(artifactId));
    });
  const sign = (): void =>
    void (async () => {
      setBusy("sign");
      setErr(null);
      try {
        // 签的人就是本人（个人事项，或团队事项里选了自己）：登记送签和签发连着做
        if (draft) await api.submitReview(artifactId, own && to ? to : undefined);
        await api.approve(artifactId, { decision: "approved", expected_sha256: view.sha256, checklist: sc.checklist(ack) });
        setJustSigned(true);
        notifyDataChanged();
        await load();
      } catch (e) {
        setErr(`没有签发：${(e as Error).message}`);
        await load();
      } finally {
        setBusy(null);
      }
    })();
  const sendBack = (): void =>
    void (async () => {
      setBusy("return");
      setErr(null);
      try {
        await api.approve(artifactId, { decision: "rejected", expected_sha256: view.sha256, note: returnText.trim().slice(0, RETURN_NOTE_MAX), checklist: sc.checklist(false) });
        setReturning(false);
        notifyDataChanged();
        await load();
        setNote("已退回。标记的几项和你写的话一起交给了起草人。");
      } catch (e) {
        setErr(`没有退回：${(e as Error).message}`);
      } finally {
        setBusy(null);
      }
    })();
  const submit = (): void => void act("submit", async () => {
    await api.submitReview(artifactId, flow ? to : undefined, sendNote.trim() || undefined);
    notifyDataChanged();
  });

  const quoteList = (id: string, quotes: readonly QuoteLine[]): ReactNode => {
    const { shown, rest } = splitQuotes(quotes);
    const open = openRows.has(id);
    const line = (q: QuoteLine, i: number): ReactNode => (
      <p key={`${q.block}${i}`} className={q.off_scope ? "so-off" : undefined}>
        <span className="cw-ev-label">{q.section || (q.no ? `第 ${q.no} 段` : "稿中")}</span>
        <q>{q.text}</q>
        {q.marked && <span className="pill pill-gray">看过，写得对</span>}
        {q.off_scope && !q.marked && <span className="pill pill-orange">和承认范围不一致</span>}
        {q.block && (
          <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, q.block))}>
            看稿子
          </button>
        )}
      </p>
    );
    if (quotes.length === 0) return null;
    return (
      <div className="cw-evidence">
        {shown.map(line)}
        {rest.length > 0 && (
          <button type="button" className="btn-link" aria-expanded={open} onClick={() => toggle(id)}>
            稿子里还有 {rest.length} 句说到这一项<Caret open={open} />
          </button>
        )}
        {open && rest.map(line)}
      </div>
    );
  };
  const typeBox = (item: string, kind: "return" | "reason" | "declined" | "found", label: string, ok: string, min: number, run: (t: string) => Promise<unknown>): ReactNode =>
    typing?.item === item &&
    typing.kind === kind && (
      <div className="cw-form">
        <label className="field field-wide">
          <span>{label}</span>
          <input type="text" autoFocus value={typing.text} maxLength={200} onChange={(e) => setTyping({ ...typing, text: e.target.value })} />
        </label>
        <div className="cw-form-actions">
          <button type="button" className="btn-ghost btn-sm" onClick={() => setTyping(null)}>
            取消
          </button>
          <button type="button" className="btn-primary btn-sm" disabled={!!busy || [...typing.text.trim()].length < min} onClick={() => void act(item, () => run(typing.text.trim()))}>
            {ok}
          </button>
        </div>
      </div>
    );

  const goRow = (b: (typeof view.blockers)[number], section: string): void => {
    // 页面上按争点、按人归过组，次序和清单不一样：去页面上最靠前的那一条
    const id = undoneRows(b, view).flatMap((x) => document.getElementById(x) ?? []).sort((x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0]?.id;
    if (!id) return jump(section);
    jump(id);
    setFlashId(id);
    window.setTimeout(() => alive.current && setFlashId((x) => (x === id ? null : x)), 2500);
  };
  const batches = batchGroups(view);
  const inBatch = new Set([...batches.checks.flat().map((r) => r.item), ...(canSign ? batches.confirms.flat().map((c) => c.item) : [])]);
  const lit = (id: string): string => (flashId === `so-${id}` ? " active" : "");
  const checkedRow = (r: CheckedRow): ReactNode => (
    <li key={r.item} id={`so-${r.item}`} data-seen={r.item} tabIndex={-1} className={`cw-item${r.done && !r.recheck ? " done" : ""}${lit(r.item)}`}>
      <div className="cw-line">
        <div className="cw-body">
          <p className="cw-text">{r.title}</p>
          {r.quote && <q className="cw-quote">{r.quote}</q>}
          {r.moved && !r.done && <p className="cw-sub">{movedLine(r.moved)}</p>}
          <p className="cw-sub">
            {r.done && !r.recheck ? <span>{doneText(r, view.names, fmtWhen)}</span> : <span className="cw-need">{r.recheck ? "你标了要重看，还没确认" : "还没处理"}</span>}
            {r.inferred && <span>对应哪一项主张是推断的，请核对</span>}
            <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, r.block))}>
              {r.block_no ? `看第 ${r.block_no} 段` : "看稿子"}
            </button>
          </p>
          {typeBox(r.item, "declined", "为什么不改（签发人会看到）", "记下", 2, (t) => casework.settleRequest(artifactId, { request_id: r.request_id!, status: "declined", note: t }))}
        </div>
        {live && (
          <div className="cw-act">
            {r.recheck ? (
              canSign && (
                <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={() => void act(r.item, () => casework.confirm(artifactId, { item: r.item, state: r.state, action: "confirm" }))}>
                  看过了，没问题
                </button>
              )
            ) : r.done ? (
              canSign && (
                <button type="button" className="btn-link" disabled={!!busy} onClick={() => void act(r.item, () => casework.confirm(artifactId, { item: r.item, state: r.state, action: "recheck" }))}>
                  我要重看
                </button>
              )
            ) : viewOnly ? null : r.kind === "reviewer" && r.request_id ? (
              <>
                <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={() => void act(r.item, () => casework.settleRequest(artifactId, { request_id: r.request_id!, status: "done" }))}>
                  已改好
                </button>
                <button type="button" className="btn-link" disabled={!!busy} onClick={() => setTyping({ item: r.item, kind: "declined", text: "" })}>
                  不改…
                </button>
              </>
            ) : (
              <>
                {r.block_issue && (
                  <button type="button" className="btn-link" onClick={() => leave(issuesPath(matterId, r.block_issue))}>
                    改这一项的决定
                  </button>
                )}
                <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={() => void act(r.item, () => casework.markCheck(artifactId, { item: r.item, action: "false_positive" }))}>
                  看过，写得对
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );

  const confirmRow = (c: ConfirmRow): ReactNode => {
    const group = c.kind === "unknown";
    const open = openRows.has(c.item);
    return (
      <li key={c.item} id={`so-${c.item}`} data-seen={c.item} tabIndex={-1} className={`cw-item${c.confirmed ? " done" : ""}${c.returned !== null ? " so-returned" : ""}${lit(c.item)}`}>
        <div className="cw-line">
          <div className="cw-body">
            <p className="cw-text">
              {c.title}
              {c.confirmed && <span className="pill pill-green">已确认</span>}
              {c.returned !== null && <span className="pill pill-orange">标记退回</span>}
            </p>
            <p className="cw-sub">
              {c.kind === "compared" && <span>对方的文书没有在争点页逐段对照过，由你本人确认。</span>}
              {c.kind !== "compared" && !group && (
                <span>
                  {c.by ? `${c.told_by ? `${c.told_by}决定、${name(c.by)}录入` : name(c.by)}：` : ""}
                  {c.kind === "partial" ? `承认到：${c.scope ?? ""}` : choiceWords(c.choice)}
                  {c.reason ? `${c.choice || c.scope ? "——" : ""}“${c.reason}”` : ""}
                  {c.ai_reason ? `${c.reason ? "　" : "。"}助手当时给的理由：“${c.ai_reason}”` : ""}
                </span>
              )}
              {c.reason_stale && <span className="cw-need">理由里的日期是旧的：{c.reason_stale}</span>}
              {c.expired && !c.confirmed && <span className="cw-need">你确认之后这一项或稿子里对应的句子变过，请重新看过再点</span>}
              {c.returned && <span>{c.returned}</span>}
              {group && (
                <button type="button" className="btn-link" aria-expanded={open} onClick={() => toggle(c.item)}>
                  {open ? "收起" : "展开看"}
                </button>
              )}
              {c.kind === "compared" && matterId && (
                <button type="button" className="btn-link" onClick={() => leave(issuesPath(matterId, "compare"))}>
                  改用逐段对照
                </button>
              )}
            </p>
            {c.warning && (
              <p className="so-warn">
                {c.warning.text}
                <button type="button" className="btn-link" onClick={() => jump(`so-${c.warning!.item}`)}>
                  看那一项
                </button>
              </p>
            )}
            {c.unfound && !c.confirmed && (
              <p className="so-warn">
                决定是承认，但稿子里没找到写这一项承认的话：可能漏写了，也可能换了说法。
                <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId))}>
                  打开稿子找
                </button>
              </p>
            )}
            {!group && quoteList(c.item, c.quotes)}
            {group && open && (
              <div className="cw-evidence">
                {c.quotes.map((q, i) => (
                  <p key={i}>
                    <span className="cw-ev-label">{q.section}</span>
                    {q.text}
                  </p>
                ))}
              </div>
            )}
            {typeBox(c.item, "found", "写在哪一段，或者为什么不写进稿子（记进签发记录）", confirmLabel(c), 2, (t) => casework.confirm(artifactId, { item: c.item, state: c.state, action: "confirm", note: t }))}
            {typeBox(c.item, "return", "要怎么改（可不写）", "标记退回", 0, (t) => casework.confirm(artifactId, { item: c.item, state: c.state, action: "return", ...(t ? { note: t } : {}) }))}
          </div>
          {canSign && (
            <div className="cw-act">
              {c.confirmed || c.returned !== null ? (
                <button type="button" className="btn-link" disabled={!!busy} onClick={() => void act(c.item, () => casework.confirm(artifactId, { item: c.item, state: c.state, action: "clear" }))}>
                  撤回
                </button>
              ) : (
                <>
                  <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={() => (group && !open ? toggle(c.item) : c.unfound ? setTyping({ item: c.item, kind: "found", text: "" }) : void act(c.item, () => casework.confirm(artifactId, { item: c.item, state: c.state, action: "confirm" })))}>
                    {group && !open ? "展开看了再确认" : c.unfound ? "写明在哪一段…" : confirmLabel(c)}
                  </button>
                  {personal ? (
                    <button type="button" className="btn-link" onClick={() => leave(c.kind === "release" ? docPath(artifactId, c.quotes[0]?.block) : issuesPath(matterId, c.issue_ids[0]))}>
                      去改
                    </button>
                  ) : (
                    <button type="button" className="btn-link" disabled={!!busy} onClick={() => setTyping({ item: c.item, kind: "return", text: "" })}>
                      退回
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </li>
    );
  };

  // 结果说在底部操作条里：人在页面哪一段都看得到
  const flash = (
    <>
      {err && (
        <div className="banner banner-red" role="alert">
          {err}
        </div>
      )}
      {note && (
        <div className="banner banner-green" role="status">
          {note}
        </div>
      )}
    </>
  );
  const returned = draft && !!flow?.returned_by;
  const byMe = returned && returnedToOther(flow!);
  const signed = status === "approved" || status === "issued";
  // 系统核对那一段还差的也算进来：开头一次说全还差几项（V56 第七轮界面评审 R6）
  const lacks = canSign && !blockers.some((b) => b.code === "unsaved") ? sc.lacks : [];
  const tips = [factsLeftLine(view.fact_marks), factsUnlistedLine(view.fact_marks), unseenLine(view.unseen), view.unknown_refs?.length, view.stale?.length, view.unchecked_amounts?.length, view.other_open_requests, view.review_unplaced].filter(Boolean).length;
  const lack = blockers.length > 0 ? "上面列的几项处理完才能签发" : sc.lack;
  const title = view.filename.replace(/\.docx$/i, "");
  const toFill = view.blanks?.length ?? 0;
  return (
    <main className="main">
      <div className="main-wide cw so-page">
        <Breadcrumb items={[{ label: "成果", href: "/deliverables" }, { label: title, href: docPath(artifactId) }, { label: "签发" }]} />
        <div className="page-head" ref={topRef}>
          <h1 className="page-title" title={view.filename}>
            签发 · {title}
          </h1>
          <div className="page-head-actions">
            <span className="muted">第 {data.version} 版</span>
            <button type="button" className="btn-ghost" onClick={() => nav(docPath(artifactId))}>
              打开稿子
            </button>
            {signed && (
              <button type="button" className={toFill > 0 ? "btn-ghost" : "btn-primary"} onClick={() => nav(exportPath(artifactId))}>
                导出对外版
              </button>
            )}
            {signed && toFill > 0 && (
              // 还有没补完的空，导出页点进去是灰的：先带去补（V57 界面评审）
              <button type="button" className="btn-primary" onClick={() => nav(docPath(artifactId, view.blanks!.find((b) => b.block)?.block))}>
                去补没填的 {toFill} 处
              </button>
            )}
          </div>
        </div>
        {flow?.submitted_by && pending && (
          <p className="cw-lead">
            {personName(flow.submitted_by)}{((w) => (w === "刚刚" ? w : ` ${w} `))(fmtWhen(flow.submitted_at ?? ""))}{personName(flow.submitted_by) === "你" ? "送出" : "送来"}{flow.assignee ? `，请${personName(flow.assignee)}签发` : ""}。
            {flow.submit_note ? `附言：${flow.submit_note}` : ""}
          </p>
        )}
        {!live && flash}
        {!latest && <div className="banner banner-orange">这不是最新的一版，只能看。请打开最新的一版签发。{data.latest_artifact_version_id && <button type="button" className="btn-link" onClick={() => nav(`/signoff/${encodeURIComponent(data.latest_artifact_version_id)}`)}>打开最新的一版</button>}</div>}
        {signed && (
          <div className="banner banner-green">
            {flow?.approved_by ? `${spaced(personName(flow.approved_by))}已签发（${fmtWhen(flow.approved_at ?? "")}）` : data.approved_by ? `${spaced(data.approved_by.name ?? "你")}已签发（${fmtWhen(data.approved_by.at ?? "")}）` : "已签发"}。{toFill > 0 ? `还有 ${toFill} 处没补完，现在导不出对外版：补齐会生成新的一版，要重新签发。` : "要发给对方或客户的，从“导出对外版”导出；之后再改会生成新的一版，要重新签发。"}
            {signedChecksText(data.approved_by?.checks)}
          </div>
        )}
        {signed && <ArchivePanel key={artifactId} artifactId={artifactId} canWrite={!viewOnly} justSigned={justSigned} />}
        {returned && (
          <div className="banner banner-orange">
            {byMe ? `你已退回给${personName(flow!.submitted_by)}` : `${personName(flow!.returned_by)}退回了`}（{fmtWhen(flow!.returned_at ?? "")}）{flow!.return_note ? `：${flow!.return_note}` : ""}
            {byMe ? "　等他改完再送来。" : "　按上面说的改好，再送签发。"}
          </div>
        )}
        {view.last_return && live && (
          <div className="banner banner-gray so-last-return">
            <span>
              第 {view.last_return.version} 版被{view.last_return.by}退回过{view.last_return.at ? `（${fmtWhen(view.last_return.at)}）` : ""}
              {view.last_return.items.length === 0 && view.last_return.note ? `：${view.last_return.note}` : "。逐条看改没改："}
            </span>
            {view.last_return.items.length > 0 && (
              <ul>
                {view.last_return.items.map((x, i) => (
                  <li key={i}>
                    {x.title}
                    {x.note ? `：${x.note}` : ""}
                  </li>
                ))}
                {view.last_return.note && !view.last_return.items.some((x) => view.last_return!.note!.includes(x.title.slice(0, 60))) && <li>{view.last_return.note}</li>}
              </ul>
            )}
            <button type="button" className="btn-link" onClick={() => nav(comparePath(artifactId, view.last_return!.artifact_version_id))}>
              看这一版改了什么
            </button>
          </div>
        )}
        {!view.refs_known && live && <div className="banner banner-gray">这份稿子没有记下每一段在回应哪一项主张，下面的对应关系是按文字推断的，请多看一眼。</div>}

        {live && blockers.length + lacks.length > 0 && (
          <section className="cw-sec so-blockers" aria-label="还不能签发">
            <h2 className="section-title h-sub">还不能签发，先处理这 {blockers.length + lacks.length} 项</h2>
            <ul className="cw-list">
              {blockers.map((b, i) => {
                const go = blockerGo(b, b.items.length === 1 ? b.items[0]! : null, artifactId, matterId);
                const each = b.items.filter((x) => x.block || x.issue_id).length > 0 && b.code !== "confirm" && b.code !== "returned" && b.code !== "check_open" && b.code !== "reviewer_open";
                const run = (g: typeof go): void => (g.to === "nav" ? leave(g.path) : g.to === "anchor" ? goRow(b, g.id) : g.to === "save" ? prepare() : write());
                return (
                  <li key={`${b.code}${i}`} className="cw-item">
                    <div className="cw-line">
                      <div className="cw-body">
                        <p className="cw-text">
                          {b.text}
                          {b.count > 1 && !b.text.includes(String(b.count)) ? `（${b.count}）` : ""}
                        </p>
                        {each && b.items.length > 1 && (
                          <div className="cw-evidence">
                            {b.items.slice(0, allOf.has(b.code) ? undefined : 8).map((x, j) => (
                              <p key={j}>
                                {/* 每一行点开就去那一处；右边留一个总的按钮，不逐行再放一个“去处理” */}
                                <button type="button" className="so-go" onClick={() => run(blockerGo(b, x, artifactId, matterId))}>
                                  {x.title}
                                  {x.block_no ? `（第 ${x.block_no} 段）` : ""}
                                </button>
                              </p>
                            ))}
                            {!allOf.has(b.code) && b.items.length > 8 && (
                              <p>
                                <button type="button" className="btn-link" onClick={() => setAllOf(new Set([...allOf, b.code]))}>
                                  还有 {b.count - 8} 处<Caret />
                                </button>
                              </p>
                            )}
                            {(allOf.has(b.code) || b.items.length <= 8) && b.count > b.items.length && <p className="muted">还有 {b.count - b.items.length} 处，到稿子里看。</p>}
                          </div>
                        )}
                      </div>
                      <div className="cw-act">
                        {b.code === "reviewing" ? (
                          <>
                            {view.review?.run_id && <button type="button" className="btn-ghost btn-sm" onClick={() => leave(`/run/${view.review!.run_id}/${matterId}`)}>看进度</button>}
                            {canSign && <button type="button" className="btn-link" disabled={!!busy} title="记进签发记录：没有等独立复核做完" onClick={() => void act("skip", () => casework.skipReview(artifactId))}>不等复核，自己看过再签</button>}
                          </>
                        ) : viewOnly && (go.to === "save" || go.to === "write" || b.code === "decided_not_written") ? null : b.code === "decided_not_written" ? (
                          <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={write}>
                            按已定的写出来
                          </button>
                        ) : (
                          <button type="button" className="btn-ghost btn-sm" disabled={busy === "save"} onClick={() => run(go)}>
                            {go.label}
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
              {lacks.map((x) => (
                <li key={x.text} className="cw-item">
                  <div className="cw-line">
                    <div className="cw-body">
                      <p className="cw-text">{x.text}</p>
                    </div>
                    <div className="cw-act">
                      <button type="button" className="btn-ghost btn-sm" onClick={() => jump(x.id)}>
                        去处理
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {live && (
          <div className="so-top">
            {view.compared && (
              <p>
                和上次签发的第 {view.compared.version} 版比：改了 {view.compared.changed.length} 段
                {view.compared.changed.length > 0 && (
                  <button type="button" className="btn-link" aria-expanded={onlyChanged} onClick={() => setOnlyChanged((x) => !x)}>
                    {onlyChanged ? "收起" : "只看改动"}
                  </button>
                )}
              </p>
            )}
            {onlyChanged && view.compared && (
              <div className="cw-evidence">
                {view.compared.changed.map((c) => (
                  <p key={c.key}>
                    <span className="cw-ev-label">{c.no ? `第 ${c.no} 段` : "这一段"}</span>
                    {c.text || "（已删空）"}
                    <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, c.key))}>
                      看稿子
                    </button>
                  </p>
                ))}
              </div>
            )}
            {/* 还不能签发时先看要处理的那几项，提醒收着 */}
            {tips > 0 && blockers.length + lacks.length > 0 && (
              <button type="button" className="btn-link so-tips" aria-expanded={showTips} onClick={() => setShowTips((x) => !x)}>
                另有 {tips} 处提醒，不挡着签发<Caret open={showTips} />
              </button>
            )}
            {(showTips || blockers.length + lacks.length === 0) && (
              <>
                {factsLeftLine(view.fact_marks) && (
                  <p>
                    {factsLeftLine(view.fact_marks)}
                    <button type="button" className="btn-link" onClick={() => nav(factsPath(matterId))}>
                      去看事实
                    </button>
                    <span className="muted">不确认也能签发，签发前请自己对过。</span>
                  </p>
                )}
                {factsUnlistedLine(view.fact_marks) && (
                  <p>
                    {factsUnlistedLine(view.fact_marks)}
                    <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId))}>
                      去看稿子
                    </button>
                  </p>
                )}
                {unseenLine(view.unseen) && (
                  <p>
                    {unseenLine(view.unseen)}
                    <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, view.unseen[0]!.key))}>
                      {view.unseen[0]!.title === WHOLE ? "去看稿子" : `从“${view.unseen[0]!.title}”开始看`}
                    </button>
                    {view.unseen[0]!.title !== WHOLE && <span className="muted">意思是你没有打开过，不代表其余几节认真读过。</span>}
                  </p>
                )}
                {(view.stale?.length ?? 0) > 0 && (
                  <div>
                    <p>
                      你改过的 {view.stale!.length} 处，别的文件里还是旧写法。
                      <button type="button" className="btn-link" aria-expanded={showStale} onClick={() => setShowStale((x) => !x)}>
                        {showStale ? "收起" : "看是哪几处"}
                      </button>
                    </p>
                    {showStale && (
                      <div className="cw-evidence">
                        {view.stale!.map((a, i) => (
                          <p key={i}>
                            <span className="cw-ev-label">{a.where}</span>
                            《{a.filename.replace(/\.(?:docx|xlsx)$/i, "")}》还写着“{a.was}”，这一稿已经改成“{a.now}”。
                            <button type="button" className="btn-link" onClick={() => nav(a.block ? `/doc/${encodeURIComponent(a.artifact_version_id)}?block=${encodeURIComponent(a.block)}` : `/run/${encodeURIComponent(a.run_id)}/${encodeURIComponent(matterId)}/${encodeURIComponent(a.artifact_version_id)}`)}>
                              去看
                            </button>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {(view.unknown_refs?.length ?? 0) > 0 && (
                  <div>
                    <p>
                      稿中有 {lostLine(view.unknown_refs!.length)}，系统没法核：是合同自己的条就不用管，是法条的请补上法规名。
                      <button type="button" className="btn-link" aria-expanded={showRefs} onClick={() => setShowRefs((x) => !x)}>
                        {showRefs ? "收起" : "看是哪几处"}
                      </button>
                    </p>
                    {showRefs && (
                      <div className="cw-evidence">
                        {view.unknown_refs!.map((a, i) => (
                          <p key={i}>
                            <span className="cw-ev-label">{a.block_no ? `第 ${a.block_no} 段` : "稿中"}</span>
                            {a.text}
                            <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, a.block))}>
                              看稿子
                            </button>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {(view.unchecked_amounts?.length ?? 0) > 0 && (
                  <div>
                    <p>
                      未复算：稿中有 {view.unchecked_amounts!.length} 个算出来的数，没有用计算工具算过，材料里也找不到，请自己核一遍。
                      <button type="button" className="btn-link" aria-expanded={showAmounts} onClick={() => setShowAmounts((x) => !x)}>
                        {showAmounts ? "收起" : "看是哪几个"}
                      </button>
                    </p>
                    {showAmounts && (
                      <div className="cw-evidence">
                        {view.unchecked_amounts!.map((a) => (
                          <p key={`${a.amount}`}>
                            <span className="cw-ev-label">{a.block_no ? `第 ${a.block_no} 段` : (a.where ?? "稿中")}</span>
                            {a.text}
                            {a.block && (
                              <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, a.block!))}>
                                看稿子
                              </button>
                            )}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {view.review_unplaced && (
                  <p>
                    有 {view.review_unplaced.n} 条复核意见只列在任务页，没有标到这份稿子上，不影响签发。
                    <button type="button" className="btn-link nowrap" onClick={() => nav(`/run/${encodeURIComponent(view.review_unplaced!.run_id)}/${encodeURIComponent(matterId)}`)}>
                      去看
                    </button>
                  </p>
                )}
                {view.other_open_requests > 0 && (
                  <p>
                    另有 {view.other_open_requests} 条意见没处理，不影响签发。
                    <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId))}>
                      去看
                    </button>
                  </p>
                )}
              </>
            )}
          </div>
        )}

        {(live || signed) && (
          <>
            <section className="cw-sec" id="so-checked" tabIndex={-1}>
              <h2 className="section-title h-sub">一、要核对的</h2>
              {live && <p className="cw-lead">起草人可以先处理，签发人看清单即可；不放心的点“我要重看”。</p>}
              {view.review?.left && view.review.note_run ? (
                <p>
                  独立复核另有 {view.review.left} 条没有交回修改，写在《独立复核意见》里。
                  <button type="button" className="btn-link" onClick={() => nav(`/run/${encodeURIComponent(view.review!.note_run!)}/${encodeURIComponent(matterId)}/${encodeURIComponent(view.review!.note_id!)}`)}>
                    去看
                  </button>
                </p>
              ) : null}
              {view.checked.length === 0 ? (
                <p className="muted">{nothingLeft(view.review)}</p>
              ) : (
                <>
                  <ul className="cw-list">{view.checked.filter((r) => (!r.done || r.recheck) && !inBatch.has(r.item)).map(checkedRow)}</ul>
                  {batches.checks.map((g) => (
                    <div key={g[0]!.item} className="so-batch">
                      <p className="cw-lead">同一种情况拦下了 {g.length} 句：逐句看过，都写得对的一起放行。</p>
                      <SeenConfirm ids={g.map((r) => r.item)} busy={!!busy || !live || viewOnly} label={`这 ${g.length} 句都看过，写得对`} onConfirm={() => void act(g[0]!.item, () => casework.markChecks(artifactId, g.map((r) => r.item)))}>
                        <ul className="cw-list">{g.map(checkedRow)}</ul>
                      </SeenConfirm>
                    </div>
                  ))}
                  {/* 已处理的默认收起：签发人要看可以展开，不放心的点“我要重看” */}
                  {view.checked.some((r) => r.done && !r.recheck) && (
                    <button type="button" className="btn-link" aria-expanded={showDone} onClick={() => setShowDone((x) => !x)}>
                      已处理的 {view.checked.filter((r) => r.done && !r.recheck).length} 条<Caret open={showDone} />
                    </button>
                  )}
                  {showDone && <ul className="cw-list">{view.checked.filter((r) => r.done && !r.recheck).map(checkedRow)}</ul>}
                </>
              )}
              {needReason.length > 0 && live && (
                <div id="so-reason" tabIndex={-1}>
                  <p className="cw-lead">下面几处稿里没找到回应，是 AI 判断的，可能有误：补写，或写一句理由请签发人确认。</p>
                  <ul className="cw-list">
                    {needReason.map((f) => (
                      <li key={f.item} className="cw-item">
                        <div className="cw-line">
                          <div className="cw-body">
                            <p className="cw-text">{f.title}</p>
                            {f.quote && <q className="cw-quote">{f.quote}</q>}
                            {typeBox(f.item, "reason", "理由（签发人会看到，写进签发记录）", "记下理由", 4, (t) => casework.markCheck(artifactId, { item: f.item, action: "explained", note: t }))}
                          </div>
                          <div className="cw-act">
                            <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, f.block))}>
                              去补写
                            </button>
                            <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={() => setTyping({ item: f.item, kind: "reason", text: "" })}>
                              写理由…
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="so-system">
                <SignChecks data={data} s={sc} blanks={view.blanks ?? []} refsListed={view.unknown_refs !== undefined} pending={live} canSign={canSign} interactive={canSign} tokenMap={tokenMap} onChanged={() => void load()} />
              </div>
            </section>

            <section className="cw-sec" id="so-confirm" data-time="own" tabIndex={-1}>
              <h2 className="section-title h-sub">二、需要签发人本人确认的取舍</h2>
              <p className="cw-lead">{signed ? "签发人逐条确认过的，和签发记录一起留存。" : canSign ? "承认、部分承认、不知情都要逐项点；程序性事项逐项看过可以一起确认，没有“全部确认”。稿子或决定变了，已点的确认会自动作废，要重新点。" : draft ? "送去签发之后，由签发人逐条确认；你可以先看一遍。" : "这一区由签发人逐条确认，你可以先看。"}</p>
              {view.confirm.length === 0 ? (
                <p className="muted">{view.litigation ? "没有要你确认的取舍。" : "这类文书没有要单独确认的取舍。"}</p>
              ) : (
                <>
                  <ul className="cw-list">{view.confirm.filter((c) => !canSign || !inBatch.has(c.item)).map(confirmRow)}</ul>
                  {canSign &&
                    batches.confirms.map((g) => (
                      <div key={g[0]!.item} className="so-batch">
                        <p className="cw-lead">下面 {g.length} 项是程序上的决定（管辖、时效这些提不提），逐项看过可以一起确认；有不同意的，在那一项上单独退回或去改。</p>
                        <SeenConfirm ids={g.map((c) => c.item)} busy={!!busy} label={`这 ${g.length} 项都看过，确认`} onConfirm={() => void act(g[0]!.item, () => casework.confirmMany(artifactId, g.map((c) => ({ item: c.item, state: c.state }))))}>
                          <ul className="cw-list">{g.map(confirmRow)}</ul>
                        </SeenConfirm>
                      </div>
                    ))}
                </>
              )}
            </section>
          </>
        )}

        {live && (
          <div className="cw-foot so-foot">
            {flash}
            {canSign && (
              <label className="review-ack">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                我已审阅全文并对内容负责
              </label>
            )}
            <span className="so-foot-note muted">
              {counts.returned > 0 ? `已标记退回 ${counts.returned} 项。` : ""}
              {canSign ? (lack ?? [(view.blanks?.length ?? 0) > 0 ? `还有 ${view.blanks!.length} 处没补完，签了也导不出对外版` : null, unseenShort(view.unseen), uncheckedNote(sc.checked.size, sc.items.length)].filter(Boolean).join("；")) : viewOnly ? "你在这里只能看，送签发和改动要由能改动的成员来做。" : flow && pending ? cannotSignText(flow) : ""}
            </span>
            {canSign && pending && !personal && (
              <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => { setReturnText(""); setReturning(true); }}>
                退回并说明…
              </button>
            )}
            {draft && flow && !byMe && !viewOnly && (
              <span className="rv-submit-group">
                {own && <span className="muted">签发人</span>}
                <Select aria-label="送给谁签发" className="rv-assignee" value={to ?? ""} placeholder="送给谁签发" disabled={!!busy || flow.candidates.length === 0} options={reviewerOptions(flow.candidates)} onChange={setAssignee} />
                {!own && (
                  <>
                    <input type="text" className="so-send-note" aria-label="给签发人附一句话（可不写）" placeholder="附一句话（可不写）" maxLength={RETURN_NOTE_MAX} value={sendNote} disabled={!!busy} onChange={(e) => setSendNote(e.target.value)} />
                    <button type="button" className="btn-primary" disabled={!!busy || !to} onClick={submit}>
                      <BusyLabel busy={busy === "submit"} busyText="正在送出…">
                        送签发
                      </BusyLabel>
                    </button>
                  </>
                )}
              </span>
            )}
            {canSign && (pending || (draft && (personal || own))) && (
              <button type="button" className="btn-primary" disabled={!!busy || blockers.length > 0 || !!sc.lack || !ack} aria-busy={busy === "sign"} onClick={sign}>
                <BusyLabel busy={busy === "sign"} busyText="正在签发…">
                  签发
                </BusyLabel>
              </button>
            )}
          </div>
        )}
        {returning && (
          <Modal title="退回并说明" onClose={() => setReturning(false)}>
            <p className="cw-lead">{counts.returned > 0 ? `标记退回的 ${counts.returned} 项会一起写给起草人：` : "还没有标记具体哪一项。可以直接写一句，或先回去在要改的那一行点“退回”。"}</p>
            {counts.returned > 0 && (
              <ul className="cw-list">
                {view.confirm
                  .filter((c) => c.returned !== null)
                  .map((c) => (
                    <li key={c.item} className="cw-item">
                      <p className="cw-text">{c.title}</p>
                      {c.returned && <p className="cw-sub">{c.returned}</p>}
                    </li>
                  ))}
              </ul>
            )}
            <label className="field">
              <span>说一句要怎么改（最多 {RETURN_NOTE_MAX} 字，连同标记的几项一起算）</span>
              <textarea rows={3} autoFocus value={returnText} maxLength={RETURN_NOTE_MAX} onChange={(e) => setReturnText(e.target.value)} />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setReturning(false)}>
                取消
              </button>
              <button type="button" className="btn-primary" disabled={!!busy || (counts.returned === 0 && !returnText.trim())} onClick={sendBack}>
                <BusyLabel busy={busy === "return"} busyText="正在退回…">
                  退回
                </BusyLabel>
              </button>
            </div>
          </Modal>
        )}
      </div>
    </main>
  );
}
