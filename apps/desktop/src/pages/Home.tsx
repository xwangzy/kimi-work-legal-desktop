/**
 * 首页（第 03 篇 §4.2；用户拍板按律师业务线组织；UIUX P0-2 / Demo 融合 §4.1–4.2）。
 * V56 版式（对照 Kimi Work 首页）：品牌字标 → 一行“等我处理”（点开看全部）→ 原厂输入框 → 托盘（事项、材料、专业数据库）→
 * 按律师办什么事分的标签 + 六张技能卡。首页只有一个重心：输入框。
 * 描述任务即可，命中业务场景时给出建议、不自动切换；点胶囊是两段式开始面板（“给什么 → 得到什么”的完整口径在面板里与悬停提示里）。
 * 所有场景尚未通过法律质量门槛：胶囊上不逐张标“试用”，页脚统一写一行（Z3 #16、V-a）。
 */
import { markReturn, takeStartOrigin } from "../lib/start-origin.ts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { learnedApi } from "../api-learned.ts";
import { methodFor, methodIdOf } from "../lib/learned-page.ts";
import { api, onKernelEvent, type Matter, type MaterialFile, type QuotaStatus, type RunPolicyView, planMaterialImports } from "../api.ts";
import { modelChoices } from "../lib/model-choices.ts";
import { useModelCatalog } from "../components/ModelPicker.tsx";
import { consumeNewMatterRequest, nav, NEW_MATTER } from "../App.tsx";
import { quotaNotice } from "../lib/quota-notice.ts";
import { importResultText, visibleMaterials, type MaterialLike } from "../lib/material-folder.ts";
import { BUSY_MISS, choiceOf, pickMethod, type Choice } from "../lib/pick-card.ts";
import { AnswerLine, RouteInfo, RouteLine } from "../components/RouteLine.tsx";
import { matterAsk } from "../api-matter-ask.ts";
import { answerFirst, asksOnly, draftChoice, refersBack, startsAnew, touchesNamed, wantsEdit } from "../lib/matter-ask.ts";
import { handOver } from "../lib/handoff.ts";
import { homeInbox, type HomeInbox, type RouteResult, type RouteTarget } from "../api-home.ts";
import { cardForLine, defaultArea } from "../lib/method-catalog.ts";
import { AreaPicker } from "../components/AreaPicker.tsx";
import { dismissed } from "../lib/hint-dismiss.ts";
import { HomeWordmark } from "../components/Brand.tsx";
import { HomeBrief } from "../components/HomeBrief.tsx";
import { TrustInbox, TrustQuiet, useTrustHome } from "../components/TrustInbox.tsx";
import "../styles-home.css";
import { Composer, type ComposerValue } from "../components/Composer.tsx";
import { answerChoice, defaultChoice } from "../components/ModeSelector.tsx";
import { MatterPlace } from "../components/MatterPlace.tsx";
import { NewMatterDialog } from "../components/NewMatter.tsx";
import { CloudDownNotice, useCloudDown } from "../components/CloudNotice.tsx";
import { launchRun, prepareStart, RunSheet, type PendingStart } from "../components/RunSheet.tsx";
import { namesClear } from "../components/SendPoints.tsx";
import { ScenarioStart } from "../components/ScenarioStart.tsx";
import { matterLine, SCENARIOS, type ScenarioCard, startMatterFor } from "../lib/scenarios.ts";
import { Icon } from "../components/Icons.tsx";
import { offerAsVersion } from "../lib/word-offer.ts";
import { backendDownText, importFailText } from "../lib/errors.ts";
import { WaitBlock } from "../components/Loading.tsx";
import { countProgress } from "../lib/waiting.ts";
import { scopedKey } from "../lib/profile-scope.ts";

/** 额度提示条关掉后记住的键（同一周期同一情形不再提示；lib/quota-notice.ts）。 */
const QUOTA_DISMISS_KEY = "kwl.home.quota-dismissed";
import { scenarioIcon } from "../components/ScenarioIcon.tsx";
export { scenarioIcon };

/** 正文去掉附件与引用留下的“《名称》”和空白，只比律师写的话 */
const wordsOf = (goal: string): string => goal.replace(/《[^》]*》/g, "").replace(/\s+/g, "");

export function Home({ presetMatterId, startScenario }: { presetMatterId?: string | undefined; startScenario?: string | undefined }) {
  const [matters, setMatters] = useState<Matter[]>([]);
  const [matterId, setMatterId] = useState<string | null>(presetMatterId ?? null);
  const [docs, setDocs] = useState<{ document_version_id: string; filename: string }[]>([]);
  // docs 属于哪个事项（开始面板切换事项时据此判断新事项的材料是否已到）
  const [docsFor, setDocsFor] = useState<string | null>(null);
  const [mattersLoaded, setMattersLoaded] = useState(false);
  const [policy, setPolicy] = useState<RunPolicyView | null>(null);
  const [value, setValue] = useState<ComposerValue>({ goal: "", scenario: "a1.agent_task", documentIds: [], choice: defaultChoice(null) });
  // 等你处理 / 继续工作（UIUX 增量评审 H-1）
  const [recent, setRecent] = useState<{ run_id: string; matter_id: string; next?: number; matter_title: string; scenario: string; status: string; updated_at: string; goal: string; title?: string | null; skill?: string | null }[]>([]);
  // 额度提示条（第 47 批，Kimi 输入框上方“月额度已不足 10%……”同位）
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [quotaDismissed, setQuotaDismissed] = useState<string | null>(() => {
    try {
      return localStorage.getItem(scopedKey(QUOTA_DISMISS_KEY));
    } catch {
      return null;
    }
  });
  const [waiting, setWaiting] = useState<{ run_id: string; matter_id: string }[]>([]);
  const [newMatter, setNewMatter] = useState(false);
  const [sheet, setSheet] = useState<PendingStart | null>(null);
  const [msg, setMsg] = useState("");
  // 导入没成功的文件单列、红色（第 27 批，评审 U3-04：原来与成功的混在一段灰字里，英文报错直接上屏）
  const [failMsg, setFailMsg] = useState("");
  const [busy, setBusy] = useState(false);
  // 正在导入材料（第 51 批）：逐份导入时的真实计数与当前文件名；原来只把发送键灰掉，提示还错写成“正在发起…”
  const [importing, setImporting] = useState<{ done: number; total: number; name: string; since: number } | null>(null);
  // V55 B2b：等我处理的（待我看的稿子、待我决定、期限与待办）
  const [inbox, setInbox] = useState<HomeInbox | null>(null);
  const [inboxFailed, setInboxFailed] = useState(false);
  /** 一句话入口：正在看用哪个方法 */
  const [matching, setMatching] = useState(false);
  // 开始面板：事项在面板里可切换（Z3 评审 #1）；matterId 为 null 表示默认“新建事项”
  const [starting, setStarting] = useState<{ card: ScenarioCard; extra?: string; matterId: string | null; quick?: boolean; method?: { id: string; from: string }; route?: RouteResult } | null>(null);
  /** 去处不是方法时的一行（查企业、查法条、通用办公、随口问） */
  /** 换一个事项再做同一句话 */
  const [replace, setReplace] = useState<ComposerValue | null>(null);
  /** 问一句的：直接答，还是要一份成稿 */
  const [ask, setAsk] = useState<{ value: ComposerValue; mid: string; alt: Choice | null; placed?: Matter } | null>(null);
  const [line1, setLine1] = useState<{ route: RouteResult; value: ComposerValue; placed?: Matter; /** 还没选事项：选一个再做 */ pickMatter?: () => void } | null>(null);
  // 事项只认律师这次选的（首页事项下拉、新建、从事项页进来），不替他挑（V56 评审 P0-1）；keep = 指定了事项（“接着做”）
  /** 刚新建、刚选定的事项要立刻认得（state 要到下一次渲染才更新） */
  const known = useRef(matters);
  const below = useRef<HTMLDivElement>(null);
  const tall = useRef(0);
  const [under, setUnder] = useState(0);
  useEffect(() => void (known.current = matters), [matters]);
  const openCard = (card: ScenarioCard, extra?: string, keep?: string, typed = false, quick = false, method?: { id: string; from: string }, route?: RouteResult) => {
    setLine1(null);
    const { matterId: pick, missing } = startMatterFor(keep, known.current, matterId);
    if (pick && pick !== matterId) setMatterId(pick);
    if (missing) setMsg("原来的事项已结案或不在最近的事项里，没有替你换成别的事项：请在下面选择事项，或新建一个。");
    setStarting({ card, ...(extra ? { extra } : {}), matterId: pick, ...(quick ? { quick } : {}), ...(method ? { method } : {}), ...(route ? { route } : {}) });
  };
  const switchStartMatter = (id: string) => {
    setMatterId(id);
    setStarting((s) => (s ? { ...s, matterId: id } : s));
  };
  // 从“方法与模板”页进入（#/start/<场景>）：事项载入后打开该场景的开始面板一次，并把地址还原为首页
  const startedFrom = useRef<string | null>(null);
  const cameFrom = useRef<string | null>(null);
  useEffect(() => {
    if (!startScenario || startedFrom.current === startScenario || !mattersLoaded) return;
    startedFrom.current = startScenario;
    // 从技能页、事项页来的：关掉开始面板回那一页（V56 产品评审 P2-16）；直接打开的深链带着事项时回那个事项
    cameFrom.current = takeStartOrigin() ?? (presetMatterId ? `/matter/${presetMatterId}` : cameFrom.current);
    const own = methodIdOf(startScenario);
    if (own) {
      // V55 R-29：#/start/my-<方法>：自己的、知识库里的方法，以它的内置方法为底打开开始面板
      window.history.replaceState(null, "", "#/");
      void learnedApi
        .methods()
        .then((r) => {
          const m = methodFor(r, own);
          if (m) openCard(m.card, undefined, presetMatterId, false, false, { id: own, from: m.from });
          else setMsg("这个技能已停用或删掉了，请换一个。");
        })
        .catch((e) => setMsg((e as Error).message));
      return;
    }
    const card = SCENARIOS.find((c) => c.id === startScenario);
    if (card) openCard(card, undefined, presetMatterId);
    window.history.replaceState(null, "", "#/");
  }, [startScenario, mattersLoaded, matters]);

  const sampleTried = useRef(false);
  /** 第 72 批（D-301）：从“放进哪个事项 › 更多设置”打开的完整新建弹窗——建好后接着发起；带着已填的三项。 */
  const placeThen = useRef<((m: Matter) => void) | null>(null);
  /** 上手清单展开与否（null = 还没定，清单取到进度后定一次）；收起时清单放到输入框下方。 */
  const [newMatterInitial, setNewMatterInitial] = useState<{ title: string; stance: string; confidentiality: string; scope?: "personal" | "team"; members?: string[] } | null>(null);
  const loadMatters = useCallback(() => {
    api
      .listMatters()
      .then((r) => {
        // 首页只用于发起任务：已结案（只读）的事项不在可选之列
        const open = r.matters.filter((m) => (m.lifecycle ?? "active") === "active");
        // 第一次使用、还没有任何事项：只有演示形态（内核开着演示开关）才放入虚构的示例事项；正式产品不放演示数据，
        // 新律师由首次上手指南带着建第一个事项（2026-11）
        if (r.matters.length === 0 && !sampleTried.current) {
          sampleTried.current = true;
          void api
            .kernelStatus()
            .then((st: any) => (st?.demo_samples === true ? api.installSample() : null))
            .then((s) => {
              if (s?.installed) loadMatters();
            })
            .catch(() => {});
        }
        setMatters(open);
        setMattersLoaded(true);
        // V56 评审 P0-1：首页不替律师带上“上一个事项”——一句话连按两下回车就会在别的客户的案卷里开跑。
        // 只认这次亲手选的、从事项页带过来的；没选的，发送时问“放进哪个事项”
        setMatterId((cur) => (cur && open.some((m) => m.matter_id === cur) ? cur : null));
      })
      .catch(() => setMsg(backendDownText(import.meta.env.DEV)));
  }, []);
  // 上手指南最后一步“新建第一个事项”；侧栏“事项 +”（从别的页面过来时首页挂载后取走请求）
  useEffect(() => {
    const on = () => {
      consumeNewMatterRequest();
      setNewMatter(true);
    };
    window.addEventListener(NEW_MATTER, on);
    if (consumeNewMatterRequest()) setNewMatter(true);
    return () => window.removeEventListener(NEW_MATTER, on);
  }, []);
  // 第 72 批第二轮（端到端验收 Q-8）：连不上云端时输入框上沿一行提示（与问答页同口径，components/CloudNotice.tsx）；
  // 本机的事项、材料、上手清单与上次的模型照常显示
  const cloudDown = useCloudDown(setQuota);
  // 第 66 批（V40 P0-4）：任务模型来自云端模型目录（套餐与路由决定哪些可选）；选了记在本机，发起任务时带给内核
  const [taskModels, setTaskModels, retryTaskModels] = useModelCatalog("task");
  const [modelMsg, setModelMsg] = useState("");
  const unavail = taskModels?.selected_unavailable;
  useEffect(() => {
    if (unavail) setModelMsg(`上次选的「${unavail.label}」暂时不能用（${unavail.reason_text ?? "云端已调整"}），已换回「${taskModels?.models.find((m) => m.id === taskModels.default)?.label ?? "缺省模型"}」。`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unavail?.id]);
  const chooseTaskModel = (id: string) => {
    setModelMsg("");
    void api
      .modelsSelect("task", id)
      .then(() => setTaskModels((v) => (v ? { ...v, selected: id } : v)))
      .catch((e) => setModelMsg((e as Error).message));
  };
  const loadInbox = useCallback(() => {
    homeInbox()
      .then((r) => {
        // 点过“不用”的日期提示不再出现（与期限页同一份记录）
        setInbox({ ...r, dates: r.dates.filter((x) => x.kind !== "date" || !x.key || !dismissed(x.key)) });
        setInboxFailed(false);
      })
      .catch(() => setInboxFailed(true));
    api
      .recentRuns(12)
      .then((r) => {
        setRecent(r.runs);
        setWaiting(r.waiting);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadMatters();
    loadInbox();
  }, [loadMatters, loadInbox]);
  // 同步收下同事的版本、意见、送审后当场刷新；切回窗口时也刷新一次
  useEffect(() => {
    const off = onKernelEvent((m) => {
      if (["review.notice", "sync.applied", "run.updated", "run.status"].includes(String(m?.type))) loadInbox();
    });
    const on = (): void => {
      if (document.visibilityState === "visible") loadInbox();
    };
    document.addEventListener("visibilitychange", on);
    const t = setInterval(on, 60_000);
    return () => {
      off();
      document.removeEventListener("visibilitychange", on);
      clearInterval(t);
    };
  }, [loadInbox]);
  const loadMatter = useCallback((id: string) => {
    api
      .getMatter(id)
      .then((r) => {
        setDocs(r.documents.filter((d: any) => !d.quarantined_at));
        setDocsFor(id);
        setPolicy(r.run_policy ?? null);
        setValue((v) => ({ ...v, documentIds: v.documentIds.filter((d) => r.documents.some((x: any) => x.document_version_id === d)), choice: defaultChoice(r.run_policy) }));
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (matterId) loadMatter(matterId);
  }, [matterId, loadMatter]);
  // 材料弹层只列当前有效的那一版（同一位置被新版本取代的旧版不列，与开始面板同一口径）
  const visibleDocs = useMemo(() => visibleMaterials(docs as MaterialLike[], { hideOldVersions: true }), [docs]);
  /**
   * 发起（打开执行单）。第 72 批（D-301）：placed = 发送时就地选定 / 新建的事项（此刻 state 里的 matterId 还没换过来），
   * 其材料现取，不用上一个事项的材料列表。没有事项时不再走到这里（Composer 先问归属），原来的 setNewMatter 死分支删掉。
   */
  const submit = async (value: ComposerValue, placed?: Matter, go = false) => {
    const matter = placed ?? matters.find((m) => m.matter_id === matterId);
    if (!matter) return;
    setBusy(true);
    setMsg("");
    try {
      const list = placed && placed.matter_id !== docsFor ? ((await api.getMatter(placed.matter_id)).documents as typeof docs).filter((d: any) => !d.quarantined_at) : docs;
      // 没勾材料 = 全部材料（第 48 批：不含被同一位置新版本取代的旧版本）
      const old = new Set(list.map((d) => (d as { supersedes?: string | null }).supersedes).filter((x): x is string => !!x));
      const v = value.documentIds.length === 0 && value.scenario !== "a1.agent_task" ? { ...value, documentIds: list.filter((d) => !old.has(d.document_version_id)).map((d) => d.document_version_id) } : value;
      const pending = await prepareStart(matter, v, { docNames: list.filter((d) => v.documentIds.includes(d.document_version_id)).map((d) => d.filename), ...(taskModels?.selected ? { model: taskModels.selected } : {}) });
      const dw = pending.estimate.data_where;
      // 刚点过“开始”、没有要他先看的提示：不再问第二遍
      if (go && !dw?.start_blocked && !dw?.warning && (dw?.send_summary?.suspects.said ?? 0) === 0 && namesClear(matter.matter_id, dw)) return void (await launchRun(pending));
      setSheet(pending);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * 一句话入口（V55 04 §3.2）：先用一次小调用从方法清单里挑，连不上才按本机关键词认；挑出来的给一行确认，律师按回车才开始。
   * 都认不出、或律师选了“不用方法”，照原来按描述交给助手。
   */
  const send = async (v: ComposerValue, placed?: Matter) => {
    const mid = placed?.matter_id ?? matterId;
    const text = v.goal.trim();
    // 输入框交出来的材料（附件、@ 引用）已并进 v；开始面板读的是页面这份，先同步
    setValue(v);
    if (v.scenario !== "a1.agent_task" || !text || !mid) return submit(v, placed);
    let missed = false;
    const hit = await pickMethod(mid, text, matterLine(placed ?? matters.find((m) => m.matter_id === mid)), setMatching, (placed ?? matters.find((m) => m.matter_id === mid))?.stance, () => void (missed = true));
    const card = hit && "card" in hit ? hit.card.card : null;
    // 要改的是这个事项里已经写出来的稿子：到事项里接着写它的那件事改，不拿材料里的合同顶上（V56 第八轮界面评审 S2）
    if (v.documentIds.length === 0 && (wantsEdit(text) || touchesNamed(text)) && !startsAnew(text)) {
      const drafts = await matterAsk.context(mid, null).then((c) => c.drafts ?? [], () => []);
      const c = draftChoice(text, [], drafts);
      if (c && (c.named || (wantsEdit(text) && (!card || card.skill === "doc-revise" || refersBack(text))))) return void (handOver(`ask:${mid}`, text), nav(`/matter/${mid}`));
    }
    // 问一句的先直接答，要成稿的另点（S7）
    if (answerChoice(policy) && answerFirst(text, card?.skill) && !(hit && "line" in hit && hit.line.lead.channel !== "qa")) {
      setStarting(null);
      return setAsk({ value: v, mid, alt: hit && "card" in hit ? hit : null, ...(placed ? { placed } : {}) });
    }
    // 没认出技能是因为服务忙的，照原话做之前说一声；submit 会清掉旧提示，所以放在它后面
    if (!hit && missed) return void (await submit(v, placed), setMsg(`${BUSY_MISS}要用现成的技能，在上面点一个再发。`));
    return follow(hit, v, mid, placed);
  };
  /** 匹配的结果：有卡的开一行确认，别的去处另给一行，没有对应做法的照原话做。 */
  const follow = (hit: Choice | null, v: ComposerValue, mid: string, placed?: Matter): void => {
    if (!hit) return void submit(v, placed);
    if ("card" in hit) return openCard(hit.card.card, v.goal.trim(), mid, true, true, hit.card.method, hit.card.route);
    setStarting(null);
    setLine1({ route: hit.line, value: v, ...(placed ? { placed } : {}) });
  };
  /** 还没选事项就发出：查法条原文、通用办公、随口一问用不着事项，先把这条路给律师；查企业而这台电脑没接入企业库的，当场说查不了、去哪查，不先让他挑事项；其余照旧先问放进哪个事项。 */
  const beforePlace = async (text: string, pickMatter: () => void): Promise<void> => {
    const hit = await pickMethod(null, text, null);
    if (hit && "line" in hit && (hit.line.lead.channel !== "lookup" || hit.line.lead.id === "law-lookup" || hit.line.sources.some((s) => s.when === "always" && s.state === "not_enabled"))) setLine1({ route: hit.line, value: { ...value, goal: text }, pickMatter });
    else pickMatter();
  };
  const placeIn = (m: Matter, created: boolean): void => {
    if (created) {
      known.current = [m, ...known.current];
      setMatters((ms) => [m, ...ms.filter((x) => x.matter_id !== m.matter_id)]);
    }
    setMatterId(m.matter_id);
  };
  const switchTo = async (route: RouteResult, t: RouteTarget, v: ComposerValue, mid: string, placed?: Matter) => follow(choiceOf(route, await learnedApi.methods().catch(() => ({ mine: [], shared: [] })), t), v, mid, placed);

  const importFiles = async (files: FileList | MaterialFile[] | File[]) => {
    if (!matterId) return;
    const title = matters.find((m) => m.matter_id === matterId)?.title ?? "本事项";
    setBusy(true);
    // 逐个导入：一份失败（例如带密级标志被拒）不影响其余文件，结果逐条告诉律师
    const lines: string[] = [];
    const fails: string[] = [];
    setFailMsg("");
    const since = Date.now();
    // 第 78 批：文件夹与 .zip 压缩包先在本机展开成逐份清单
    setImporting({ done: 0, total: 0, name: "正在准备…", since });
    // V55：像是某份成果的修改稿时先问一句，要不要作为新版本导入
    const offer = await offerAsVersion(matterId, files as ArrayLike<MaterialFile>);
    if (offer.fail) fails.push(offer.fail);
    const plan = await planMaterialImports(matterId, offer.files, (f) => api.importMaterial(matterId, f), (name) => setImporting({ done: 0, total: 0, name: `正在展开《${name}》…`, since }));
    for (const s of plan.skipped) fails.push(`${s.name}：${s.reason}`);
    fails.push(...plan.notes);
    let added = 0;
    let dups = 0;
    try {
      for (const [i, job] of plan.jobs.entries()) {
        setImporting({ done: i, total: plan.jobs.length, name: job.name, since });
        try {
          const r = await job.run();
          setValue((v) => ({ ...v, documentIds: v.documentIds.includes(r.document_version_id) ? v.documentIds : [...v.documentIds, r.document_version_id] }));
          // 第 66 批：写明存进了哪个事项；同一份内容已在本事项时不重复保存（内核按内容摘要去重）
          if (r.duplicate) dups++;
          else added++;
          lines.push(`「${title}」· ${job.name}：${importResultText(job.name, r)}`);
        } catch (e) {
          fails.push(importFailText(job.name, (e as Error).message));
        }
      }
      // 成批导入（多于 8 份）只给一句总数，失败的逐条列出
      if (lines.length > 8) lines.splice(0, lines.length, `「${title}」：已添加 ${added} 份${dups ? `，${dups} 份已在本事项未重复保存` : ""}`);
      plan.done();
      setMsg(lines.join("\n"));
      setFailMsg(fails.join("\n"));
      loadMatter(matterId);
      if (offer.go) nav(offer.go);
    } finally {
      setBusy(false);
      setImporting(null);
    }
  };

  // 输入框上方提示条（Kimi 同位）：额度提示（不足 10%、用完、到上限、放缓）在上；等你确认的任务、待复核的草稿在下
  const qn = quotaNotice(quota);
  const showQuota = qn && (qn.tone === "stop" || quotaDismissed !== qn.key);
  const dismissQuota = () => {
    if (!qn) return;
    setQuotaDismissed(qn.key);
    try {
      localStorage.setItem(scopedKey(QUOTA_DISMISS_KEY), qn.key);
    } catch {
      // 记不住时只在本次打开期间生效
    }
  };
  const offlineRow = cloudDown ? <CloudDownNotice /> : null;
  const notice =
    showQuota || offlineRow ? (
      <>
        {offlineRow}
        {showQuota && qn && (
          <div className={`notice-row notice-quota${qn.tone === "stop" ? " is-stop" : ""}`} role="status">
            <span className="notice-icon" aria-hidden="true">{Icon.chart()}</span>
            <span className="notice-text">{qn.text}</span>
            <button className="btn-link" onClick={() => nav("/connections/usage")}>
              查看用量
            </button>
            <span className="spacer" />
            {qn.tone === "warn" && (
              <button className="notice-x" onClick={dismissQuota} aria-label="关闭额度提示" title="本期不再提示">
                <Icon.x />
              </button>
            )}
          </div>
        )}
      </>
    ) : null;
  const line = matterLine(matters.find((m) => m.matter_id === matterId));
  const live = recent.filter((r) => ["queued", "running", "waiting_input", "waiting_approval"].includes(r.status));
  const recentMatters = [...new Map([...recent.map((r) => [r.matter_id, r.matter_title] as const), ...matters.map((m) => [m.matter_id, m.title] as const)]).entries()].filter(([id]) => matters.some((m) => m.matter_id === id)).slice(0, 3);

  const trust = useTrustHome();
  const startPanel = starting ? (
        <ScenarioStart
          // 换卡（例如“改用劳动仲裁应对”）时重新挂载，上一张卡填的字段不带过去
          key={`${starting.method?.id ?? ""}${starting.card.id}`}
          {...(starting.method ? { method: starting.method } : {})}
          card={starting.card}
          matter={matters.find((m) => m.matter_id === starting.matterId) ?? null}
          matters={matters}
          onMatterChange={switchStartMatter}
          onNewMatter={() => setNewMatter(true)}
          documentsFor={docsFor}
          documents={docs}
          policy={policy}
          {...(starting.extra ? { initialExtra: starting.extra } : {})}
          picked={value.documentIds}
          pickedMode={value.choice}
          onImport={(f) => importFiles(f)}
          onDocsChanged={() => starting.matterId && loadMatter(starting.matterId)}
          onMatterUpdated={(m) => setMatters((ms) => ms.map((x) => (x.matter_id === m.matter_id ? { ...x, ...m } : x)))}
          onClose={() => {
            setStarting(null);
            const back = cameFrom.current;
            cameFrom.current = null;
            // 只在还停在首页时回去：开始了任务、去了别处（任务页、批量页）的不改
            if (back && (window.location.hash === "#/" || window.location.hash === "")) {
              markReturn(back);
              nav(back);
            }
          }}
          {...(starting.quick
            ? {
                quick: {
                  ...(starting.route ? { info: <RouteInfo route={starting.route} stance={matters.find((m) => m.matter_id === starting.matterId)?.stance} onAlt={(t) => starting.matterId && void switchTo(starting.route!, t, value, starting.matterId)} /> } : {}),
                  unsure: !starting.route || starting.route.by === "local",
                  ...(starting.route?.elsewhere ? { elsewhere: starting.route.elsewhere } : {}),
                  onMatter: () => {
                    setStarting(null);
                    setReplace(value);
                  },
                  onSwitch: () => {
                    setStarting(null);
                    nav("/methods");
                  },
                  ...(answerChoice(policy)
                    ? {
                        onAnswer: () => {
                          const m = matters.find((x) => x.matter_id === starting.matterId);
                          setStarting(null);
                          void submit({ ...value, choice: answerChoice(policy)! }, m);
                        },
                      }
                    : {}),
                  onPlain: () => {
                    const m = matters.find((x) => x.matter_id === starting.matterId);
                    setStarting(null);
                    void submit(value, m);
                  },
                },
              }
            : {})}
        />
  ) : null;

  // 输入框上下居中：下面换成矮一些的推荐卡时按原来的高度占位，输入框不往下掉（V57 界面评审）
  const carded = !!(starting?.quick || line1 || ask);
  useLayoutEffect(() => {
    if (!carded) setUnder(0);
    else if (tall.current > 0) setUnder(tall.current);
  }, [carded]);
  useEffect(() => {
    if (!carded) tall.current = below.current?.offsetHeight ?? 0;
  });

  return (
    <main className="main main-home">
      <div className="home">
        <div className="home-center">
          {/* Kimi Work 首页同款：居中粗体字标 + 右上黑色小标（Kimi 为“KIMI”+“WORK”，我方为“Kimi Work”+“法律版”，与侧栏字标、安装包与快捷方式名称一致，第 49 批）+ 输入框 + 托盘 + 能力胶囊 */}
          <TrustInbox t={trust.t} reload={trust.reload} />
          <HomeWordmark />
          {/* 等我处理：一行说最急的，点开看全部；首页只留一个重心（输入框） */}
          <HomeBrief
            inbox={inbox}
            live={live.map((r) => ({ run_id: r.run_id, matter_id: r.matter_id, matter_title: r.matter_title, name: r.title ?? r.goal, next: r.next ?? 0, state: waiting.some((w) => w.run_id === r.run_id) || r.status.startsWith("waiting") ? "wait" : r.status === "queued" ? "queued" : "run" }))}
          />
          {inboxFailed && (
            <p className="home-none">
              待处理的事暂时读不出来。<button type="button" className="btn-link" onClick={loadInbox}>重试</button>
            </p>
          )}
          <TrustQuiet t={trust.t} />
          {/* 第 75 批（D-331）：首页不再嵌上手清单（占视觉重心与首屏高度）；上手改为悬浮导览 + 右下角进度浮标，见 components/GuideCoach.tsx */}
          <Composer
            scopeKey="home"
            autoFocus
            matters={matters}
            matterId={matterId}
            onMatterChange={(id) => {
              setMatterId(id);
            }}
            onBeforePlace={(text, go) => void beforePlace(text, go)}
            onNewMatter={(o) => {
              // 从“放进哪个事项”的“更多设置”进来：建好后把事项交回输入框，接着发起（D-301）
              placeThen.current = o?.then ?? null;
              setNewMatterInitial(o?.initial ?? null);
              setNewMatter(true);
            }}
            onPlace={placeIn}
            documents={visibleDocs}
            policy={policy}
            value={value}
            onChange={(v) => {
              setValue(v);
              // 描述改了，原来那一行确认就不作数了；只是加、删附件（正文里多出或少了“《名称》”）不算改描述
              if (wordsOf(v.goal) !== wordsOf(value.goal)) {
                if (starting?.quick) setStarting(null);
                setLine1(null);
                setAsk(null);
              }
            }}
            onGo={nav}
            importOne={(f) => api.importMaterial(matterId!, f)}
            onImported={() => matterId && loadMatter(matterId)}
            {...(taskModels ? { models: modelChoices(taskModels), model: taskModels.selected, onModelChange: chooseTaskModel, modelProblem: taskModels.problem ? { text: taskModels.problem.text, onRetry: retryTaskModels } : null } : {})}
            onToggleDoc={(id, on) => setValue((v) => ({ ...v, documentIds: on ? (v.documentIds.includes(id) ? v.documentIds : [...v.documentIds, id]) : v.documentIds.filter((x) => x !== id) }))}
            onSubmit={(v, placed) => void send(v, placed)}
            busy={busy || matching}
            {...(matching ? { busyText: "正在看用哪个技能…" } : {})}
            {...(importing ? { busyText: "正在导入材料…" } : {})}
            notice={notice}
            onPickScenario={(c, v) => {
              setValue(v);
              openCard(c, v.goal || undefined, undefined, true);
            }}
          />
          <div className="home-below" ref={below} style={under ? { minHeight: under } : undefined}>
          {importing && (
            <WaitBlock
              title={importing.total > 1 ? `正在导入第 ${countProgress(importing.done + 1, importing.total)?.text ?? ""} 份…` : importing.total === 0 ? "正在整理要导入的文件…" : "正在导入材料…"}
              hint={importing.name}
              since={importing.since}
              longHint="扫描件、图片要先识别文字，会慢一些；导入完会在这里逐份列出结果。"
            />
          )}
          {modelMsg && <p className="muted home-msg" role="status">{modelMsg}</p>}
          {msg && <p className="muted home-msg" role="status" style={{ whiteSpace: "pre-line" }}>{msg}</p>}
          {failMsg && <div className="banner banner-red home-msg" role="alert" style={{ whiteSpace: "pre-line" }}>{failMsg}</div>}
          {starting?.quick && startPanel}
          {ask && (
            <AnswerLine
              docs={ask.value.documentIds.length || (docsFor === ask.mid ? visibleDocs.length : 0)}
              matter={(ask.placed ?? matters.find((m) => m.matter_id === ask.mid))?.title ?? null}
              busy={busy}
              file={ask.alt && "card" in ask.alt ? ask.alt.card.card.title : null}
              onStart={() => void submit({ ...ask.value, choice: answerChoice(policy)! }, ask.placed ?? matters.find((m) => m.matter_id === ask.mid), true)}
              onFile={() => (setAsk(null), follow(ask.alt, ask.value, ask.mid, ask.placed))}
              onClose={() => setAsk(null)}
            />
          )}
          {line1 && (
            <RouteLine
              route={line1.route}
              text={line1.value.goal.trim()}
              busy={busy}
              matterId={line1.placed?.matter_id ?? matterId}
              noMatter={!!line1.pickMatter}
              onDirect={() => {
                setLine1(null);
                if (line1.pickMatter) line1.pickMatter();
                else void submit(line1.value, line1.placed);
              }}
              onAlt={(t) => {
                const mid = line1.placed?.matter_id ?? matterId;
                if (mid) void switchTo(line1.route, t, line1.value, mid, line1.placed);
              }}
              onClose={() => setLine1(null)}
            />
          )}
          {/* V56：六类法律业务 + 办公材料；选中的一类先列几张，其余在“技能”页 */}
          {!starting?.quick && !line1 && !ask && mattersLoaded && <AreaPicker initial={defaultArea(recent.map((r) => r.skill), line, SCENARIOS, matters.find((m) => m.matter_id === matterId)?.stance)} stance={matters.find((m) => m.matter_id === matterId)?.stance ?? null} onPick={(c) => openCard(cardForLine(c, line, SCENARIOS))} />}
          {recentMatters.length > 0 && (
            <p className="home-recent">
              最近事项：
              {recentMatters.map(([id, title], i) => (
                <span key={id}>
                  {i > 0 ? " · " : ""}
                  <button type="button" className="btn-link" onClick={() => nav(`/matter/${id}`)}>
                    {title}
                  </button>
                </span>
              ))}
            </p>
          )}
          </div>
        </div>

        {/* Kimi 首页页脚同位：一行灰字 */}
        {/* 第 66 批：去掉固定页脚（试用中 / 须复核 / 数据去向）。这些说明在开始面板右栏、成果复核与“设置 · 数据去向”里按场景出现 */}
      </div>
      {replace && (
        <MatterPlace
          matters={matters.filter((m) => m.matter_id !== matterId)}
          goal={replace.goal}
          onPlace={(m, created) => {
            placeIn(m, created);
            // 换了事项，原来那个事项里勾的材料不跟过去
            const v = { ...replace, documentIds: [] };
            setReplace(null);
            void send(v, m);
          }}
          onMore={(initial) => {
            const v = { ...replace, documentIds: [] };
            setReplace(null);
            placeThen.current = (m) => void send(v, m);
            setNewMatterInitial(initial);
            setNewMatter(true);
          }}
          onCancel={() => setReplace(null)}
        />
      )}
      {sheet && <RunSheet pending={sheet} onClose={() => setSheet(null)} />}
      {starting && !starting.quick && startPanel}
      {/* 新建事项放在开始面板之后渲染：从面板里“新建事项”时盖在面板上面，建好后面板直接选中它 */}
      {newMatter && (
        <NewMatterDialog
          {...(newMatterInitial ? { initial: newMatterInitial } : {})}
          onClose={() => {
            setNewMatter(false);
            placeThen.current = null;
            setNewMatterInitial(null);
          }}
          onCreated={(m) => {
            setNewMatter(false);
            setNewMatterInitial(null);
            setMatters((ms) => [m, ...ms]);
            setMatterId(m.matter_id);
            setStarting((st) => (st ? { ...st, matterId: m.matter_id } : st));
            // 单独新建的（侧栏的 +、引导）建完直接进事项；从开始面板、“放进哪个事项”里建的照旧接着那件事（V56 产品评审 P2-3）
            const standalone = !starting && !placeThen.current;
            placeThen.current?.(m);
            placeThen.current = null;
            if (standalone) nav(`/matter/${m.matter_id}`);
          }}
        />
      )}
    </main>
  );
}
