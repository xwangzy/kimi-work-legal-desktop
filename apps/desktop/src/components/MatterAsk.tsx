/**
 * 事项里随时说一句话（V55 恢复第 3 项）：每个页签底下都有的输入框，和说完之后看进展的抽屉。
 *
 * - 认方法、带哪些材料、大概多久，沿用首页那一套（pickMethod + 开始面板的一行确认），律师按“开始”才发起；
 * - 缺省带上正在看的那一项（可以去掉），缺省接着最近那件事说（沿用原会话），也可以另开一件；
 * - 发起后留在这一页，抽屉里看进展、回答在哪里、交了什么；完整过程仍在执行页。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, onKernelEvent, type Matter, type MaterialFile, type RunPolicyView, type RunProgress } from "../api.ts";
import { nav } from "../App.tsx";
import { matterAsk, type AskContext, type AskedNext, type Draft, type LengthTarget, type MatterDraft, type Thread, type ViewingRef } from "../api-matter-ask.ts";
import { invokeExpect } from "../api-home.ts";
import { aiStopped } from "../lib/ai-block.ts";
import { answerFirst, answerLead, askCompact, askPlaceholder, asksOnly, compareHref, draftChoice, fileHref, followLead, needsYou, plainLead, queuedNote, refersBack, startsAnew, touchesNamed, viewingKey, wantsEdit, targetLine, type DraftPicked } from "../lib/matter-ask.ts";
import { directPlan } from "../lib/ask-direct.ts";
import { QueueRows } from "./AskQueue.tsx";
import { holdScroll } from "../lib/hold-scroll.ts";
import { docWords, keep } from "../lib/carry-words.ts";
import { BUSY_MISS, choiceOf, pickMethod, type Choice, type Picked } from "../lib/pick-card.ts";
import { learnedApi } from "../api-learned.ts";
import type { RouteResult, RouteTarget } from "../api-home.ts";
import { RouteInfo, RouteLine } from "./RouteLine.tsx";
import { expectText, expectTip, type Expect } from "../lib/quick-start.ts";
import { matterLine, SCENARIOS } from "../lib/scenarios.ts";
import { cardForLine } from "../lib/method-catalog.ts";
import { notifyDataChanged, onDataChanged, QUEUE_CHANGED, QUEUED_STARTED } from "../lib/events.ts";
import { RUN_STATUS_LABELS, TERMINAL_STATUSES } from "../lib/labels.ts";
import { restoredPlain, restoreTokens, hasTokens } from "../lib/tokens.ts";
import { RunTrouble } from "./RunTrouble.tsx";
import { phaseLine, progressView } from "../lib/progress.ts";
import { toolLabel } from "../lib/timeline.ts";
import { lengthText, overText } from "../lib/length-target.ts";
import { Working } from "./Activity.tsx";
import { AiBlockLine } from "./AiBlockLine.tsx";
import { RunProcess } from "./RunProcess.tsx";
import { BusyLabel, KimiPulse } from "./Loading.tsx";
import { Icon } from "./Icons.tsx";
import { LengthPick } from "./LengthPick.tsx";
import { Markdown } from "./Markdown.tsx";
import { Select } from "./Select.tsx";
import { answerChoice, defaultChoice, type ModeChoice } from "./ModeSelector.tsx";
import { launchRun, prepareStart, RunSheet, type PendingStart } from "./RunSheet.tsx";
import { namesClear, namesLeft } from "./SendPoints.tsx";
import { ScenarioStart } from "./ScenarioStart.tsx";
import { DictateButton } from "./Dictate.tsx";
import { KbForRun } from "./KbForRun.tsx";
import { NO_KNOWLEDGE } from "../lib/kb-page.ts";
import { AskInput, type AskHandle } from "./AskInput.tsx";
import type { ComposerSubmission } from "@zr-legal/kimi-ui";
import { attachToMatter, pickForComposer, realFile } from "../lib/attach.ts";
import { saidText } from "../lib/goal-brief.ts";
import { METHOD_SKILLS, withoutSkill } from "../lib/method-skills.ts";

/** 一行确认：要改的那份几份都像时还没定（pending 为空），律师点了哪份再准备。 */
interface Plain {
  pending: PendingStart | null;
  lead: string;
  expect: Expect | null;
  words: string;
  docs: readonly string[];
  /** 接着的是哪一件 */
  on?: string;
  edits?: DraftPicked;
  /** 直接答的：想要成稿时改走哪个做法（null = 照原话写一份） */
  file?: { alt: Choice | null };
}
/** 这句话怎么处理：直接做、开哪张卡、另给一行。 */
type Way = { do: "direct"; target?: Draft | MatterDraft | null; edits?: DraftPicked; answer?: boolean; alt?: Choice | null } | { do: "hit"; hit: Choice };

type Docs = { document_version_id: string; filename: string; supersedes?: string | null; quarantined_at?: string | null; created_at?: string }[];

/** 律师自己动了抽屉 */
const HANDS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
export function MatterAsk(p: {
  matter: Matter;
  docs: Docs;
  policy: RunPolicyView | null;
  viewing: ViewingRef | null;
  /** 记录里点了“接着说” */
  follow: Thread | null;
  onFollowUsed: () => void;
  /** 别处（待办）带过来的一句话；n 变了就再带一次 */
  seed?: { text: string; n: number; /** 首页已经按过发送：不用再按一次 */ send?: boolean } | null;
  /** 点了“发起任务”：n 变了就把光标放进来 */
  focusAsk?: number;
  onBasis: () => void;
  onImport: (f: FileList | MaterialFile[]) => Promise<void> | void;
  onChanged: () => void;
}) {
  const mid = p.matter.matter_id;
  const [text, setText] = useState("");
  const [ctx, setCtx] = useState<AskContext | null>(null);
  const [fresh, setFresh] = useState(false);
  /** 接着还是另开，律师自己点过就不再替他换 */
  const chose = useRef(false);
  const [chosen, setChosen] = useState<Thread | null>(null);
  const [dropped, setDropped] = useState("");
  const [length, setLength] = useState<LengthTarget | null>(null);
  const [matching, setMatching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [card, setCard] = useState<(Picked & { text: string; docs: string[]; named?: boolean }) | null>(null);
  /** 去处不是方法时的一行 */
  const [line1, setLine1] = useState<{ route: RouteResult; text: string; docs: string[] } | null>(null);
  /** 输入框里附上的文件 → 存进本事项后的材料编号 */
  const saved = useRef(new Map<string, string[]>());
  const [note, setNote] = useState("");
  const [plain, setPlain] = useState<Plain | null>(null);
  const [sheet, setSheet] = useState<PendingStart | null>(null);
  const [toNames, setToNames] = useState(false);
  const [drawer, setDrawer] = useState<string | null>(null);
  const box = useRef<AskHandle | null>(null);
  const seed = p.seed ?? null;
  const seedSend = useRef("");
  useEffect(() => {
    if (!seed) return;
    setText(seed.text);
    setFresh(!seed.send);
    seedSend.current = seed.send ? seed.text : "";
    setPlain(null);
    setLine1(null);
    setTimeout(() => box.current?.focus(), 0);
  }, [seed?.n]);
  useEffect(() => void (p.focusAsk && box.current?.focus()), [p.focusAsk]);
  const go = useRef<HTMLButtonElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const key = viewingKey(p.viewing);
  const asked = useRef(0);

  const loadCtx = useCallback(() => {
    const n = ++asked.current;
    matterAsk
      .context(mid, p.viewing)
      .then((c) => n === asked.current && setCtx(c))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mid, key]);
  useEffect(() => {
    const a = onDataChanged(loadCtx);
    const b = onKernelEvent((m) => {
      if (m?.type === "run.settled" || m?.type === "cloud.synced") loadCtx();
    });
    return () => {
      a();
      b();
    };
  }, [loadCtx]);
  // 刚在页头记了客户授权、改了保护级别：马上再问一次，不等下一次轮询
  const allowed = `${p.matter.consent_status}|${p.matter.basis_state ?? ""}|${p.matter.data_level ?? ""}|${p.matter.lifecycle ?? ""}`;
  useEffect(loadCtx, [allowed, loadCtx]);
  useEffect(() => {
    if (!ctx?.live && !ctx?.ai_block?.soft) return;
    const t = setInterval(loadCtx, 4000);
    return () => clearInterval(t);
  }, [ctx?.live?.run_id, ctx?.ai_block?.soft, loadCtx]);
  // 断网、额度、登录状态会自己变：停在这一页时也隔一会儿看一次，回到窗口时马上看
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && loadCtx(), 20_000);
    window.addEventListener("focus", loadCtx);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", loadCtx);
    };
  }, [loadCtx]);
  // 输入框现在多高：上手浮标据此停在它上方（styles-ask.css）
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty("--ask-dock-h", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--ask-dock-h");
    };
  }, []);
  useEffect(() => {
    if (!p.follow) return;
    setChosen(p.follow);
    setFresh(false);
    p.onFollowUsed();
    box.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.follow]);
  useEffect(() => {
    if (plain) go.current?.focus();
  }, [plain]);

  const follow = chosen?.follow ? { ...chosen.follow, title: chosen.title } : (ctx?.follow ?? null);
  const viewing = ctx?.viewing && dropped !== key ? ctx.viewing : null;
  const viewingRef: ViewingRef | null = viewing ? p.viewing : null;
  const answer = answerChoice(p.policy);
  const stopped = aiStopped(ctx?.ai_block ?? null);
  // 只差记一次授权的：回车直接打开记录框，记完接着发（V57 产品负责人评审：按了回车什么都不发生，记完还要再按一次）
  const canRecord = stopped && ctx?.ai_block?.next?.to === "basis" && (p.matter.my_role === undefined || p.matter.my_role === "owner");
  const held = useRef<ComposerSubmission | null>(null);
  useEffect(() => {
    const h = held.current;
    if (stopped || !ctx || !h) return;
    held.current = null;
    if (h.text.trim() === text.trim()) void send(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopped, ctx]);
  const live = ctx?.live ?? null;
  const open = card !== null || plain !== null;
  // 没在输入、也没有要律师看的提示时收成一行，把首屏让给事实和材料（V56 UI 评审：1100×720 下分析台一条都看不到）
  const [focused, setFocused] = useState(false);
  /** 正在看的是排着的哪一件：开始之后把它划掉 */
  const looking = useRef<string | null>(null);
  useEffect(() => void (looking.current = null), [mid]);
  // 排着的那件轮到了、已经开始：在这个事项里的，打开进展
  useEffect(() => {
    const on = (e: Event): void => {
      const d = (e as CustomEvent<{ matterId: string; runId: string }>).detail;
      if (d?.matterId === mid) setDrawer(d.runId);
    };
    window.addEventListener(QUEUED_STARTED, on);
    return () => window.removeEventListener(QUEUED_STARTED, on);
  }, [mid]);

  const started = useCallback(
    (runId: string) => {
      setText("");
      setCard(null);
      setPlain(null);
      setSheet(null);
      setLength(null);
      setFresh(false);
      chose.current = false;
      setChosen(null);
      setDrawer(runId);
      if (looking.current) void matterAsk.queueDone(looking.current, { run_id: runId }).catch(() => {});
      looking.current = null;
      notifyDataChanged();
    },
    [],
  );

  /** 接着哪件事、本事项写出来的稿子：律师在记录里点了“接着说”的，接那一件 */
  const at = (): AskContext | null => (ctx ? { ...ctx, follow } : null);
  /** 没有合适的方法，或律师选了不用方法：接着那件事说，或照描述另做一件。 */
  const direct = async (words: string, picked: readonly string[], o: { answer?: boolean; go?: boolean; target?: Draft | MatterDraft | null; edits?: Plain["edits"]; file?: Plain["file"] } = {}): Promise<void> => {
    const base = { words, docs: picked, ...(o.edits ? { edits: o.edits } : {}), ...(o.file ? { file: o.file } : {}) };
    if (o.edits && !o.target) return setPlain({ ...base, pending: null, lead: "", expect: null });
    const plan = directPlan({ words, docs: picked, fresh, answer: !!o.answer, target: o.target ?? null, ...(o.edits?.also ? { also: o.edits.also } : {}), viewing: viewingRef, length }, at(), new Set(p.docs.map((d) => d.document_version_id)));
    if (plan.openDoc) return setPlain({ ...base, pending: null, lead: "", expect: null, edits: { options: o.edits?.options ?? [], title: o.target!.title, named: true } });
    setBusy(true);
    setErr("");
    try {
      const pending = await prepareStart(p.matter, { goal: plan.goal, scenario: "a1.agent_task", documentIds: plan.documentIds, choice: (o.answer ? answer : null) ?? defaultChoice(p.policy) }, { viewing: plan.viewing, length, stay: started, docNames: p.docs.filter((d) => plan.documentIds.includes(d.document_version_id)).map((d) => d.filename), ...(plan.followOf ? { followOf: plan.followOf } : {}), ...(plan.replyOf ? { replyOf: plan.replyOf } : {}) });
      setCard(null);
      setLine1(null);
      const dw = pending.estimate.data_where;
      // 话里有像人名、又没换成代号的：先给他看一眼
      if (dw?.start_blocked || dw?.warning || (dw?.send_summary?.suspects.said ?? 0) > 0) return setSheet(pending);
      // 刚在上一行里点过怎么做，没有要他先看的提示就直接开始，不再问第二遍
      // 材料里还有像姓名的没换成代号，这份说明又没看过：留一行让他看见，不直接发
      if (o.go && namesClear(p.matter.matter_id, dw)) return void (await launchRun({ ...pending, length }));
      // 没套方法的，问一句和写一份差很多：有本人的记录才说多久，不拿通用范围充数
      const expect = plan.followOf ? null : await invokeExpect(null, false).then((e) => (e.from === "own" ? e : null), () => null);
      const n = plan.documentIds.length;
      const lead = o.answer ? answerLead(plan.followTitle, n || p.docs.length) : plan.replyOf ? "带着刚才那次问答，在写它的那件事里接着改。" : plan.followTitle ? followLead(plan.followTitle, n) : plainLead(p.docs.length);
      setPlain({ ...base, pending, lead, expect: o.answer ? null : expect, ...(plan.followTitle ? { on: plan.followTitle } : {}) });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** 没认出技能是因为 AI 服务忙：确认卡上说一句 */
  const missed = useRef(false);
  /** 说的是改哪一份、问一句、还是要用某个做法。 */
  const wayOf = async (words: string, docs: readonly string[]): Promise<Way> => {
    const line = matterLine(p.matter);
    const noFile = docs.length === 0 && !p.docs.some((d) => words.includes(d.filename.replace(/\.[A-Za-z0-9]{1,8}$/, "")));
    // 改本事项里已经写出来的稿子（V56 第八轮界面评审 S2）：上一件是问一句的，也找得到稿子
    const c = noFile && (wantsEdit(words) || touchesNamed(words)) ? draftChoice(words, fresh ? [] : (follow?.drafts ?? []), ctx?.drafts ?? []) : null;
    // “把起诉状和证据目录里的名称都写全称”没有“改”字，点了名就是在改它
    const edits = c && (c.named || wantsEdit(words)) ? c : null;
    const target = c?.title ? (c.options.find((d) => d.title === c.title) ?? null) : null;
    const back = !fresh && !!follow && docs.length === 0 && refersBack(words);
    // 点了名要改写出来的那份，就去改那份：不再认做法，免得“把起诉状和证据目录里的名称写全”变成重新起草一遍（V57 第九轮界面评审必改 1）
    if (edits && (back || refersBack(words) || (c!.named && !startsAnew(words)))) return { do: "direct", target, edits };
    if (back) return { do: "direct", ...(asksOnly(words) && answer ? { answer: true, alt: null } : {}) };
    missed.current = false;
    const hit = await pickMethod(mid, words, line, setMatching, p.matter?.stance, () => void (missed.current = true));
    const card = hit && "card" in hit ? hit.card.card : null;
    // “把违约金那段改短”“把答辩状第二部分改短一点”：要改的是写出来的那份，不是材料里的合同
    if (edits && (!card || card.skill === "doc-revise")) return { do: "direct", target, edits };
    // 问一句的先直接答，要成稿的另点（S7）；审合同、查企业、查法条不算问一句
    if (answer && answerFirst(words, card?.skill) && !(hit && "line" in hit && hit.line.lead.channel !== "qa")) return { do: "direct", answer: true, alt: hit && "card" in hit ? hit : null };
    return hit ? { do: "hit", hit } : { do: "direct" };
  };
  const act = async (w: Way, words: string, docs: string[]): Promise<void> => {
    if (w.do === "hit") return go1(w.hit, words, docs);
    return direct(words, docs, { ...(w.answer ? { answer: true, file: { alt: w.alt ?? null } } : {}), ...(w.edits ? { edits: w.edits, target: w.target ?? null } : {}) });
  };
  const send = async (s: ComposerSubmission): Promise<void> => {
    const words = s.text.trim();
    if (words && !busy && !matching && canRecord) {
      held.current = s;
      return p.onBasis();
    }
    if (!words || busy || matching || stopped) return;
    setErr("");
    setPlain(null);
    const docs = [...new Set([...s.mentionedDocumentIds, ...s.attachments.flatMap((a) => saved.current.get(a.fileId) ?? [])])];
    const named = SCENARIOS.find((c) => c.id === s.skillIds[0]);
    if (named && !live) return setCard({ card: cardForLine(named, matterLine(p.matter), SCENARIOS), text: withoutSkill(words, named.title), docs, named: true });
    const w: Way = named ? { do: "hit", hit: { card: { card: named } } } : await wayOf(words, docs);
    if (!live) return act(w, words, docs);
    // 上一件还在做：排到事项上，换页、刷新都在；做完就接着开始（D-617）。要他先选、先看材料的，做完再给确认卡
    const go = w.do === "direct" && (!w.edits || (!!w.target && !w.edits.also));
    setBusy(true);
    try {
      const r = await matterAsk.queueAdd(mid, words, go ? "go" : "card", { ...(docs.length > 0 ? { document_ids: docs } : {}), ...(fresh ? { fresh } : {}), ...(length ? { length } : {}), ...(viewingRef ? { viewing: viewingRef } : {}), ...(w.do === "direct" && w.answer ? { answer: true } : {}), ...(w.do === "direct" && w.target ? { draft: w.target.title } : {}), ...(chosen?.follow ? { chosen: chosen.follow.run_id } : {}) });
      setCtx((c) => (c ? { ...c, queued: r.queued } : c));
      setText("");
      setLength(null);
      window.dispatchEvent(new Event(QUEUE_CHANGED));
      notifyDataChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** 轮到了、要他看一眼的那件：照平常发出那样给确认。 */
  const look = async (q: AskedNext): Promise<void> => {
    if (busy || matching || stopped) return;
    setErr("");
    setText(q.words);
    if (q.body.length) setLength(q.body.length);
    const docs = q.body.document_ids ?? [];
    const w = await wayOf(q.words, docs);
    looking.current = q.queue_id;
    await act(w, q.words, [...docs]);
  };
  useEffect(() => {
    if (!ctx || !seedSend.current) return;
    const words = seedSend.current;
    seedSend.current = "";
    void send({ text: words, skillIds: [], mentionedDocumentIds: [], attachments: [] } as unknown as ComposerSubmission);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, seed?.n]);
  // 确认卡收起来了、没有开始：这件还排着
  const looked = open || line1 !== null || sheet !== null || busy || matching;
  useEffect(() => {
    if (!looked) looking.current = null;
  }, [looked]);
  const queued = ctx?.queued ?? [];
  const ready = queued.find((q) => q.state === "ready");
  // 停在这一页等着的：轮到了直接给确认，不用再点一下；正在打字的不打断
  const shown = useRef("");
  useEffect(() => {
    if (!ready || live || open || text.trim() || shown.current === ready.queue_id || busy || matching || stopped) return;
    shown.current = ready.queue_id;
    void look(ready);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready?.queue_id, live, open, busy, matching, stopped]);
  const go1 = async (hit: Choice | null, words: string, docs: string[]): Promise<void> => {
    setCard(null);
    setLine1(null);
    if (!hit) return direct(words, docs);
    if ("card" in hit) setCard({ ...hit.card, text: words, docs });
    else setLine1({ route: hit.line, text: words, docs });
  };
  const switchTo = async (route: RouteResult, t: RouteTarget, words: string, docs: string[]): Promise<void> => go1(choiceOf(route, await learnedApi.methods().catch(() => ({ mine: [], shared: [] })), t), words, docs);
  const upload = useCallback(async (blob: Blob, name: string) => {
    const r = await attachToMatter(mid, realFile(blob as File));
    if (r.go) nav(r.go);
    setNote([...r.fails, ...r.notes].join("\n"));
    if (r.documentIds.length === 0) throw new Error(r.fails[0] ?? "这份文件没有加进材料");
    const fileId = `att-${crypto.randomUUID()}`;
    saved.current.set(fileId, r.documentIds);
    onChanged.current();
    return { fileId, name, mediaType: "" };
  }, [mid]);
  const onChanged = useRef(p.onChanged);
  onChanged.current = p.onChanged;
  const searchFiles = async (q: string) => p.docs.filter((d) => !d.quarantined_at && d.filename.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50).map((d) => ({ path: `kwl-doc:${d.document_version_id}`, name: d.filename, kind: "file" as const }));
  const begin = async (): Promise<void> => {
    if (!plain?.pending || busy) return;
    setBusy(true);
    setErr("");
    try {
      await launchRun({ ...plain.pending, length });
    } catch (e) {
      setErr((e as Error).message);
      loadCtx();
    } finally {
      setBusy(false);
    }
  };

  const lostOf = plain?.edits?.title ? plain.edits.options.find((d) => d.title === plain.edits!.title) : undefined;
  const lost = lostOf && !plain!.pending && !busy && "follow" in lostOf && !lostOf.follow ? lostOf : null;
  return (
    <>
      {/* 抽屉开着时输入框挪到抽屉底下：看着进展接着说，不被抽屉盖住 */}
      <div
        ref={dock}
        className={`ask-dock${drawer ? " in-drawer" : ""}${askCompact({ focused, text, open, live: !!live, err: !!err, blocked: !!ctx?.ai_block, drawer: !!drawer }) ? " compact" : ""}`}
        data-open={open || undefined}
        onPointerDownCapture={(e) => holdScroll(e.currentTarget)}
        // 光标进了输入框才展开。点“看进展、撤回”时不展开：按下的一瞬间底栏变高，按钮跑开，松手就落空了（V57 第四轮界面评审必改 1）
        onFocus={(e) => (e.target.isContentEditable || e.target.matches("input, textarea, .composer *")) && setFocused(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocused(false)}
      >
        {card && (
          <div className="ask-pop">
            <ScenarioStart
              key={`${card.method?.id ?? ""}${card.card.id}`}
              {...(card.method ? { method: card.method } : {})}
              card={card.card}
              matter={p.matter}
              matters={[p.matter]}
              onMatterChange={() => {}}
              onNewMatter={() => nav(`/start/${card.card.id}`)}
              documentsFor={mid}
              documents={p.docs}
              policy={p.policy}
              initialExtra={card.text}
              picked={card.docs}
              onImport={p.onImport}
              onDocsChanged={p.onChanged}
              onMatterUpdated={p.onChanged}
              onClose={() => setCard(null)}
              viewing={viewingRef}
              onStarted={started}
              quick={{ unsure: !card.named && (!card.route || card.route.by === "local"), onSwitch: () => nav("/methods"), onPlain: () => void direct(card.text, card.docs, { go: true }), ...(answer ? { onAnswer: () => void direct(card.text, card.docs, { answer: true, go: true }) } : {}), ...(card.route ? { info: <RouteInfo route={card.route} stance={p.matter.stance} onAlt={(t) => void switchTo(card.route!, t, card.text, card.docs)} /> } : {}) }}
            />
          </div>
        )}
        {line1 && <RouteLine matterId={mid} route={line1.route} text={line1.text} busy={busy} onDirect={() => void direct(line1.text, line1.docs, { go: true })} onAlt={(t) => void switchTo(line1.route, t, line1.text, line1.docs)} onClose={() => setLine1(null)} />}
        {plain && (
          <section className="quick ask-pop" aria-label="开始前看一眼" onKeyDown={(e) => e.key === "Escape" && setPlain(null)}>
            <div className="quick-main">
              {plain.lead}
              {plain.edits && <DraftPick drafts={plain.edits.options} title={plain.edits.title} also={plain.edits.also} busy={busy} onPick={(t) => void direct(plain.words, plain.docs, { edits: { options: plain.edits!.options, title: t, named: true }, target: plain.edits!.options.find((d) => d.title === t) ?? null })} />}
              {!plain.edits && viewing && `会带上你${viewing.kind === "document" ? "刚看的" : "正在看的"}${/^\d/.test(viewing.label) ? " " : ""}${viewing.label}。`}
              {plain.expect && <span className="quick-time" title={expectTip(plain.expect)}>{expectText(plain.expect)}</span>}
            </div>
            {/* 接着往下做、照写的做：以前存过的相关知识在这里也带得上（V57 产品负责人第二、三轮：从这条路进去、接着改一份稿子，都完全不提知识库）；问一句的不问 */}
            {plain.pending && !plain.file && (
              <KbForRun matterId={p.matter.matter_id} goal={plain.words} value={plain.pending.knowledge ?? NO_KNOWLEDGE} onChange={(knowledge) => setPlain((x) => (x?.pending ? { ...x, pending: { ...x.pending, knowledge } } : x))} />
            )}
            {missed.current && plain.pending && !plain.edits && !plain.file && (
              <p className="quick-why" role="status">
                {BUSY_MISS}
                <button type="button" className="btn-link" onClick={() => nav("/methods")}>换个技能</button>
              </p>
            )}
            {lost && <p className="quick-why" role="status">写《{lost.title}》的那件事接不上了，不能在这里接着改。打开它，你刚写的话会带过去，点一下就让 AI 照着改。</p>}
            <div className="quick-foot">
              {lost ? (
                <button ref={go} type="button" className="btn btn-primary btn-sm" onClick={() => (keep(docWords(String(lost.artifact_version_id)), plain.words), nav(`/doc/${lost.artifact_version_id}`))}>
                  打开这份文书
                </button>
              ) : (
                <button ref={go} type="button" className="btn btn-primary btn-sm" disabled={busy || !plain.pending} aria-busy={busy} onClick={() => void begin()}>
                  <BusyLabel busy={busy} busyText="正在开始…">
                    开始 <span aria-hidden="true">⏎</span>
                  </BusyLabel>
                </button>
              )}
              {plain.file && (
                <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => (setPlain(null), void (plain.file!.alt ? go1(plain.file!.alt, plain.words, [...plain.docs]) : direct(plain.words, plain.docs)))}>
                  要一份 Word{plain.file.alt && "card" in plain.file.alt ? `：${plain.file.alt.card.card.title}` : ""}
                </button>
              )}
              {plain.pending && (
                <button type="button" className="btn-link" onClick={() => (setToNames(namesLeft(plain.pending!.estimate.data_where) > 0), setSheet(plain.pending))}>
                  {namesLeft(plain.pending.estimate.data_where) > 0 ? `另有 ${namesLeft(plain.pending.estimate.data_where)} 处像姓名的文字没换成代号，去核对` : "发什么、怎么做"}
                </button>
              )}
              <span className="spacer" />
              <button type="button" className="icon-btn" aria-label="收起" title="收起（Esc）" onClick={() => setPlain(null)}>
                <Icon.x />
              </button>
            </div>
          </section>
        )}
        {err && <div className="banner banner-red ask-err" role="alert">{err}</div>}
        {live && drawer !== live.run_id && (
          <div className="ask-live" role="status">
            {!needsYou(live.status) && <KimiPulse />}
            {/* 写着下一句时，在框外说一声按发送会怎样；框里的字不变灰、不转圈（V57 界面评审第五轮） */}
            <span>{text.trim() ? queuedNote(live.status) : needsYou(live.status) ? (RUN_STATUS_LABELS[live.status] ?? "等你处理") : "AI 正在做上一件事"}</span>
            <button type="button" className="btn-link" onClick={() => setDrawer(live.run_id)}>
              看进展
            </button>
          </div>
        )}
        <QueueRows rows={queued.filter((q) => q.queue_id !== looking.current || !open)} liveStatus={live?.status ?? null} onErr={setErr} onChanged={() => { loadCtx(); notifyDataChanged(); }} onLook={(q) => void look(q)} onEdit={(q) => { setText(q.words); setFresh(!!q.body.fresh); setTimeout(() => box.current?.focus(), 0); }} />
        <AskInput
          scopeKey={`ask:${mid}`}
          handle={box}
          value={text}
          onChange={(t) => {
            setText(t);
            if (!t.trim()) chose.current = false;
            if (follow && !chose.current) setFresh(startsAnew(t));
            setPlain(null);
            setLine1(null);
          }}
          placeholder={askPlaceholder(follow ? { ...(ctx as AskContext), follow } : ctx, fresh, !!live && !drawer)}
          // 正在准备的是发出的那句话：这时再发不算
          submitDisabled={busy || matching || (stopped && !canRecord)}
          sending={busy || matching}
          skills={METHOD_SKILLS}
          searchFiles={searchFiles}
          pickFiles={pickForComposer}
          upload={upload}
          onNotify={(n) => n.severity === "error" && setErr([n.title, n.message].filter(Boolean).join("："))}
          onSubmit={(s) => void send(s)}
          footer={
            <div className="ask-foot">
              {ctx?.ai_block ? (
                <AiBlockLine block={ctx.ai_block} matterId={mid} readOnly={p.matter.my_role !== undefined && p.matter.my_role !== "owner"} onBasis={p.onBasis} onChanged={() => { p.onChanged(); loadCtx(); }} />
              ) : matching ? (
                <span className="muted" role="status">正在看用哪个技能…</span>
              ) : (
                <>
                  {viewing && (
                    <span className="doc-chip ask-chip" title="说的话会带上它">
                      <span className="ask-chip-t">{viewing.kind === "document" ? "刚看的" : "正在看"} {viewing.label}</span>
                      <button type="button" aria-label={`不带上${viewing.label}`} onClick={() => setDropped(key)}>×</button>
                    </span>
                  )}
                  {follow && (
                    <span className="ask-thread">
                      {fresh ? "另开一件" : <span className="ask-chip-t" title={plain?.on ?? follow.title}>接着〈{plain?.on ?? follow.title}〉</span>}
                      <button type="button" className="btn-link" onClick={() => { chose.current = true; setFresh((v) => !v); setPlain(null); }}>
                        {fresh ? "接着上一件" : "另开一件"}
                      </button>
                    </span>
                  )}
                </>
              )}
              <span className="spacer" />
              <DictateButton target={box} disabled={stopped || busy || matching} offCloud={p.matter.data_level === "L3b"} />
              {!stopped && <LengthPick compact keep={!fresh && !!follow} value={length} onChange={setLength} />}
              {note && <p className="composer-note">{note}</p>}
            </div>
          }
        />
      </div>
      {sheet && <RunSheet pending={sheet} names={toNames} onClose={() => (setSheet(null), setToNames(false))} />}
      {drawer && <AskDrawer matterId={mid} runId={drawer} onRun={started} onClose={() => { setDrawer(null); box.current?.focus(); }} onSettled={() => { loadCtx(); notifyDataChanged(); }} />}
    </>
  );
}

/** 要改的是哪一份；写出过几份的可以换。几份都像、又没点名的，不替他挑。 */
function DraftPick({ drafts, title, also, busy, onPick }: { drafts: readonly (Draft | MatterDraft)[]; title: string | null; also?: readonly (Draft | MatterDraft)[] | undefined; busy: boolean; onPick: (title: string) => void }) {
  const one = drafts.find((d) => d.title === title);
  const several = one && also && also.length > 0;
  if (drafts.length < 2) return <span>要改的是<b>《{title}》</b>第 {one?.version ?? 1} 版。</span>;
  return (
    <span className="ask-draft">
      {several ? targetLine(one, also) : title === null ? "要改哪一份？" : "要改的是"}
      <Select value={several ? "" : (title ?? "")} disabled={busy} aria-label="要改的是哪一份" placeholder={several ? "只改一份…" : "选一份"} options={drafts.map((d) => ({ value: d.title, label: `《${d.title}》第 ${d.version} 版` }))} onChange={onPick} />
    </span>
  );
}

/** 交出来的一份：多少字、比上次看的那版改了什么。 */
function FileNote({ a }: { a: any }) {
  if (!a) return null;
  const t = lengthText(a.length, { short: true, since: a.since?.version });
  return (
    <>
      {t && <span className="muted"> {t}</span>}
      {overText(a.length) && <span className="length-over"> {overText(a.length)}</span>}
      {a.since && /\.docx$/i.test(String(a.filename ?? "")) && (
        <a className="tl-diff" href={`#${compareHref(a.artifact_version_id, a.since.artifact_version_id)}`} title={`和第 ${a.since.version} 版逐段对照`}>
          看改了什么
        </a>
      )}
    </>
  );
}

/** 抽屉：这件事说到哪、做到哪、交了什么。不挡住左边，关掉不影响任务。 */
function AskDrawer({ matterId, runId, onRun, onClose, onSettled }: { matterId: string; runId: string; onRun: (runId: string) => void; onClose: () => void; onSettled: () => void }) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [status, setStatus] = useState("");
  const [names, setNames] = useState<Map<string, string | null>>(new Map());
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [liveText, setLiveText] = useState("");
  const [version, setVersion] = useState(0);
  const [lens, setLens] = useState<Map<string, any>>(new Map());
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  const body = useRef<HTMLDivElement>(null);
  /** 停在最底下时跟着最新内容走；律师往上翻看时不拽回来 */
  const stick = useRef(true);
  /** 律师最近一次动滚轮、触摸、按键的时刻 */
  const hand = useRef(0);
  const touched = (): void => void (hand.current = Date.now());
  const closeBtn = useRef<HTMLButtonElement>(null);
  const done = TERMINAL_STATUSES.includes(status);
  const loadThread = useCallback(() => {
    matterAsk
      .thread(matterId, runId)
      .then((r) => setThread(r.thread))
      .catch((e) => setErr((e as Error).message));
  }, [matterId, runId]);
  useEffect(() => {
    setThread(null);
    setStatus("");
    setErr("");
    setLiveText("");
    setProgress(null);
    loadThread();
    stick.current = true;
    landed.current = "";
    closeBtn.current?.focus();
  }, [loadThread]);
  const settled = useRef(false);
  /** 重新运行还是同一个任务：再盯一轮 */
  const [round, setRound] = useState(0);
  useEffect(() => {
    settled.current = false;
    if (round > 0) setStatus("");
    let on = true;
    const tick = async (): Promise<void> => {
      try {
        const g = await api.getRun(runId);
        if (!on) return;
        setNow(Date.now());
        setStatus(String(g.run.status));
        setVersion(Number(g.run.status_version));
        setLens(new Map(g.artifacts.map((a: any) => [a.artifact_version_id, a])));
        if (TERMINAL_STATUSES.includes(g.run.status)) {
          if (!settled.current) {
            settled.current = true;
            loadThread();
            onSettled();
          }
          return;
        }
        const i = await api.interactions(runId).catch(() => null);
        if (!on || !i) return;
        setProgress(i.progress ?? null);
        setLiveText(i.live_text ?? "");
      } catch (e) {
        if (on) setErr((e as Error).message);
      }
    };
    void tick();
    const t = setInterval(() => !settled.current && void tick(), 1200);
    return () => {
      on = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, round]);
  const toEnd = useCallback(() => {
    if (stick.current) body.current?.scrollTo({ top: body.current.scrollHeight });
  }, []);
  // 做完了：停在答复开头，不停在过程中段，也不停在答复末尾
  const landed = useRef("");
  const unland = useRef<() => void>(() => {});
  useEffect(() => {
    const reply = done ? body.current?.querySelector<HTMLElement>("[data-last] .ask-reply") : null;
    if (!reply) return toEnd();
    if (landed.current === `${runId}#${round}`) return;
    landed.current = `${runId}#${round}`;
    const box = body.current;
    if (!stick.current || !box) return;
    // 按两者在屏幕上的实际位置算：答复外面还套着定位过的盒子，offsetTop 不是到抽屉顶的距离，第一句会被标题栏切掉（第九轮界面评审）
    const land = (): void => {
      const now = box.querySelector<HTMLElement>("[data-last] .ask-reply");
      if (now) box.scrollTo({ top: Math.max(0, box.scrollTop + now.getBoundingClientRect().top - box.getBoundingClientRect().top - 4) });
    };
    land();
    // 完整答复、引用卡、成果卡陆续画出来，高度还在变：接着校几次；律师自己动了就不再管（第十轮界面评审）
    unland.current();
    const timers = [120, 400, 900, 1600, 2600].map((ms) => setTimeout(land, ms));
    const stop = (): void => {
      timers.forEach(clearTimeout);
      for (const e of HANDS) box.removeEventListener(e, stop);
    };
    for (const e of HANDS) box.addEventListener(e, stop, { passive: true });
    timers.push(setTimeout(stop, 2700));
    unland.current = stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toEnd, thread, done, status, liveText, progress]);
  useEffect(() => () => unland.current(), [runId, round]);
  // 自己按了停：按钮随即没了，光标落到“接着做”，不落在“收起”上
  const stopped = useRef(false);
  useEffect(() => {
    if (!done || !stopped.current) return;
    let n = 0;
    const t = setInterval(() => {
      const next = body.current?.querySelector<HTMLElement>("[data-next]");
      if (!next && ++n < 20) return;
      clearInterval(t);
      stopped.current = false;
      next?.setAttribute("data-landed", "");
      next?.focus({ preventScroll: true });
    }, 100);
    return () => clearInterval(t);
  }, [done]);
  // 窗口变了、输入框变高时也不让最新一轮被挡住
  useEffect(() => {
    if (!body.current) return;
    const ro = new ResizeObserver(() => !landed.current && toEnd());
    ro.observe(body.current);
    return () => ro.disconnect();
  }, [toEnd]);
  // 进展与正在写的文字是代号形态：在本机还原成原文再显示
  useEffect(() => {
    const raw = `${liveText}\n${JSON.stringify(progress ?? "")}`;
    if (hasTokens(raw)) restoreTokens(matterId, raw).then(setNames).catch(() => {});
  }, [matterId, liveText, progress]);
  const plain = (s: string): string => restoredPlain(s, names);
  const pv = useMemo(() => progressView(progress), [progress]);
  const last = thread?.turns[thread.turns.length - 1]?.id;
  return (
    <aside className="ask-drawer" aria-label={thread ? `〈${thread.title}〉` : "进展"} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header className="ask-drawer-h">
        <b title={thread?.title}>{thread ? `〈${thread.title}〉` : "进展"}</b>
        <a className="btn-link" href={`#/run/${runId}/${matterId}`}>
          完整过程
        </a>
        <button ref={closeBtn} type="button" className="icon-btn" aria-label="收起" title="收起（Esc）" onClick={onClose}>
          <Icon.x />
        </button>
      </header>
      <div ref={body} className="ask-drawer-b" onWheel={touched} onTouchMove={touched} onPointerDown={touched} onKeyDown={touched} onScroll={(e) => {
        const b = e.currentTarget;
        const near = b.scrollHeight - b.scrollTop - b.clientHeight < 40;
        // 内容自己变高也会触发滚动事件：只有律师刚动过手，才算他滚开了（第十一轮界面评审 V8）
        if (near) stick.current = true;
        else if (Date.now() - hand.current < 800) {
          stick.current = false;
          hand.current = Date.now();
        }
      }}>
        {err && <div className="banner banner-red" role="alert">{err}</div>}
        {thread?.turns.map((t) => (
          <section key={t.id} className="ask-turn" {...(t.id === last ? { "data-last": "" } : {})}>
            <p className="ask-said">{t.said || saidText(t.ask, t.card) || t.title}</p>
            {t.id === runId && status && !t.foreign && <RunProcess key={`${runId}#${round}`} matterId={matterId} runId={runId} progress={progress} running={!done && !needsYou(status)} />}
            {t.id === runId && !done && (
              <div className="ask-now" role="status">
                {needsYou(status) ? (
                  <p className="ask-you">
                    {RUN_STATUS_LABELS[status]}：<a href={`#/run/${runId}/${matterId}`}>去处理</a>
                  </p>
                ) : (
                  <Working label={plain(pv.retry ?? (status === "queued" ? "排队中，马上开始" : (phaseLine(progress, now, toolLabel) ?? "正在处理")))} />
                )}
                {pv.todo && (
                  <ul className="ask-todo">
                    {pv.todo.items.map((x) => (
                      <li key={x.text} data-state={x.state}>
                        <span aria-hidden="true">{x.mark}</span> {plain(x.text)}
                      </li>
                    ))}
                  </ul>
                )}
                {liveText && <Markdown text={liveText} tokenMap={names} />}
                <StopRun runId={runId} version={version} onErr={setErr} onStopped={() => (stopped.current = true)} />
              </div>
            )}
            {t.reply && (
              <div className="ask-reply">
                <Markdown text={t.reply} />
              </div>
            )}
            {t.id === last && t.id === runId && done && !["succeeded", "partial"].includes(status) && (
              <RunTrouble matterId={matterId} runId={runId} onRun={(id) => (id === runId ? setRound((n) => n + 1) : onRun(id))} />
            )}
            {t.files.length > 0 && (
              <ul className="tl-files">
                {t.files.map((f) => (
                  <li key={f.artifact_version_id}>
                    <a href={`#${fileHref(f, t, matterId)}`}>{f.filename}</a>
                    <FileNote a={lens.get(f.artifact_version_id)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
        {!thread && !err && <p className="ask-phase"><KimiPulse />正在载入…</p>}
      </div>
    </aside>
  );
}

function StopRun({ runId, version, onErr, onStopped }: { runId: string; version: number; onErr: (m: string) => void; onStopped: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost btn-sm"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        api
          .cancelRun(runId, version)
          .then(onStopped)
          .catch((e) => onErr((e as Error).message))
          .finally(() => setBusy(false));
      }}
    >
      停
    </button>
  );
}
