/**
 * 左侧栏（第 47 批对照 Kimi Work 桌面端重做信息架构）：
 * 顶部品牌 + 搜索 + 收起 → Work / Chat 切换 → Work：新建任务（⌘N）、成果、期限、方法，下面是“事项”，每个事项点开看它的任务
 * （对应 Kimi 的“项目”；V56 起任务不再另列一组——脱离事项的任务名分不清是哪件案子）；Chat：新建问答与问答记录（问答页不再自带左侧列表）→ 底部用户卡（头像、姓名、套餐标识），点开是用户菜单
 * （额度一行、套餐与用量、设置、上手指南、退出登录），与 Kimi 头像菜单同位。
 * 未开放的入口不占一级导航（远程控制、应用等不做）；状态用律师语言，只在异常时变色（UIUX P0-6）。
 * 第 72 批（V46，D-305 第 4 条）：用户卡姓名下一行是当前工作空间（“王律师的工作室 · 个人”“某某律师事务所 · 团队”）；
 * 菜单里列出这个人的全部工作空间（团队带角色）+“加入团队…”，点选即切换（useSwitchFlow：同档案直接进 / 新档案开通 / 满额选择卡）。
 * 云端不支持（旧云端）时卡片与菜单只有原有内容。
 * 第 73 批（D-310）：事项行改为 flex（长标题省略、尾部记号不被挤掉），团队共享事项尾部一个灰色两人记号 + 读屏“团队共享”；
 * 同事之间同步到期前 7 天在用户卡状态行提醒管理员续期（D-309）。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNarrow } from "../lib/use-narrow.ts";
import { createPortal } from "react-dom";
import { modKeyLabel } from "../lib/platform.ts";
import { LOGOUT_CONFIRM } from "../lib/account.ts";
import { newTaskHref } from "../lib/nav-target.ts";
import { toast } from "../lib/toast.ts";
import { account, api, members, onKernelEvent, recovery, workspaces, type Matter, type OfficeJob, type OfficeMode, type QuotaStatus } from "../api.ts";
import { firmRootOf, firmRootPromptDue, RECOVERY_CHANGED } from "../lib/firm-root.ts";
import { libraryApi } from "../api-learned.ts";
import { waitingForMe } from "../lib/learned-page.ts";
import { nav, OPEN_GUIDE, requestNewMatter, SHELL_NOTICE_SLOT, type Route } from "../App.tsx";
import { Icon } from "./Icons.tsx";
import { BrandLockup, KimiMark } from "./Brand.tsx";
import { notifyAccountChanged } from "./AccountPanel.tsx";
import { KERNEL_BACK, onDataChanged } from "../lib/events.ts";
import { sidebarFoot, userCardText } from "../lib/user-card.ts";
import { KIND_LABEL, leftNoticeShort, leftNoticeText, parseLeftNotice, workspaceLabel, workspaceMenuMeta, workspaceRoleTag } from "../lib/workspace.ts";
import { useSwitchFlow, useWorkspace, type WorkspaceState } from "./WorkspaceSwitch.tsx";
import { openJoinTeam } from "./TeamSpace.tsx";
import { planBadge, quotaMenuLine } from "../lib/quota-notice.ts";
import { oneRowEach, taskName } from "../lib/tasks-page.ts";
import { OFFICE_GETS, OFFICE_MODE_ORDER } from "../lib/office-modes.ts";
import { OFFICE_VIEWER_QUERY, sidebarState } from "../lib/sidebar-state.ts";
import { settingsGroups } from "../lib/settings-nav.ts";
import { matterMark } from "../lib/team-matters.ts";
import { MatterMarkBadge } from "./TeamMatter.tsx";
import { currentProfileScope, scopedKey } from "../lib/profile-scope.ts";

/** Chat 侧的通用办公入口（第 78 批 D-379；与 Kimi Chat 的 PPT、文档、表格、深度研究、设计对齐）。 */
const OFFICE_NAV = OFFICE_MODE_ORDER.map((mode) => ({ mode, label: OFFICE_GETS[mode].label, title: `${OFFICE_GETS[mode].gets}（不挂事项）`, icon: Icon[OFFICE_GETS[mode].icon] }));
/**
 * 第 72 批（C16）：被移出 / 退出团队后在另一个工作空间提示一次（登记在 docs/privacy/residency.json；键须是本文件里的字面量）。
 * 第 76 批：按档案分键（lib/workspace.ts rememberLeftNotice 写给切换到的那个档案）——没有档案标识时不读，免得把别的账号的提示显示出来。
 */
const LEFT_NOTICE_KEY = "kwl.ws.left-notice";

interface Item {
  key: Route["page"];
  label: string;
  icon: () => ReactNode;
  href: string;
}

// Work 模式一级入口（V56）：先是“要办的”（任务、期限、成果），再是“拿来用的”（技能、知识库），两段之间留一道空。
// 事项是下面的分组（对应 Kimi 的“项目”）；问答在顶部 Work / Chat 切换。
const WORK_NAV: Item[] = [
  { key: "tasks", label: "任务", icon: Icon.task, href: "/tasks" },
  { key: "reminders", label: "期限", icon: Icon.bell, href: "/reminders" },
  { key: "deliverables", label: "成果", icon: Icon.file, href: "/deliverables" },
  { key: "methods", label: "技能", icon: Icon.plug, href: "/methods" },
  { key: "databases", label: "数据库", icon: Icon.database, href: "/databases" },
  { key: "library", label: "知识库", icon: Icon.book, href: "/kb" },
];

/** 侧栏收起（对齐 Kimi：头部右侧的收起按钮；收起后点品牌标识展开）记在本机偏好。 */
const COLLAPSE_KEY = "kwl.sidebar.collapsed";
/** 分组折叠（Kimi“项目 ⌄”“任务 ⌄”）记在本机偏好。 */
const SECTIONS_KEY = "kwl.sidebar.sections";
function savedCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}
function savedSections(): { matters: boolean } {
  try {
    return { matters: JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? "{}").matters !== false };
  } catch {
    return { matters: true };
  }
}
/** 每个事项下面最多列几件最近任务，其余进事项页看。 */
const TASKS_PER_MATTER = 4;
type RecentRun = { run_id: string; matter_id: string; matter_title: string; scenario: string; status: string; updated_at: string; goal: string; title?: string | null; thread?: string; about?: string };

export function Sidebar({ route, packageNoticeShown = false }: { route: Route; packageNoticeShown?: boolean }) {
  // 第 72 批：⌘ / Ctrl 写法读 preload 的平台（lib/platform.ts），渲染时取（不在模块加载时定死）
  const MOD = modKeyLabel();
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        // 记不住也不影响本次
      }
      return !c;
    });
  const [sections, setSections] = useState(savedSections);
  const toggleSection = (k: "matters") =>
    setSections((s) => {
      const next = { ...s, [k]: !s[k] };
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
      } catch {
        // 同上
      }
      return next;
    });
  // 通用办公（第 78 批）与问答同属 Chat 侧：不挂事项
  const mode: "work" | "chat" = route.page === "chat" || route.page === "office" ? "chat" : "work";
  const [matters, setMatters] = useState<Matter[]>([]);
  // 侧栏列表的读取状态（第 51 批）：没读到不能显示成“还没有事项 / 任务”（失败不是空）
  const [listState, setListState] = useState<{ matters: "loading" | "ready" | "error"; runs: "loading" | "ready" | "error" }>({ matters: "loading", runs: "loading" });
  const [runs, setRuns] = useState<RecentRun[]>([]);
  const [waitingRuns, setWaitingRuns] = useState<Set<string>>(new Set());
  const [chats, setChats] = useState<{ conversation_id: string; title: string; updated_at: string }[]>([]);
  const [officeJobs, setOfficeJobs] = useState<OfficeJob[] | null>(null);
  const [pending, setPending] = useState(0);
  const [unreadReminders, setUnreadReminders] = useState(0);
  const [status, setStatus] = useState<{ gate: boolean | null; unresolved: number; lost?: boolean }>({ gate: null, unresolved: 0 });
  // 执行域标注由能力账本推出（复核 S5-A10：W 不可用时如实写“未隔离：不运行代码”）
  const [execOk, setExecOk] = useState<boolean | null>(true);
  const [tick, setTick] = useState(0);
  // 知识库里等我批准的条数（原来只在“知识库”分页上看得到）
  const [toApprove, setToApprove] = useState(0);
  useEffect(() => {
    const load = (): void => void libraryApi.list().then((r) => setToApprove(r.libraries.reduce((n, l) => n + waitingForMe(l).length, 0))).catch(() => undefined);
    load();
    const off = onKernelEvent((m) => (m?.type === "sync.applied" ? load() : undefined));
    window.addEventListener("kwl:library", load);
    return () => {
      off();
      window.removeEventListener("kwl:library", load);
    };
  }, []);
  const [me, setMe] = useState<{ name: string | null; firm: string | null; admin: boolean; email: string | null; edition?: "trial" | "release" | "dev" | null } | null>(null);
  // 有入组申请等这台电脑批准（B-3 余项）：只问管理员电脑；内核 60 秒内复用上次结果
  const [joins, setJoins] = useState(0);
  // 第 73 批（D-309）：同事之间同步还有几天到期（内核在到期前 7 天给出）。第 74 批（D-319）：过期后不消失；成员一侧也提示（请提醒管理员续期）；
  // 律所版另一位管理员已发起、等这台管理员电脑确认（内核 share_relay_pending_signature，只给管理员电脑）
  const [relayRemind, setRelayRemind] = useState<{ days: number; expired: boolean; member: boolean; pending: "enable" | "renew" | null } | null>(null);
  // 第 74 批 FX9（M2）：律所根未备份的侧栏提醒（导出恢复包后重读）
  const [firmRootRaw, setFirmRootRaw] = useState<ReturnType<typeof firmRootOf>>(null);
  useEffect(() => {
    const on = () =>
      void recovery
        .backupStatus()
        .then((b: unknown) => setFirmRootRaw(firmRootOf(b)))
        .catch(() => undefined);
    window.addEventListener(RECOVERY_CHANGED, on);
    return () => window.removeEventListener(RECOVERY_CHANGED, on);
  }, []);
  // 额度（用户卡上的套餐标识、菜单里的额度一行）：要经控制面取，开机取一次，之后每 5 分钟、打开菜单时再取
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const loadQuota = () => void api.quotaStatus().then(setQuota).catch(() => {});
  useEffect(() => {
    loadQuota();
    const t = setInterval(loadQuota, 5 * 60_000);
    // 第 72 批（F5）：云端同步由失败转为成功时内核广播 cloud.synced——立即重取（原来要等 5 分钟，套餐标识一直缺失）
    const off = onKernelEvent((m) => (m?.type === "cloud.synced" ? loadQuota() : undefined));
    return () => {
      clearInterval(t);
      off();
    };
  }, []);
  useEffect(() => onDataChanged(() => setTick((t) => t + 1)), []);
  // 任务状态变化（开始等待、结束）时刷新侧栏状态点；运行中另每 5 秒刷新一次
  useEffect(() => onKernelEvent((m) => (m?.type === "library.source_stopped" ? toast(`你交给团队的 ${m.count} 条内容，来源事项现在不能往外带，已停用。同事同步之前发出去的收不回来`, { label: "查看", run: () => nav("/library") }) : undefined)), []);
  useEffect(() => onKernelEvent((m) => (m?.type === "run.updated" || m?.type === "run.settled" || m?.type === "reminder.due" ? setTick((t) => t + 1) : undefined)), []);
  const anyActive = matters.some((m) => (m.activity?.waiting ?? 0) + (m.activity?.running ?? 0) > 0);
  useEffect(() => {
    if (!anyActive) return;
    const t = setInterval(() => setTick((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, [anyActive]);
  // 第 72 批（复测 N1）：管理员电脑上“有 n 台电脑等你确认”也按常规周期重取（对方撤回、申请过期时跟着变；内核 60 秒内复用上次结果）。
  // 在这台电脑上确认 / 拒绝之后由成员页发 notifyDataChanged，即时重取
  const isAdmin = me?.admin === true;
  useEffect(() => {
    if (!isAdmin) return;
    const t = setInterval(() => setTick((x) => x + 1), 60_000);
    return () => clearInterval(t);
  }, [isAdmin]);
  // 窗口标题前缀“(N) ”：N 为等你确认的任务数（任务栏上也能看到）
  const waitingTotal = matters.reduce((n, m) => n + (m.activity?.waiting ?? 0), 0);
  useEffect(() => {
    const base = "Kimi Work 法律行业发行版";
    document.title = waitingTotal > 0 ? `(${waitingTotal}) ${base}` : base;
  }, [waitingTotal]);
  useEffect(() => {
    api
      .listMatters()
      .then((r) => {
        setMatters(r.matters.filter((m) => (m.lifecycle ?? "active") === "active"));
        setListState((s) => ({ ...s, matters: "ready" }));
      })
      .catch(() => setListState((s) => ({ ...s, matters: "error" })));
    api
      .recentRuns(60)
      .then((r) => {
        setRuns(r.runs);
        setWaitingRuns(new Set(r.waiting.map((w) => w.run_id)));
        setListState((s) => ({ ...s, runs: "ready" }));
      })
      .catch(() => setListState((s) => ({ ...s, runs: "error" })));
    api.pending().then((r) => setPending(r.count)).catch(() => {});
    api.remindersUnread().then((r) => setUnreadReminders(r.unread)).catch(() => {});
    api
      .kernelStatus()
      .then((s) => {
        setStatus({ gate: s.egress_gate ? true : false, unresolved: s.egress_gate?.unresolved ?? 0 });
        const admin = s.member_role === "firm_admin" || s.member_role === "partner";
        setMe({
          name: s.activation?.member?.name ?? null,
          firm: s.activation?.firm?.name ?? null,
          admin,
          email: (s as { account?: { email?: string } }).account?.email ?? null,
          edition: (s as { edition?: "trial" | "release" | "dev" }).edition ?? null,
        });
        // 只有管理员能批准入组（控制面只认管理员证书；复核 RB16B-18：合伙人不问）；没有控制面或本机没有有效邀请时内核直接报 0，不联网。
        // 第 72 批：个人空间没有入组（个人账号的证书角色也是管理员）
        const rem = (s as { share_relay_expiring?: { days_left?: unknown; state?: unknown } | null }).share_relay_expiring;
        const pend = (s as { share_relay_pending_signature?: { kind?: unknown } | null }).share_relay_pending_signature;
        const relayAdmin = s.member_role === "firm_admin";
        const pendKind = relayAdmin && (pend?.kind === "renew" || pend?.kind === "enable") ? pend.kind : null;
        // 个人空间没有同事之间同步（内核也不会给）；旧律所体系的 workspace_kind 为空，照常提示
        // 第 74 批 FX9（M2）：持有律所根、还没导出过整机恢复包（个人工作室不提示；工作空间种类以 useWorkspace 为准——刚切到离所工作室时内核状态的种类还是空的）
        void recovery
          .backupStatus()
          .then((b: unknown) => setFirmRootRaw(firmRootOf(b)))
          .catch(() => setFirmRootRaw(null));
        setRelayRemind(
          s.workspace_kind !== "personal" && (pendKind || typeof rem?.days_left === "number")
            ? { days: typeof rem?.days_left === "number" ? rem.days_left : 99, expired: rem?.state === "expired", member: !relayAdmin, pending: pendKind }
            : null,
        );
        if (s.member_role === "firm_admin" && s.workspace_kind !== "personal")
          members
            .attention()
            .then((a) => setJoins(a.pending_joins))
            .catch(() => setJoins(0));
        else setJoins(0);
      })
      .catch(() => setStatus((s) => ({ gate: null, unresolved: 0, lost: s.gate !== null || s.lost === true })));
    api
      .capabilities()
      .then((c) => setExecOk(c.execution_domain.available === false ? false : c.execution_domain.available === null ? null : true))
      .catch(() => {});
  }, [route.page, tick]);
  // 断开后每 4 秒自己试一次，连上就整栏重读（V57 界面评审第二轮第 12 条：原来只在换页面时才读，恢复后还写“没连上”）
  useEffect(() => {
    if (!status.lost) return;
    const t = setInterval(() => void api.kernelStatus().then(() => (setTick((n) => n + 1), window.dispatchEvent(new Event(KERNEL_BACK))), () => {}), 4000);
    return () => clearInterval(t);
  }, [status.lost]);
  // Chat 模式的问答记录（问答页发送、删除后经 notifyDataChanged 刷新）
  useEffect(() => {
    if (mode !== "chat") return;
    api.chatList().then((r) => setChats(r.conversations)).catch(() => setChats([]));
    api.officeList().then((r) => setOfficeJobs(r.configured ? r.jobs : null)).catch(() => setOfficeJobs(null));
  }, [mode, tick, route.page === "chat" ? route.conversationId : null, route.page === "office" ? route.jobId : null]);
  // 办公任务状态变了（云端做好、失败）：刷新列表
  useEffect(() => {
    if (mode !== "chat") return;
    return onKernelEvent((m) => {
      if (m?.type === "office.changed") api.officeList().then((r) => setOfficeJobs(r.configured ? r.jobs : null)).catch(() => {});
    });
  }, [mode]);
  // 底部状态：正常时不占位（Kimi 用户卡只有头像、姓名、套餐）；出问题时变色并说明（技术细节在“设置 · 备份与安全”）
  const ws = useWorkspace();
  // 顶部胶囊正在说缺恢复包时，导出一份两样都解决，底部不再重复（V56 产品评审 P3-4）
  const firmRootUnbacked = ws.ready && firmRootPromptDue(ws.kind, firmRootRaw) && !packageNoticeShown;
  const foot = sidebarFoot({
    gate: status.gate,
    lost: status.lost === true,
    unresolved: status.unresolved,
    execOk,
    pendingJoins: joins,
    relayExpiring: relayRemind && !relayRemind.expired ? relayRemind.days : null,
    relayExpired: !!relayRemind?.expired,
    relayMember: !!relayRemind?.member,
    relayPending: relayRemind?.pending ?? null,
    firmRootUnbacked,
    teamPage: ws.features.teamTab,
  });
  const { title: footTitle, note: footNote, tone: footTone } = foot;
  const card = userCardText(me, { title: footTitle, note: footNote });
  const activeMatter = route.page === "matter" || route.page === "run" ? route.matterId : null;
  const activeRun = route.page === "run" ? route.runId : null;
  // V56：任务跟着事项走（原厂“项目”同款，点开看里面的任务）；正在看的事项自动展开，律师收起的照收起
  const [openMatters, setOpenMatters] = useState<Record<string, boolean>>({});
  const tasksOf = (id: string) => oneRowEach(runs.filter((r) => r.matter_id === id));
  const threadOf = (r: RecentRun | undefined) => r?.thread ?? r?.run_id;
  const activeThread = activeRun ? threadOf(runs.find((r) => r.run_id === activeRun)) ?? activeRun : null;
  const isOpen = (id: string) => openMatters[id] ?? activeMatter === id;
  const activeChat = route.page === "chat" ? (route.conversationId ?? null) : null;
  const activeOffice = route.page === "office" ? (route.jobId ?? `new:${route.mode ?? ""}`) : null;
  // 收起状态只在这里算（第 49 批，lib/sidebar-state.ts 写明根因）：手动收起记偏好；执行态三栏页与窄窗口自动收起，
  // 律师可临时展开，换页或窗口宽窄变化即复位
  const narrow = useNarrow();
  // 第 79 批：通用办公任务页窄于 1180px 时同样自动收起（对话 + 查看栏两栏要宽度）
  const officeNarrow = useNarrow(OFFICE_VIEWER_QUERY);
  // V57：文书页同样收起，宽度留给正文
  const forced = route.page === "run" || route.page === "doc" || (route.page === "office" && !!route.jobId && officeNarrow);
  const [peek, setPeek] = useState(false);
  useEffect(() => setPeek(false), [route.page, narrow, forced]);
  const { compact, auto } = sidebarState({ collapsedPref: collapsed, forced, narrow, peek });
  const toggle = () => (auto ? setPeek((p) => !p) : toggleCollapsed());
  const badge = planBadge(quota);
  // 等签发的稿子和等确认的任务都列在“任务 › 等我处理”，数字就挂在那里
  const toDecide = waitingTotal + pending;
  const toDecideText = [waitingTotal > 0 ? `${waitingTotal} 个任务等你确认` : "", pending > 0 ? `${pending} 份等你签发` : ""].filter(Boolean).join("，");
  // V56：进设置后侧栏换成设置目录；“返回”回到进设置前的那一页
  const inSettings = route.page === "connections";
  const back = useRef("/");
  useEffect(() => {
    if (!inSettings) back.current = window.location.hash.slice(1) || "/";
  }, [inSettings, route]);
  // 正在看的事项排不进前 8 时也列出来，否则侧栏里找不到自己在哪
  const shownMatters = [...matters.slice(0, 8), ...matters.slice(8).filter((m) => m.matter_id === activeMatter)];
  return (
    <aside className={`sidebar${compact ? " compact" : ""}`} data-tour="sidebar">
      <div className="brand">
        {compact ? (
          // 收起：只留标识，兼作展开按钮；悬停时换成“展开”图标（Kimi 同款），让人知道点了会展开
          <button className="brand-mark-btn" onClick={toggle} title="展开侧栏" aria-label="展开侧栏" aria-expanded={false}>
            <KimiMark className="brand-logo" />
            <span className="brand-expand-ico" aria-hidden="true">
              {Icon.sidebar()}
            </span>
          </button>
        ) : (
          <span className="brand-name">
            <BrandLockup />
          </span>
        )}
        {!compact && (
          <>
            <button className="sidebar-toggle" onClick={() => window.dispatchEvent(new Event("kwl:search"))} title={`搜索事项、任务、成果、材料（${MOD} K）`} aria-label="搜索">
              {Icon.search()}
            </button>
            <button className="sidebar-toggle" onClick={toggle} title="收起侧栏" aria-label="收起侧栏" aria-expanded={true}>
              {Icon.sidebar()}
            </button>
          </>
        )}
      </div>
      {/* 收起时搜索移到图标栏里（展开时在品牌行右侧），两种状态都能直接搜 */}
      {compact && (
        <button className="nav-item nav-rail-only nav-rail-search" onClick={() => window.dispatchEvent(new Event("kwl:search"))} title={`搜索事项、任务、成果、材料（${MOD} K）`} aria-label="搜索">
          <span className="nav-icon">{Icon.search()}</span>
        </button>
      )}
      {inSettings ? (
        <SettingsNav tab={route.tab} groups={settingsGroups(ws.features)} compact={compact} onBack={() => nav(back.current)} />
      ) : (
      <>
      {/* Work / Chat（Kimi Work 同款分段切换）：Work = 在事项里发起任务；Chat = 不读事项材料的法律问答 */}
      <div className="mode-switch" role="tablist" aria-label="工作模式">
        <button role="tab" aria-selected={mode === "work"} className={`mode-tab${mode === "work" ? " active" : ""}`} onClick={() => mode !== "work" && nav("/")} title="Work：在事项里发起任务">
          <span className="nav-icon">{Icon.monitor()}</span>
          <span className="nav-label">Work</span>
        </button>
        <button role="tab" aria-selected={mode === "chat"} className={`mode-tab${mode === "chat" ? " active" : ""}`} onClick={() => mode !== "chat" && nav("/chat")} title="Chat：法律问答（不读事项材料）" data-tour="nav-chat">
          <span className="nav-icon">{Icon.chat()}</span>
          <span className="nav-label">Chat</span>
        </button>
      </div>
      {mode === "work" ? (
        <>
          <nav className="nav">
            <button className={`nav-item nav-new${route.page === "home" ? " active" : ""}`} onClick={() => nav(newTaskHref("/", route))} title={`新建任务（${MOD} N）`}>
              <span className="nav-icon">{Icon.plus()}</span>
              <span className="nav-label">新建任务</span>
              <span className="nav-kbd" aria-hidden="true">
                <kbd>{MOD}</kbd>
                <kbd>N</kbd>
              </span>
            </button>
            {WORK_NAV.map((it) => {
              // 知识条目、我的写法与要点都是知识库里的一页
              const active = route.page === it.key || (it.key === "deliverables" && (route.page === "review" || route.page === "doc")) || (it.key === "library" && (route.page === "learned" || route.page === "kb"));
              return (
                <button key={it.key} className={`nav-item${active ? " active" : ""}${it.key === "methods" ? " nav-gap" : ""}`} onClick={() => nav(it.href)} title={it.label} data-tour={`nav-${it.key}`}>
                  <span className="nav-icon">{it.icon()}</span>
                  <span className="nav-label">{it.label}</span>
                  {it.key === "tasks" && toDecide > 0 && <span className="badge" aria-label={toDecideText}>{toDecide}</span>}
                  {it.key === "library" && toApprove > 0 && <span className="badge" aria-label={`${toApprove} 条等你批准`}>{toApprove}</span>}
                  {it.key === "reminders" && unreadReminders > 0 && <span className="badge" aria-label={`${unreadReminders} 条未读提醒`}>{unreadReminders}</span>}
                </button>
              );
            })}
            {/* 收起时“事项”分组整块隐藏：给一个图标入口去全部事项（展开时由分组标题的“全部”承担），否则执行态里回不到事项列表 */}
            {compact && (
              <button className={`nav-item nav-rail-only${route.page === "matters" ? " active" : ""}`} onClick={() => nav("/matters")} title="全部事项" aria-label="全部事项">
                <span className="nav-icon">{Icon.folder()}</span>
                {waitingTotal > 0 && <span className="badge" aria-label={`${waitingTotal} 个任务等你确认`}>{waitingTotal}</span>}
              </button>
            )}
          </nav>
          <div className="sidebar-scroll">
            {/* 上手指南“先建事项”聚光这一组（标题 + 列表） */}
            <div className="sidebar-group" data-tour="nav-matters">
            <SectionHead label="事项" open={sections.matters} onToggle={() => toggleSection("matters")} active={route.page === "matters"}>
              <button className="section-act" onClick={() => requestNewMatter()} title="新建事项" aria-label="新建事项">
                {Icon.plus()}
              </button>
              <button className="section-act section-all" onClick={() => nav("/matters")} title="全部事项">
                全部
              </button>
            </SectionHead>
            {sections.matters && (
              <div className="sidebar-list">
                {listState.matters === "error" && matters.length === 0 && <div className="sidebar-empty-text">没有读到事项，稍后会重新读取</div>}
                {listState.matters === "ready" && matters.length === 0 && (
                  <button className="sidebar-empty" onClick={() => requestNewMatter()}>
                    还没有事项，新建一个
                  </button>
                )}
                {shownMatters.map((m) => {
                  const tasks = tasksOf(m.matter_id);
                  const open = tasks.length > 0 && isOpen(m.matter_id);
                  return (
                    <div key={m.matter_id} className="side-matter">
                      <div className={`side-matter-row${activeMatter === m.matter_id && !activeRun ? " active" : ""}`}>
                        <button
                          className={`side-matter-caret${open ? " open" : ""}`}
                          onClick={() => setOpenMatters((o) => ({ ...o, [m.matter_id]: !open }))}
                          disabled={tasks.length === 0}
                          aria-expanded={open}
                          aria-label={`${open ? "收起" : "展开"}「${m.title}」的任务`}
                          title={tasks.length === 0 ? "还没有任务" : open ? "收起任务" : "展开任务"}
                        >
                          <span className="side-matter-ico">{Icon.folder()}</span>
                          <span className="side-matter-chev">{Icon.down()}</span>
                        </button>
                        <button
                          className="sidebar-link sidebar-link-row"
                          onClick={() => nav(m.activity?.waiting_run_id ? `/run/${m.activity.waiting_run_id}/${m.matter_id}` : `/matter/${m.matter_id}`)}
                          title={m.activity?.waiting ? `${m.title}（有任务等你确认）` : m.activity?.running ? `${m.title}（有任务进行中）` : m.title}
                        >
                          <span className="sidebar-link-text">{m.title}</span>
                          <MatterMarkBadge mark={matterMark(m, ws.kind)} />
                          {/* 状态点：视觉圆点 + 读屏文字（复核 B4-B18：无角色的 span 上的 aria-label 多数读屏不朗读） */}
                          {!open && m.activity?.waiting ? <StateDot state="wait" /> : !open && m.activity?.running ? <StateDot state="run" /> : null}
                        </button>
                      </div>
                      {open && (
                        <div className="side-tasks">
                          {tasks.slice(0, TASKS_PER_MATTER).map((r) => {
                            const wait = waitingRuns.has(r.run_id) || r.status.startsWith("waiting");
                            const live = !wait && (r.status === "running" || r.status === "queued");
                            return (
                              <button key={r.run_id} className={`sidebar-link sidebar-link-row side-task${activeThread === threadOf(r) ? " active" : ""}`} onClick={() => nav(`/run/${r.run_id}/${r.matter_id}`)} title={taskName(r, 60)}>
                                <span className="sidebar-link-text">{taskName(r)}</span>
                                {wait ? <StateDot state="wait" /> : live ? <StateDot state="run" /> : null}
                              </button>
                            );
                          })}
                          {tasks.length > TASKS_PER_MATTER && (
                            <button className="sidebar-more side-task-more" onClick={() => nav(`/matter/${m.matter_id}`)}>
                              全部 {tasks.length} 件任务
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {matters.length > 8 && (
                  <button className="sidebar-more" onClick={() => nav("/matters")}>
                    查看全部 {matters.length} 个事项
                  </button>
                )}
              </div>
            )}
            </div>
            {listState.runs === "error" && runs.length === 0 && <div className="sidebar-empty-text">没有读到任务，稍后会重新读取</div>}
          </div>
        </>
      ) : (
        <>
          <nav className="nav">
            <button className={`nav-item nav-new${route.page === "chat" && !route.conversationId ? " active" : ""}`} onClick={() => nav("/chat")} title="新建问答">
              <span className="nav-icon">{Icon.plus()}</span>
              <span className="nav-label">新建问答</span>
            </button>
            {officeJobs !== null &&
              OFFICE_NAV.map((o) => (
                <button key={o.mode} className={`nav-item${activeOffice === `new:${o.mode}` ? " active" : ""}`} onClick={() => nav(`/office/new/${o.mode}`)} title={o.title}>
                  <span className="nav-icon">{o.icon()}</span>
                  <span className="nav-label">{o.label}</span>
                </button>
              ))}
          </nav>
          <div className="sidebar-scroll">
            {officeJobs !== null && officeJobs.length > 0 && (
              <>
                <SectionHead label="办公任务" open onToggle={null} />
                <div className="sidebar-list">
                  {officeJobs.slice(0, 20).map((j) => (
                    <button key={j.job_id} className={`sidebar-link${activeOffice === j.job_id ? " active" : ""}`} onClick={() => nav(`/office/${j.job_id}`)} title={`${j.mode_label} · ${j.title}`}>
                      {j.status === "running" || j.status === "queued" ? <span className="act-dot act-run" aria-hidden="true" /> : null}
                      {j.title}
                    </button>
                  ))}
                </div>
              </>
            )}
            <SectionHead label="问答记录" open onToggle={null} />
            <div className="sidebar-list">
              {chats.length === 0 && <div className="sidebar-empty-text">还没有问答</div>}
              {chats.map((c) => (
                <button key={c.conversation_id} className={`sidebar-link${activeChat === c.conversation_id ? " active" : ""}`} onClick={() => nav(`/chat/${c.conversation_id}`)} title={c.title}>
                  {c.title}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      </>
      )}
      <UserCard
        card={card}
        badge={badge}
        me={me}
        quota={quota}
        foot={foot}
        ws={ws}
        settingsActive={route.page === "connections"}
        onOpen={() => {
          loadQuota();
          ws.reload();
        }}
      />
    </aside>
  );
}

/** 设置目录（原厂设置窗口左侧目录的样子：图标 + 名称，按组分开）。 */
function SettingsNav({ tab, groups, compact, onBack }: { tab: string; groups: ReturnType<typeof settingsGroups>; compact: boolean; onBack: () => void }) {
  return (
    <>
      <nav className="nav">
        <button className="nav-item" onClick={onBack} title="返回" aria-label="返回">
          <span className="nav-icon nav-back">{Icon.right()}</span>
          <span className="nav-label">返回</span>
        </button>
      </nav>
      <div className="sidebar-scroll side-settings" role="navigation" aria-label="设置">
        {groups.map((g) => (
          <div key={g.label} className="side-set-group" role="group" aria-label={g.label}>
            {!compact && <div className="side-set-h">{g.label}</div>}
            {g.items.map((i) => (
              <button key={i.key} className={`nav-item${tab === i.key ? " active" : ""}`} aria-current={tab === i.key ? "page" : undefined} onClick={() => nav(`/connections/${i.key}`)} title={i.label}>
                <span className="nav-icon">{Icon[i.icon]()}</span>
                <span className="nav-label">{i.label}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

function StateDot({ state }: { state: "wait" | "run" }) {
  return (
    <>
      <span className={`act-dot act-${state}`} aria-hidden="true" />
      <span className="sr-only">{state === "wait" ? "：等你确认" : "：进行中"}</span>
    </>
  );
}

/** 分组标题（Kimi“项目 ⌄”）：点标题折叠；右侧放本组的操作。 */
function SectionHead(props: { label: string; open: boolean; onToggle: (() => void) | null; active?: boolean; children?: ReactNode }) {
  return (
    <div className={`sidebar-section${props.active ? " active" : ""}`}>
      {props.onToggle ? (
        <button className="side-sec-title" onClick={props.onToggle} aria-expanded={props.open}>
          {props.label}
          <span className={`section-caret${props.open ? "" : " closed"}`} aria-hidden="true">
            {Icon.down()}
          </span>
        </button>
      ) : (
        <span className="side-sec-title">{props.label}</span>
      )}
      {props.children && <span className="section-acts">{props.children}</span>}
    </div>
  );
}

/**
 * 底部用户卡与用户菜单（Kimi：头像 + 姓名 + 套餐标识，点开是菜单）。
 * 菜单：姓名、邮箱、律所；异常状态一行（有问题时）；额度一行；套餐与用量、设置、上手指南、退出登录（就地确认）。
 */
function UserCard(props: {
  card: ReturnType<typeof userCardText>;
  badge: string | null;
  me: { name: string | null; firm: string | null; email: string | null } | null;
  quota: QuotaStatus | null;
  foot: ReturnType<typeof sidebarFoot>;
  ws: WorkspaceState;
  settingsActive: boolean;
  onOpen: () => void;
}) {
  const { card, badge, foot } = props;
  // 第 72 批：工作空间（云端支持时）
  const wsList = props.ws.list?.supported ? props.ws.list : null;
  const wsCur = wsList?.current ?? null;
  const flow = useSwitchFlow();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  // 第 72 批评分 C16 第 5 条：被移出 / 退出团队、重新登录落到另一个工作空间后，在账号区上方说一次（显示即从本机清掉）
  const scoped = !!currentProfileScope();
  const [leftNote, setLeftNote] = useState(() => {
    try {
      return scoped ? parseLeftNotice(localStorage.getItem(scopedKey(LEFT_NOTICE_KEY))) : null;
    } catch {
      return null;
    }
  });
  const showLeft = !!leftNote && !!wsCur && wsCur.name !== leftNote.team;
  const [noticeSlot, setNoticeSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (showLeft) setNoticeSlot(document.getElementById(SHELL_NOTICE_SLOT));
  }, [showLeft]);
  useEffect(() => {
    if (!showLeft || !scoped) return;
    try {
      localStorage.removeItem(scopedKey(LEFT_NOTICE_KEY));
    } catch {
      // 清不掉下次再说一次，无害
    }
  }, [showLeft, scoped]);
  const footTone = foot.tone;
  const [open, setOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [logoutMsg, setLogoutMsg] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  // 第 76 批第三轮评分 2-5：取消退出确认后焦点回“退出登录”菜单项；Esc 关菜单时回头像按钮（原来都落到 body）
  const triggerRef = useRef<HTMLButtonElement>(null);
  const logoutRowRef = useRef<HTMLButtonElement>(null);
  const backToLogoutRow = useRef(false);
  useEffect(() => {
    if (!confirmLogout && backToLogoutRow.current) {
      backToLogoutRow.current = false;
      logoutRowRef.current?.focus();
    }
  }, [confirmLogout]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const active = document.activeElement;
      const wasInside = !active || active === document.body || !!ref.current?.contains(active);
      setOpen(false);
      if (wasInside) triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  useEffect(() => {
    if (!open) {
      setConfirmLogout(false);
      setLogoutMsg("");
      flow.clearError();
    }
  }, [open]);
  // 换页（含快捷键、浏览器前进后退）时收起菜单
  useEffect(() => {
    const close = () => setOpen(false);
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, []);
  const go = (path: string) => {
    setOpen(false);
    nav(path);
  };
  const usageLine = quotaMenuLine(props.quota);
  const warn = footTone !== "dot-ok";
  return (
    <div className="user-wrap" ref={ref}>
      {/* 第 74 批 FX9（设计评分 P22）：侧栏只留一行；完整说明（去处、团队资料锁定与清除）在主区顶部横幅（App 外壳的提示位） */}
      {showLeft && !open && (
        <div className="ws-left-note ws-left-note-short" role="status">
          <span>{leftNoticeShort(leftNote!)}</span>
          <button className="btn-link" onClick={() => setLeftNote(null)}>
            知道了
          </button>
        </div>
      )}
      {showLeft &&
        noticeSlot &&
        createPortal(
          <div className="banner banner-orange ws-left-banner" role="status">
            <span>{leftNoticeText(leftNote!, wsCur!.name)}</span>
            <button className="btn-link banner-later" onClick={() => setLeftNote(null)}>
              知道了
            </button>
          </div>,
          noticeSlot,
        )}
      {open && (
        <div className="popover user-menu" role="menu" aria-label="账号菜单">
          <div className="user-menu-head">
            <span className="user-avatar user-avatar-lg" aria-hidden="true">{card.avatar}</span>
            <span className="user-menu-who">
              <span className="user-name-row">
                <b>{card.name}</b>
                {badge && <span className="plan-badge">{badge}</span>}
              </span>
              {props.me?.email && <small>{props.me.email}</small>}
              {/* 第 72 批：有工作空间列表时，所属由下面的“工作空间”一组说清 */}
              {card.firm && !wsCur && <small>{card.firm}</small>}
            </span>
          </div>
          {/* 本机状态（第 66 批）：正常时不显示（个人产品不需要“防护正常”这类研发状态）；有问题时一行变色说明、点开去处理 */}
          {warn && (
            <button className="menu-row user-menu-status warn" role="menuitem" onClick={() => go(foot.href)}>
              <span className={`dot ${footTone}`} aria-hidden="true" />
              <span className="menu-row-text">
                {foot.title}
                {foot.note ? `：${foot.note}` : ""}
              </span>
            </button>
          )}
          {wsList && wsCur && (
            <>
              <div className="menu-sep" role="separator" />
              <div className="menu-group-label" id="ws-menu-label">
                工作空间
              </div>
              <div role="group" aria-labelledby="ws-menu-label" className="ws-menu">
                {wsList.workspaces.map((w) => {
                  const meta = workspaceMenuMeta(w);
                  const roleTag = workspaceRoleTag(w);
                  return (
                    <button
                      key={w.aid}
                      className={`menu-row ws-menu-row${w.current ? " is-current" : ""}`}
                      role="menuitemradio"
                      aria-checked={w.current}
                      disabled={w.status === "disabled" || switchingTo !== null}
                      onClick={() => {
                        if (w.current) return setOpen(false);
                        setSwitchingTo(w.aid);
                        void flow.run(() => workspaces.switch(w.aid), w.name).then((o) => {
                          setSwitchingTo(null);
                          if (o === "same" || o === "limit") setOpen(false);
                        });
                      }}
                    >
                      <span className={`ws-mark ws-mark-sm ws-mark-${w.kind}`} aria-hidden="true">
                        {w.kind === "team" ? Icon.users() : (w.name.trim() || "我").slice(0, 1)}
                      </span>
                      <span className="menu-row-text ws-menu-text">
                        {/* 菜单与侧栏同宽：名称一行、“个人 / 团队 · 角色”一行，免得名称被截断 */}
                        <span className="ws-menu-name">{w.name}</span>
                        <small>{[KIND_LABEL[w.kind], roleTag, switchingTo === w.aid ? "正在切换…" : meta].filter(Boolean).join(" · ")}</small>
                      </span>
                      {w.current && <span className="ws-menu-check">{Icon.check()}</span>}
                    </button>
                  );
                })}
                <button
                  className="menu-row"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    openJoinTeam();
                  }}
                >
                  <span className="nav-icon">{Icon.plus()}</span>
                  <span className="menu-row-text">加入团队…</span>
                </button>
              </div>
              {flow.error && (
                <p className="user-menu-err" role="alert">
                  {flow.error}
                </p>
              )}
            </>
          )}
          <div className="menu-sep" role="separator" />
          <button className="menu-row" role="menuitem" onClick={() => go("/connections/usage")}>
            <span className="nav-icon">{Icon.chart()}</span>
            <span className="menu-row-text">套餐与用量</span>
            {usageLine && <span className="menu-row-meta">{usageLine}</span>}
          </button>
          <button className="menu-row" role="menuitem" onClick={() => go("/connections")}>
            <span className="nav-icon">{Icon.gear()}</span>
            <span className="menu-row-text">设置</span>
          </button>
          <button
            className="menu-row"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event(OPEN_GUIDE));
            }}
          >
            <span className="nav-icon">{Icon.compass()}</span>
            <span className="menu-row-text">上手指南</span>
          </button>
          {/* 没有连接中软账号的工作区没有可退出的（和“设置 · 账号”同一口径） */}
          {props.quota && props.quota.mode !== "control_plane" ? null : <div className="menu-sep" role="separator" />}
          {props.quota && props.quota.mode !== "control_plane" ? null : confirmLogout ? (
            <div className="user-menu-confirm" role="alertdialog" aria-label="退出登录">
              <p>{LOGOUT_CONFIRM}</p>
              <div className="user-menu-confirm-acts">
                <button
                  className="btn-danger btn-sm"
                  onClick={() =>
                    void account
                      .logout()
                      .then(() => {
                        notifyAccountChanged();
                        setOpen(false);
                      })
                      .catch((e) => setLogoutMsg(`没有退出成功：${(e as Error).message}`))
                  }
                >
                  退出登录
                </button>
                {/* 第 76 批第二轮评分 2-3：确认条替换了打开它的菜单项，焦点原来落到 body——放到“取消”（较安全的一项） */}
                <button
                  className="btn-ghost btn-sm"
                  autoFocus
                  onClick={() => {
                    backToLogoutRow.current = true;
                    setConfirmLogout(false);
                  }}
                >
                  取消
                </button>
              </div>
              {logoutMsg && <p className="user-menu-err" role="alert">{logoutMsg}</p>}
            </div>
          ) : (
            <button ref={logoutRowRef} className="menu-row" role="menuitem" onClick={() => setConfirmLogout(true)}>
              <span className="nav-icon">{Icon.logout()}</span>
              <span className="menu-row-text">退出登录</span>
            </button>
          )}
        </div>
      )}
      <button
        ref={triggerRef}
        className={`sidebar-foot${open || props.settingsActive ? " active" : ""}`}
        onClick={() => {
          if (!open) props.onOpen();
          setOpen((o) => !o);
        }}
        title={card.tooltip}
        data-tour="settings"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="user-avatar" aria-hidden="true">
          {card.avatar}
          {/* 侧栏收窄时只剩头像：状态点挂在头像右上角（复核 R15B-23） */}
          {warn && <span className={`dot avatar-dot ${footTone}`} />}
        </span>
        <span className="user-text">
          <span className="user-name-row">
            <b>{card.name}</b>
            {badge && <span className="plan-badge">{badge}</span>}
          </span>
          {/* 正常时不占位；有问题时一行说明（第 72 批：正常时这一行是当前工作空间） */}
          {warn ? (
            <small>
              <span className={`dot ${footTone}`} /> {foot.title}
            </small>
          ) : wsCur ? (
            <small className="user-ws">{workspaceLabel(wsCur)}</small>
          ) : null}
        </span>
        <span className="sr-only">账号与设置</span>
        {wsList && wsList.workspaces.length > 1 && (
          <span className="user-switch-ico" aria-hidden="true">
            {Icon.updown()}
          </span>
        )}
      </button>
      {flow.view}
    </div>
  );
}
