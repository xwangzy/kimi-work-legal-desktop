/**
 * 事项页 · 事实（v9.3 复核 R15B-01；第 55 批重做版式）：整理案卷（第一段）与 Agent 提交的事实都在这里，律师逐条确认或驳回。
 * 确认过的事实文书照写；还没确认的，助手起草时也会用（写得保守、列进核对清单），文书预览里标“未确认事实”；驳回的不再出现在文书里，可以撤销。
 * 第 75 批（V49 评审 §4 第 6 条）：页面说明照实际行为写（原句“只有你确认过的，才会被……采用”与内核起草不符）。
 *
 * 原先是一张五列表格：日期列太窄被折成两行（“2025-03-” / “10”），每行右侧上下叠着“确认”“驳回”两个同样大小的按钮，
 * 出处也被挤成两行——八条事实占满一屏，看不出先后。现在是一条按日期排的时间线：
 *  - 左边日期（等宽数字、不折行）+ 时间线圆点，中间事实原文，下面一行小字写金额、出处、序号；
 *  - 右边“确认”是主动作（一个按钮），“驳回”退为文字按钮；处理过的换成状态 +“撤销”；
 *  - 页首一行：三段筛选（带数量）；清单末尾“确认看过的 N 条”——没在屏幕上露出过的不会跟着确认（V56 产品评审 S5），逐条提交。
 *  - 归了“内部，不提交”的材料里来的事实单独收在最后，不和能写进文书的混在一起。
 *
 * V55 06 §6.1：在分析台里有四种看法——按日期（缺省）、画成时间轴、按争点、给客户看的；每条事实另标对方的态度（对方已认、否认、未表态、对方说的、不用证明），
 * 点“详情”改。AI 列的标“AI 列的”；能不能给客户看缺省不能，只由律师勾。
 */
import { useEffect, useState, type ReactNode } from "react";
import { api, type FactRow } from "../api.ts";
import { clientFacts, factsByIssue, issueTag, stanceLabel, STANCE_HINT } from "../lib/analysis-page.ts";
import { Tip } from "./HeadPop.tsx";
import { FACTS_NOTE, conflictingFacts, factCounts, factRef, factSourceText, mergeFacts, sortFactsByDate, type FactGroup } from "../lib/facts.ts";
import { casework, type PassageLink } from "../api-casework.ts";
import { PassageLinker } from "./PassageLinker.tsx";
import { SeenConfirm } from "./SeenConfirm.tsx";
import { toast } from "../lib/toast.ts";
import { FACT_BADGE, FACT_SUP_LABEL } from "../lib/marks.ts";
import { notifyDataChanged, onDataChanged } from "../lib/events.ts";
import { restoredPlain, restoreTokens, hasTokens } from "../lib/tokens.ts";
import type { Desk } from "./AnalysisDesk.tsx";
import { CaseChart } from "./CaseChart.tsx";
import { AddFact, FactDetail } from "./FactForms.tsx";
import { FilterChips } from "./FilterChips.tsx";
import { Caret, Icon } from "./Icons.tsx";
import { BusyLabel, ListSkeleton } from "./Loading.tsx";
import { tokens } from "./Markdown.tsx";

type Show = "proposed" | "confirmed" | "rejected";
type Filter = Show | "all" | "conflict";
type Look = "time" | "chart" | "issue" | "client";
const LOOKS: readonly (readonly [Look, string])[] = [["time", "按日期"], ["chart", "时间轴"], ["issue", "按争点"], ["client", "给客户看的"]];
/** 事实状态角标（第 75 批 D-332）：已确认 / 未确认的含义与成果预览一致（lib/marks.ts FACT_BADGE）；驳回的写“已驳回”。 */
const FACT_STATE: Readonly<Record<Show, { label: string; title: string }>> = {
  confirmed: { label: FACT_SUP_LABEL.confirmed, title: FACT_BADGE.confirmed.meaning },
  proposed: { label: FACT_SUP_LABEL.proposed, title: FACT_BADGE.proposed.meaning },
  rejected: { label: "已驳回", title: "已驳回：律师判断这条记载不对或不采用，文书不会写进去；可以撤销。" },
};
const TABS: readonly [Filter, string][] = [
  ["all", "全部"],
  ["proposed", "待确认"],
  ["confirmed", "已确认"],
  ["rejected", "已驳回"],
  ["conflict", "说法不一致"],
];

export function FactsPanel({ matterId, docs, readOnly, desk, sub }: { matterId: string; docs: readonly { document_version_id: string; filename: string; quarantined_at?: string | null; role?: string | null }[]; readOnly: boolean; desk: Desk; sub?: string | null }) {
  const [facts, setFacts] = useState<FactRow[] | null>(null);
  const [show, setShow] = useState<Filter>("all");
  const [look, setLook] = useState<Look>("time");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  /** 一起确认的进度（已提交几条 / 共几条）。 */
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  // 事实是 Agent 写的（代号形态）：与审查工作台、表格复核一样先还原再显示（V13 第 38 批真实走查 W5：“〔自然人·YDCE9A〕内部说明称……”原样显示，
  // 律师在这页看不出是谁说的；整理案卷撞时限没交出时间线文件时，这页就是唯一的时间线）。还原只在渲染进程内存里
  const [map, setMap] = useState<Map<string, string | null>>(new Map());
  // 律师连过的两段原文（V56 P2-14：“说法不一致”筛选要用）；从事实点“连到另一段原文”时左边先放好这条的出处
  const [links, setLinks] = useState<PassageLink[]>([]);
  const [linking, setLinking] = useState<{ document_version_id: string; quote: string } | null>(null);
  // 同一件事并起来的组，点开的是哪几组
  const [unfold, setUnfold] = useState<ReadonlySet<string>>(new Set());
  const loadLinks = () =>
    casework
      .record(matterId)
      .then((v) => setLinks(v.links ?? []))
      .catch(() => setLinks([]));
  const load = () =>
    api
      .facts(matterId)
      .then((r) => {
        setFacts(r.facts);
        const all = r.facts.map((f) => `${f.statement}\n${f.party ?? ""}\n${f.quote ?? ""}`).join("\n");
        if (hasTokens(all)) void restoreTokens(matterId, all).then(setMap).catch(() => {});
      })
      .catch((e: Error) => setMsg(e.message));
  useEffect(() => {
    void load();
    void loadLinks();
    // AI 在后台读完材料、整理完，或别处改了事实：重取
    return onDataChanged(() => {
      void load();
      void loadLinks();
    });
  }, [matterId]);
  // 这次定过的留在原位：变淡、能撤销，换个筛选或离开再收走（V57 界面评审第二轮第 23 条）
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const keep = (ids: readonly string[]): void => setKept((s) => new Set([...s, ...ids]));
  useEffect(() => setKept(new Set()), [show, look, matterId]);
  const undo = async (list: readonly FactRow[]): Promise<void> => {
    setMsg("");
    try {
      for (const f of list) await api.decideFact(matterId, f.fact_id, f.status === "confirmed" ? "confirm" : f.status === "rejected" ? "reject" : "reset");
    } catch (e) {
      setMsg((e as Error).message);
    }
    await load();
    notifyDataChanged();
  };
  const decide = async (f: FactRow, decision: "confirm" | "reject" | "reset") => {
    keep([f.fact_id]);
    setBusy(f.fact_id);
    setMsg("");
    try {
      await api.decideFact(matterId, f.fact_id, decision);
      if (decision !== "reset") toast(decision === "confirm" ? "已确认" : "已驳回", { label: "撤销", run: () => void undo([f]) });
      else toast("已撤销，回到没确认");
      await load();
      // 第 75 批（D-332）：打开着的成果预览与复核页随之刷新事实角标
      notifyDataChanged();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  /** 一起确认：逐条提交（内核逐条留痕）；中途出错停下，已确认的保留。 */
  const confirmAll = async (list: FactRow[]) => {
    setMsg("");
    setBulk({ done: 0, total: list.length });
    keep(list.map((f) => f.fact_id));
    const did: FactRow[] = [];
    try {
      for (let i = 0; i < list.length; i++) {
        await api.decideFact(matterId, list[i]!.fact_id, "confirm");
        did.push(list[i]!);
        setBulk({ done: i + 1, total: list.length });
      }
    } catch (e) {
      setMsg(`有一条没有确认成功，已停下：${(e as Error).message}`);
    } finally {
      setBulk(null);
      if (did.length > 0) toast(`已确认 ${did.length} 条`, { label: "撤销", run: () => void undo(did) });
      await load();
      notifyDataChanged();
    }
  };
  // 从图上、从要件页点过来的那一条：换到按日期看，露出来、展开、滚到眼前
  const want = facts?.some((f) => f.fact_id === sub) ? sub! : null;
  useEffect(() => {
    if (!want) return;
    setLook("time");
    setShow("all");
    const g = mergeFacts(facts!.filter((f) => f.status !== "rejected")).find((x) => x.rest.some((f) => f.fact_id === want));
    if (g) setUnfold((s) => new Set(s).add(g.lead.fact_id));
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-seen="${CSS.escape(want)}"]`);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
    });
  }, [want]);
  if (!facts) return msg ? <p className="muted">{msg}</p> : <ListSkeleton rows={4} label="正在读取事实" />;
  const n = factCounts(facts);
  const fileOf = new Map(docs.map((d) => [d.document_version_id, d.filename]));
  // 归了“内部，不提交”的材料里来的事实：时间线上一眼认得出，别写进交给法院、对方的文件（V56 产品评审）
  const internalDocs = new Set(docs.filter((d) => d.role === "internal").map((d) => d.document_version_id));
  const inner = (f: FactRow): boolean => !!f.document_version_id && internalDocs.has(f.document_version_id);
  const attrs = desk.view.facts;
  const live = facts.filter((f) => f.status !== "rejected");
  const odd = conflictingFacts(facts, links);
  const list = sortFactsByDate(facts.filter((f) => kept.has(f.fact_id) || (show === "all" ? f.status !== "rejected" : show === "conflict" ? f.status !== "rejected" && odd.has(f.fact_id) : f.status === show)));
  const locked = busy !== null || bulk !== null;
  const client = clientFacts(sortFactsByDate(facts), attrs);
  /** 一起确认：逐条提交、逐条留痕 */
  const confirmGroup = (xs: readonly FactRow[]) => confirmAll(xs.filter((f) => f.status === "proposed"));
  /** 同一件事的几条（V56 P2-9）：只露第一条，点开看全部；金额对不上的标红、不给一起确认 */
  const groupEl = (g: FactGroup<FactRow>): ReactNode => {
    if (g.rest.length === 0) return row(g.lead, g.lead.fact_id);
    const k = g.lead.fact_id;
    const all = [g.lead, ...g.rest];
    const open1 = unfold.has(k);
    const toggle = (
      <button type="button" className="btn-link fact-merge-toggle" aria-expanded={open1} onClick={() => setUnfold((s) => { const x = new Set(s); if (x.has(k)) x.delete(k); else x.add(k); return x; })}>
        {open1 ? "收起" : `另有 ${g.rest.length} 条说的是同一件事`}<Caret open={open1} />
      </button>
    );
    const warn = g.conflict && <p className="fact-conflict" role="note">几份材料写的金额不一样：{g.conflict.amounts.map((a) => `${a.toLocaleString()} 元`).join(" / ")}，先对照原文再确认</p>;
    const pend = all.filter((f) => f.status === "proposed");
    return (
      <li key={`g:${k}`} className="fact-merge">
        {open1 ? (
          !readOnly && !g.conflict && pend.length > 1 ? (
            <SeenConfirm ids={pend.map((f) => f.fact_id)} label={`这 ${pend.length} 条一起确认`} busy={locked} onConfirm={() => void confirmGroup(all)}>
              {warn}
              <ol className="facts-line">{all.map((f) => row(f, `${k}:${f.fact_id}`))}</ol>
            </SeenConfirm>
          ) : (
            <>
              {warn}
              <ol className="facts-line">{all.map((f) => row(f, `${k}:${f.fact_id}`))}</ol>
            </>
          )
        ) : (
          <>
            {warn}
            <ol className="facts-line">{row(g.lead, k)}</ol>
          </>
        )}
        {toggle}
      </li>
    );
  };
  const row = (f: FactRow, key: string): ReactNode => {
    const st = stanceLabel(attrs[f.fact_id], desk.view.fact_labels);
    return (
      <li key={key} className={`fact-row fact-${f.status}${want === f.fact_id ? " is-here" : ""}`} data-seen={f.fact_id} tabIndex={-1}>
        <time className="fact-date" dateTime={f.occurred_on ?? undefined}>{f.occurred_on ?? "日期不明"}</time>
        <span className="fact-dot" aria-hidden="true" title={FACT_STATE[f.status].label} />
        {/* 确认了的，时间线上的点是实心绿的；不再逐条标“已确认”（V57 界面评审第二轮） */}
        {f.status === "confirmed" && <span className="sr-only">{FACT_STATE.confirmed.label}</span>}
        <div className="fact-body">
          {/* 第 77 批：状态是紧跟事实右上角的彩色上标（无边框、无底色），与成果预览同一说法同一颜色 */}
          <div className="fact-text">
            {tokens(f.statement, map)}
            {/* 右边摆着“确认、驳回”就说明还没确认，不再逐条标一遍（V57 界面评审 41）；只能看的人没有按钮，仍写明 */}
            {(f.status === "rejected" || (f.status === "proposed" && readOnly)) && (
              <span className={`pill pill-${f.status === "rejected" ? "gray" : "orange"} fact-said`} title={FACT_STATE[f.status].title}>
                {FACT_STATE[f.status].label}
              </span>
            )}
            {st && f.status !== "rejected" && (
              <span className={`pill pill-${st.tone}`} title={STANCE_HINT[attrs[f.fact_id]!.stance]}>
                {st.text}
              </span>
            )}
            {st && attrs[f.fact_id]!.ai && <span className="an-ai">AI 列的</span>}
          </div>
          <div className="fact-meta">
            {f.amount_yuan !== null && <span className="fact-amount">{f.amount_yuan.toLocaleString()} 元</span>}
            <span>{factSourceText(f, fileOf)}</span>
            {inner(f) && (
              <span className="pill pill-gray" title="来自标了“内部，不提交”的材料：可以拿来想办法，不要写进交给法院或对方的文件">内部</span>
            )}
            {/* 第 79 批：引文落在扫描件认不准 / 校验不过的字上，确认前对照原件 */}
            {f.ocr_unclear && f.ocr_unclear.length > 0 && (
              <span className="fact-ocr" title={`扫描件此处识别不清，确认前请对照原件第 ${f.ocr_unclear[0]!.page_no} 页核对：${f.ocr_unclear.map((u) => u.context).join("；")}`}>
                原件识别不清：{f.ocr_unclear.map((u) => `“${u.text}”`).join("、")}
              </span>
            )}
            {attrs[f.fact_id]?.client && <span>可以给客户看</span>}
            {/* 序号（V16 第 41 批）：交付件里的“事实 12”就是这一条 */}
            {factRef(f) && <span className="fact-no">{factRef(f)}</span>}
            {!readOnly && f.document_version_id && f.quote && docs.some((d) => d.document_version_id === f.document_version_id && !d.quarantined_at) && (
              <button type="button" className="btn-link" onClick={() => setLinking({ document_version_id: f.document_version_id!, quote: restoredPlain(f.quote!, map) })}>
                连到另一段原文
              </button>
            )}
            <button type="button" className="btn-link" aria-expanded={open === key} onClick={() => setOpen((x) => (x === key ? null : key))}>
              {open === key ? "收起" : "详情"}<Caret open={open === key} />
            </button>
          </div>
          {open === key && <FactDetail f={f} text={restoredPlain(f.statement, map)} quote={f.quote ? restoredPlain(f.quote, map) : null} desk={desk} readOnly={readOnly} onClose={() => setOpen(null)} onSaved={() => void load()} />}
        </div>
        {!readOnly && (
          <div className="fact-actions">
            {f.status === "proposed" ? (
              <>
                <button className="btn-ghost btn-sm fact-confirm" disabled={locked} aria-busy={busy === f.fact_id} onClick={() => void decide(f, "confirm")}>
                  <Icon.check /> 确认
                </button>
                <button className="btn-link fact-reject" disabled={locked} onClick={() => void decide(f, "reject")}>
                  驳回
                </button>
              </>
            ) : (
              <>
                {f.status === "rejected" && (
                  <button className="btn-ghost btn-sm" disabled={locked} onClick={() => void decide(f, "confirm")}>
                    改为确认
                  </button>
                )}
                <button className="btn-link" disabled={locked} onClick={() => void decide(f, "reset")}>
                  撤销
                </button>
              </>
            )}
          </div>
        )}
      </li>
    );
  };
  return (
    <section className="facts">
      <div className="facts-head">
        <div className="facts-tabs" role="radiogroup" aria-label="怎么看">
          {LOOKS.map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={look === k} className={`facts-tab${look === k ? " on" : ""}`} onClick={() => setLook(k)}>
              {l}
            </button>
          ))}
        </div>
        {look !== "client" && look !== "chart" && (
          <FilterChips
            label="事实状态"
            items={TABS.filter(([k]) => show === k || k === "all" || (k === "conflict" ? odd.size > 0 : n[k] > 0)).map(([k, l]) => ({ key: k, label: l, n: k === "all" ? live.length : k === "conflict" ? odd.size : n[k], ...(k === "conflict" ? { tone: "danger" as const } : {}) }))}
            value={show}
            onChange={setShow}
          />
        )}
        {look !== "client" && look !== "chart" && n.confirmed === 0 && facts.length > 0 && <Tip text={FACTS_NOTE} label="这些事实怎么用" />}
        {!readOnly && look !== "client" && (
          <span className="facts-bulk">
            {bulk ? (
              <span className="muted" role="status">
                <BusyLabel busy>正在确认 {bulk.done} / {bulk.total}…</BusyLabel>
              </span>
            ) : null}
            {!desk.locked && !adding && (
              <button type="button" className="btn-ghost btn-sm" onClick={() => setAdding(true)}>
                加一条
              </button>
            )}
          </span>
        )}
      </div>
      {look === "client" && (
        <p className="facts-note muted">只列你勾了“可以给客户看”、已经确认、并且有材料出处的事实，不带内部状态和策略。这里只供查看，不会发给客户。{client.held.length > 0 && `另有 ${client.held.length} 条勾了、但还没确认或没有出处，没列进来。`}</p>
      )}
      {adding && look !== "client" && <AddFact desk={desk} docs={docs} onClose={() => setAdding(false)} onSaved={() => void load()} />}
      {look === "chart" ? (
        <CaseChart desk={desk} kind="timeline" />
      ) : look === "client" ? (
        client.show.length === 0 ? (
          <div className="facts-empty muted">还没有可以给客户看的事实。在“按日期”里打开一条的“详情”，勾上“可以给客户看”。</div>
        ) : (
          <ol className="facts-line" aria-label="给客户看的事实，按日期排列">
            {client.show.map((f) => (
              <li key={f.fact_id} className="fact-row">
                <time className="fact-date" dateTime={f.occurred_on ?? undefined}>{f.occurred_on ?? "日期不明"}</time>
                <span className="fact-dot" aria-hidden="true" />
                <div className="fact-body">
                  <div className="fact-text">{tokens(f.statement, map)}</div>
                  <div className="fact-meta">
                    <span>{factSourceText(f, fileOf)}</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )
      ) : list.length === 0 ? (
        <div className="facts-empty muted">
          {facts.length === 0 ? (desk.locked ? "还没有事实。" : "还没有事实。让 AI 把材料读一遍，有日期的会放到这里；也可以自己加，或在首页做一次“整理案卷”。") : show === "proposed" ? "没有待确认的事实。" : show === "confirmed" ? "还没有确认过的事实。" : show === "rejected" ? "没有驳回的事实。" : show === "conflict" ? "没有说法不一致的事实。" : "事实都驳回了。"}
        </div>
      ) : look === "issue" ? (
        factsByIssue(list, attrs, desk.view.issues).map((g) => (
          <div key={g.issue?.issue_id ?? "rest"} className="an-issue">
            <h3 className="an-issue-h">
              {g.issue ? (
                <>
                  <span className="an-tag">{issueTag(g.issue)}</span>
                  <span>{g.issue.text}</span>
                </>
              ) : (
                <span className="muted">还没对到争点的（{g.facts.length}）</span>
              )}
            </h3>
            {/* 按争点分批确认（V56 P2-9）：这一组每条都在屏幕上出现过，才能一起确认 */}
            {!readOnly && g.facts.filter((f) => f.status === "proposed").length > 1 ? (
              <SeenConfirm ids={g.facts.filter((f) => f.status === "proposed").map((f) => f.fact_id)} label={`确认这一组（${g.facts.filter((f) => f.status === "proposed").length}）`} busy={locked} onConfirm={() => void confirmGroup(g.facts)}>
                <ol className="facts-line">{g.facts.map((f) => row(f, `${g.issue?.issue_id ?? "rest"}:${f.fact_id}`))}</ol>
              </SeenConfirm>
            ) : (
              <ol className="facts-line">{g.facts.map((f) => row(f, `${g.issue?.issue_id ?? "rest"}:${f.fact_id}`))}</ol>
            )}
          </div>
        ))
      ) : (
        <>
          {(() => {
            const groups = mergeFacts(list.filter((f) => !inner(f)));
            const line = (
              <ol className="facts-line" aria-label={`${TABS.find(([k]) => k === show)![1]}的事实，按日期排列`}>
                {groups.map(groupEl)}
              </ol>
            );
            // 金额对不上的组要先对原文，不在这里一起确认；收着没点开的几条也不算看过
            const ids = groups.filter((g) => !g.conflict).flatMap((g) => (unfold.has(g.lead.fact_id) ? [g.lead, ...g.rest] : [g.lead])).filter((f) => f.status === "proposed" && !odd.has(f.fact_id)).map((f) => f.fact_id);
            return readOnly || ids.length < 2 ? line : (
              <SeenConfirm some ids={ids} label="确认看过的" busy={locked} onConfirm={(seen) => void confirmGroup(list.filter((f) => seen.includes(f.fact_id)))}>
                {line}
              </SeenConfirm>
            );
          })()}
          {list.some(inner) && (
            <details className="facts-inner">
              <summary>内部材料里来的 {list.filter(inner).length} 条：可以拿来想办法，不要写进交给法院或对方的文件</summary>
              <ol className="facts-line">{mergeFacts(list.filter(inner)).map(groupEl)}</ol>
            </details>
          )}
        </>
      )}
      {linking && (
        <PassageLinker
          matterId={matterId}
          docs={docs.filter((d) => !d.quarantined_at)}
          init={linking}
          onClose={() => setLinking(null)}
          onSaved={(v) => {
            setLinking(null);
            setLinks(v.links ?? []);
            notifyDataChanged();
          }}
        />
      )}
      {msg && (
        <p className="muted" role="status">
          {msg}
        </p>
      )}
    </section>
  );
}
