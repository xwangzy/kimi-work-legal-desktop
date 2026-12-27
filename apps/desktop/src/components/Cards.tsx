/**
 * 确认卡与提问卡（第 03 篇 §4.3、§8.2；第 02 篇 §9.5）。卡片内容由内核按待决审批重算（不采信 Agent 的说法），
 * 审批卡独立于聊天文本——模型输出里的“已批准”字样不触发任何权限。批准语义（本次 / 本任务内 / 改写后）不变，只改呈现（UIUX P0-5）。
 *
 * 写确认卡的规则（后续开发遵守）：
 * 1. 一张卡只问一件事，标题写成动词短语（“要联网查一条资料”）。
 * 2. 字段最多三项：会做什么 / 发给谁、发什么 / 费用；“为什么”放标题下一行灰字。
 * 3. 主按钮永远是最安全、又能让任务继续的选项（改写后检索）；风险更高的选项（按原文发出）收进“更多选项”并二次确认。
 * 4. “本任务内不再询问”做成勾选框，不单独占按钮。
 * 5. 过期不惩罚：说明跳过了什么。
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { ApprovalCard, QuestionAnswer, QuestionCard } from "../api.ts";
import { lawyerWords } from "../lib/lawyer-words.ts";
import { Markdown, tokens as renderTokens } from "./Markdown.tsx";
import { Icon } from "./Icons.tsx";
import { sendView } from "../lib/query-diff.ts";
import { airHeadings, SHORT_PLAN, splitPlan } from "../lib/plan-sections.ts";
import { decidedWords, planDecisions } from "../lib/plan-decisions.ts";
import { keep, peek, planWordsKey } from "../lib/carry-words.ts";
import { planWords } from "../lib/lawyer-words.ts";
import { answerText, asksIssuesPage, boxName, buildAnswers, isAnswered, needsWords, optionLabelText, pickOption, plainOption, splitQuestion, typeOther, unansweredCount, type AnswerDraft } from "../lib/question-answers.ts";

/** 卡片标题（动词短语，律师语言）。 */
export const KIND_TITLES: Record<ApprovalCard["kind"], string> = {
  plan: "请确认工作计划",
  search: "要联网查一条资料",
  fetch: "要打开一个网页",
  image: "要把图片直接发给 AI",
  budget: "本任务的用量上限到了",
  schedule: "要创建定时任务",
  stop: "要停下一项正在进行的计算",
  manual: "这一步需要你同意",
  connector: "要使用外部资料库",
  other: "这一步需要你同意",
};

function countdown(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function ApprovalCardView({ card, tokenMap, busy, onDecide }: {
  card: ApprovalCard;
  tokenMap?: Map<string, string | null>;
  busy?: boolean;
  onDecide: (d: { decision: "approve" | "reject"; scope?: "once" | "task"; variant?: "original" | "generalized"; feedback?: string }) => void;
}) {
  const [feedback, setFeedback] = useState("");
  const [showFeedback, setShowFeedback] = useState(false);
  const [forTask, setForTask] = useState(false);
  const [confirmOriginal, setConfirmOriginal] = useState(false);
  const [planFull, setPlanFull] = useState(false);
  /** 计划里要他定的几条：他另外写了的（按条号）；undefined＝按建议 */
  const [decided, setDecided] = useState<Record<number, string>>(() => peek<Record<number, string>>(planWordsKey(card.approval_id)) ?? {});
  useEffect(() => keep(planWordsKey(card.approval_id), Object.keys(decided).length > 0 ? decided : null), [card.approval_id, decided]);
  const [left, setLeft] = useState(() => Date.parse(card.expires_at) - Date.now());
  useEffect(() => {
    const t = setInterval(() => setLeft(Date.parse(card.expires_at) - Date.now()), 1000);
    return () => clearInterval(t);
  }, [card.expires_at]);
  const expired = left <= 0;
  const urgent = !expired && left < 120_000;
  const variants = card.variants ?? [];
  const taskOk = card.scope_options.includes("task");
  // 检索卡：改写后的一般性查询是安全默认；“按原文”只在允许时出现（L3a 只能改写后），且收进更多选项（第 02 篇 §8.3）
  const isSearchCred = variants.length > 0;
  const generalizedOk = variants.includes("generalized");
  const originalOk = !isSearchCred || variants.includes("original");
  const timer = (
    <span className={`cc-exp${urgent ? " cc-exp-urgent" : ""}`}>{expired ? "已超时" : urgent ? `${countdown(left)} 后自动跳过` : ""}</span>
  );
  if (expired) {
    return (
      <div className={`card-confirm card-${card.kind} card-expired`} aria-live="polite">
        <div className="cc-head"><Icon.shield /> {KIND_TITLES[card.kind]} {timer}</div>
        <p className="muted">已超时，助手跳过了这一步。需要的话，可以在下方追问里让它重新做这一步。</p>
      </div>
    );
  }
  if (card.kind === "plan") {
    // 按钮只放在卡片最后：计划出来时页面停在底部，要他拍板的按钮就在眼前（V57 界面评审）；正文默认露“怎么审 / 会交出什么 / 需要你决定的事”，“步骤”等其余各节展开全文看（lib/plan-sections）；不再用内滚动框
    const { items: asks, rest: plan } = planDecisions(planWords(card.preview.plan ?? ""));
    const words = decidedWords(asks, decided);
    const airy = airHeadings(plan);
    const parts = splitPlan(airy);
    const folds = parts.restTitles.length > 0 && plan.length > SHORT_PLAN;
    const folded = folds && !planFull;
    const planActions = (
      <div className="cc-actions">
        <button className="btn-primary" disabled={busy} onClick={() => onDecide({ decision: "approve", scope: "once", ...(words ? { feedback: words } : {}) })}>{words ? "按我定的开始" : "按这个计划开始"}</button>
        {showFeedback ? (
          // V14 第 39 批（V13 W6 复测真实发生）：“提修改意见”原位变成“退回修改”，连点两下就以缺省文字“请按意见修改计划”退回了计划。
          // 没写意见时不能退回；可以收起输入框
          <>
            <button className="btn-ghost" disabled={busy || !feedback.trim()} title={feedback.trim() ? "" : "先写下你希望怎么改"} onClick={() => onDecide({ decision: "reject", feedback: feedback.trim() })}>退回修改</button>
            <button className="btn-link" disabled={busy} onClick={() => setShowFeedback(false)}>收起</button>
          </>
        ) : (
          <button className="btn-ghost" disabled={busy} onClick={() => setShowFeedback(true)}>提修改意见</button>
        )}
      </div>
    );
    const feedbackBox = <textarea className="cc-feedback" placeholder="写下你希望怎么改（会转给助手）" value={feedback} onChange={(e) => setFeedback(e.target.value)} autoFocus />;
    return (
      <div className="card-confirm card-plan" aria-live="polite">
        <div className="cc-head"><Icon.list /> 请确认工作计划 {timer}</div>
        <div className="cc-why">助手会按这个计划做：同意就开始{asks.length > 0 ? `；下面有 ${asks.length} 件事要你定，不动就按它的建议办` : ""}。要大改，写下修改意见退回给它。{card.preview.outline_next ? "动笔之前，它还会把论点和依据列给你确认一次。" : ""}</div>
        <div className="cc-plan">
          {plan ? <Markdown text={folded ? parts.head : airy} tokenMap={tokenMap} /> : <p className="muted">（计划正文为空）</p>}
        </div>
        {folded && parts.steps.length > 0 && (
          <div className="cc-steps">
            <span className="cc-steps-h">分 {parts.steps.length} 步</span>
            <ol>{parts.steps.map((t, i) => <li key={i}>{renderTokens(t, tokenMap)}</li>)}</ol>
          </div>
        )}
        {(card.preview.unchecked ?? []).length > 0 && (
          <p className="cc-unchecked">计划里的合计{card.preview.unchecked!.map((x) => `“${x}”`).join("、")}还没有用计算工具核过，动手时会重新算，以算出来的为准。</p>
        )}
        {asks.length > 0 && (
          <div className="cc-asks" role="group" aria-label="需要你决定的事">
            <span className="cc-steps-h">要你定的 {asks.length} 件事</span>
            <ol>
              {asks.map((it, i) => (
                <li key={i}>
                  <span>{renderTokens(it.ask, tokenMap)}</span>
                  <span className="cc-ask-pick">
                    {it.advice && (
                      <span className="seg" role="radiogroup" aria-label="怎么定">
                        <button type="button" role="radio" aria-checked={decided[i] === undefined} className={`seg-btn${decided[i] === undefined ? " on" : ""}`} onClick={() => setDecided(({ [i]: _, ...rest }) => rest)}>按建议</button>
                        <button type="button" role="radio" aria-checked={decided[i] !== undefined} className={`seg-btn${decided[i] !== undefined ? " on" : ""}`} onClick={() => setDecided((d) => ({ ...d, [i]: d[i] ?? "" }))}>我来定</button>
                      </span>
                    )}
                    {decided[i] !== undefined || !it.advice ? (
                      <input className="cc-ask-in" aria-label={`第 ${i + 1} 件怎么定`} autoFocus={!!it.advice} value={decided[i] ?? ""} placeholder={it.advice ? "写你的决定" : "写你的决定；不写就由助手按材料定，写进核对清单"} onChange={(e) => setDecided((d) => ({ ...d, [i]: e.target.value }))} />
                    ) : (
                      <span className="muted">{renderTokens(it.advice, tokenMap)}</span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className="cc-bottom">
          {folds && (
            <button className="btn-link cc-fold" aria-expanded={!folded} onClick={() => setPlanFull(folded)}>
              {folded ? `展开全文（另有 ${parts.restTitles.length} 节：${parts.restTitles.join("、")}）` : "收起全文"}
            </button>
          )}
          {showFeedback && feedbackBox}
          {planActions}
        </div>
      </div>
    );
  }
  const sendText = isSearchCred && generalizedOk ? card.preview.send_generalized : card.preview.send_original;
  const approve = () =>
    onDecide(
      isSearchCred
        ? generalizedOk
          ? { decision: "approve", scope: forTask && taskOk ? "task" : "once", variant: "generalized" }
          : { decision: "approve", scope: "once", variant: "original" }
        : { decision: "approve", scope: forTask && taskOk ? "task" : "once" },
    );
  return (
    <div className={`card-confirm card-${card.kind}`} aria-live="polite">
      <div className="cc-head">
        <Icon.shield /> {KIND_TITLES[card.kind]} {timer}
      </div>
      {card.why && <div className="cc-why">{card.why}</div>}
      <dl className="cc-body">
        <dt>会做什么</dt>
        {/* 检索卡一律不显示 Agent 写的标题（可能含改写前的当事人名称，UIUX 增量评审 P0-B；复核 B4-B15：没有改写变体的检索卡同样不显示）；
            实际发出的内容见下一行，原文只在“更多选项”里出现 */}
        <dd>{card.kind === "search" ? "联网检索公开的法律资料" : renderTokens(card.title, tokenMap)}</dd>
        <dt>发给谁、发什么</dt>
        <dd>
          {card.destination}
          {isSearchCred && generalizedOk && card.preview.send_original !== undefined && card.preview.send_generalized !== undefined && card.preview.send_original !== card.preview.send_generalized ? (
            <QuerySend original={card.preview.send_original} rewritten={card.preview.send_generalized} />
          ) : (
            sendText !== undefined && <div className="cc-send">将发出：“{sendText}”</div>
          )}
          {card.preview.url && <div className="cc-send mono">{card.preview.url}</div>}
          {card.preview.detail && <div>{renderTokens(card.preview.detail, tokenMap)}</div>}
        </dd>
        {card.cost && (
          <>
            <dt>预计用量</dt>
            <dd>{card.cost}</dd>
          </>
        )}
      </dl>
      {card.agent_note && (
        <details className="cc-details">
          <summary>查看助手给出的理由</summary>
          <div className="cc-note">{renderTokens(lawyerWords(card.agent_note), tokenMap)}</div>
        </details>
      )}
      {card.why_detail && (
        <details className="cc-details">
          <summary>为什么要问我</summary>
          <div className="cc-note">{card.why_detail}</div>
        </details>
      )}
      <div className="cc-actions">
        {(generalizedOk || originalOk) && !card.reject_only && (
          <button className="btn-primary" disabled={busy} onClick={approve}>
            {isSearchCred ? (generalizedOk ? "用改写后的查询检索" : "按原文检索") : "允许"}
          </button>
        )}
        {card.reject_only ? (
          <button className="btn-primary" disabled={busy} onClick={() => onDecide({ decision: "reject", feedback: card.reject_only!.feedback })}>
            {card.reject_only.label}
          </button>
        ) : (
          <button className="btn-ghost" disabled={busy} onClick={() => onDecide({ decision: "reject", feedback: "律师拒绝了该动作" })}>
            {card.kind === "search" ? "不查了" : "不允许"}
          </button>
        )}
      </div>
      {taskOk && (
        <label className="cc-check">
          <input type="checkbox" checked={forTask} onChange={(e) => setForTask(e.target.checked)} />
          {isSearchCred ? "这个任务后面的检索都按改写后的说法发出，不再问我" : card.kind === "connector" ? "这个任务后面取法条原文，不再问我（查企业、查案例仍会问）" : "这个任务后面的同类操作不再问我"}
        </label>
      )}
      {isSearchCred && generalizedOk && originalOk && card.preview.send_original !== undefined && (
        <details className="cc-details">
          <summary>更多选项</summary>
          {confirmOriginal ? (
            <div className="cc-more">
              <p>原文会包含当事人名称：“{card.preview.send_original}”。确定按原文发出吗？</p>
              <button className="btn-ghost btn-danger" disabled={busy} onClick={() => onDecide({ decision: "approve", scope: "once", variant: "original" })}>确定按原文检索（仅这一次）</button>
              <button className="btn-link" onClick={() => setConfirmOriginal(false)}>取消</button>
            </div>
          ) : (
            <button className="btn-link" onClick={() => setConfirmOriginal(true)}>按原文检索（会发出当事人名称）</button>
          )}
        </details>
      )}
    </div>
  );
}

/** 输入框按内容自动增高，最多 4 行（V16）。 */
function autoGrow(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
  const pad = el.offsetHeight - el.clientHeight + parseFloat(getComputedStyle(el).paddingTop || "0") + parseFloat(getComputedStyle(el).paddingBottom || "0");
  el.style.height = `${Math.min(el.scrollHeight, line * 4 + pad)}px`;
  el.style.overflowY = el.scrollHeight > line * 4 + pad ? "auto" : "hidden";
}

export function QuestionCardView({ card, tokenMap, busy, onAnswer, outlineLock, issuesHref, issuesNote, onIssues, aside }: {
  card: QuestionCard;
  /** 题目上方的一行：事项里还没带给助手的材料 */
  aside?: ReactNode;
  tokenMap?: Map<string, string | null>;
  busy?: boolean;
  onAnswer: (answers: Record<string, QuestionAnswer>) => void;
  /**
   * 论点确认题和别的题在同一张卡里（第 31 批）：“已确认……”这一项跟着上面的论点卡走——论点卡确认前不能选（否则助手以为确认了、
   * 文书工具却拒绝出文书），确认后自动选上；“先不起草”照常可选。
   */
  outlineLock?: { qid: string; confirm: string; confirmed: boolean };
  /** 本事项的争点页。提问里让律师先去争点页定的，给一个直达的入口；回来后接着在这里答。 */
  issuesHref?: string;
  /** 争点页现在定到哪里了：题目是提问那一刻写的，回来时可能已经定完 */
  issuesNote?: string | null;
  onIssues?: () => void;
}) {
  // 选项与“其他”互斥（复核 B4-B16：此前“其他”有文字时静默覆盖已选项，界面上两者同时呈选中）
  const [draft, setDraft] = useState<AnswerDraft>({ sel: {}, other: {} });
  const lockQid = outlineLock?.qid;
  const lockConfirmed = outlineLock?.confirmed ?? false;
  const lockConfirm = outlineLock?.confirm;
  useEffect(() => {
    if (lockQid && lockConfirm && lockConfirmed) setDraft((d) => ({ sel: { ...d.sel, [lockQid]: [lockConfirm] }, other: { ...d.other, [lockQid]: "" } }));
  }, [lockQid, lockConfirm, lockConfirmed]);
  const { sel, other } = draft;
  const answered = isAnswered(card.questions, draft);
  /** 一次看一题（V57：四道题、十几个选项铺开超过一屏，打开看到的是最后一题）：答完自动到下一道没答的，答过的收成一行、点开能改 */
  const asked = card.questions.filter((q) => q.id !== lockQid);
  const [openQ, setOpenQ] = useState<string | null>(asked[0]?.id ?? null);
  const goTo = (id: string | null): void => {
    setOpenQ(id);
    if (id) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-q="${CSS.escape(id)}"] .q-option`)?.focus());
  };
  const nextOf = (q: (typeof asked)[number], d: AnswerDraft): string | null => [...asked.slice(asked.indexOf(q) + 1), ...asked].find((x) => x.id !== q.id && unansweredCount([x], d) > 0)?.id ?? null;
  const choose = (q: (typeof asked)[number], oid: string): void => {
    const next = pickOption(draft, q, oid);
    setDraft(next);
    // 选项要另写说明的停在这一题，光标进输入框；多选的由律师自己点“下一题”
    const o = q.options.find((x) => x.id === oid);
    if (o && needsWords(o)) return void requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-q="${CSS.escape(q.id)}"] .q-other`)?.focus());
    if (q.multi_select) return;
    const to = nextOf(q, next);
    if (to) goTo(to);
  };
  // 键号真能按：焦点在哪一题就选哪一题，不在题里时选第一道没答的；正在打字时不管
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const at = document.activeElement as HTMLElement | null;
      if (busy || e.metaKey || e.ctrlKey || e.altKey || !/^[1-9]$/.test(e.key) || at?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at?.tagName ?? "") || document.querySelector("[aria-modal=true]")) return;
      const here = root.current?.contains(at) ? at?.closest<HTMLElement>("[data-q]")?.dataset.q : undefined;
      const q = asked.find((x) => x.id === (here ?? openQ)) ?? asked.find((x) => unansweredCount([x], draft) > 0);
      const o = q?.options[Number(e.key) - 1];
      if (!q || !o) return;
      e.preventDefault();
      choose(q, o.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const missing = unansweredCount(card.questions, draft);
  const plain = (t: string): string => boxName(lawyerWords(t));
  const idBase = useId();
  // 第 67 批（V41 工作线 A）：论点确认题和别的题同卡时，论点那题不再整组铺开（上方论点卡就是它的作答处），只留一行状态；
  // 卡头改成“还要你定 n 件事”，只数其余的题。作答内容不变（确认后自动选上“已确认……”，buildAnswers 照旧）
  const others = outlineLock ? card.questions.filter((q) => q.id !== outlineLock.qid) : card.questions;
  const missingOthers = unansweredCount(others, draft);
  // 第三轮评审：“先不起草”不再挤在状态行里，放到底部按钮区（与“跳过 / 确定”并排的文字按钮）；
  // 点了即作答：论点题选“先不起草”，其余题按已选的交（没选的为 skipped，与“跳过”同一口径），作答形状不变
  const lockQ = outlineLock && !outlineLock.confirmed ? card.questions.find((q) => q.id === outlineLock.qid) : undefined;
  const stopOpt = lockQ ? (lockQ.options.find((o) => /^先不起草/.test(o.label.trim())) ?? lockQ.options.find((o) => o.id !== outlineLock!.confirm)) : undefined;
  return (
    <div ref={root} className="card-confirm card-question">
      <div className="cc-top">
        <div className="cc-head"><Icon.question /> {outlineLock ? `还要你定 ${others.length} 件事` : "等你定一下"}</div>
      </div>
      {aside}
      {card.questions.map((q) => outlineLock && q.id === outlineLock.qid ? (
        <div key={q.id} className={`q-lock${outlineLock.confirmed ? " is-done" : ""}`} role="status" aria-label="论点确认">
          <span className="q-lock-dot" aria-hidden="true" />
          <span className="q-lock-text">{outlineLock.confirmed ? "论点已确认，按确认的论点起草" : "论点在上方卡片确认，确认后这里自动选上"}</span>
        </div>
      ) : asked.length > 1 && q.id !== openQ ? (
        <button key={q.id} type="button" className="q-fold" data-q={q.id} aria-expanded={false} onClick={() => goTo(q.id)}>
          <span className="q-fold-no">{asked.indexOf(q) + 1}</span>
          <span className="q-fold-text">
            <span>{renderTokens(splitQuestion(plain(q.question)).ask, tokenMap)}</span>
            {answerText(q, draft) && <small>{renderTokens(lawyerWords(answerText(q, draft)), tokenMap)}</small>}
          </span>
          {answerText(q, draft) ? <Icon.check /> : <Icon.down />}
        </button>
      ) : (
        <div key={q.id} className="q-block" data-q={q.id}>
          <div className="q-text" id={`${idBase}-${q.id}`}>{asked.length > 1 && <span className="q-fold-no">{asked.indexOf(q) + 1}</span>}<span>{renderTokens(splitQuestion(plain(q.question)).ask, tokenMap)}</span></div>
          {splitQuestion(plain(q.question)).lead && <p className="q-lead">{renderTokens(splitQuestion(plain(q.question)).lead, tokenMap)}</p>}
          {issuesHref && asksIssuesPage(q) && (
            <div className="q-text">
              {issuesNote && <b>{issuesNote}</b>}<a className="btn-link" href={`#${issuesHref}`} onClick={onIssues}>去争点页</a>
            </div>
          )}
          {q.notes && (
            <div className="q-notes" role="note">
              {(q.notes.untold ?? []).length > 0 && <b>选之前看一眼：材料里还有这{(q.notes.untold ?? []).length > 1 ? "几" : ""}条</b>}
              {(q.notes.untold ?? []).map((u) => (
                <p key={u.quote}>
                  “{renderTokens(u.quote, tokenMap)}”<small>见《{renderTokens(u.file.replace(/\.\w+$/, ""), tokenMap)}》</small>
                  <span className="q-why">{renderTokens(lawyerWords(u.why), tokenMap)}</span>
                </p>
              ))}
              {q.notes.unchecked && <p>{q.notes.unchecked === "part" ? "材料只对了一部分，没列出来的不等于没有。选之前请自己看一眼材料。" : "这几道题没有拿材料核过，选之前请自己看一眼材料。"}</p>}
              {(q.notes.assumed ?? []).map((a) => <p key={a}>题目里顺带写的“{renderTokens(lawyerWords(a), tokenMap)}”不算你定了。有别的意见，写在补充说明里。</p>)}
            </div>
          )}
          <div className="q-options" role={q.multi_select ? "group" : "radiogroup"} aria-labelledby={`${idBase}-${q.id}`}>
            {q.options.map((o, i) => {
              const on = (sel[q.id] ?? []).includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  role={q.multi_select ? "checkbox" : "radio"}
                  aria-checked={on}
                  className={`q-option${on ? " on" : ""}`}
                  onClick={() => choose(q, o.id)}
                >
                  <span>
                    {renderTokens(plain((q.notes?.untold ?? []).length > 0 ? plainOption(o.label) : optionLabelText(o.label)), tokenMap)}
                    {o.description && <small>{renderTokens(plain(o.description), tokenMap)}</small>}
                  </span>
                  <span className="q-key" aria-hidden="true">{on ? <Icon.check /> : i + 1}</span>
                </button>
              );
            })}
          </div>
          {/* V16：多行、随内容自动增高（最多 4 行），律师写一句完整的话看得全；提交逻辑不变 */}
          <textarea className="q-other" rows={1} placeholder="补充说明：选项之外的，或选了之后还要交代的" aria-label="补充说明" value={other[q.id] ?? ""} ref={autoGrow} onChange={(e) => { autoGrow(e.target); setDraft((d) => typeOther(d, q, e.target.value)); }} />
          {asked.length > 1 && unansweredCount([q], draft) === 0 && nextOf(q, draft) && (
            <div className="q-next"><button type="button" className="btn-link" onClick={() => goTo(nextOf(q, draft))}>下一题</button></div>
          )}
        </div>
      ))}
      {/* 不能提交的原因写在卡片上（读屏与触屏也能看到），不只放在按钮的悬停提示里 */}
      {!answered && (
        <div className="cc-hint muted">
          {outlineLock && missing > missingOthers
            ? missingOthers > 0 ? `还有 ${missingOthers} 件没选；在上方确认论点后才能点确定。` : "已选好；在上方确认论点后点确定。"
            : `${card.questions.length > 1 ? `还有 ${missing} 题未选：` : ""}先选一个选项，或在“补充说明”里写下你的意思。`}
        </div>
      )}
      <div className="cc-actions">
        {lockQ && stopOpt && (
          <button type="button" className="btn-link q-stop" disabled={busy} onClick={() => onAnswer(buildAnswers(card.questions, pickOption(draft, lockQ, stopOpt.id)))}>
            {renderTokens(lawyerWords(optionLabelText(stopOpt.label)), tokenMap)}
          </button>
        )}
        {/* 都选好了：没有“其余”可跳 */}
        {missing > 0 && (
          <button className="btn-ghost" disabled={busy} onClick={() => onAnswer(buildAnswers(card.questions, draft))} title={outlineLock ? "不回答，AI 会先停在这里，不写稿子" : "不回答，AI 按自己的判断往下做，并在答复里写明没问到的"}>{card.questions.some((q) => isAnswered([q], draft)) ? "其余跳过" : "跳过"}</button>
        )}
        <button className="btn-primary" disabled={busy || !answered} onClick={() => onAnswer(buildAnswers(card.questions, draft))}>
          确定
        </button>
      </div>
    </div>
  );
}

/** 检索将发出的改写稿：改写处加底色；原文被去掉的部分只说“去掉了几处”，不在首屏显示（UIUX 增量评审 P0-B）。 */
function QuerySend({ original, rewritten }: { original: string; rewritten: string }) {
  // 卡片每秒随倒计时重渲染：差异只在查询变化时重算（复核 B4-B15）
  const v = useMemo(() => sendView(original, rewritten), [original, rewritten]);
  const removedText = v.removedCount > 0 ? `已去掉 ${v.removedCount} 处当事人信息` : "";
  return (
    <div className="cc-send" aria-label={`将发出：${rewritten}。${removedText}`}>
      将发出：“
      {v.shown.map((p, i) => (p.kind === "added" ? <mark key={i} className="q-diff-add">{p.text}</mark> : <span key={i}>{p.text}</span>))}”
      {removedText && <div className="cc-note muted">不会发出当事人名称。</div>}
    </div>
  );
}
